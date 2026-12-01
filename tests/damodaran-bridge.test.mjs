import assert from 'node:assert/strict';
import test from 'node:test';
import { computeEquityBridge, equityAsCallOption, priceEmployeeOptions } from '../dist/damodaran-bridge.js';
import { marketValueOfDebt } from '../dist/damodaran-wacc.js';

function near(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`);
}

const grant = {
  optionCount: 10, strikePrice: 5, remainingYears: 4, volatility: 0.40, riskFreeRate: 0.04,
  primaryShares: 100, referencePrice: 8,
};

const base = { goingConcernEV: 1000, cashTotal: 150, dMarket: 300, primaryShares: 90, unvestedRSUs: 10,
  riskFreeRate: 0.04, referencePrice: 8 };

test('employee option pricing uses diluted spot and compound annual rates', () => {
  const priced = priceEmployeeOptions(grant);
  assert.equal(priced.anchorMode, 'market-price');
  near(priced.adjustedSpot, 850 / 110);
  near(priced.optionValue, 40.39041102146299, 0.00001);
  near(priced.optionValuePerShare, priced.optionValue / 10);
  const noVol = priceEmployeeOptions({ ...grant, volatility: 0, dividendYield: 0.02, earlyExerciseFactor: 0.5 });
  near(noVol.optionValuePerShare, priced.adjustedSpot / 1.02 ** 2 - 5 / 1.04 ** 2);
  const expired = priceEmployeeOptions({ ...grant, remainingYears: 0, dividendYield: 0.02 });
  near(expired.optionValuePerShare, priced.adjustedSpot - 5);
  const freeStrike = priceEmployeeOptions({ ...grant, strikePrice: 0, dividendYield: 0.02 });
  near(freeStrike.optionValuePerShare, 800 / 110 / 1.02 ** 4);
  assert.equal(priceEmployeeOptions({ optionCount: 0, primaryShares: 100 }).optionValue, 0);
});

test('the intrinsic anchor solves the after-option share price and reprices with equity', () => {
  const anchored = equity => priceEmployeeOptions({ ...grant, totalEquityValue: equity, anchorMode: 'intrinsic-fixed-point' });
  const priced = anchored(690);
  near(priced.anchorPrice, (690 - priced.optionValue) / 100);
  assert.ok(priced.anchorPrice < 6.9);
  assert.ok(anchored(800).optionValue > priced.optionValue);
  assert.equal(anchored(-10).anchorPrice, 0);
  assert.throws(() => priceEmployeeOptions({ ...grant, referencePrice: null, anchorMode: 'market-price' }), /share price/);
});

test('distress values blend with recovery, and signed shortfalls remain visible', () => {
  const result = computeEquityBridge({ ...base, pFail: 0.20, recoveryFraction: 0.5, investedCapital0: 400 });
  near(result.proceedsFail, 200);
  near(result.valueOpAssets, 840);
  near(result.totalEquity, 690);
  near(result.perShare, 6.9);
  const pctEV = computeEquityBridge({ ...base, pFail: 0.2, proceedsFailMode: 'percent-of-ev', recoveryFraction: 0.2 });
  near(pctEV.valueOpAssets, result.valueOpAssets);
  const fixed = computeEquityBridge({ ...base, pFail: 0.2, proceedsFail: 200, options: { count: 10, strike: 5, years: 4, vol: 0.4 } });
  near(fixed.perShare, 6.496095889785369, 1e-6);
  const distressed = computeEquityBridge({ ...base, goingConcernEV: 70, cashTotal: 20, dMarket: 120,
    debtFaceValue: 130, waccSchedule: { weightedDebtMaturityYears: 3 } });
  near(distressed.rawPerShare, -0.3);
  assert.equal(distressed.perShare, 0);
  assert.ok(distressed.equityAsCallOption.callPerShare > 0);
  assert.ok(distressed.equityAsCallOption.probabilityInTheMoney > 0 && distressed.equityAsCallOption.probabilityInTheMoney < 1);
  assert.deepEqual(equityAsCallOption({ firmValue: -50, debtFaceValue: 130, primaryShares: 100 }), {
    callEquityValue: 0, callPerShare: 0, probabilityInTheMoney: 0,
  });
});

test('sector price-to-book applies only to book amounts and preserves reported signed NCI', () => {
  const bridge = computeEquityBridge({ ...base, sectorPriceToBook: 2, scaleCrossHoldingsBySectorPB: true,
    scaleMinorityInterestsBySectorPB: true,
    snapshot: { crossHoldings: 33, crossHoldingsQuotedMarketValue: 75, crossHoldingsUnquotedBookValue: 20,
      noncontrollingInterest: -3, preferredEquity: 10, cappedCallAsset: { marketValue: 7 } },
  });
  near(bridge.crossHoldings, 115);
  near(bridge.minorityInterests, -6);
  near(bridge.totalEquity, 968);
  const overrides = computeEquityBridge({ ...base, sectorPriceToBook: 2,
    crossHoldings: { marketValue: 40, bookValue: 70, scaleBySectorPB: true },
    minorityInterests: { bookValue: 5, scaleBySectorPB: true }, otherClaims: [{ value: 2 }, { value: null }] });
  near(overrides.totalEquity, 878);
  assert.ok(overrides.warnings.includes('unvalued-other-claims'));
});

test('reported and modeled convertible claims supplement debt once', () => {
  const debt = { marketValueDebtTotal: 120, marketValueDebtBond: 115, costOfDebtPretax: 0.08, weightedDebtMaturityYears: 4 };
  const reported = { name: 'Reported note', carrying: 40, fairValue: 49, principal: 42, couponRate: 0.05 };
  const modeled = { name: 'Modeled note', conversionPrice: 5, conversionShares: 4.2, remainingYears: 4 };
  const result = computeEquityBridge({ ...base, waccSchedule: debt, convertibles: [reported, modeled], optionVolatility: 0.40 });
  const host = marketValueOfDebt({ bookDebtExLeases: 40, interestExpense: 2.1, weightedMaturityYears: 4,
    pretaxCostOfDebt: 0.08 }).marketValueDebtBond;
  const premium = priceEmployeeOptions({ ...grant, optionCount: 4.2 }).optionValue;
  near(result.pricedConvertibles[0].value, 49 - host);
  near(result.pricedConvertibles[1].value, premium);
  near(result.totalEquity, 1030 - (49 - host) - premium);
  assert.equal(result.shares, 100);
});

test('mandatory preferred stock replaces the carrying balance with conversion and unpaid dividends', () => {
  const preferred = {
    name: 'Preferred series', depositaryShares: 20, depositsPerPreferredShare: 20,
    liquidationValuePerDepositShare: 1, annualDividendPerDepositShare: 0.08,
    minCommonSharesPerPreferredShare: 2, maxCommonSharesPerPreferredShare: 4,
    initialPrice: 5, thresholdAppreciationPrice: 10, paymentFrequency: 4, conversionDate: '2027-05-15',
  };
  const priced = computeEquityBridge({ ...base, preferredEquity: 100, mandatoryPreferred: [preferred], asOf: '2026-12-01' });
  assert.equal(priced.shares, 100);
  const datedPayments = ['2027-02-15', '2027-05-15'];
  const expectedPV = datedPayments.reduce((total, date) => total + 0.4 / 1.04 ** ((Date.parse(date) - Date.parse('2026-12-01')) / (365.25 * 86400000)), 0);
  near(priced.pricedMandatoryPreferred[0].dividendPv, expectedPV);
  assert.ok(priced.preferredValue > expectedPV && priced.preferredValue < 30);
  near(priced.totalEquity, 850 - priced.preferredValue);
});

test('included RSUs, prefunded warrants, and ADRs preserve the ownership basis', () => {
  const { primaryShares, unvestedRSUs, ...inputs } = base;
  const priced = computeEquityBridge({ ...inputs, snapshot: { sharesOutstanding: 90, unvestedRSUs: 10,
    unvestedRSUsIncludedInShares: true, prefundedWarrantShares: 3, preferredAsConvertedShares: 2, adrRatio: 5 } });
  assert.equal(priced.shares, 95);
  near(priced.perOrdinaryShare, 850 / 95);
  near(priced.perAdr, 5 * 850 / 95);
  const noDebt = computeEquityBridge({ ...base, dMarket: null });
  assert.equal(noDebt.perShare, null);
  assert.ok(noDebt.warnings.includes('missing-market-debt'));
});
