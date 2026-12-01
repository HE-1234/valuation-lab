import assert from 'node:assert/strict';
import test from 'node:test';
import {
  capitalizeOperatingLeases,
  capitalizeRnD,
  cleanBaseYear,
  standardizeTTM,
} from '../dist/damodaran-cleanup.js';

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);
}

test('TTM reconstructs flows and propagates undisclosed components', () => {
  assert.equal(standardizeTTM({ value: 400 }, 180, 240), 460);
  assert.equal(standardizeTTM(40, 0, -8), 32);
  assert.equal(standardizeTTM(90, { value: null }, 65), null);
  assert.equal(standardizeTTM(90, Infinity, 65), null);
});

test('schedule mode discounts explicit lease payments and defers the remaining annuity', () => {
  const input = {
    leaseSchedule: { annualCommitments: [20, 10], thereafter: 20, reportedLeaseExpense0: 20, assetLifeYears: 5 },
    operatingLeaseLiabilities: 99,
    bookDebtExLeases: 100,
  };
  const result = capitalizeOperatingLeases({ ...input, pretaxCostOfDebt: 0.05 });
  const expected = [20, 10, 10, 10].reduce((sum, payment, i) => sum + payment / 1.05 ** (i + 1), 0);
  assert.equal(result.method, 'payment-schedule');
  near(result.pvol, expected);
  near(result.leaseEbitDelta, 20 - expected / 5);
  near(result.bookDebtAdj, 100 + expected);
  assert.equal(capitalizeOperatingLeases(input).pvol, 50);
  assert.deepEqual(capitalizeOperatingLeases({ ...input, enabled: false }), {
    enabled: false, method: 'disabled', pvol: 0, leaseEbitDelta: 0, bookDebtAdj: 100,
  });
  assert.equal(capitalizeOperatingLeases({ enabled: true }).pvol, null);
});

test('balance sheet excludes operating leases from book debt and keeps finance leases', () => {
  const snapshot = {
    revenue: 100, operatingIncome: 20, bookEquity: 70, cashTotal: 20,
    facts: { longTermDebtTotal: 10, commercialPaper: 5, financeLeaseLiabilityTotal: 2, operatingLeaseLiabilityTotal: 4 },
  };
  const result = cleanBaseYear(snapshot, [], {}, 0.05);
  assert.equal(result.bookDebtExLeases, 17);
  assert.equal(result.bookDebtAdj, 21);
  assert.equal(result.pvol, 4);
  near(result.leaseEbitDelta, 0.2);
  assert.equal(cleanBaseYear({ ...snapshot, debt: 17 }).bookDebtExLeases, 17);
  assert.equal(cleanBaseYear({ ...snapshot, debtIncludingOperatingLeases: 21 }).bookDebtExLeases, 17);
});

test('R&D uses straight-line amortization and preserves reported zeroes and missing years', () => {
  const result = capitalizeRnD({ enabled: true, amortizableLife: 4, rdCurrent: 100, rdHistory: [80, null, 0, 20] });
  assert.equal(result.researchAsset, 160);
  assert.equal(result.rdAmortization0, 25);
  assert.equal(result.rdEbitDelta, 75);
  assert.equal(result.missingYearsCount, 1);
  assert.equal(capitalizeRnD({ enabled: true, rdCurrent: null }).applied, false);
  assert.equal(capitalizeRnD({ enabled: true, amortizableLife: 10, rdCurrent: 0 }).missingYearsCount, 10);
  assert.throws(() => capitalizeRnD({ amortizableLife: 1 }), /amortizable life/);
  assert.throws(() => capitalizeRnD({ amortizableLife: 2.5 }), /amortizable life/);
});

test('clean-up ledger uses TTM flows and same-date balance sheet without double-counted cash or SBC', () => {
  const result = cleanBaseYear({
    currency: 'USD', periodEnd: '2025-12-31',
    ttmComponents: {
      annualRevenue: 900, priorYtdRevenue: 400, ytdRevenue: 500,
      annualOperatingIncome: 110, priorYtdOperatingIncome: 50, ytdOperatingIncome: 60,
      annualResearchAndDevelopment: 90, priorYtdResearchAndDevelopment: 50, ytdResearchAndDevelopment: 60,
    },
    facts: {
      cash: 125, cashAndEquivalents: 100, shortTermInvestments: 25, marketableSecuritiesNoncurrent: 25,
      longTermInvestments: 280, nonmarketableEquityInvestments: 255, operatingLeaseLiabilityTotal: 50,
      bookEquity: 400, debt: 100, stockBasedCompensation: 65, capitalExpenditure: 120, depreciationAmortization: 50,
      pretaxIncome: 100, incomeTaxExpense: 25,
    },
    damodaranMeta: { suggestedRdLifeYears: 4 },
  }, [80, 60, 40, 20].map((value, index) => ({
    periodEnd: `${2024 - index}-12-31`, facts: { researchAndDevelopment: { value } },
  })), {}, 0.06);
  assert.equal(result.revenue0, 1000);
  assert.equal(result.ebitReported, 120);
  assert.equal(result.ebitAdj, 173);
  assert.equal(result.investedCapital0, 600);
  assert.equal(result.bookDebtAdj, 150);
  assert.equal(result.bookEquityAdj, 600);
  assert.equal(result.researchAsset, 200);
  assert.equal(result.cashTotal, 150);
  assert.equal(result.crossHoldings, 255);
  assert.equal(result.effectiveTaxRate0, 0.25);
  assert.equal(result.sbcKeptInEbit, 65);
  assert.equal(result.adjustedNetCapex0, 120);
  assert.equal(result.ebitAdj - result.adjustedNetCapex0 - result.leaseEbitDelta, result.ebitReported - result.netCapex0);
  near(result.baseROIC, 173 * 0.75 / 600);
});

test('annual R&D history excludes same-date, future and incompatible periods and preserves gaps', () => {
  const row = (periodEnd, value, currency = 'USD') => ({ periodEnd, currency, facts: { researchAndDevelopment: { value } } });
  const result = cleanBaseYear({ revenue0: 1000, ebitReported: 120, rdCurrent: 100, periodEnd: '2025-06-29', currency: 'USD' }, [
    row('2026-06-28', 200), row('2023-06-25', 50), row('2025-06-29', 100),
    row('2022-06-26', 30, 'EUR'), row('2024-06-30', 80), row('2021-06-27', 20),
  ], { capitalizeRnD: true, amortizableLife: 4 });
  assert.deepEqual(result.research.rdHistory, [80, 50, null, 20]);
  assert.equal(result.investedCapital0, null);
  assert.equal(result.baseROIC, null);
});

test('negative equity stays signed and effective tax is bounded', () => {
  const snapshot = { revenue: 100, EBIT: 20, cash: 50, debt: 5, bookEquity: -10, pretaxIncome: 10, incomeTaxExpense: 8 };
  const result = cleanBaseYear(snapshot, [], { analystEquityAdjustments: 5, analystNormalizationDelta: 3 });
  assert.equal(result.investedCapital0, -50);
  assert.equal(result.ic0Valid, false);
  assert.equal(result.baseROIC, null);
  assert.equal(result.baseSalesToCapital, null);
  assert.equal(result.effectiveTaxRate0, 0.60);
  assert.equal(result.ebitAdj, 23);
  assert.equal(cleanBaseYear({ ...snapshot, pretaxIncome: -1 }).effectiveTaxRate0, 0);
  assert.equal(cleanBaseYear({ ...snapshot, incomeTaxExpense: -1 }).effectiveTaxRate0, 0);
});

test('unavailable debt and cash components remain identifiable in the ledger', () => {
  const snapshot = {
    revenue: 100, EBIT: 20, bookEquity: 40, cashAndEquivalents: 25,
    shortTermInvestments: null, marketableSecuritiesNoncurrent: null, bookDebtExLeases: null,
    facts: { longTermDebtCurrent: 5, longTermInvestments: 30 },
  };
  const result = cleanBaseYear(snapshot);
  assert.equal(result.bookDebtExLeases, null);
  assert.equal(result.cashTotal, null);
  assert.equal(result.investedCapital0, null);
  assert.equal(cleanBaseYear({ ...snapshot, cash: 40 }).cashTotal, 40);
  assert.deepEqual(result.auditLines.find(line => line.id === 'marketableSecuritiesNoncurrent'), {
    id: 'marketableSecuritiesNoncurrent', value: null, status: 'unavailable',
  });
});
