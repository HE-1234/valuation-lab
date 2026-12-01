import { forecastFCFF } from './damodaran-fcff.js';

// Reviewed scenario archives retain their dated source and audit links.
const sourceRows = [
  ['KLAC', './data/incremental-research-2026-10-18/cases.json', './data/incremental-research-2026-10-18/KLAC-v3.html'],
  ['AMAT', './data/incremental-AMAT-2026-10-18-v3/cases.json', './data/incremental-AMAT-2026-10-18-v3/AMAT-v3.html'],
  ['LRCX', './data/incremental-LRCX-2026-10-18-v2/cases.json', './data/incremental-LRCX-2026-10-18-v2/LRCX-v2.html'],
  ['ASML', './data/incremental-ASML-2026-10-18-v4/cases.json', './data/incremental-ASML-2026-10-18-v4/ASML-v4.html'],
  ['FN', './data/incremental-FN-2026-10-18-v1/cases.json', './data/incremental-FN-2026-10-18-v1/FN-v1.html'],
  ['CDNS', './data/incremental-CDNS-2026-10-18-v3/cases.json', './data/incremental-CDNS-2026-10-18-v3/CDNS-v3.html'],
  ['SNPS', './data/incremental-SNPS-2026-10-18-v3/cases.json', './data/incremental-SNPS-2026-10-18-v3/SNPS-v3.html'],
  ['NVMI', './data/incremental-NVMI-2026-10-18-v2/cases.json', './data/incremental-NVMI-2026-10-18-v2/NVMI-v2.html'],
  ['ONTO', './data/incremental-ONTO-2026-10-18-v2/cases.json', './data/incremental-ONTO-2026-10-18-v2/ONTO-v2.html'],
  ['CAMT', './data/incremental-CAMT-2026-10-18-v1/cases.json', './data/incremental-CAMT-2026-10-18-v1/CAMT-v1.html'],
  ['MRVL', './data/incremental-MRVL-2026-10-18-v3/cases.json', './data/incremental-MRVL-2026-10-18-v3/MRVL-v3.html'],
  ['AMD', './data/incremental-AMD-2026-10-18-v3/cases.json', './data/incremental-AMD-2026-10-18-v3/AMD-v3.html'],
  ['CRDO', './data/incremental-CRDO-2026-10-18-v3/cases.json', './data/incremental-CRDO-2026-10-18-v3/CRDO-v3.html'],
  ['SNDK', './data/incremental-SNDK-2026-10-19-v3/cases.json', './data/incremental-SNDK-2026-10-19-v3/SNDK-v3.html'],
  ['ARM', './data/incremental-ARM-2026-10-20-v3/cases.json', './data/incremental-ARM-2026-10-20-v3/ARM-v3.html'],
  ['KEYS', './data/incremental-KEYS-2026-10-19-v1/cases.json', './data/incremental-KEYS-2026-10-19-v1/KEYS-v1.html'],
  ['CEVA', './data/incremental-CEVA-2026-10-19-v3/reviewed-package.json', './data/incremental-CEVA-2026-10-19-v3/CEVA-v3.html'],
  ['RMBS', './data/incremental-RMBS-2026-10-19-v3/cases.json', './data/incremental-RMBS-2026-10-19-v3/RMBS-v3.html'],
  ['UMC', './data/incremental-UMC-2026-10-19-v1/cases.json', './data/incremental-UMC-2026-10-19-v1/UMC-v1.html'],
  ['MCD', './data/incremental-MCD-2026-10-19-v2/cases.json', './data/incremental-MCD-2026-10-19-v2/MCD-v2.html'],
  ['UBER', './data/incremental-UBER-2026-10-19-v2/cases.json', './data/incremental-UBER-2026-10-19-v2/UBER-v2.html'],
  ['NFLX', './data/incremental-NFLX-2026-10-19-v3/cases.json', './data/incremental-NFLX-2026-10-19-v3/NFLX-v3.html'],
];

export const reviewedAnnualSources = Object.freeze(Object.fromEntries(sourceRows.map(([ticker, packagePath, reportPath]) =>
  [ticker, Object.freeze({ packagePath, reportPath })])));

const rowKeys = ['revenue', 'operatingMargin', 'taxRate', 'reinvestment', 'wacc'];
const terminalKeys = ['growth', 'operatingMargin', 'taxRate', 'ROIC', 'wacc'];
const copy = structuredClone;
const finite = Number.isFinite;

function validAnnualCase(source, identity) {
  return source?.ticker === identity.ticker && source.currency === identity.currency &&
    source.valuationTiming?.discountOrigin === identity.discountOrigin &&
    finite(source.anchor?.revenue) && source.anchor.revenue > 0 &&
    Array.isArray(source.annual) && source.annual.length === source.forecastHorizonYears &&
    source.annual.length >= 3 && source.annual.length <= 30 &&
    source.annual.every((row, i) => row.year === i + 1 && rowKeys.every(field => finite(row[field]))) &&
    terminalKeys.every(field => finite(source.terminal?.[field]));
}

function archiveCase(source, metadata) {
  const {
    incrementalResearch, openingStub: archivedOpeningCashFlow, fixedCapitalFunding,
    operatingCashFunding, annualFundingPolicy, ...annualCase
  } = copy(source);
  const hasPartialYear = /^(?:H[12]|[1-9]M)\s/i.test(source.annual[0].period);
  const openingStub = hasPartialYear ? annualCase.annual.shift() : null;
  if (openingStub) annualCase.annual = annualCase.annual.map((row, index) => ({ ...row, year: index + 1 }));
  return {
    ...annualCase,
    informationAsOf: metadata.identity.informationAsOf,
    forecastHorizonYears: annualCase.annual.length,
    reviewedAnnualCase: {
      ...metadata, openingStub, archivedOpeningCashFlow,
    },
  };
}

export function reviewedAnnualCasesFromBundles(bundles) {
  const selected = new Map();
  if (!Array.isArray(bundles)) return [];
  for (const bundle of bundles) {
    if (bundle?.schemaVersion !== 1 || !Array.isArray(bundle.companies)) continue;
    for (const record of bundle.companies) {
      const { annualCase, identity } = record ?? {};
      if (!identity?.ticker || typeof identity.informationAsOf !== 'string' || identity.packageVersion !== bundle.version || !validAnnualCase(annualCase, identity)) continue;
      const previous = selected.get(identity.ticker)?.reviewedAnnualCase?.identity;
      if (previous && previous.informationAsOf > identity.informationAsOf) continue;
      const metadata = {
        identity: copy(identity),
        reportPath: identity.reportPath ?? reviewedAnnualSources[identity.ticker]?.reportPath,
        sources: copy(record.sources ?? []),
        prose: copy(record.prose ?? {}),
      };
      const alternatives = (Array.isArray(record.alternatives) ? record.alternatives : []).flatMap(candidate => {
        const { name, label, labelZh, buttonLabel, buttonLabelZh, annualCase: alternative } = candidate ?? {};
        if (!name || !validAnnualCase(alternative, identity)) return [];
        return [{ name, label, labelZh, buttonLabel, buttonLabelZh, annualCase: archiveCase(alternative, metadata) }];
      });
      selected.set(identity.ticker, archiveCase(annualCase, { ...metadata, alternatives }));
    }
  }
  return [...selected.values()];
}

export async function fetchReviewedAnnualCases(fetcher = globalThis.fetch) {
  const requests = await Promise.allSettled(sourceRows.map(async ([ticker, packagePath]) => {
    const response = await fetcher(packagePath);
    if (!response?.ok) return null;
    const bundle = await response.json();
    return Array.isArray(bundle?.companies) && bundle.companies.every(record => record?.identity?.ticker === ticker) ? bundle : null;
  }));
  return reviewedAnnualCasesFromBundles(requests.flatMap(request => request.status === 'fulfilled' && request.value ? [request.value] : []));
}

function starterAnnualCase(company, reviewed, referenceTables) {
  const snapshot = company.snapshots?.find(row => row.id === company.currentSnapshotId);
  if (!snapshot) return null;
  const base = reviewed?.bySnapshot?.[snapshot.id] ?? reviewed;
  const assumptions = base?.assumptions;
  const facts = snapshot.facts ?? {};
  const revenue = snapshot.revenue ?? facts.revenue;
  const EBIT = snapshot.EBIT ?? facts.operatingIncome;
  const assumptionKeys = ['growth', 'targetMargin', 'tax', 'salesCapital', 'wacc', 'terminalGrowth'];
  if (!assumptionKeys.every(key => finite(assumptions?.[key])) || !(revenue > 0) || !finite(EBIT)) return null;
  const horizonYears = assumptions.years ?? 10;
  if (!Number.isInteger(horizonYears) || horizonYears < 3 || horizonYears > 30) return null;
  const currency = snapshot.currency ?? company.currency;
  const sovereign = referenceTables?.macro?.currencyRiskFree?.[currency];
  if (!finite(sovereign?.yield10Y)) return null;
  const sovereignSpread = sovereign.isAAA || sovereign.useUnadjustedTreasury ? 0 : sovereign.sovereignDefaultSpread;
  if (!finite(sovereignSpread)) return null;
  const riskFreeRate = Math.max(0, sovereign.yield10Y - sovereignSpread);
  const stableGrowth = Math.min(assumptions.terminalGrowth, riskFreeRate, assumptions.wacc - 0.001);
  const openingMargin = EBIT / revenue;
  const effectiveTax = snapshot.pretaxIncome > 0 && snapshot.incomeTaxExpense >= 0 && finite(snapshot.incomeTaxExpense)
    ? Math.min(0.60, snapshot.incomeTaxExpense / snapshot.pretaxIncome) : 0;
  const result = forecastFCFF({
    cleanBase: { revenue0: revenue, adjustedMargin0: openingMargin, effectiveTaxRate0: effectiveTax },
    waccSchedule: { annualWacc: Array(horizonYears).fill(assumptions.wacc), waccTerminal: assumptions.wacc, riskFreeRate },
    operatingConfig: { horizonYears, growth5Y: assumptions.growth, targetMargin: assumptions.targetMargin, salesCapital: assumptions.salesCapital, marginalTax: assumptions.tax },
    terminalConfig: { growth: stableGrowth, margin: assumptions.targetMargin, taxRate: assumptions.tax },
  });
  return {
    ticker: company.ticker, company: company.name, currency,
    scenario: 'Filed-base research assumptions', classification: 'Editable scenario seeded from the dated company research case.',
    informationAsOf: snapshot.filedAt ?? base.asOf,
    forecastHorizonYears: horizonYears,
    anchor: { revenue, EBIT, period: snapshot.fiscalLabel ?? snapshot.periodEnd, periodEnd: snapshot.periodEnd,
      kind: 'reported_filing', classification: 'Reported/source-derived filing figures.', provenance: { primarySourceUrl: snapshot.sourceUrl ?? snapshot.sourceURL } },
    valuationTiming: { discountOrigin: snapshot.periodEnd },
    annual: result.rows.map(row => ({ year: row.year, period: `Year ${row.year}`, revenue: row.revenue, operatingMargin: row.margin,
      taxRate: row.taxRate, reinvestment: row.reinvestment, wacc: row.wacc })),
    terminal: { growth: stableGrowth, operatingMargin: assumptions.targetMargin, taxRate: assumptions.tax, ROIC: result.terminal.roic, wacc: assumptions.wacc },
    researchAssumptions: { asOf: base.asOf, sourceIds: copy(base.sourceIds ?? []), rationale: copy(base.rationale ?? {}) },
  };
}

export function annualCasesFromUniverse(universe, existingLibrary, { reviewedCases = [], baseCases, referenceTables } = {}) {
  const current = Array.isArray(existingLibrary) ? existingLibrary : existingLibrary?.companies ?? [];
  const cases = new Map([...current, ...reviewedCases].map(annualCase => [annualCase.ticker, annualCase]));
  for (const company of universe?.companies ?? []) {
    const previous = cases.get(company.ticker);
    if (previous) {
      if (!previous.company) cases.set(company.ticker, { ...previous, company: company.name });
      continue;
    }
    const initial = starterAnnualCase(company, baseCases?.companies?.[company.ticker], referenceTables);
    if (initial) cases.set(company.ticker, initial);
  }
  return [...cases.values()];
}

export function reviewedAnnualPreset(annualCase) {
  const reviewed = annualCase?.reviewedAnnualCase;
  if (!reviewed && !annualCase?.researchAssumptions) return null;
  const sourceVersion = reviewed?.identity?.version ?? `filed-${annualCase.anchor.periodEnd}`;
  return {
    ticker: annualCase.ticker,
    presetId: reviewed?.identity?.version ?? `${sourceVersion}:${annualCase.ticker}`,
    sourceVersion,
    sourceAnnual: true,
    annualCase,
  };
}
