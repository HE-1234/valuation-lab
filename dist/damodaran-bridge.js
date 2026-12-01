import { marketValueOfDebt } from './damodaran-wacc.js';

const isNumber = Number.isFinite;
const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

function range(value, label, min = 0, max = Infinity) {
  if (!isNumber(value) || value < min || value > max) throw new RangeError(`${label} is outside its supported range.`);
  return value;
}

// Abramowitz–Stegun normal CDF with an absolute error below 8e-8.
function normalCdf(z) {
  const x = Math.abs(z);
  const t = 1 / (1 + 0.2316419 * x);
  const polynomial = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = Math.exp(-x * x / 2) * polynomial / Math.sqrt(2 * Math.PI);
  return z >= 0 ? 1 - tail : tail;
}

function call(spot, strike, years, volatility, rate, dividend) {
  if (spot <= 0) return { price: 0, probability: 0 };
  const spotPv = spot * Math.exp(-dividend * years);
  if (strike === 0) return { price: spotPv, probability: 1 };
  const strikePv = strike * Math.exp(-rate * years);
  const sigmaRoot = volatility * Math.sqrt(years);
  if (sigmaRoot === 0) return { price: Math.max(0, spotPv - strikePv), probability: Number(spotPv > strikePv) };
  const d1 = (Math.log(spot / strike) + (rate - dividend + volatility * volatility / 2) * years) / sigmaRoot;
  const probability = normalCdf(d1 - sigmaRoot);
  return { price: Math.max(0, Math.min(spotPv, spotPv * normalCdf(d1) - strikePv * probability)), probability };
}

function rateLog(value, label) {
  if (!isNumber(value) || value <= -1) throw new RangeError(`${label} must be finite and greater than -100%.`);
  return Math.log1p(value);
}

function optionAtPrice(spot, shares, option) {
  const { count, strike, years, volatility, rate, dividend } = option;
  const adjustedSpot = (spot * shares + strike * count) / (shares + count);
  const optionValuePerShare = count === 0 ? 0 : call(adjustedSpot, strike, years, volatility, rate, dividend).price;
  return { adjustedSpot, optionValuePerShare, optionValue: count * optionValuePerShare };
}

function solveAnchor(equity, shares, claimAt) {
  const availableEquity = equity - claimAt(0);
  if (availableEquity <= 0) return 0;
  let low = 0;
  let high = availableEquity / shares;
  for (let iteration = 0; iteration < 90; iteration += 1) {
    const middle = low + (high - low) / 2;
    if (middle === low || middle === high) break;
    if (middle * shares + claimAt(middle) >= equity) high = middle;
    else low = middle;
  }
  return low + (high - low) / 2;
}

function optionAnchor(mode, referencePrice) {
  const selected = mode ?? (referencePrice > 0 ? 'market-price' : 'intrinsic-fixed-point');
  if (!['market-price', 'intrinsic-fixed-point'].includes(selected)) throw new RangeError('Unknown option valuation anchor.');
  if (selected === 'market-price' && !(isNumber(referencePrice) && referencePrice > 0)) {
    throw new RangeError('The market-price anchor requires a positive, same-basis share price.');
  }
  return selected;
}

export function priceEmployeeOptions({
  optionCount, strikePrice, remainingYears, volatility, riskFreeRate, dividendYield = 0,
  primaryShares, anchorMode, referencePrice, totalEquityValue, earlyExerciseFactor = 1,
} = {}) {
  const shares = range(primaryShares, 'Primary shares');
  if (shares === 0) throw new RangeError('Positive primary shares are required.');
  const count = range(optionCount ?? 0, 'Option count');
  const option = {
    count,
    strike: range(strikePrice ?? (count === 0 ? 0 : null), 'Option strike'),
    years: range(remainingYears ?? (count === 0 ? 0 : null), 'Remaining option life') * range(earlyExerciseFactor, 'Early-exercise factor', 0, 1),
    volatility: range(volatility ?? (count === 0 ? 0 : null), 'Option volatility'),
    rate: rateLog(riskFreeRate ?? 0, 'Risk-free rate'),
    dividend: rateLog(dividendYield, 'Dividend yield'),
  };
  const anchor = optionAnchor(anchorMode, referencePrice);
  const anchorPrice = anchor === 'market-price' ? referencePrice
    : count === 0 && totalEquityValue == null ? 0
      : solveAnchor(range(totalEquityValue, 'Total equity value', -Infinity), shares, price => optionAtPrice(price, shares, option).optionValue);
  return { ...optionAtPrice(anchorPrice, shares, option), anchorPrice, anchorMode: anchor };
}

export function equityAsCallOption({
  firmValue, debtFaceValue, weightedDebtMaturityYears = 4, riskFreeRate = 0, assetVolatility = 0.40, primaryShares,
} = {}) {
  const spot = Math.max(0, range(firmValue, 'Firm value', -Infinity));
  const strike = range(debtFaceValue, 'Debt face value');
  const years = range(weightedDebtMaturityYears, 'Weighted debt maturity');
  const volatility = range(assetVolatility, 'Asset volatility');
  const { price, probability } = call(spot, strike, years, volatility, rateLog(riskFreeRate, 'Risk-free rate'), 0);
  return { callEquityValue: price, callPerShare: primaryShares > 0 ? price / primaryShares : null, probabilityInTheMoney: probability };
}

function distressProceeds(config, investedCapital0, goingConcernEV, pFail) {
  const mode = config.proceedsFailMode ?? (config.proceedsFail != null ? 'fixed-amount' : 'percent-of-ic0');
  if (mode === 'fixed-amount') return range(config.proceedsFail, 'Fixed distress proceeds');
  const fraction = range(config.recoveryFraction ?? 0.5, 'Distress recovery fraction', 0, 1);
  if (mode === 'percent-of-ev') return Math.max(0, goingConcernEV) * fraction;
  if (mode !== 'percent-of-ic0') throw new RangeError('Unknown distress proceeds mode.');
  if (isNumber(investedCapital0)) return Math.max(0, investedCapital0) * fraction;
  return pFail === 0 ? 0 : null;
}

function cashClaim(input, book, scale, ratio, label) {
  if (isNumber(input)) return range(input, label, -Infinity);
  if (isNumber(input?.marketValue)) return range(input.marketValue, label, -Infinity);
  const value = input?.bookValue ?? book;
  if (!isNumber(value)) return null;
  if (!(input?.scaleBySectorPB ?? scale)) return value;
  if (!isNumber(ratio) || ratio <= 0) throw new RangeError('A positive sector price-to-book ratio is required for market-value scaling.');
  return value * ratio;
}

function termYears(maturity, asOf) {
  const difference = Date.parse(maturity) - Date.parse(asOf);
  return isNumber(difference) ? Math.max(0, difference / YEAR_MS) : null;
}

function contractualDividendPv(series, asOf, discountRate) {
  const asOfTime = Date.parse(asOf);
  const maturityTime = Date.parse(series.conversionDate);
  const { paymentFrequency: frequency } = series;
  const annualDividend = series.annualDividendPerDepositShare
    ?? (series.liquidationValuePerDepositShare * series.annualDividendRate);
  if (!isNumber(asOfTime) || !isNumber(maturityTime) || ![1, 2, 3, 4, 6, 12].includes(frequency)
    || !isNumber(annualDividend) || !isNumber(series.depositaryShares)) return null;
  const maturity = new Date(maturityTime);
  let presentValue = 0;
  for (let payment = 0; payment <= 1200; payment += 1) {
    const month = new Date(Date.UTC(maturity.getUTCFullYear(), maturity.getUTCMonth() - payment * 12 / frequency, 1));
    const lastDay = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
    month.setUTCDate(Math.min(lastDay, maturity.getUTCDate()));
    const years = (month - asOfTime) / YEAR_MS;
    if (years <= 0) break;
    presentValue += annualDividend * series.depositaryShares / frequency / (1 + discountRate) ** years;
  }
  return presentValue;
}

function preferredClaims(seriesList, asOf, priceInputs, discountRate) {
  return seriesList.map(series => {
    const years = termYears(series.conversionDate, asOf);
    const dividendPv = contractualDividendPv(series, asOf, discountRate);
    const preferredShares = series.preferredShares ?? series.depositaryShares / series.depositsPerPreferredShare;
    const minimum = series.minCommonSharesPerPreferredShare * preferredShares;
    const maximum = series.maxCommonSharesPerPreferredShare * preferredShares;
    const liquidation = series.depositaryShares * series.liquidationValuePerDepositShare;
    const lowerStrike = series.initialPrice ?? liquidation / maximum;
    const upperStrike = series.thresholdAppreciationPrice ?? liquidation / minimum;
    if (dividendPv === null || years === null || ![minimum, maximum, lowerStrike, upperStrike].every(value => isNumber(value) && value > 0)
      || maximum < minimum || upperStrike < lowerStrike) return null;
    const { volatility, rate, dividend, shares } = priceInputs;
    const at = spot => {
      // Future stock delivers a variable share count. Price the collar as a share
      // forward and calls, using a share-count adjustment for the potential issuance.
      const adjustedSpot = spot * shares / (shares + maximum);
      const sharePv = adjustedSpot * Math.exp(-dividend * years);
      const lowerCall = call(adjustedSpot, lowerStrike, years, volatility, rate, dividend).price;
      const upperCall = call(adjustedSpot, upperStrike, years, volatility, rate, dividend).price;
      return Math.max(0, maximum * (sharePv - lowerCall) + minimum * upperCall) + dividendPv;
    };
    return { name: series.name, at, dividendPv, method: 'mandatory-conversion-and-dividend-pv' };
  });
}

function convertibleClaims(seriesList, asOf, priceInputs, wacc, useReported) {
  return seriesList.map(series => {
    if (useReported && [series.fairValue, series.carrying, series.principal, series.couponRate,
      wacc.costOfDebtPretax, wacc.weightedDebtMaturityYears, wacc.marketValueDebtBond].every(isNumber)) {
      // Value this host at the same synthetic rate and maturity as aggregate debt.
      const hostValue = marketValueOfDebt({ bookDebtExLeases: series.carrying,
        interestExpense: series.principal * series.couponRate, weightedMaturityYears: wacc.weightedDebtMaturityYears,
        pretaxCostOfDebt: wacc.costOfDebtPretax }).marketValueDebtBond;
      return { name: series.name, at: () => series.fairValue - hostValue, hostValue, method: 'reported-fair-value-minus-host' };
    }
    const years = series.remainingYears ?? termYears(series.maturity, asOf);
    const strike = series.conversionPrice;
    const count = series.conversionShares ?? series.principal / strike;
    if (![strike, count, years].every(value => isNumber(value) && value >= 0) || strike === 0) return null;
    const { shares, ...option } = priceInputs;
    return { name: series.name, at: spot => optionAtPrice(spot, shares, { ...option, strike, count, years }).optionValue,
      method: 'embedded-diluted-call' };
  });
}

function employeeClaims(record, config, priceInputs, currency, referenceTables) {
  if (record == null) return [];
  const tranches = record.tranches ?? [record];
  const fxToUsd = referenceTables.macro?.fxToUsd ?? {};
  return tranches.flatMap(tranche => {
    const count = tranche.count ?? tranche.optionCount;
    if (count === 0) return [];
    const quotedStrike = tranche.strike ?? tranche.strikePrice ?? tranche.weightedExercisePrice;
    const conversion = tranche.currency && tranche.currency !== currency
      ? fxToUsd[tranche.currency] / fxToUsd[currency] : 1;
    const strike = quotedStrike == null ? null : quotedStrike * conversion;
    const years = tranche.years ?? tranche.remainingYears ?? tranche.weightedRemainingYears ?? config.optionDefaultYears;
    const volatility = tranche.volatility ?? tranche.vol ?? config.optionVolatility ?? priceInputs.volatility;
    if (![count, strike, years, volatility].every(value => isNumber(value) && value >= 0)) return [null];
    const factor = range(tranche.earlyExerciseFactor ?? config.earlyExerciseFactor ?? 1, 'Early-exercise factor', 0, 1);
    return [{ ...priceInputs, count, strike, years: years * factor, volatility }];
  });
}

function sumClaims(claims, spot) {
  return claims.reduce((sum, claim) => sum + claim.at(spot), 0);
}

export function computeEquityBridge(inputs = {}) {
  const { forecast = {}, cleanBase = {}, waccSchedule = {}, snapshot = {}, referenceTables = {} } = inputs;
  const config = { ...inputs, ...(inputs.config ?? {}), ...(inputs.bridgeConfig ?? {}) };
  const referenceQuote = inputs.referenceQuote ?? snapshot.referenceQuote;
  const quotePrice = referenceQuote?.price;
  const referencePrice = config.referencePrice ?? (referenceQuote?.currency === (snapshot.currency ?? waccSchedule.currency) ? quotePrice : null);
  const asOf = config.asOf ?? referenceQuote?.date ?? snapshot.periodEnd;
  const riskFreeRate = waccSchedule.riskFreeRate ?? config.riskFreeRate ?? 0;
  const goingConcernEV = range(forecast.goingConcernEV ?? config.goingConcernEV, 'Going-concern value', -Infinity);
  const pFail = range(config.pFail ?? 0, 'Probability of failure', 0, 1);
  const proceedsFail = distressProceeds(config, cleanBase.investedCapital0 ?? config.investedCapital0, goingConcernEV, pFail);
  const valueOpAssets = proceedsFail === null ? null : goingConcernEV * (1 - pFail) + proceedsFail * pFail;
  const cashTotal = config.cashTotal ?? cleanBase.cashTotal ?? null;
  const marketDebt = waccSchedule.marketValueDebtTotal ?? config.dMarket ?? config.marketDebt ?? null;
  const sector = config.sector ?? snapshot.damodaranMeta?.sector;
  const sectorPB = config.sectorPriceToBook ?? referenceTables.industries?.[sector]?.sectorPriceToBook;
  const quotedHoldings = snapshot.crossHoldingsQuotedMarketValue;
  const unquotedHoldings = snapshot.crossHoldingsUnquotedBookValue;
  const hasSeparatedHoldings = isNumber(quotedHoldings) && isNumber(unquotedHoldings);
  const crossHoldings = config.crossHoldings == null && hasSeparatedHoldings
    ? quotedHoldings + cashClaim(null, unquotedHoldings, config.scaleCrossHoldingsBySectorPB, sectorPB, 'Unquoted cross-holdings')
    : cashClaim(config.crossHoldings, snapshot.crossHoldings ?? cleanBase.crossHoldings, config.scaleCrossHoldingsBySectorPB, sectorPB, 'Cross-holdings');
  const minorityInterests = cashClaim(config.minorityInterests, snapshot.noncontrollingInterest, config.scaleMinorityInterestsBySectorPB,
    sectorPB, 'Minority interests');
  const cappedCallAsset = config.cappedCallAsset ?? snapshot.cappedCallAsset?.marketValue ?? 0;
  const otherNonOpAssets = (config.otherNonOpAssets ?? 0) + cappedCallAsset;
  const otherClaimRecords = config.otherClaims ?? snapshot.otherClaims ?? [];
  const otherClaims = Array.isArray(otherClaimRecords)
    ? otherClaimRecords.reduce((sum, claim) => sum + (isNumber(claim.value) ? claim.value : 0), 0)
    : range(otherClaimRecords, 'Other claims', -Infinity);

  const basicShares = config.primaryShares ?? config.sharesOutstanding ?? snapshot.sharesOutstanding ?? null;
  const rsus = config.unvestedRSUs ?? snapshot.unvestedRSUs ?? null;
  const includedRsus = config.unvestedRSUsIncludedInShares ?? snapshot.unvestedRSUsIncludedInShares;
  const unvestedRSUs = includedRsus ? 0 : rsus;
  const prefundedWarrantShares = config.prefundedWarrantShares ?? snapshot.prefundedWarrantShares ?? 0;
  const preferredShares = config.preferredAsConvertedShares ?? snapshot.preferredAsConvertedShares ?? 0;
  const shares = basicShares > 0 ? basicShares + (unvestedRSUs ?? 0) + prefundedWarrantShares + preferredShares : null;
  const priceInputs = { shares, volatility: range(config.optionVolatility ?? 0.35, 'Option volatility'),
    rate: rateLog(riskFreeRate, 'Risk-free rate'), dividend: rateLog(config.dividendYield ?? 0, 'Dividend yield') };
  const warnings = [];
  if (valueOpAssets === null) warnings.push('missing-distress-recovery-capital');
  if (!isNumber(cashTotal)) warnings.push('missing-cash');
  if (!isNumber(marketDebt)) warnings.push('missing-market-debt');
  if (!shares) warnings.push('missing-primary-shares');
  if (rsus === null && !includedRsus && Object.hasOwn(snapshot, 'unvestedRSUs')) warnings.push('missing-unvested-rsus');
  if (otherClaimRecords.some?.(claim => !isNumber(claim.value))) warnings.push('unvalued-other-claims');

  const mandatory = config.mandatoryPreferred ?? snapshot.mandatoryPreferred ?? [];
  const preferredDiscountRate = config.preferredDiscountRate ?? riskFreeRate;
  rateLog(preferredDiscountRate, 'Preferred dividend discount rate');
  const preferredSeries = shares ? preferredClaims(mandatory, asOf, priceInputs, preferredDiscountRate) : [];
  const priceMandatory = preferredSeries.length > 0 && preferredSeries.every(Boolean);
  if (mandatory.length && !priceMandatory) warnings.push('unvalued-mandatory-preferred');
  const preferredBook = config.preferredEquity ?? snapshot.preferredBridgeValue ?? snapshot.preferredEquity ?? 0;
  const fixedPreferred = priceMandatory ? 0 : preferredBook;
  const convertibles = config.convertibles ?? snapshot.convertibles ?? [];
  const convertibleSeries = shares ? convertibleClaims(convertibles, asOf, priceInputs, waccSchedule,
    config.convertibleValuationMode !== 'option-model') : [];
  if (convertibleSeries.filter(Boolean).length < convertibles.length) warnings.push('unvalued-convertible-claims');

  const filingOptions = snapshot.options;
  const record = config.options == null ? filingOptions : { ...filingOptions, ...config.options };
  const optionEntries = employeeClaims(record, config, priceInputs, snapshot.currency ?? waccSchedule.currency, referenceTables);
  if (optionEntries.includes(null)) warnings.push('unvalued-employee-options');
  const employeeOptions = optionEntries.filter(Boolean);
  const pool = [valueOpAssets, cashTotal, marketDebt].every(isNumber)
    ? valueOpAssets + cashTotal + (crossHoldings ?? 0) - marketDebt - (minorityInterests ?? 0)
      - fixedPreferred + otherNonOpAssets - otherClaims : null;
  const securities = [...(priceMandatory ? preferredSeries : []), ...convertibleSeries.filter(Boolean)];
  const employeeValueAt = spot => employeeOptions.reduce((sum, option) => sum + optionAtPrice(spot, shares, option).optionValue, 0);
  const anchorMode = optionAnchor(config.optionAnchor ?? config.optionAnchorMode ?? record?.anchorMode, referencePrice);
  const anchorPrice = anchorMode === 'market-price' ? referencePrice : isNumber(pool) && shares
    ? solveAnchor(pool, shares, spot => sumClaims(securities, spot) + employeeValueAt(spot)) : null;
  const price = anchorPrice ?? 0;
  const preferredValue = fixedPreferred + (priceMandatory ? sumClaims(preferredSeries, price) : 0);
  const pricedConvertibles = convertibleSeries.filter(Boolean).map(({ at, ...claim }) => ({ ...claim, value: at(price) }));
  const pricedMandatoryPreferred = priceMandatory ? preferredSeries.map(({ at, ...claim }) => ({ ...claim, value: at(price) })) : [];
  const convertibleValue = pricedConvertibles.reduce((sum, claim) => sum + claim.value, 0);
  const totalEquity = pool === null ? null : pool - (preferredValue - fixedPreferred) - convertibleValue;
  const optionValuations = shares && anchorPrice !== null ? employeeOptions.map(option => optionAtPrice(anchorPrice, shares, option)) : [];
  const optionValue = optionValuations.reduce((sum, valuation) => sum + valuation.optionValue, 0);
  const commonEquity = totalEquity === null ? null : totalEquity - optionValue;
  const rawPerShare = commonEquity !== null && shares ? commonEquity / shares : null;
  const perOrdinaryShare = rawPerShare === null ? null : Math.max(0, rawPerShare);
  const adrRatio = range(config.adrRatio ?? snapshot.adrRatio ?? 1, 'ADR ratio', Number.MIN_VALUE);
  const perAdr = adrRatio !== 1 && perOrdinaryShare !== null ? perOrdinaryShare * adrRatio : null;
  const faceValue = config.debtFaceValue ?? cleanBase.bookDebtExLeases;
  const debtFaceValue = isNumber(faceValue) ? faceValue + (waccSchedule.pvol ?? cleanBase.pvol ?? 0) : null;
  const callCheck = (totalEquity < 0 || commonEquity < 0) && isNumber(debtFaceValue)
    ? equityAsCallOption({ firmValue: valueOpAssets + cashTotal, debtFaceValue,
      weightedDebtMaturityYears: waccSchedule.weightedDebtMaturityYears, riskFreeRate, assetVolatility: config.assetVolatility, primaryShares: shares }) : null;
  const auditLines = Object.entries({ goingConcernEV, proceedsFail, valueOpAssets, cashTotal, crossHoldings, marketDebt,
    minorityInterests, preferredValue, otherNonOpAssets, otherClaims, convertibleValue, totalEquity, optionValue, commonEquity,
    basicShares, unvestedRSUs, prefundedWarrantShares, preferredShares, shares }).map(([id, value]) => ({ id, value }));
  return {
    goingConcernEV, pFail, proceedsFail, valueOpAssets, cashTotal, marketDebt, crossHoldings, minorityInterests, preferredValue,
    otherNonOpAssets, otherClaims, convertibleValue, pricedConvertibles, pricedMandatoryPreferred, totalEquity, totalEquityValue: totalEquity,
    commonEquity, valueOfCommonEquity: commonEquity, optionValue, optionValuations, anchorMode, anchorPrice, basicShares,
    primaryShares: shares, shares, rawPerShare, perShare: config.shareMode === 'adr' ? perAdr ?? perOrdinaryShare : perOrdinaryShare,
    intrinsicValuePerShare: perOrdinaryShare, perOrdinaryShare, perAdr, equityAsCallOption: callCheck, auditLines, warnings,
  };
}
