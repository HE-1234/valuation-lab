// Usage: node check.mjs TICKER [patch.json]
// An optional draftPatch may override annual rows or settings under draft.damodaran.
import { readFile } from 'node:fs/promises';
import { annualCasesFromUniverse, fetchReviewedAnnualCases } from '../../../dist/annual-company-library.js';
import { analystAllocationResult } from '../../../dist/analyst-allocation-view.js';
import {
  calculateResearchOperating,
  researchDraftFor,
  researchTimingResult,
  setResearchDamodaranContext,
} from '../../../dist/research-model.js';

const dist = new URL('../../../dist/', import.meta.url);
const readJSON = async file => JSON.parse(await readFile(file, 'utf8'));
const readData = path => readJSON(new URL(path, dist));
async function fetchLocal(path) {
  try {
    const data = await readData(path);
    return { ok: true, json: async () => data };
  } catch (error) {
    if (error.code === 'ENOENT') return { ok: false, status: 404 };
    throw error;
  }
}

const [symbol, patchPath] = process.argv.slice(2);
if (!symbol) throw Error('Usage: node check.mjs TICKER [patch.json]');
const ticker = symbol.toUpperCase();
const [universe, historicalCases, baseCases, history, referenceTables, reviewedCases, patch] = await Promise.all([
  readData('data/current-universe.json'),
  readData('data/renewed-research-2026-10-17/cases.json'),
  readData('data/company-base-cases.json'),
  readData('data/company-history.json'),
  readData('data/damodaran-reference-tables.json'),
  fetchReviewedAnnualCases(fetchLocal),
  patchPath ? readJSON(patchPath) : null,
]);
const company = universe.companies.find(entry => entry.ticker === ticker);
const companyCase = annualCasesFromUniverse(universe, historicalCases.companies, {
  reviewedCases, baseCases, referenceTables,
}).find(entry => entry.ticker === ticker);
if (!company || !companyCase) throw Error(`No annual filing case for ${ticker}.`);
const draft = researchDraftFor(companyCase);
if (patchPath) {
  if (!patch?.draftPatch || typeof patch.draftPatch !== 'object' || Array.isArray(patch.draftPatch)) {
    throw Error('The patch file must contain a draftPatch object.');
  }
  Object.assign(draft, patch.draftPatch);
}
const snapshot = company.snapshots.find(row => row.id === (draft.snapshotId ?? company.currentSnapshotId));
if (!snapshot) throw Error(`No matching filing snapshot for ${ticker}.`);
setResearchDamodaranContext(draft, { snapshot, company, referenceTables, historyAnnualRows: history.companies?.[ticker]?.annual });

const operating = calculateResearchOperating(draft);
const timing = researchTimingResult(draft, operating);
const { equityBridge, guardrails } = operating.valuation;
const analyst = draft.analystConditionalAllocation?.enabled ? analystAllocationResult(draft) : null;
const out = {
  ticker, origin: snapshot.periodEnd, filedAt: snapshot.filedAt, sourceUrl: snapshot.sourceUrl,
  currency: operating.currency, EV: operating.enterprise, timing: timing.status,
  bridge: {
    equity: equityBridge.commonEquity, perShare: equityBridge.perShare, rawPerShare: equityBridge.rawPerShare,
    status: equityBridge.perShare === null ? 'operating-only' : 'priced', warnings: equityBridge.warnings,
  },
  guardrails: guardrails.all,
  analyst: analyst && {
    status: analyst.status, perShare: analyst.perShare, signed: analyst.signedResidualPerShare,
    missing: analyst.missing, errors: (analyst.errors ?? []).map(error => Array.isArray(error) ? error[0] : error),
  },
  PER_SHARE: equityBridge.perShare,
};
console.log(JSON.stringify(out, null, 1));
