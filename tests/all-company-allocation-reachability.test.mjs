import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { annualCasesFromUniverse, fetchReviewedAnnualCases } from '../dist/annual-company-library.js';
import {
  calculateGuidedDamodaran,
  defaultDamodaranGrowth,
  guidedDamodaranContext,
  safeDraft,
} from '../dist/current-model.js';
import { calculateResearchOperating, researchDraftFor, setResearchDamodaranContext } from '../dist/research-model.js';

const read = path => JSON.parse(readFileSync(new URL(path, new URL('../dist/', import.meta.url))));
const data = name => read(`data/${name}.json`);
const universe = data('current-universe');
const referenceTables = data('damodaran-reference-tables');
const history = data('company-history');
const baseCases = data('company-base-cases');
const missingBridgeFacts = ['missing-market-debt', 'missing-cash', 'missing-primary-shares'];

function assertValuation(company, snapshot, horizon, valuation) {
  const ticker = company.ticker;
  const { cleanBase, forecast, equityBridge, guardrails, referenceQuote } = valuation;
  assert.ok(Math.abs(cleanBase.revenue0 - snapshot.revenue) <= Math.abs(snapshot.revenue) * 1e-10, ticker);
  assert.equal(forecast.rows.length, horizon, ticker);
  assert.ok(Number.isFinite(forecast.goingConcernEV), ticker);
  assert.equal(equityBridge.goingConcernEV, forecast.goingConcernEV, ticker);
  assert.equal(guardrails.hasBlockingErrors, false, ticker);
  assert.equal(referenceQuote.date, company.referenceQuote.date, ticker);
  assert.equal(referenceQuote.currency, company.currency, ticker);
  if (equityBridge.perShare === null) {
    assert.ok(equityBridge.warnings.some(warning => missingBridgeFacts.includes(warning)), ticker);
    assert.equal(equityBridge.rawPerShare, null, ticker);
    return false;
  }
  assert.ok(Number.isFinite(equityBridge.perShare) && equityBridge.perShare >= 0, ticker);
  return true;
}

function checkUniverse(valuationFor) {
  assert.equal(universe.companies.length, 56);
  const outcomes = universe.companies.map(company => {
    const snapshot = company.snapshots.find(row => row.id === company.currentSnapshotId);
    assert.ok(snapshot, company.ticker);
    const original = structuredClone(snapshot);
    const { valuation, horizon } = valuationFor(company, snapshot, history.companies[company.ticker]?.annual);
    const complete = assertValuation(company, snapshot, horizon, valuation);
    assert.deepEqual(snapshot, original, company.ticker);
    return complete;
  });
  assert.ok(outcomes.includes(true) && outcomes.includes(false));
}

test('every Guided company reaches the unified forecast and withholds incomplete per-share bridges', () => {
  checkUniverse((company, snapshot, historyAnnualRows) => {
    const draft = safeDraft(null, company, snapshot, { baseCases });
    draft.cutoff = universe.asOf;
    draft.assumptions.terminalGrowth = defaultDamodaranGrowth(company, referenceTables, draft.assumptions.terminalGrowth);
    const context = guidedDamodaranContext(company, snapshot, draft, { referenceTables, historyAnnualRows });
    const result = calculateGuidedDamodaran(context, draft);
    return { valuation: result.damodaran, horizon: draft.assumptions.years };
  });
});

test('every Year-by-year company uses the same current filing and its explicit analyst schedule', async () => {
  const originalCases = data('renewed-research-2026-10-17/cases');
  const reviewedCases = await fetchReviewedAnnualCases(async path => ({ ok: true, json: async () => read(path) }));
  const cases = new Map(annualCasesFromUniverse(universe, originalCases, { reviewedCases, baseCases, referenceTables })
    .map(annualCase => [annualCase.ticker, annualCase]));
  checkUniverse((company, snapshot, historyAnnualRows) => {
    const annualCase = cases.get(company.ticker);
    assert.ok(annualCase, company.ticker);
    const draft = researchDraftFor(annualCase);
    setResearchDamodaranContext(draft, { snapshot, company, historyAnnualRows, referenceTables });
    const { valuation } = calculateResearchOperating(draft);
    assert.ok(valuation, company.ticker);
    for (const [index, row] of draft.annual.entries()) {
      assert.ok(Math.abs(valuation.forecast.rows[index].revenue - row.revenue) <= Math.abs(row.revenue) * 1e-10, company.ticker);
      assert.equal(valuation.forecast.rows[index].reinvestment, row.reinvestment, company.ticker);
    }
    return { valuation, horizon: draft.annual.length };
  });
});
