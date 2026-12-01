const WEIGHT_TOLERANCE = 1e-4;
const RATE_TOLERANCE = 1e-9;
const REGION_ALIASES = {
  'Europe, the Middle East and Africa': 'EMEA',
  Others: 'Rest of World',
};

function bounded(value, label, min, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${label} must be a finite value from ${min} to ${max}.`);
  }
  return value;
}

function discountRate(value, label) {
  if (!Number.isFinite(value) || value <= -1) {
    throw new RangeError(`${label} must be finite and greater than −100%.`);
  }
  return value;
}

function validatedWeights(rows, label, normalize = false) {
  if (!Array.isArray(rows) || !rows.length) throw new RangeError(`${label} require at least one weight.`);
  const sum = rows.reduce((total, row) => total + bounded(row.weight, `${label} weight`, 0, normalize ? Infinity : 1), 0);
  if (!(sum > 0) || (!normalize && Math.abs(sum - 1) > WEIGHT_TOLERANCE)) {
    throw new RangeError(`${label} weights must sum to 1.0.`);
  }
  return normalize ? rows.map(row => ({ ...row, weight: row.weight / sum })) : rows;
}

export function computeBottomUpBeta({ segments, referenceTables, marketDebt, marketEquity, marginalTaxRate, normalizeWeights = false }) {
  bounded(marketDebt, 'Market debt', 0);
  if (!(marketEquity > 0) || !Number.isFinite(marketEquity)) throw new RangeError('Positive market equity is required to relever the bottom-up beta.');
  bounded(marginalTaxRate, 'Marginal tax rate', 0, 1);
  const weightedSegments = validatedWeights(segments, 'Business segment', normalizeWeights).map(({ sector, weight }) => {
    const industry = referenceTables?.industries?.[sector];
    if (!industry) throw new RangeError(`No peer reference for sector ${sector}.`);
    const { regressionBeta, debtToEquity, taxRate, cashToFirmValue, targetDebtWeight } = industry;
    bounded(regressionBeta, 'Peer regression beta', -Infinity);
    bounded(debtToEquity, 'Peer debt-to-equity ratio', 0);
    bounded(taxRate, 'Peer tax rate', 0, 1);
    if (!Number.isFinite(cashToFirmValue) || cashToFirmValue < 0 || cashToFirmValue >= 1) {
      throw new RangeError('Peer cash-to-firm-value ratio must be at least 0 and below 1.');
    }
    const unleveredBeta = regressionBeta / (1 + (1 - taxRate) * debtToEquity);
    const purePlayBeta = unleveredBeta / (1 - cashToFirmValue);
    return { sector, weight, unleveredBeta, purePlayBeta, targetDebtWeight: targetDebtWeight ?? null };
  });
  const betaPureFirm = weightedSegments.reduce((sum, segment) => sum + segment.weight * segment.purePlayBeta, 0);
  const betaLevered = betaPureFirm * (1 + (1 - marginalTaxRate) * marketDebt / marketEquity);
  return { betaPureFirm, betaLevered, segments: weightedSegments };
}

export function lookupSyntheticRating({ ebit, interestExpense, marketCapUsd, marketCapTier, actualRating, referenceTables }) {
  bounded(ebit, 'Adjusted EBIT', -Infinity);
  if (interestExpense !== null && interestExpense !== undefined) bounded(interestExpense, 'Interest expense', 0);
  if (marketCapUsd !== null && marketCapUsd !== undefined) bounded(marketCapUsd, 'USD market capitalization', 0);
  const tier = Number.isFinite(marketCapUsd) ? (marketCapUsd > 5000 ? 'large' : 'small') : marketCapTier ?? null;
  if (tier !== null && tier !== 'large' && tier !== 'small') throw new RangeError('Market-cap tier must be large or small.');
  const icr = interestExpense == null ? null : interestExpense === 0 ? (ebit > 0 ? Infinity : -Infinity) : ebit / interestExpense;
  const ladder = referenceTables?.syntheticRatings;
  if (!Array.isArray(ladder) || !ladder.length) throw new RangeError('Synthetic rating tiers are unavailable.');
  let entry;
  if (actualRating) {
    const symbol = actualRating.trim().toUpperCase();
    entry = ladder.find(row => row.rating === symbol);
    if (!entry) throw new RangeError(`Credit rating ${actualRating} is missing from the rating table.`);
  } else {
    if (icr === null) throw new RangeError('Interest expense or an actual credit rating is required.');
    if (!tier) throw new RangeError('USD market capitalization or a market-cap tier is required for a synthetic rating.');
    const suffix = tier === 'large' ? 'Large' : 'Small';
    entry = ladder.find(row => {
      const minimum = row[`minIcr${suffix}`] ?? -Infinity;
      const maximum = row[`maxIcr${suffix}`] ?? Infinity;
      // AAA's lower boundary is open. For shared remaining endpoints the higher tier wins.
      return (row.rating === 'AAA' ? icr > minimum : icr >= minimum) && icr <= maximum;
    });
    if (!entry) throw new RangeError('No synthetic rating matches the interest coverage ratio.');
  }
  return {
    syntheticRating: entry.rating,
    ratingSource: actualRating ? 'actual-rating' : 'synthetic-rating',
    icr,
    marketCapTier: tier,
    companyDefaultSpread: bounded(entry.defaultSpread, 'Default spread', 0),
    defaultFailProb: entry.defaultFailProb ?? null,
  };
}

export function marketValueOfDebt({ bookDebtExLeases, interestExpense, weightedMaturityYears = 4, pretaxCostOfDebt, pvol = 0 }) {
  bounded(bookDebtExLeases, 'Book debt excluding operating leases', 0);
  bounded(pvol, 'Present value of operating leases', 0);
  bounded(pretaxCostOfDebt, 'Pre-tax cost of debt', 0);
  bounded(weightedMaturityYears, 'Weighted debt maturity', 0);
  if (bookDebtExLeases === 0) return { marketValueDebtBond: 0, marketValueDebtTotal: pvol };
  bounded(interestExpense, 'Interest expense', 0);
  const logDiscount = -weightedMaturityYears * Math.log1p(pretaxCostOfDebt);
  const annuity = pretaxCostOfDebt === 0 ? weightedMaturityYears : -Math.expm1(logDiscount) / pretaxCostOfDebt;
  const marketValueDebtBond = interestExpense * annuity + bookDebtExLeases * Math.exp(logDiscount);
  return { marketValueDebtBond, marketValueDebtTotal: marketValueDebtBond + pvol };
}

function currencyRiskFreeRate(config, currency, macro) {
  if (config.riskFreeCurrency !== undefined && config.riskFreeCurrency !== currency) {
    throw new RangeError('Risk-free rate currency must match the reporting currency.');
  }
  if (config.riskFreeRate != null) return bounded(config.riskFreeRate, 'Risk-free rate', 0, 0.5);
  const reference = macro.currencyRiskFree?.[currency];
  const yield10Y = reference?.yield10Y ?? (currency === 'USD' ? macro.usTreasury10Y : null);
  bounded(yield10Y, 'Currency-matched ten-year government yield', 0, 0.5);
  const stripSovereignSpread = reference?.isAAA === false && reference.useUnadjustedTreasury !== true;
  const stripped = stripSovereignSpread ? bounded(reference.sovereignDefaultSpread, 'Sovereign default spread', 0) : 0;
  return Math.max(0, yield10Y - stripped);
}

function geographyRisk(config, referenceTables, erpMature) {
  if (config.revenueByRegion == null || config.revenueByRegion.length === 0) {
    return { erpFirm: erpMature, countryDefaultSpread: 0, regions: [] };
  }
  const regions = validatedWeights(config.revenueByRegion, 'Geographic revenue', config.normalizeRegionWeights)
    .map(({ region, weight }) => {
      const referenceRegion = REGION_ALIASES[region] ?? region;
      const reference = referenceTables.countryRiskPremiums?.[referenceRegion];
      if (!reference) throw new RangeError(`No country risk reference for ${region}.`);
      const countryRiskPremium = bounded(reference.crp, 'Country risk premium', 0);
      const defaultSpread = config.includeCountryDebtSpread ? bounded(reference.defaultSpread, 'Country default spread', 0) : 0;
      return { region, referenceRegion, weight, countryRiskPremium, defaultSpread };
    });
  const erpFirm = regions.reduce((sum, region) => sum + region.weight * (erpMature + region.countryRiskPremium), 0);
  const countryDefaultSpread = regions.reduce((sum, region) => sum + region.weight * region.defaultSpread, 0);
  return { erpFirm, countryDefaultSpread, regions };
}

function taxShieldCoverage(ebit, interestExpense) {
  if (ebit <= 0) return 0;
  return interestExpense === 0 ? 1 : Math.min(1, ebit / interestExpense);
}

function resolveCostOfDebt(cleanBase, reclean, quote, riskFreeRate) {
  let rate = riskFreeRate + 0.015;
  let priorRate = null;
  const candidates = [];
  for (let iteration = 1; iteration <= 12; iteration += 1) {
    const base = reclean ? reclean(rate) : cleanBase;
    const candidate = quote(base);
    if (candidate.costOfDebtPretax === null || !reclean || Math.abs(candidate.costOfDebtPretax - rate) < RATE_TOLERANCE) {
      return { ...candidate, cleanBase: base, ratingOscillationWarning: false };
    }
    candidates.push(candidate);
    if (iteration >= 6 && Math.abs(candidate.costOfDebtPretax - priorRate) < RATE_TOLERANCE) break;
    priorRate = rate;
    rate = candidate.costOfDebtPretax;
  }
  // A discrete rating can skip back and forth around a coverage boundary. Clamp
  // to the higher recent borrowing rate and value leases at that same rate.
  const conservative = candidates.slice(-6).reduce((best, current) => best.costOfDebtPretax >= current.costOfDebtPretax ? best : current);
  const base = reclean(conservative.costOfDebtPretax);
  return { ...conservative, icr: quote(base).icr, cleanBase: base, ratingOscillationWarning: true };
}

export function computeWaccSchedule(waccConfig, cleanBase, horizonYears = 10, referenceTables = {}, options = {}) {
  const config = waccConfig ?? {};
  const mode = config.mode ?? 'bottom-up';
  if (!['bottom-up', 'scalar-override'].includes(mode)) throw new RangeError(`Unknown WACC mode ${mode}.`);
  if (!Number.isInteger(horizonYears) || horizonYears < 3 || horizonYears > 30) throw new RangeError('WACC forecast horizon must be an integer from 3 through 30.');
  const scalar = mode === 'scalar-override';
  const currency = cleanBase.currency ?? config.currency ?? 'USD';
  if (config.currency !== undefined && config.currency !== currency) throw new RangeError('WACC currency must match the reporting currency.');
  const macro = referenceTables.macro ?? {};
  const riskFreeRate = currencyRiskFreeRate(config, currency, macro);
  const marginalTaxRate = bounded(config.marginalTaxRate ?? macro.defaultMarginalTaxRate ?? 0.25, 'Marginal tax rate', 0, 1);
  const erpMature = config.erpMature ?? macro.matureImpliedERP ?? null;
  if (erpMature !== null || !scalar) bounded(erpMature, 'Mature implied equity risk premium', 0);
  const { erpFirm, countryDefaultSpread, regions } = geographyRisk(config, referenceTables, erpMature);
  const warnings = [];
  if (!scalar && !regions.length) warnings.push('missing-revenue-geography');

  const marketValueEquity = config.equityMarketValue ?? (config.referencePrice > 0 && config.totalCommonShares > 0
    ? config.referencePrice * config.totalCommonShares : null);
  if (marketValueEquity != null) bounded(marketValueEquity, 'Market equity', 0);
  if (!scalar && !(marketValueEquity > 0)) throw new RangeError('Bottom-up WACC requires a dated market quote and shares or a positive market-equity override.');
  const fxToUsd = currency === 'USD' ? 1 : config.fxToUsd ?? macro.fxToUsd?.[currency];
  if (fxToUsd != null && (!(fxToUsd > 0) || !Number.isFinite(fxToUsd))) throw new RangeError('USD conversion rate must be finite and positive.');
  const marketCapUsd = config.marketCapUsd ?? (marketValueEquity !== null && Number.isFinite(fxToUsd) ? marketValueEquity * fxToUsd : null);
  const marketCapTier = Number.isFinite(marketCapUsd) ? (marketCapUsd > 5000 ? 'large' : 'small') : config.marketCapTier ?? null;
  const interestExpense = config.interestExpense ?? cleanBase.interestExpense ?? (cleanBase.bookDebtExLeases === 0 ? 0 : null);
  if (interestExpense !== null) bounded(interestExpense, 'Interest expense', 0);
  const spreadOverride = config.defaultSpreadOverride == null ? null : bounded(config.defaultSpreadOverride, 'Company default spread override', 0);
  const canRate = config.actualRating || (interestExpense !== null && marketCapTier);
  const unrated = { syntheticRating: null, ratingSource: null, marketCapTier, icr: null, companyDefaultSpread: null, defaultFailProb: null };
  const quoteDebt = base => {
    const rating = canRate ? lookupSyntheticRating({
      ebit: base.ebitAdj, interestExpense, marketCapUsd, marketCapTier, actualRating: config.actualRating, referenceTables,
    }) : unrated;
    const companyDefaultSpread = spreadOverride ?? rating.companyDefaultSpread;
    const costOfDebtPretax = companyDefaultSpread === null ? null : riskFreeRate + companyDefaultSpread + countryDefaultSpread;
    return { ...rating, companyDefaultSpread, costOfDebtPretax };
  };
  const debtPricing = resolveCostOfDebt(cleanBase, options.recleanBase, quoteDebt, riskFreeRate);
  const { cleanBase: resolvedBase, costOfDebtPretax, ratingOscillationWarning } = debtPricing;
  if (ratingOscillationWarning) warnings.push('rating-oscillation');
  if (costOfDebtPretax === null && cleanBase.bookDebtExLeases !== 0) warnings.push('missing-debt-rate');

  const bookDebtExLeases = resolvedBase.bookDebtExLeases ?? null;
  const pvol = resolvedBase.pvol === undefined ? 0 : resolvedBase.pvol;
  const weightedDebtMaturityYears = config.weightedDebtMaturityYears ?? resolvedBase.weightedDebtMaturityYears ?? 4;
  const marketDebtOverride = config.marketDebtOverride == null ? null : bounded(config.marketDebtOverride, 'Market debt override', 0);
  let debt = { marketValueDebtBond: null, marketValueDebtTotal: marketDebtOverride };
  if (marketDebtOverride === null && bookDebtExLeases === 0 && pvol !== null) {
    debt = { marketValueDebtBond: 0, marketValueDebtTotal: pvol };
  } else if (marketDebtOverride === null && bookDebtExLeases !== null && costOfDebtPretax !== null && interestExpense !== null && pvol !== null) {
    debt = marketValueOfDebt({
      bookDebtExLeases, interestExpense, weightedMaturityYears: weightedDebtMaturityYears, pretaxCostOfDebt: costOfDebtPretax, pvol,
    });
  }
  if (debt.marketValueDebtTotal === null) {
    if (!scalar) throw new RangeError('Bottom-up WACC requires disclosed funded debt and interest expense or a market debt override.');
    warnings.push('missing-market-debt');
  }
  const computedWeights = marketValueEquity > 0 && debt.marketValueDebtTotal !== null;
  const debtWeight = computedWeights ? debt.marketValueDebtTotal / (debt.marketValueDebtTotal + marketValueEquity) : null;
  const equityWeight = computedWeights ? 1 - debtWeight : null;
  const taxShieldFraction = interestExpense === null ? null : taxShieldCoverage(resolvedBase.ebitAdj, interestExpense);
  const effectiveTaxShield = taxShieldFraction === null ? null : marginalTaxRate * taxShieldFraction;
  const costOfDebtAfterTax = costOfDebtPretax === null || effectiveTaxShield === null ? null : costOfDebtPretax * (1 - effectiveTaxShield);
  if (!scalar && debtWeight > 0 && costOfDebtAfterTax === null) {
    throw new RangeError('Bottom-up WACC requires a borrowing rate and interest expense for the after-tax cost of debt.');
  }

  const segments = config.segments ?? (config.sector ? [{ sector: config.sector, weight: 1 }] : null);
  const beta = scalar && (!segments || !computedWeights)
    ? { betaPureFirm: null, betaLevered: null, segments: [] }
    : computeBottomUpBeta({
      segments, referenceTables, marketDebt: debt.marketValueDebtTotal, marketEquity: marketValueEquity,
      marginalTaxRate, normalizeWeights: config.normalizeSegmentWeights,
    });
  const costOfEquity = beta.betaLevered === null || erpFirm === null ? null : riskFreeRate + beta.betaLevered * erpFirm;
  const baseWacc = scalar ? discountRate(config.wacc1, 'Base WACC') : costOfEquity * equityWeight + costOfDebtAfterTax * debtWeight;
  const industryDebtWeight = beta.segments.length && beta.segments.every(segment => Number.isFinite(segment.targetDebtWeight))
    ? beta.segments.reduce((sum, segment) => sum + segment.weight * segment.targetDebtWeight, 0) : debtWeight;
  const matureDebtWeight = bounded(config.matureDebtWeight ?? industryDebtWeight ?? 0, 'Mature debt weight', 0, 1);
  const matureBeta = bounded(config.matureBeta ?? 1, 'Mature beta', 0);
  const matureERP = config.matureERP ?? erpFirm;
  if (matureERP !== null) bounded(matureERP, 'Mature ERP', 0);
  const matureSpread = bounded(config.matureSpread ?? 0.0107, 'Mature debt spread', 0);
  const matureCostOfEquity = matureERP === null ? null : riskFreeRate + matureBeta * matureERP;
  const matureCostOfDebtAfterTax = (riskFreeRate + matureSpread) * (1 - marginalTaxRate);
  const matureWacc = scalar ? config.waccTerminal ?? baseWacc
    : matureCostOfEquity * (1 - matureDebtWeight) + matureCostOfDebtAfterTax * matureDebtWeight;
  const shift = bounded(config.waccShift ?? 0, 'WACC shift', -Infinity);
  const wacc1 = discountRate(baseWacc + shift, 'Base WACC');
  const waccMature = discountRate(matureWacc + shift, 'Terminal WACC');

  const maturityYear = config.maturityYear ?? horizonYears;
  const fadeStartYear = config.fadeStartYear ?? Math.min(5, maturityYear);
  if (!Number.isInteger(fadeStartYear) || !Number.isInteger(maturityYear) || fadeStartYear < 0
      || maturityYear < 1 || fadeStartYear > maturityYear || maturityYear > horizonYears) {
    throw new RangeError('WACC fade must start at or after Year 0 and mature between Year 1 and the forecast horizon.');
  }
  const dynamic = !scalar && config.dynamicTaxShield !== false && debtWeight > 0
    && (resolvedBase.ebitAdj <= 0 || config.dynamicTaxShield === 'all');
  const annualWacc = [];
  let fadeAnchor = wacc1;
  for (let year = 1; year <= horizonYears; year += 1) {
    if (year <= fadeStartYear) {
      const projectedEbit = options.projectedEbit?.[year - 1];
      const coverage = dynamic && Number.isFinite(projectedEbit) ? taxShieldCoverage(projectedEbit, interestExpense) : taxShieldFraction;
      fadeAnchor = dynamic
        ? costOfEquity * equityWeight + costOfDebtPretax * (1 - marginalTaxRate * coverage) * debtWeight + shift
        : wacc1;
      annualWacc.push(discountRate(fadeAnchor, 'Annual WACC'));
    } else if (year < maturityYear) {
      const fraction = (year - fadeStartYear) / (maturityYear - fadeStartYear);
      annualWacc.push(fadeAnchor + (waccMature - fadeAnchor) * fraction);
    } else {
      annualWacc.push(waccMature);
    }
  }

  return {
    mode, currency, riskFreeRate, riskFreeReference: macro.currencyRiskFree?.[currency] ?? null,
    erpMature, erpFirm, regions, ...beta, costOfEquity, ...debtPricing, countryDefaultSpread,
    interestExpense, marginalTaxRate, taxShieldFraction, effectiveTaxShield, costOfDebtAfterTax,
    marketValueEquity, marketCapUsd, ...debt, pvol, weightedDebtMaturityYears, debtWeight, equityWeight,
    wacc1, waccMature, waccTerminal: waccMature, matureBeta, matureERP, matureSpread, matureDebtWeight,
    matureCostOfEquity, matureCostOfDebtAfterTax, fadeStartYear, maturityYear, annualWacc, warnings,
  };
}
