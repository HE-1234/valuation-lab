import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSensitivityHeatmap, repriceDamodaranScenario, solveReverseDCF } from '../dist/damodaran-companions.js';
import { valueDamodaranCompany } from '../dist/damodaran-engine.js';

const referenceQuote = { price: 18, date: '2026-12-01', currency: 'USD', shareBasis: 'ordinary-common' };
const snapshot = {
  currency: 'USD', revenue: 1000, operatingIncome: 150, bookEquity: 400,
  bookDebtExLeases: 0, cashTotal: 85, interestExpense: 0, sharesOutstanding: 100,
};
const referenceTables = JSON.parse(readFileSync(new URL('../dist/data/damodaran-reference-tables.json', import.meta.url)));
const context = { snapshot, options: { referenceTables } };
const config = {
  horizonYears: 10,
  tam: 2700,
  referenceQuote,
  wacc: { mode: 'scalar-override', riskFreeRate: 0.045, wacc1: 0.115, waccTerminal: 0.095 },
  operating: {
    growth: { mode: 'hold-and-fade', highValue: 0.12, targetValue: 0.02, fadeStartYear: 4 },
    margin: { mode: 'hold-and-fade', fadeStartYear: 0, targetValue: 0.21 },
    taxRate: 0.25,
    salesCapital: 2,
  },
  terminal: { growth: 0.02, margin: 0.21 },
};

function value(input) {
  return valueDamodaranCompany(snapshot, input, context.options);
}

function near(actual, expected, tolerance = 1e-6) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, received ${actual}`);
}

const reverseCases = [
  ['growth5Y', 0.12, 0.18, initial => {
    initial.operating.growth.highValue = 0.18;
  }],
  ['targetMargin', 0.21, 0.27, initial => {
    initial.operating.margin.targetValue = 0.27;
    initial.terminal.margin = 0.27;
  }],
  ['salesCapital', 2, 2.8, initial => {
    initial.operating.salesCapital = 2.8;
  }],
];

for (const [solveFor, baseDriver, expected, change] of reverseCases) {
  test(`reverse DCF recovers ${solveFor} from an independent target valuation`, () => {
    const original = structuredClone(config);
    const target = structuredClone(config);
    change(target);
    const implied = value(target);
    const baseValuation = value(config);
    const result = solveReverseDCF({
      ...context, config, solveFor, targetPrice: implied.equityBridge.perShare, baseValuation,
    });
    assert.equal(result.status, 'solved');
    assert.equal(result.solveFor, solveFor);
    near(result.impliedValue, expected, 3e-6);
    near(result.baseCaseValue, baseDriver);
    near(result.delta, expected - baseDriver, 3e-6);
    near(result.basePrice, baseValuation.equityBridge.perShare);
    near(result.impliedYearNRevenue, implied.forecast.rows.at(-1).revenue, 0.001);
    if (solveFor === 'growth5Y') assert.ok(result.impliedGuardrails.all.some(finding => finding.id === 'G-05'));
    assert.deepEqual(config, original);
  });
}

test('reverse DCF returns a diagnostic for missing quotes and unbracketed prices', () => {
  const missing = solveReverseDCF({ ...context, config: { ...config, referenceQuote: null } });
  assert.equal(missing.status, 'missing-quote');
  assert.equal(typeof missing.message, 'string');
  const unbracketed = solveReverseDCF({ ...context, config, targetPrice: 1e9 });
  assert.equal(unbracketed.status, 'unbracketed');
  assert.ok(Number.isFinite(unbracketed.boundaryLowValue));
  assert.ok(Number.isFinite(unbracketed.boundaryHighValue));
  assert.notEqual(unbracketed.boundaryLowValue, unbracketed.boundaryHighValue);
});

test('reverse DCF compares the ADR valuation to a same-basis reference quote', () => {
  const target = structuredClone(config);
  target.operating.growth.highValue = 0.18;
  const ordinaryValue = value(target).equityBridge.perShare;
  const ads = solveReverseDCF({
    ...context,
    snapshot: { ...snapshot, adrRatio: 5 },
    config: {
      ...config,
      bridge: { shareMode: 'adr' },
      referenceQuote: { ...referenceQuote, price: 5 * ordinaryValue, shareBasis: 'ads', ordinarySharesPerAds: 5 },
    },
  });
  assert.equal(ads.status, 'solved');
  near(ads.impliedValue, 0.18, 3e-6);
});

const explicitConfig = {
  ...config,
  mode: 'full-explicit',
  horizonYears: 5,
  operating: {
    growth: [0.17, 0.16, 0.12, 0.08, 0.03],
    margin: [0.16, 0.18, 0.20, 0.21, 0.22],
    taxRate: [0.22, 0.22, 0.23, 0.24, 0.25],
    salesCapital: [1.6, 1.7, 1.8, 1.9, 2.1],
    wacc: [0.13, 0.122, 0.11, 0.101, 0.095],
  },
};

for (const mode of ['margin-vs-wacc', 'stc-vs-growth']) {
  test(`${mode} produces a 5 by 5 grid with an exact center for explicit drivers`, () => {
    const baseValuation = value(explicitConfig);
    const grid = computeSensitivityHeatmap({ ...context, config: explicitConfig, mode, baseValuation });
    assert.equal(grid.mode, mode);
    assert.equal(grid.referencePrice, referenceQuote.price);
    assert.equal(grid.rows.length, 5);
    assert.equal(grid.columns.length, 5);
    assert.equal(grid.cells.length, 5);
    assert.ok(grid.cells.every(row => row.length === 5));
    const center = grid.cells[2][2];
    assert.equal(center.valid, true);
    assert.equal(grid.cells.flat().filter(cell => cell.isCenter).length, 1);
    assert.equal(center.isCenter, true);
    assert.equal(center.perShare, baseValuation.equityBridge.perShare);
    assert.equal(center.rawPerShare, baseValuation.equityBridge.rawPerShare);
    near(center.vsPricePct, center.perShare / referenceQuote.price - 1);
    near(center.rowValue, mode === 'margin-vs-wacc' ? 0.21 : 1.6);
    near(center.colValue, mode === 'margin-vs-wacc' ? 0.095 : 0.17);
    assert.ok(grid.cells.flat().every(cell => Number.isFinite(cell.rowValue) && Number.isFinite(cell.colValue)));
    assert.ok(grid.cells.flat().some(cell => cell.valid && Math.abs(cell.perShare - center.perShare) > 0.01));
  });
}

test('the WACC sensitivity shifts both explicit discount rates and the terminal rate', () => {
  const grid = computeSensitivityHeatmap({ ...context, config: explicitConfig });
  const scenario = structuredClone(explicitConfig);
  scenario.operating.wacc = scenario.operating.wacc.map(rate => rate - 0.01);
  scenario.wacc.waccTerminal -= 0.01;
  const manual = value(scenario);
  near(grid.cells[2][0].perShare, manual.equityBridge.perShare);
  assert.ok(grid.cells[2][0].perShare > grid.cells[2][2].perShare);
  assert.ok(grid.cells[2][4].perShare < grid.cells[2][2].perShare);
});

test('sales-to-capital sensitivity scales each explicit year and keeps the base growth path', () => {
  const grid = computeSensitivityHeatmap({ ...context, config: explicitConfig, mode: 'stc-vs-growth' });
  const scenario = structuredClone(explicitConfig);
  scenario.operating.salesCapital = scenario.operating.salesCapital.map(ratio => ratio * 0.75);
  const manual = value(scenario);
  near(grid.cells[0][2].perShare, manual.equityBridge.perShare);
  assert.ok(grid.cells[0][2].perShare < grid.cells[2][2].perShare);
  assert.ok(grid.cells[4][2].perShare > grid.cells[2][2].perShare);
});

test('only cells that cross a terminal guardrail are invalidated', () => {
  const grid = computeSensitivityHeatmap({
    ...context,
    config: {
      ...config,
      wacc: { ...config.wacc, waccTerminal: 0.039 },
      terminal: { ...config.terminal, growth: 0.03 },
    },
  });
  assert.equal(grid.cells[2][0].valid, false);
  assert.ok(grid.cells[2][0].error);
  assert.equal(grid.cells[2][1].valid, true);
  assert.equal(grid.cells[2][2].valid, true);
});

test('Monte Carlo can reject an invalid annual growth path without replacing the draw', () => {
  const explicit = {
    ...explicitConfig,
    operating: { ...explicitConfig.operating, growth: [0.17, -0.9, 0.12, 0.08, 0.03] },
  };
  const draw = { growth5Y: 0.03, strictPaths: true };
  assert.throws(() => repriceDamodaranScenario({ ...context, config: explicit }, draw), /Revenue growth forecast path/);
});
