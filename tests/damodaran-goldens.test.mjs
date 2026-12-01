import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeEquityBridge } from '../dist/damodaran-bridge.js';
import { cleanBaseYear } from '../dist/damodaran-cleanup.js';
import { valueDamodaranCompany } from '../dist/damodaran-engine.js';
import { forecastFCFF } from '../dist/damodaran-fcff.js';
import { computeWaccSchedule } from '../dist/damodaran-wacc.js';

const tables = JSON.parse(readFileSync(new URL('../dist/data/damodaran-reference-tables.json', import.meta.url)));
const referenceTables = {
  ...tables,
  macro: { ...tables.macro, matureImpliedERP: 0.045 },
  industries: { Fixture: { regressionBeta: 1.2, taxRate: 0.25, debtToEquity: 0.25, cashToFirmValue: 0.10 } },
};
const baseYear = {
  currency: 'USD', revenue: 1000, operatingIncome: 120, bookEquity: 400, bookDebtExLeases: 100,
  cashTotal: 150, operatingLeaseLiabilities: 50, researchAndDevelopment: 100, interestExpense: 20, sharesOutstanding: 100,
};

function close(actual, expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= (expected === 0 ? 1e-12 : 1e-6 * Math.abs(expected)),
    `expected ${expected}, received ${actual}`);
}

function ledger(actual, expected) {
  for (const [key, value] of Object.entries(expected)) close(actual[key], value);
}

test('1. Capitalize the operating lease and four years of R&D', () => {
  const clean = cleanBaseYear(baseYear, [], { capitalizeRnD: true, amortizableLife: 4, rdHistory: [80, 60, 40, 20] }, 0.06);
  ledger(clean, {
    pvol: 50, leaseEbitDelta: 3, bookDebtAdj: 150, rdAmortization0: 50, researchAsset: 200,
    rdEbitDelta: 50, ebitAdj: 173, bookEquityAdj: 600, investedCapital0: 600,
  });
});

test('2. Price synthetic C debt before relevering the cash-stripped beta', () => {
  const risk = computeWaccSchedule({
    riskFreeRate: 0.04, interestExpense: 100, equityMarketValue: 8000, weightedDebtMaturityYears: 4,
    marginalTaxRate: 0.25, segments: [{ sector: 'Fixture', weight: 1 }],
  }, { currency: 'USD', ebitAdj: 60, bookDebtExLeases: 2000, pvol: 0 }, 10, referenceTables);
  assert.equal(risk.syntheticRating, 'C');
  // The written bond formula gives 1,362.78928. The subtotal in the spec is arithmetically inconsistent.
  ledger(risk, {
    betaPureFirm: 1.1228070175438596, icr: 0.6, companyDefaultSpread: 0.125, costOfDebtPretax: 0.165,
    effectiveTaxShield: 0.15, costOfDebtAfterTax: 0.14025, marketValueDebtTotal: 1362.7892796570363,
    betaLevered: 1.266258520665653, costOfEquity: 0.09698163342995439,
  });
});

test('3. Apply the 12-year custom fade, NOL transition, and no-moat terminal lock', () => {
  const forecast = forecastFCFF({
    cleanBase: { revenue0: 100, investedCapital0: 50, adjustedMargin0: -0.10, effectiveTaxRate0: 0.25 },
    waccSchedule: { annualWacc: Array(12).fill(0.09), waccTerminal: 0.09, riskFreeRate: 0.04, marginalTaxRate: 0.25 },
    operatingConfig: {
      horizonYears: 12, reinvestmentLag: 0,
      growth: { mode: 'custom-then-fade', explicitYears: [0.20, 0.15], fadeStartYear: 4, maturityYear: 12, targetValue: 0.03 },
      margin: { mode: 'custom-then-fade', explicitYears: [-0.10, 0, 0.10], fadeStartYear: 3, maturityYear: 12, targetValue: 0.10 },
      taxRate: 0.25, salesCapital: 1.5,
    },
    terminalConfig: { growth: 0.03, margin: 0.10, moatMode: 'no-moat' },
    nol0: 20,
  });
  ledger(forecast.rows[0], { revenue: 120, ebit: -12, taxes: 0, nolEnding: 32 });
  ledger(forecast.rows[1], { revenue: 138, ebit: 0, taxes: 0, nolEnding: 32 });
  ledger(forecast.rows[2], { revenue: 158.7, ebit: 15.87, taxes: 0, nolEnding: 16.13, taxableIncome: 0 });
  ledger(forecast.terminal, { roic: 0.09, reinvestmentRate: 1 / 3, value: forecast.terminal.nopat / 0.09 });
});

test('4. Apply zero reinvestment to a negative perpetual growth rate', () => {
  const result = forecastFCFF({
    cleanBase: { revenue0: 1000, adjustedMargin0: 0.10, effectiveTaxRate0: 0.25, investedCapital0: 500 },
    waccSchedule: { annualWacc: Array(10).fill(0.09), waccTerminal: 0.09, riskFreeRate: 0.04, marginalTaxRate: 0.25 },
    operatingConfig: { growth: 0, margin: 0.10, taxRate: 0.25, salesCapital: 1.5 },
    terminalConfig: { growth: -0.02, margin: 100 / (980 * 0.75) },
  });
  ledger(result.terminal, { nopat: 100, growth: -0.02, reinvestmentRate: 0, fcff: 100, value: 909.0909090909091 });
});

test('5. Truncate distress value and subtract dilution-adjusted Black–Scholes options', () => {
  const bridge = computeEquityBridge({
    goingConcernEV: 1000, pFail: 0.20, proceedsFail: 200, cashTotal: 150, dMarket: 300,
    primaryShares: 90, unvestedRSUs: 10, options: { count: 10, strike: 5, years: 4, vol: 0.4 },
    riskFreeRate: 0.04, referencePrice: 8,
  });
  ledger(bridge, { valueOpAssets: 840, totalEquity: 690, shares: 100, optionValue: 40.39041102146299, perShare: 6.496095889785369 });
});

test('the unified engine returns a matched ledger, forecast, claims bridge, and guardrails', () => {
  const config = {
    horizonYears: 10,
    wacc: { riskFreeRate: 0.04, segments: [{ sector: 'Fixture', weight: 1 }] },
    operating: { growth: 0.1, margin: 0.2, taxRate: 0.25, salesCapital: 2 },
    terminal: { growth: 0.03, margin: 0.2 },
    referenceQuote: { price: 10, date: '2026-12-01', currency: 'USD', shareBasis: 'ordinary-common' },
  };
  const valuation = valueDamodaranCompany(baseYear, config, { referenceTables });
  assert.equal(valuation.forecast.rows.length, 10);
  close(valuation.cleanBase.pvol, 50);
  close(valuation.equityBridge.goingConcernEV, valuation.forecast.goingConcernEV);
  close(valuation.forecast.terminal.wacc, valuation.waccSchedule.waccTerminal);
  assert.ok(valuation.equityBridge.intrinsicValuePerShare > 0);
  assert.equal(valuation.guardrails.hasBlockingErrors, false);
  assert.throws(() => valueDamodaranCompany(baseYear, { ...config, terminal: { growth: 0.10 } }, { referenceTables }),
    error => error.name === 'DamodaranValidationError' && error.guardrails.errors.some(entry => entry.id === 'G-01'));
});
