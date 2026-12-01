import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cleanBaseYear } from '../dist/damodaran-cleanup.js';
import { computeBottomUpBeta, computeWaccSchedule, lookupSyntheticRating, marketValueOfDebt } from '../dist/damodaran-wacc.js';

const shippedTables = JSON.parse(readFileSync(new URL('../dist/data/damodaran-reference-tables.json', import.meta.url)));
const peerA = { regressionBeta: 1.2, debtToEquity: 0.25, taxRate: 0.25, cashToFirmValue: 0.10 };
const peerB = { regressionBeta: 0.95, debtToEquity: 0.12, taxRate: 0.20, cashToFirmValue: 0.05 };
const tables = {
  ...shippedTables,
  macro: {
    ...shippedTables.macro,
    matureImpliedERP: 0.045,
    currencyRiskFree: {
      USD: { yield10Y: 0.04, isAAA: true, sovereignDefaultSpread: 0 },
      TWD: { yield10Y: 0.018, isAAA: false, sovereignDefaultSpread: 0.004 },
    },
  },
  industries: { A: peerA, B: peerB },
  countryRiskPremiums: {
    Anchor: { crp: 0, defaultSpread: 0 },
    Region: { crp: 0.02, defaultSpread: 0.01 },
  },
};

const base = { currency: 'USD', revenue0: 1000, ebitAdj: 60, bookDebtExLeases: 2000, pvol: 0 };
const config = {
  currency: 'USD', segments: [{ sector: 'A', weight: 1 }],
  equityMarketValue: 8000, interestExpense: 100, weightedDebtMaturityYears: 4,
  marginalTaxRate: 0.25,
};

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`);
}

const expectedDebtBond = 1362.7892796570363;

test('unlevers and strips cash from each segment before relevering the weighted beta', () => {
  const result = computeBottomUpBeta({
    segments: [{ sector: 'A', weight: 0.6 }, { sector: 'B', weight: 0.4 }],
    referenceTables: tables, marketDebt: 30, marketEquity: 100, marginalTaxRate: 0.25,
  });
  const pureA = (1.2 / (1 + 0.75 * 0.25)) / 0.90;
  const pureB = (0.95 / (1 + 0.80 * 0.12)) / 0.95;
  const expected = 0.6 * pureA + 0.4 * pureB;
  near(result.betaPureFirm, expected);
  near(result.betaLevered, expected * (1 + 0.75 * 0.3));
  assert.throws(() => computeBottomUpBeta({
    segments: [{ sector: 'A', weight: 1 }], referenceTables: tables, marketDebt: 30, marketEquity: 0,
    marginalTaxRate: 0.25,
  }), /equity/i);
});

test('maps exact boundaries to the correct size tier and honors an actual rating', () => {
  const rating = (ebit, interestExpense, marketCapUsd, actualRating) => lookupSyntheticRating({
    ebit, interestExpense, marketCapUsd, actualRating, referenceTables: tables,
  }).syntheticRating;
  assert.equal(rating(8.51, 1, 5001), 'AAA');
  assert.equal(rating(8.5, 1, 5001), 'AA');
  assert.equal(rating(8.5, 1, 5000), 'A+');
  assert.equal(rating(0.65, 1, 5001), 'CC');
  assert.equal(rating(0.2, 1, 5001), 'C');
  assert.equal(rating(0.199, 1, 5001), 'D');
  assert.equal(rating(-1, 1, 5001), 'D');
  assert.equal(rating(3, 0, 5001), 'AAA');
  assert.equal(rating(-1, 1, 5001, 'A'), 'A');
});

test('prices a synthetic bond at the specified discount rate including the zero-rate case', () => {
  const input = { bookDebtExLeases: 2000, interestExpense: 100, weightedMaturityYears: 4, pvol: 20 };
  const result = marketValueOfDebt({ ...input, pretaxCostOfDebt: 0.165 });
  near(result.marketValueDebtBond, expectedDebtBond);
  near(result.marketValueDebtTotal, expectedDebtBond + 20);
  near(marketValueOfDebt({ ...input, pretaxCostOfDebt: 0 }).marketValueDebtTotal, 2420);
  near(marketValueOfDebt({ ...input, bookDebtExLeases: 0, pretaxCostOfDebt: 0.165 }).marketValueDebtTotal, 20);
});

test('Golden Vector 2 prorates the debt tax shield and uses market E/D weights', () => {
  const result = computeWaccSchedule(config, base, 10, tables);
  assert.equal(result.syntheticRating, 'C');
  near(result.icr, 0.6);
  near(result.betaPureFirm, 1.1228070175438596);
  near(result.costOfDebtPretax, 0.165);
  near(result.costOfDebtAfterTax, 0.14025);
  near(result.marketValueDebtTotal, expectedDebtBond);
  near(result.betaLevered, 1.266258520665653);
  near(result.costOfEquity, 0.09698163342995439);
  near(result.debtWeight + result.equityWeight, 1);
  near(result.annualWacc[0], result.wacc1);
  near(result.annualWacc.at(-1), result.waccTerminal);
});

test('matches rate to reporting currency and weights geographic exposures inside ERP', () => {
  const opts = {
    ...config, currency: 'TWD', includeCountryDebtSpread: true,
    revenueByRegion: [{ region: 'Anchor', weight: 0.4 }, { region: 'Region', weight: 0.6 }],
  };
  const result = computeWaccSchedule(opts, { ...base, currency: 'TWD' }, 10, tables);
  near(result.riskFreeRate, 0.014);
  near(result.erpFirm, 0.057);
  near(result.countryDefaultSpread, 0.006);
  near(result.costOfEquity, result.riskFreeRate + result.betaLevered * result.erpFirm);
  assert.throws(() => computeWaccSchedule({ ...opts, riskFreeCurrency: 'USD' }, { ...base, currency: 'TWD' }, 10, tables), /currency/i);
  assert.throws(() => computeWaccSchedule({ ...opts, revenueByRegion: [{ region: 'Region', weight: 0.5 }] },
    { ...base, currency: 'TWD' }, 10, tables), /weight/i);
});

test('uses no shield for operating losses and adjusts annual cost of debt as EBIT turns positive', () => {
  const result = computeWaccSchedule(config, { ...base, ebitAdj: -5 }, 7, tables,
    { projectedEbit: [-5, 50, 120, 150, 180, 180, 180] });
  assert.equal(result.syntheticRating, 'D');
  near(result.costOfDebtAfterTax, result.costOfDebtPretax);
  near(result.annualWacc[0], result.wacc1);
  const equityComponent = result.costOfEquity * result.equityWeight;
  near(result.annualWacc[1], equityComponent + result.debtWeight * result.costOfDebtPretax * 0.875);
  near(result.annualWacc[2], equityComponent + result.debtWeight * result.costOfDebtPretax * 0.75);
  near(result.annualWacc[5], (result.annualWacc[4] + result.waccTerminal) / 2);
});

test('re-solves PVOL at the final pre-tax rate and uses an analyst-defined scalar fade', () => {
  const snapshot = {
    currency: 'USD', revenue: 1000, operatingIncome: 100, bookDebtExLeases: 250,
    bookEquity: 500, cashTotal: 100, leaseSchedule: { annualCommitments: [15, 12, 10], thereafter: 15 },
  };
  const reclean = rate => cleanBaseYear(snapshot, [], {}, rate);
  const schedule = computeWaccSchedule(config, reclean(0.055), 12, tables, { recleanBase: reclean });
  near(schedule.pvol, reclean(schedule.costOfDebtPretax).pvol);
  near(schedule.marketValueDebtTotal, schedule.marketValueDebtBond + schedule.pvol);
  const scalar = computeWaccSchedule({ ...config, mode: 'scalar-override', wacc1: 0.12,
    waccTerminal: 0.08, fadeStartYear: 2, maturityYear: 4 }, base, 6, tables);
  near(scalar.waccTerminal, 0.08);
  [0.12, 0.12, 0.10, 0.08, 0.08, 0.08].forEach((discountRate, index) => near(scalar.annualWacc[index], discountRate));
});

test('handles discontinuous rating cutoffs without publishing mismatched lease values', () => {
  const reclean = rate => ({ ...base, pvol: 100, ebitAdj: 244.5 + rate * 100 });
  const schedule = computeWaccSchedule(config, reclean(0.055), 10, tables, { recleanBase: reclean });
  assert.ok(schedule.ratingOscillationWarning);
  near(schedule.costOfDebtPretax, 0.064);
  near(schedule.cleanBase.ebitAdj, reclean(schedule.costOfDebtPretax).ebitAdj);
});

test('withholds unverified capital weights without a market quote or explicit override', () => {
  const { equityMarketValue, ...unquoted } = config;
  assert.throws(() => computeWaccSchedule(unquoted, base, 10, tables), /equity|quote/i);
  const { interestExpense, ...noCoupon } = config;
  assert.throws(() => computeWaccSchedule(noCoupon, base, 10, tables), /interest|debt/i);
});
