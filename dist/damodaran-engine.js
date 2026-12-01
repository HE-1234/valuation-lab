import { cleanBaseYear } from './damodaran-cleanup.js';
import { computeWaccSchedule } from './damodaran-wacc.js';
import { forecastFCFF, TerminalValidationError } from './damodaran-fcff.js';
import { computeEquityBridge } from './damodaran-bridge.js';
import { DamodaranValidationError, evaluateGuardrails } from './damodaran-guardrails.js';

export { DamodaranValidationError } from './damodaran-guardrails.js';

function ordinaryReferenceQuote(quote, currency, adrRatio, referenceTables) {
  if (quote == null || quote.price == null) return null;
  if (!Number.isFinite(quote.price) || quote.price <= 0) throw new RangeError('Reference price must be positive.');
  const quoteCurrency = quote.currency ?? currency;
  const quoteBasis = quote.shareBasis ?? 'ordinary-common';
  const isAdr = /\b(ads|adr|depositary)\b/i.test(quoteBasis);
  const quantity = isAdr ? quote.ordinarySharesPerAds ?? quote.adrRatio ?? adrRatio : 1;
  if (!(Number.isFinite(quantity) && quantity > 0)) throw new RangeError('The reference quote requires a positive ADS ratio.');
  if (isAdr && quantity !== adrRatio) throw new RangeError('Reference quote ADS ratio must match the filing share basis.');

  let fx = 1;
  if (quoteCurrency !== currency) {
    const from = quoteCurrency === 'USD' ? 1 : referenceTables.macro?.fxToUsd?.[quoteCurrency];
    const to = currency === 'USD' ? 1 : referenceTables.macro?.fxToUsd?.[currency];
    const sameObservation = unit => unit === 'USD' || referenceTables.fxReferences?.[unit]?.observationDate === quote.date;
    if (!(from > 0 && to > 0 && quote.date && sameObservation(quoteCurrency) && sameObservation(currency))) {
      throw new RangeError('A foreign-currency reference quote requires same-date conversion to the reporting currency.');
    }
    fx = from / to;
  }
  if (fx === 1 && quantity === 1 && !isAdr) return { ...quote, currency: quoteCurrency, shareBasis: quoteBasis };
  return { ...quote, price: quote.price * fx / quantity, currency, shareBasis: 'ordinary-common',
    listedQuote: { price: quote.price, currency: quoteCurrency, shareBasis: quoteBasis, ordinarySharesPerUnit: quantity },
    fxToReportingCurrency: fx };
}

function splitAdjustedSnapshot(snapshot, split, basisDate) {
  const periodEnd = snapshot.periodEnd ?? snapshot.fiscalPeriodEnd;
  if (!split || !Number.isFinite(split.ratio) || !(split.ratio > 0) || !split.effectiveDate || !basisDate ||
      !periodEnd || periodEnd >= split.effectiveDate || basisDate < split.effectiveDate) return snapshot;
  const adjust = (record, counts, prices = []) => {
    if (!record) return record;
    const result = { ...record };
    for (const key of counts) if (Number.isFinite(record[key])) result[key] *= split.ratio;
    for (const key of prices) if (Number.isFinite(record[key])) result[key] /= split.ratio;
    return result;
  };
  const shareCounts = ['unvestedRSUs', 'unvestedNonOptionAwards', 'prefundedWarrantShares', 'preferredAsConvertedShares'];
  if (!snapshot.sharesDate || snapshot.sharesDate < split.effectiveDate) {
    shareCounts.push('sharesOutstanding', 'periodEndShares');
  }
  const adjustOptions = option => adjust(option, ['count', 'optionCount', 'shares'], ['strike', 'strikePrice', 'weightedExercisePrice']);
  const options = adjustOptions(snapshot.options);
  if (Array.isArray(options?.tranches)) options.tranches = options.tranches.map(adjustOptions);
  return {
    ...adjust(snapshot, shareCounts),
    facts: adjust(snapshot.facts, shareCounts),
    options,
    convertibles: snapshot.convertibles?.map(series => adjust(series,
      ['conversionShares', 'sharesPerThousandOriginalPrincipal'], ['conversionPrice'])),
    mandatoryPreferred: snapshot.mandatoryPreferred?.map(series => adjust(series,
      ['minConversionRate', 'maxConversionRate'], ['initialConversionPrice', 'thresholdAppreciationPrice'])),
    cappedCallAsset: adjust(snapshot.cappedCallAsset, ['coveredShares'], ['strike', 'cap']),
  };
}

function cleanLeaseEbit(cleanBase, leaseEbitDelta, status) {
  const ebitAdj = cleanBase.ebitAdj - (cleanBase.leaseEbitDelta ?? 0) + (leaseEbitDelta ?? 0);
  return {
    ...cleanBase,
    ebitAdj,
    adjustedMargin0: ebitAdj / cleanBase.revenue0,
    baseROIC: cleanBase.ic0Valid ? ebitAdj * (1 - cleanBase.effectiveTaxRate0) / cleanBase.investedCapital0 : null,
    leaseEbitDelta,
    leases: { ...cleanBase.leases, leaseEbitDelta },
    auditLines: cleanBase.auditLines.map(line => {
      if (line.id === 'leaseEbitDelta') return { ...line, value: leaseEbitDelta, status };
      return line.id === 'ebitAdj' ? { ...line, value: ebitAdj } : line;
    }),
  };
}

function requestedTerminal(config, waccSchedule) {
  const growth = config.growth ?? 0;
  const wacc = waccSchedule.waccTerminal;
  const moatMode = config.moatMode ?? 'no-moat';
  const roic = moatMode === 'no-moat' ? wacc : config.roic ?? (Number.isFinite(config.roicSpread) ? wacc + config.roicSpread : null);
  return { growth, wacc, moatMode, roic, reinvestmentRate: growth > 0 && roic !== null ? growth / roic : 0 };
}

function runForecast(inputs) {
  const { waccSchedule, terminalConfig } = inputs;
  const context = { waccSchedule, terminal: requestedTerminal(terminalConfig, waccSchedule) };
  const guardrails = evaluateGuardrails(context);
  if (guardrails.hasBlockingErrors) throw new DamodaranValidationError(guardrails);
  try {
    return forecastFCFF(inputs);
  } catch (error) {
    if (!(error instanceof TerminalValidationError)) throw error;
    throw new DamodaranValidationError(evaluateGuardrails({ ...context, terminalValidationError: error }));
  }
}

export function valueDamodaranCompany(snapshot, config = {}, options = {}) {
  const referenceTables = options.referenceTables ?? config.referenceTables ?? {};
  const company = options.company;
  const metadata = { ...company?.damodaranMeta, ...snapshot.damodaranMeta, ...config.damodaranMeta };
  const historyAnnualRows = options.historyAnnualRows ?? config.historyAnnualRows ?? [];
  const cleanupConfig = config.cleanup ?? config.cleanupConfig ?? {};
  const waccOverrides = config.wacc ?? config.waccConfig ?? {};
  const operatingConfig = { ...(config.operating ?? config.operatingConfig) };
  const terminalConfig = config.terminal ?? config.terminalConfig ?? {};
  const bridgeConfig = config.bridge ?? config.bridgeConfig ?? {};
  const horizonYears = config.horizonYears ?? operatingConfig.horizonYears ?? 10;
  operatingConfig.horizonYears = horizonYears;
  if (config.mode === 'full-explicit') {
    for (const driver of ['growth', 'margin', 'salesCapital', 'taxRate', 'wacc']) {
      const input = operatingConfig[driver];
      if (input?.explicitYears) operatingConfig[driver] = { ...input, mode: 'full-explicit' };
    }
  }

  const currency = snapshot.currency ?? snapshot.reportingCurrency ?? company?.currency ?? config.currency ?? waccOverrides.currency ?? 'USD';
  const adrRatio = snapshot.adrRatio ?? company?.adrRatio ?? 1;
  const inputPrice = config.referencePrice ?? waccOverrides.referencePrice;
  const quote = Object.hasOwn(config, 'referenceQuote') ? config.referenceQuote
    : inputPrice != null ? { price: inputPrice, currency, shareBasis: 'ordinary-common', analystOverride: true }
    : Object.hasOwn(options, 'referenceQuote') ? options.referenceQuote : snapshot.referenceQuote ?? company?.referenceQuote;
  const referenceQuote = ordinaryReferenceQuote(quote, currency, adrRatio, referenceTables);
  const split = snapshot.shareBasisAdjustment ?? quote?.split;
  const adjustedSnapshot = splitAdjustedSnapshot(snapshot, split, quote?.date ?? options.asOf ?? referenceTables.asOf);
  const modeledSnapshot = { ...adjustedSnapshot, currency, adrRatio, damodaranMeta: metadata };

  const interestExpense = waccOverrides.interestExpense ?? snapshot.interestExpense ?? snapshot.facts?.interestExpense ?? null;
  const weightedDebtMaturityYears = waccOverrides.weightedDebtMaturityYears
    ?? snapshot.weightedDebtMaturityYears ?? snapshot.facts?.weightedDebtMaturityYears ?? null;
  const waccConfig = {
    sector: metadata.sector,
    segments: waccOverrides.sector ? [{ sector: waccOverrides.sector, weight: 1 }] : metadata.segmentWeights,
    revenueByRegion: metadata.revenueByRegion,
    actualRating: metadata.actualCreditRating,
    marketCapTier: metadata.marketCapTier,
    totalCommonShares: modeledSnapshot.sharesOutstanding ?? modeledSnapshot.facts?.periodEndShares,
    marginalTaxRate: operatingConfig.marginalTax,
    ...waccOverrides,
    currency: waccOverrides.currency ?? currency,
    referencePrice: referenceQuote?.price ?? null,
    interestExpense,
    weightedDebtMaturityYears,
  };
  const recleanBase = rate => {
    const base = { ...cleanBaseYear(modeledSnapshot, historyAnnualRows, cleanupConfig, rate), currency,
      interestExpense, weightedDebtMaturityYears };
    return snapshot.leaseEbitAlreadyCapitalized && base.leases.enabled
      ? cleanLeaseEbit(base, 0, 'already-capitalized') : base;
  };

  const provisionalBase = recleanBase(0);
  const valueWacc = projectedEbit => computeWaccSchedule(waccConfig, provisionalBase, horizonYears, referenceTables,
    { recleanBase, projectedEbit });
  let waccSchedule = valueWacc();
  let cleanBase = waccSchedule.cleanBase;
  if (waccSchedule.costOfDebtPretax === null && cleanBase.leaseEbitDelta !== 0) {
    cleanBase = cleanLeaseEbit(cleanBase, null, 'missing-debt-rate');
    waccSchedule = { ...waccSchedule, cleanBase };
  }

  const nol0 = config.nol0 ?? snapshot.nolCarryforward ?? snapshot.facts?.nolCarryforward ?? 0;
  let forecast = runForecast({ cleanBase, waccSchedule, operatingConfig, terminalConfig, nol0 });
  if (waccSchedule.mode === 'bottom-up' && waccConfig.dynamicTaxShield !== false && waccSchedule.debtWeight > 0
      && (cleanBase.ebitAdj <= 0 || waccConfig.dynamicTaxShield === 'all')) {
    waccSchedule = valueWacc(forecast.rows.map(row => row.ebit));
    cleanBase = waccSchedule.cleanBase;
    forecast = runForecast({ cleanBase, waccSchedule, operatingConfig, terminalConfig, nol0 });
  }

  const equityBridge = computeEquityBridge({ forecast, cleanBase, waccSchedule, snapshot: modeledSnapshot,
    bridgeConfig, referenceQuote, referenceTables });
  const industry = referenceTables.industries?.[waccConfig.segments?.[0]?.sector ?? waccConfig.sector];
  const industryROIC = config.industryROIC ?? industry?.medianROIC;
  const tam = config.tam ?? metadata.tam;
  const guardrails = evaluateGuardrails({ waccSchedule, forecast, equityBridge, industryROIC, tam });
  const auditTrail = {
    accounting: cleanBase.auditLines,
    discountRate: { rating: waccSchedule.syntheticRating, ratingSource: waccSchedule.ratingSource,
      warnings: waccSchedule.warnings, annualWacc: waccSchedule.annualWacc, terminalWacc: waccSchedule.waccTerminal },
    forecast: { openingNol: nol0, pvExplicit: forecast.pvExplicit, pvTerminal: forecast.pvTerminal },
    equity: equityBridge.auditLines,
    shareBasis: { referenceQuote, adrRatio, adjustment: adjustedSnapshot === snapshot ? null : split },
  };
  return { horizonYears, referenceQuote, cleanBase, waccSchedule, forecast, equityBridge, guardrails, auditTrail };
}
