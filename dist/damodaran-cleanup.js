function factNumber(...candidates) {
  for (const candidate of candidates) {
    const value = candidate?.value ?? candidate;
    if (Number.isFinite(value)) return value;
  }
  return null;
}

export function standardizeTTM(annualFact, priorYtdFact, currentYtdFact) {
  const annual = factNumber(annualFact);
  const priorYtd = factNumber(priorYtdFact);
  const currentYtd = factNumber(currentYtdFact);
  return [annual, priorYtd, currentYtd].includes(null) ? null : annual - priorYtd + currentYtd;
}

export function capitalizeOperatingLeases({
  enabled,
  leaseSchedule,
  operatingLeaseLiabilities = null,
  bookDebtExLeases = null,
  pretaxCostOfDebt = 0,
  reportedLeaseExpense0 = leaseSchedule?.reportedLeaseExpense0,
  assetLifeYears = leaseSchedule?.assetLifeYears,
}) {
  const annualCommitments = leaseSchedule?.annualCommitments;
  const hasSchedule = Array.isArray(annualCommitments) && annualCommitments.length > 0;
  const active = enabled ?? (operatingLeaseLiabilities > 0 || hasSchedule);
  let pvol = 0;
  let leaseEbitDelta = 0;
  let method = 'disabled';

  if (active) {
    if (!Number.isFinite(pretaxCostOfDebt) || pretaxCostOfDebt < 0) {
      throw new RangeError('Pre-tax cost of debt must be finite and nonnegative.');
    }
    if (hasSchedule) {
      const thereafter = leaseSchedule.thereafter ?? 0;
      if (![...annualCommitments, thereafter].every(value => Number.isFinite(value) && value >= 0)) {
        throw new RangeError('Lease commitments must be finite and nonnegative.');
      }
      method = 'payment-schedule';
      pvol = annualCommitments.reduce(
        (total, payment, index) => total + payment / (1 + pretaxCostOfDebt) ** (index + 1),
        0,
      );
      if (thereafter > 0) {
        const lastCommitment = annualCommitments.at(-1);
        const remainingYears = Math.max(1, Math.min(20, Math.round(thereafter / lastCommitment)));
        const payment = thereafter / remainingYears;
        for (let year = 1; year <= remainingYears; year += 1) {
          pvol += payment / (1 + pretaxCostOfDebt) ** (annualCommitments.length + year);
        }
      }
    } else if (operatingLeaseLiabilities === null) {
      pvol = null;
      method = 'unavailable';
    } else {
      if (!Number.isFinite(operatingLeaseLiabilities) || operatingLeaseLiabilities < 0) {
        throw new RangeError('Operating lease liabilities must be finite and nonnegative.');
      }
      method = 'balance-sheet';
      pvol = operatingLeaseLiabilities;
    }

    if (pvol === null) {
      leaseEbitDelta = null;
    } else if (Number.isFinite(reportedLeaseExpense0) && Number.isFinite(assetLifeYears) && assetLifeYears > 0) {
      leaseEbitDelta = reportedLeaseExpense0 - pvol / assetLifeYears;
    } else {
      leaseEbitDelta = pretaxCostOfDebt * pvol;
    }
  }

  return {
    enabled: active,
    method,
    pvol,
    leaseEbitDelta,
    bookDebtAdj: pvol === null || bookDebtExLeases === null ? null : bookDebtExLeases + pvol,
  };
}

export function capitalizeRnD({ enabled = false, amortizableLife = 5, rdCurrent, rdHistory = [] }) {
  if (!Number.isInteger(amortizableLife) || amortizableLife < 2 || amortizableLife > 10) {
    throw new RangeError('R&D amortizable life must be an integer from 2 through 10.');
  }
  const current = factNumber(rdCurrent);
  const historicalExpenses = Array.from({ length: amortizableLife }, (_, index) => factNumber(rdHistory[index]));
  if ([current, ...historicalExpenses].some(value => value !== null && value < 0)) {
    throw new RangeError('R&D expense must be nonnegative.');
  }

  const missingYearsCount = historicalExpenses.filter(value => value === null).length;
  const applied = enabled && current !== null;
  const rdAmortization0 = applied
    ? historicalExpenses.reduce((sum, expense) => sum + (expense ?? 0), 0) / amortizableLife
    : 0;
  const researchAsset = applied
    ? historicalExpenses.reduce(
      (asset, expense, index) => asset + (expense ?? 0) * (1 - (index + 1) / amortizableLife),
      current,
    )
    : 0;

  return {
    enabled,
    applied,
    amortizableLife,
    rdCurrent: current,
    rdHistory: historicalExpenses,
    missingYearsCount,
    researchAsset,
    rdAmortization0,
    rdEbitDelta: applied ? current - rdAmortization0 : 0,
  };
}

function previousAnnualRnD(rows, periodEnd, currency, life) {
  const datedRows = rows
    .map(row => ({ ...row, date: row.periodEnd ?? row.fiscalPeriodEnd }))
    .filter(row => typeof row.date === 'string' && row.date < periodEnd && (!row.currency || !currency || row.currency === currency))
    .sort((a, b) => b.date.localeCompare(a.date));
  const anchor = datedRows[0]?.date;
  if (!anchor) return [];
  const yearMs = 365.25 * 86400000;
  const age = Math.max(1, Math.floor((Date.parse(periodEnd) - Date.parse(anchor)) / yearMs + 0.12));
  const result = Array(life).fill(null);
  for (const row of datedRows) {
    const index = age - 1 + Math.round((Date.parse(anchor) - Date.parse(row.date)) / yearMs);
    if (index >= 0 && index < life && result[index] === null) {
      result[index] = factNumber(row.facts?.researchAndDevelopment, row.researchAndDevelopment);
    }
  }
  return result;
}

function reportedFlow(snapshot, field, ...aliases) {
  const ttm = snapshot.ttmComponents;
  const name = field[0].toUpperCase() + field.slice(1);
  if (ttm && [ttm[`annual${name}`], ttm[`priorYtd${name}`], ttm[`ytd${name}`]].some(value => value !== undefined)) {
    const derived = standardizeTTM(ttm[`annual${name}`], ttm[`priorYtd${name}`], ttm[`ytd${name}`]);
    if (derived !== null) return derived;
  }
  return factNumber(snapshot[field], snapshot.facts?.[field], ...aliases);
}

function sumAvailable(...values) {
  return values.some(value => value !== null) ? values.reduce((sum, value) => sum + (value ?? 0), 0) : null;
}

export function cleanBaseYear(snapshot, historyAnnualRows = [], cleanupConfig = {}, pretaxCostOfDebt = 0) {
  const facts = snapshot.facts ?? {};
  const stock = (...fields) => factNumber(...fields.flatMap(field => [snapshot[field], facts[field]]));
  const revenue0 = reportedFlow(snapshot, 'revenue', snapshot.revenue0);
  const ebitReported = reportedFlow(snapshot, 'operatingIncome', stock('ebitReported', 'EBIT'));
  if (!(revenue0 > 0) || ebitReported === null) {
    throw new RangeError('Base-year revenue must be positive and reported operating income must be available.');
  }

  const cashAndEquivalents = stock('cashAndEquivalents');
  const marketableSecuritiesCurrent = stock('marketableSecuritiesCurrent', 'shortTermInvestments');
  const marketableSecuritiesNoncurrent = stock('marketableSecuritiesNoncurrent', 'noncurrentMarketableSecurities');
  const missingCurrentSecurities = marketableSecuritiesCurrent === null && (
    Object.hasOwn(snapshot, 'shortTermInvestments') || Object.hasOwn(snapshot, 'marketableSecuritiesCurrent')
    || Object.hasOwn(facts, 'shortTermInvestments') || Object.hasOwn(facts, 'marketableSecuritiesCurrent')
  );
  const cashCurrent = cashAndEquivalents !== null && marketableSecuritiesCurrent !== null
    ? cashAndEquivalents + marketableSecuritiesCurrent
    : stock('cash') ?? (missingCurrentSecurities ? null : cashAndEquivalents);
  const cashTotal = cleanupConfig.cashTotal ?? stock('cashTotal')
    ?? (cashCurrent === null ? null : cashCurrent + (marketableSecuritiesNoncurrent ?? 0));
  const operatingLeaseLiabilities = stock('operatingLeaseLiabilities', 'operatingLeaseLiabilityTotal')
    ?? sumAvailable(stock('operatingLeaseLiabilityCurrent'), stock('operatingLeaseLiabilityNoncurrent'));
  const totalDebtIncludingOperatingLeases = stock('debtIncludingOperatingLeases');
  const financeLeases = stock('financeLeaseLiabilityTotal')
    ?? sumAvailable(stock('financeLeaseLiabilityCurrent'), stock('financeLeaseLiabilityNoncurrent'));
  const fundedDebt = stock('longTermDebtTotal')
    ?? sumAvailable(stock('longTermDebtCurrent'), stock('longTermDebtNoncurrent'));
  const mappedBookDebt = (totalDebtIncludingOperatingLeases === null || operatingLeaseLiabilities === null
      ? null : totalDebtIncludingOperatingLeases - operatingLeaseLiabilities)
    ?? stock('debt', 'debtIncludingFinanceLeases')
    ?? sumAvailable(stock('debtCurrent'), stock('debtNoncurrent'))
    ?? sumAvailable(fundedDebt, stock('shortTermBorrowings'), stock('commercialPaper'), financeLeases);
  const bookDebtExLeases = cleanupConfig.bookDebtExLeases ?? (Object.hasOwn(snapshot, 'bookDebtExLeases')
    ? factNumber(snapshot.bookDebtExLeases) : factNumber(facts.bookDebtExLeases) ?? mappedBookDebt);
  const leases = capitalizeOperatingLeases({
    enabled: cleanupConfig.capitalizeLeases ?? cleanupConfig.leases?.enabled,
    operatingLeaseLiabilities,
    bookDebtExLeases,
    leaseSchedule: cleanupConfig.leases?.schedule ?? snapshot.leaseSchedule ?? facts.leaseSchedule,
    pretaxCostOfDebt,
    reportedLeaseExpense0: stock('reportedLeaseExpense0') ?? undefined,
    assetLifeYears: stock('leaseAssetLifeYears') ?? undefined,
  });

  const suggestedLife = snapshot.damodaranMeta?.suggestedRdLifeYears;
  const amortizableLife = cleanupConfig.amortizableLife ?? cleanupConfig.research?.amortizableLife ?? suggestedLife ?? 5;
  const periodEnd = snapshot.periodEnd ?? snapshot.fiscalPeriodEnd;
  const currency = snapshot.currency ?? snapshot.reportingCurrency;
  const rdHistory = cleanupConfig.rdHistory ?? cleanupConfig.research?.rdHistory ?? snapshot.rdHistory
    ?? previousAnnualRnD(historyAnnualRows, periodEnd, currency, amortizableLife);
  const research = capitalizeRnD({
    enabled: cleanupConfig.capitalizeRnD ?? cleanupConfig.research?.enabled ?? (suggestedLife != null),
    amortizableLife,
    rdHistory,
    rdCurrent: cleanupConfig.research?.rdCurrent ?? reportedFlow(snapshot, 'researchAndDevelopment', snapshot.rdCurrent),
  });

  const pretaxIncome = reportedFlow(snapshot, 'pretaxIncome');
  const taxExpense = reportedFlow(snapshot, 'incomeTaxExpense');
  const effectiveTaxRate0 = pretaxIncome > 0 && taxExpense !== null && taxExpense >= 0
    ? Math.min(0.60, taxExpense / pretaxIncome)
    : 0;
  const normalizationDelta = cleanupConfig.analystNormalizationDelta ?? cleanupConfig.normalizationDelta ?? 0;
  const equityAdjustments = cleanupConfig.analystEquityAdjustments ?? 0;
  if (![normalizationDelta, equityAdjustments].every(Number.isFinite)) {
    throw new RangeError('Base-year analyst adjustments must be finite.');
  }
  const ebitAdj = ebitReported + (leases.leaseEbitDelta ?? 0) + research.rdEbitDelta + normalizationDelta;
  const bookEquityReported = cleanupConfig.bookEquity ?? stock('bookEquity', 'bookEquityReported');
  const bookEquityAdj = bookEquityReported === null ? null : bookEquityReported + research.researchAsset + equityAdjustments;
  const investedCapital0 = [bookEquityAdj, leases.bookDebtAdj, cashTotal].includes(null)
    ? null : bookEquityAdj + leases.bookDebtAdj - cashTotal;
  const ic0Valid = investedCapital0 > 0;
  const baseROIC = ic0Valid ? ebitAdj * (1 - effectiveTaxRate0) / investedCapital0 : null;
  const baseSalesToCapital = ic0Valid ? revenue0 / investedCapital0 : null;
  const sbcReported = reportedFlow(snapshot, 'stockBasedCompensation');
  const capex = reportedFlow(snapshot, 'capitalExpenditure');
  const depreciation = reportedFlow(snapshot, 'depreciationAmortization');
  const netCapex0 = stock('netCapex0') ?? (capex === null || depreciation === null ? null : capex - depreciation);
  const adjustedNetCapex0 = netCapex0 === null ? null : netCapex0 + research.rdEbitDelta;
  const crossHoldings = stock('crossHoldings', 'nonmarketableEquityInvestments', 'equityMethodInvestments');
  const auditLines = [
    { id: 'revenue0', value: revenue0 },
    { id: 'ebitReported', value: ebitReported },
    { id: 'leaseEbitDelta', value: leases.leaseEbitDelta, method: leases.method },
    { id: 'rdEbitDelta', value: research.rdEbitDelta, missingYearsCount: research.missingYearsCount },
    { id: 'normalizationDelta', value: normalizationDelta },
    { id: 'sbcKeptInEbit', value: sbcReported },
    { id: 'ebitAdj', value: ebitAdj },
    { id: 'cashAndEquivalents', value: cashAndEquivalents },
    { id: 'marketableSecuritiesCurrent', value: marketableSecuritiesCurrent },
    {
      id: 'marketableSecuritiesNoncurrent', value: marketableSecuritiesNoncurrent,
      status: marketableSecuritiesNoncurrent === null ? 'unavailable' : 'reported',
    },
    { id: 'cashTotal', value: cashTotal },
    { id: 'bookDebtExLeases', value: bookDebtExLeases },
    { id: 'pvol', value: leases.pvol },
    { id: 'bookEquityReported', value: bookEquityReported },
    { id: 'researchAsset', value: research.researchAsset },
    { id: 'equityAdjustments', value: equityAdjustments },
    { id: 'investedCapital0', value: investedCapital0 },
  ];

  return {
    revenue0, ebitReported, ebitAdj, adjustedMargin0: ebitAdj / revenue0, effectiveTaxRate0,
    cashTotal, cashAndEquivalents, marketableSecuritiesCurrent, marketableSecuritiesNoncurrent,
    crossHoldings, bookDebtExLeases, operatingLeaseLiabilities,
    pvol: leases.pvol, leaseEbitDelta: leases.leaseEbitDelta, bookDebtAdj: leases.bookDebtAdj, leases,
    researchAsset: research.researchAsset, rdAmortization0: research.rdAmortization0,
    rdEbitDelta: research.rdEbitDelta, research, netCapex0, adjustedNetCapex0,
    bookEquityReported, bookEquityAdj, investedCapital0, ic0Valid, baseROIC, baseSalesToCapital,
    sbcReported, sbcKeptInEbit: sbcReported, auditLines,
  };
}
