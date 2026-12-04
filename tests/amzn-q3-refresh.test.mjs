import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { guidedBasesFor } from '../dist/guided-bases.js';
import { calculateGuidedDamodaran, currentSnapshot, draftFor, guidedDamodaranContext, researchCaseFor, safeDraft } from '../dist/current-model.js';
import { simulateCurrent } from '../dist/simulation.js';

const read = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url)));
const universe = read('../dist/data/current-universe.json');
const baseCases = read('../dist/data/company-base-cases.json');
const referenceTables = read('../dist/data/damodaran-reference-tables.json');
const historyAnnualRows = read('../dist/data/company-history.json').companies.AMZN.annual;
const company = universe.companies.find(row => row.ticker === 'AMZN');
const raw = company.snapshots.find(row => row.id === company.currentSnapshotId);
const filing = read('../scripts/guided-filing-data/AMZN.json').snapshots.ttm;
const near = (actual, expected) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
const makeContext = draft => guidedDamodaranContext(company, raw, draft, { referenceTables, historyAnnualRows });

function fixture() {
 const snapshot = currentSnapshot(company, raw);
 const draft = draftFor(company, raw, { baseCases });
 draft.cutoff = universe.asOf;
 return { snapshot, draft };
}

test('Amazon uses the filed September 10-Q to extend its latest audited annual base', () => {
 assert.equal(company.currentSnapshotId, 'AMZN-TTM-2026-09-30');
 assert.deepEqual(guidedBasesFor(company).map(row => row.id), ['AMZN-CURRENT-2025-12-31', raw.id]);
 assert.equal(raw.periodEnd, '2026-09-30');
 assert.equal(raw.fiscalLabel, 'TTM through 2026-09-30');
 assert.equal(raw.sourceForm, '10-Q');
 assert.equal(raw.filedAt, '2026-10-30');
 assert.equal(raw.accession, '0001018724-26-000040');
 assert.equal(raw.accession, filing.accession);
 assert.match(raw.sourceUrl, /000101872426000040\/amzn-20260930\.htm$/);
 assert.ok(!raw.provisionalEarningsRelease);
 assert.equal(raw.backtestEligible, false);
 assert.equal(raw.ttmComponents.ytdStart, '2026-01-01');
 assert.equal(raw.ttmComponents.ytdEnd, '2026-09-30');
});

test('Amazon September TTM flows independently reconcile an audited year and two nine-month periods', () => {
 const { snapshot } = fixture();
 near(snapshot.revenue, 716924 + 584069 - 503538);
 near(snapshot.ebit, 79975 + 79389 - 54998);
 near(raw.facts.netIncome, 77670 + 113587 - 56478);
 near(raw.facts.operatingCashFlow, 139514 + 113841 - 85055);
 near(raw.facts.capitalExpenditure, 131819 + 175670 - 92297);
 near(raw.facts.incomeTaxExpense, 19087 + 33939 - 14141);
 near(raw.facts.pretaxIncome, 97311 + 147560 - 70706);
 near(raw.interestExpense, 2274 + 3805 - 1595);
 assert.equal(raw.facts.dilutedShares, null);
});

test('Amazon September cash, ownership and funded debt come from the September filing', () => {
 const { snapshot, draft } = fixture();
 near(snapshot.cash, 55783 + 58443);
 near(raw.sharesOutstanding, 10811);
 assert.equal(raw.sharesDate, '2026-09-30');
 assert.equal(raw.unvestedRSUs, 223.3);
 assert.equal(raw.factEvidence.periodEndShares.originalDocumentVerified, true);
 near(raw.facts.debtCurrent, 6827 + 380 + 1866);
 near(raw.facts.debtNoncurrent, 173125 + 12629);
 near(raw.bookDebtExLeases, 194827);
 near(raw.operatingLeaseLiabilities, 100288);
 near(raw.crossHoldings, 143700 + 395 + 146200 + 4300);
 assert.equal(raw.marketableSecuritiesNoncurrent, null);
 assert.equal(raw.guidedDebtProxy, undefined);
 assert.equal(draft.assumptions.otherAssets, 0);
});

test('Amazon retained June and annual cases preserve their own inputs and saved edits', () => {
 const june = company.snapshots.find(row => row.id === 'AMZN-TTM-2026-06-30');
 near(june.revenue, 775680);
 near(june.EBIT, 93712);
 near(june.cash, 122988);
 near(june.debt, 155315);
 const draft = draftFor(company, june, { baseCases });
 draft.assumptions.growth = .081;
 draft.notes.story = 'My June case';
 const restored = safeDraft(draft, company, june, { baseCases });
 near(restored.assumptions.growth, .081);
 assert.equal(restored.notes.story, draft.notes.story);
 const annual = company.snapshots.find(row => row.id === 'AMZN-CURRENT-2025-12-31');
 near(researchCaseFor(baseCases, company, annual).assumptions.otherAssets, 65359);
 near(researchCaseFor(baseCases, company, june).assumptions.otherAssets, 224895);
 assert.equal(researchCaseFor(baseCases, company, raw, { allowEarlier: false }), null);
 const provisional = researchCaseFor(baseCases, company, raw);
 assert.equal(provisional.fallback, true);
 assert.equal(provisional.researchBasis.sameBaseline, true, 'the September case predates its filing, so it loads as provisional');
 assert.equal(provisional.assumptions.otherAssets, 0, 'the September bridge itemizes holdings; no carried June balance');
});

test('Amazon deterministic simulation uses the current bridge and adds filed cross-holdings once', () => {
 const { snapshot, draft } = fixture();
 const context = makeContext(draft);
 const value = calculateGuidedDamodaran(context, draft);
 const { equityBridge, cleanBase, referenceQuote } = value.damodaran;
 assert.equal(cleanBase.revenue0, 797455);
 assert.equal(equityBridge.basicShares, 10811);
 assert.equal(equityBridge.crossHoldings, 294595);
 assert.equal(equityBridge.otherNonOpAssets, 0);
 assert.equal(referenceQuote.date, '2026-12-01');

 const simulation = simulateCurrent(snapshot, draft, { trials: 5, seed: 'amzn-q3-refresh' }, { ...context, baseValuation: value.damodaran });
 assert.equal(simulation.accepted, 5);
 assert.equal(simulation.valuationEngine, 'damodaran-fcff');
 assert.equal(simulation.quote.price, referenceQuote.price);
 for (const draw of simulation.draws) near(draw, value.perShare);

 const noHoldings = { ...draft, damodaran: { bridge: { crossHoldings: 0 } } };
 const noHoldingsValue = calculateGuidedDamodaran(makeContext(noHoldings), noHoldings);
 near(value.rawPerShare - noHoldingsValue.rawPerShare, 294595 / equityBridge.shares);
});
