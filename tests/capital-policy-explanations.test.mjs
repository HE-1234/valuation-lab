import test from 'node:test';
import assert from 'node:assert/strict';
import { DERIVED_CAPITAL_POLICY } from '../dist/annual-growth-horizon.js';
import { valueDamodaranCompany } from '../dist/damodaran-engine.js';
import { getLocale, setLocale } from '../dist/i18n.js';
import { simulateResearch, simulationResearchDefaults } from '../dist/research-simulation.js';
import { annualResearchSimulationAdapter } from '../dist/research-simulation-view.js';

function annualCase() {
  const snapshot = {
    ticker: 'CAPITAL-FIXTURE', currency: 'USD', periodEnd: '2025-12-31', revenue: 1000,
    operatingIncome: 150, interestExpense: 10, bookDebtExLeases: 100,
    bookEquity: 300, cashTotal: 80, sharesOutstanding: 100, unvestedRSUs: 0,
  };
  const config = {
    mode: 'full-explicit', horizonYears: 5,
    wacc: { mode: 'scalar-override', wacc1: 0.10, waccTerminal: 0.09, riskFreeRate: 0.04, marketDebtOverride: 100 },
    operating: {
      growth: [0.12, 0.10, 0.08, 0.04, 0.025], margin: 0.15, taxRate: 0.25, salesCapital: 2,
      directReinvestment: [30, -6, 20, 21, 18],
    },
    terminal: { growth: 0.025, margin: 0.15, taxRate: 0.25 },
  };
  const options = {};
  const baseValuation = valueDamodaranCompany(snapshot, config, options);
  const context = { snapshot, config, options, baseValuation };
  const draft = {
    schemaVersion: 1, ticker: snapshot.ticker, currency: snapshot.currency,
    caseId: 'capital-policy-fixture', annual: baseValuation.forecast.rows,
  };
  const settings = {
    ...simulationResearchDefaults(draft, context), method: 'annual-path', trials: 4, seed: 'capital-policy',
    annualPath: { fixedYears: [1], innovationSD: 0.03, persistence: 0.5 },
    annualMetrics: { investmentFactor: { fixedYears: [1], innovationSD: 0, persistence: 0.5 } },
  };
  return { context, draft, settings };
}

function revenuePath(revenue0, growth) {
  return growth.map(rate => {
    revenue0 *= 1 + rate;
    return revenue0;
  });
}

function replay(context, growth, directReinvestment) {
  const { snapshot, config, options } = context;
  return valueDamodaranCompany(snapshot, {
    ...config,
    operating: { ...config.operating, growth, directReinvestment },
  }, options).forecast.goingConcernEV;
}

const near = (actual, expected) => assert.ok(
  Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
  `expected ${expected}, received ${actual}`,
);

for (const capitalPolicy of ['fixed-schedule', 'revenue-scaled']) {
  test(`annual ${capitalPolicy} preserves the authored sign and applies its selected revenue response`, () => {
    const { context, draft, settings } = annualCase();
    const rows = context.baseValuation.forecast.rows;
    const fixed = rows.map(row => row.reinvestment);
    const result = simulateResearch(draft, { ...settings, capitalPolicy }, context);
    assert.equal(result.valuationEngine, 'damodaran-fcff');
    assert.equal(result.accepted, settings.trials);
    for (const scenario of result.scenarios) {
      assert.ok(scenario.metricPaths.investmentFactor.every(factor => factor === 1));
      const revenues = revenuePath(context.snapshot.revenue, scenario.growthPath);
      assert.ok(revenues.some((revenue, i) => Math.abs(revenue - rows[i].revenue) > 1e-9));
      const cash = capitalPolicy === 'fixed-schedule' ? fixed
        : fixed.map((amount, i) => amount * revenues[i] / rows[i].revenue);
      assert.ok(cash[1] < 0);
      near(scenario.enterprise, replay(context, scenario.growthPath, cash));
      if (capitalPolicy === 'revenue-scaled') {
        assert.notEqual(scenario.enterprise, replay(context, scenario.growthPath, fixed));
      }
    }
  });
}

test('annual investment factors replace the single multiplier and preserve signed investment', () => {
  const { context, draft, settings } = annualCase();
  const annualMetrics = structuredClone(settings.annualMetrics);
  annualMetrics.investmentFactor.innovationSD = 0.08;
  const annual = { ...settings, annualMetrics };
  const changed = structuredClone(annual);
  changed.drivers.investmentMultiplier.value = 2;
  const base = simulateResearch(draft, annual, context);
  const varied = simulateResearch(draft, changed, context);
  assert.equal(varied.accepted, settings.trials);
  assert.equal(varied.inputDistributions.investmentMultiplier.active, false);
  assert.deepEqual(varied.enterprise.draws, base.enterprise.draws);
  for (const scenario of varied.scenarios) {
    const cash = context.config.operating.directReinvestment.map((amount, i) => amount * scenario.metricPaths.investmentFactor[i]);
    assert.ok(cash[1] < 0);
    near(scenario.enterprise, replay(context, scenario.growthPath, cash));
  }
  const legacyConfig = { method: 'legacy', trials: settings.trials, seed: settings.seed };
  const legacyBase = simulateResearch(draft, legacyConfig, context);
  const legacyChanged = simulateResearch(draft, { ...legacyConfig, drivers: changed.drivers }, context);
  assert.notEqual(legacyChanged.inputDistributions.investmentMultiplier.active, false);
  near(legacyBase.enterprise.median, context.baseValuation.forecast.goingConcernEV);
  const doubled = context.config.operating.directReinvestment.map(amount => 2 * amount);
  near(legacyChanged.enterprise.median, replay(context, context.config.operating.growth, doubled));
  assert.notEqual(legacyChanged.enterprise.median, legacyBase.enterprise.median);
});

test('direct annual dollars require the fixed-schedule policy', () => {
  const { context, draft, settings } = annualCase();
  const fixedYears = context.config.operating.directReinvestment.map((_, i) => i + 1);
  const annualMetrics = { reinvestment: { fixedYears, innovationSD: 0, persistence: 0.5 } };
  const valid = simulateResearch(draft, { ...settings, annualMetrics }, context);
  assert.equal(valid.accepted, settings.trials);
  assert.equal(valid.inputDistributions.investmentMultiplier.active, false);
  for (const scenario of valid.scenarios) {
    assert.deepEqual(scenario.metricPaths.reinvestment, context.config.operating.directReinvestment);
    near(scenario.enterprise, replay(context, scenario.growthPath, scenario.metricPaths.reinvestment));
  }
  assert.throws(() => simulateResearch(draft, { ...settings, annualMetrics, capitalPolicy: 'revenue-scaled' }, context), /requires the fixed-schedule policy/);
});

test('derived-horizon capital response preserves the spending floor and signed releases', () => {
  const { context, draft, settings } = annualCase();
  const derivedDraft = { ...draft, schemaVersion: 2, derivedForecast: { marginalSalesCapital: 2 } };
  const result = simulateResearch(derivedDraft, settings, context);
  const rows = context.baseValuation.forecast.rows;
  assert.equal(result.accepted, settings.trials);
  assert.equal(result.method.capitalPolicy, DERIVED_CAPITAL_POLICY);
  for (const scenario of result.scenarios) {
    const revenues = [context.snapshot.revenue, ...revenuePath(context.snapshot.revenue, scenario.growthPath)];
    const cash = rows.map((row, i) => {
      const spend = Math.max(0, row.reinvestment);
      const release = Math.min(0, row.reinvestment);
      const scale = Math.max(1, revenues[i + 1] / row.revenue);
      const extraGrowth = Math.max(0, revenues[i + 1] - revenues[i] - Math.max(0, row.deltaRevenue) * scale);
      return release + spend * scale + extraGrowth / derivedDraft.derivedForecast.marginalSalesCapital;
    });
    near(scenario.enterprise, replay(context, scenario.growthPath, cash));
  }
  const markup = annualResearchSimulationAdapter(derivedDraft, context).relationshipsMarkup(result.config);
  assert.match(markup, /id="mc-capital-policy" disabled/);
  assert.match(markup, /Committed spending floor plus growth/);
});

test('English and Simplified Chinese explain the same annual capital response', () => {
  const { context, draft, settings } = annualCase();
  const adapter = annualResearchSimulationAdapter(draft, context);
  const result = simulateResearch(draft, { ...settings, capitalPolicy: 'revenue-scaled' }, context);
  const previous = getLocale();
  try {
    setLocale('en');
    assert.match(adapter.relationshipsMarkup(result.config), /value="revenue-scaled" selected/);
    assert.ok(adapter.relationshipsMarkup(result.config).includes(result.method.capitalDescription));
    assert.ok(adapter.summaryMarkup(result).includes(result.method.capitalDescription));
    setLocale('zh-Hans');
    assert.match(adapter.relationshipsMarkup(result.config), /年度再投资按所选的逐年计划或收入变化计算/);
    assert.match(adapter.summaryMarkup(result), /并采用抽样得到的投资假设/);
  } finally {
    setLocale(previous);
  }
});
