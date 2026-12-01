import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  calculateCurrent, calculateGuidedDamodaran, claimsDefinition, claimsSensitivity,
  currentSnapshot, draftFor, guidedDamodaranContext,
} from '../dist/current-model.js';
import { guidedBasesFor } from '../dist/guided-bases.js';
import { simulateCurrent } from '../dist/simulation.js';

const read = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url)));
const universe = read('../dist/data/current-universe.json');
const cases = read('../dist/data/company-base-cases.json');
const history = read('../dist/data/company-history.json');
const referenceTables = read('../dist/data/damodaran-reference-tables.json');
const metaFiling = read('../scripts/guided-filing-data/META.json').snapshots.ttm;
const metaSettlement = cases.companies.META.normalization;

const near = (actual, expected) => assert.ok(
  Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) < 1e-8 * Math.max(1, Math.abs(expected)),
  `${actual} != ${expected}`,
);

function fixture(ticker, mode = 'ttm') {
  const company = universe.companies.find(row => row.ticker === ticker);
  const raw = guidedBasesFor(company).find(row => row.snapshotMode === mode);
  const snapshot = currentSnapshot(company, raw);
  const draft = draftFor(company, raw, { baseCases: cases });
  draft.cutoff = universe.asOf;
  return { company, raw, snapshot, draft };
}

function canonicalContext(company, raw, draft) {
  return guidedDamodaranContext(company, raw, draft, {
    referenceTables,
    historyAnnualRows: history.companies[company.ticker].annual,
  });
}

test('Meta uses the filed September TTM and reconciles annual plus nine-month flows', () => {
  const { company, raw } = fixture('META');
  assert.equal(raw.id, 'META-TTM-2026-09-30');
  assert.equal(company.currentSnapshotId, raw.id);
  assert.equal(raw.sourceForm, '10-Q');
  assert.equal(raw.accession, '0001628280-26-066773');
  assert.equal(raw.filedAt, '2026-10-22');
  assert.equal(raw.sourceUrl, 'https://www.sec.gov/Archives/edgar/data/1326801/000162828026066773/meta-20260930.htm');
  assert.equal(raw.sourceUrl, metaFiling.sourceUrl);
  assert.notEqual(raw.provisionalEarningsRelease, true);
  assert.equal(raw.backtestEligible, false);
  const components = raw.ttmComponents;
  assert.deepEqual(
    [components.ytdStart, components.ytdEnd, components.priorYtdStart, components.priorYtdEnd],
    ['2026-01-01', '2026-09-30', '2025-01-01', '2025-09-30'],
  );
  near(raw.revenue, 200966 + 181712 - 141073);
  near(raw.EBIT, 83276 + 54635 - 58531);
  near(raw.facts.netIncome, 60458 + 52481 - 37690);
  near(raw.facts.capitalExpenditure, 69691 + 83055 - 48308);
  near(raw.interestExpense, 1165 + 2170 - 668);
  assert.equal(guidedBasesFor(company).length, 2);
  assert.equal(history.companies.META.annual.at(-1).period, 'FY2025');
  assert.ok(company.snapshots.some(row => row.id === 'META-TTM-2026-06-30'));
});

test('Meta one-time expense normalization and analyst settlement claims each apply once', () => {
  const { company, raw, draft } = fixture('META');
  const before = structuredClone(raw);
  const value = candidate => calculateGuidedDamodaran(canonicalContext(company, raw, candidate), candidate).damodaran;
  const noClaim = {
    ...draft,
    ...metaSettlement,
    damodaran: { ...draft.damodaran, bridge: { ...draft.damodaran?.bridge, otherClaims: 0 } },
  };
  const claim = amount => value({
    ...noClaim,
    damodaran: { ...noClaim.damodaran, bridge: { ...noClaim.damodaran.bridge, otherClaims: amount } },
  });

  const normalized = value(noClaim);
  const gaap = value({ ...noClaim, normalizationDelta: 0 });
  near(normalized.cleanBase.ebitReported, 79380);
  near(normalized.cleanBase.ebitAdj - gaap.cleanBase.ebitAdj, 9890);
  near(normalized.cleanBase.ebitAdj, 79380 + normalized.cleanBase.leaseEbitDelta + normalized.cleanBase.rdEbitDelta + 9890);
  near(normalized.cleanBase.sbcKeptInEbit, 20427 + 21053 - 14537);
  const expenseProxy = claim(9890);
  const grossLimit = claim(18590);
  near(normalized.forecast.goingConcernEV, expenseProxy.forecast.goingConcernEV);
  near(normalized.equityBridge.commonEquity - expenseProxy.equityBridge.commonEquity, 9890);
  near(expenseProxy.equityBridge.commonEquity - grossLimit.equityBridge.commonEquity, 18590 - 9890);
  near(normalized.equityBridge.rawPerShare - expenseProxy.equityBridge.rawPerShare, 9890 / normalized.equityBridge.shares);
  assert.deepEqual(raw, before);
});

test('Meta excludes restricted cash and values the disclosed existing common classes', () => {
  const { company, raw, draft } = fixture('META');
  const result = calculateGuidedDamodaran(canonicalContext(company, raw, draft), draft).damodaran;
  near(result.cleanBase.cashTotal, 11222 + 71227);
  near(result.cleanBase.bookDebtExLeases, 2747 + 80922);
  near(result.cleanBase.operatingLeaseLiabilities, 2522 + 28651);
  assert.equal(metaFiling.financeLeaseLiabilityTotal, null);
  assert.equal(raw.facts.dilutedShares, null);
  assert.equal(raw.unvestedRSUs, null);
  assert.equal(raw.sharesDate, '2026-09-30');
  assert.equal(raw.sharesDate, metaFiling.sharesDate);
  const shareEvidence = metaFiling.evidence.sharesOutstanding;
  const classes = shareEvidence.components;
  assert.match(shareEvidence.locator, /Condensed Consolidated Balance Sheets/);
  assert.deepEqual(Object.keys(classes).sort(), ['Class A', 'Class B']);
  near(classes['Class A'].value, 2214);
  near(classes['Class B'].value, 342);
  near(result.equityBridge.basicShares, 2214 + 342);
  assert.ok(result.equityBridge.warnings.includes('missing-unvested-rsus'));
  assert.match(company.guidedEarningsUpdate.split, /January 19, 2027/);

  const annual = fixture('META', 'annual-reference');
  assert.equal(annual.raw.sharesDate, '2025-12-31');
  near(annual.raw.sharesOutstanding, 2187 + 343);
});

test('Snowflake dated claim archives retain eight history rows and mutually exclusive debt and conversion paths', () => {
  assert.equal(history.companies.SNOW.annual.length, 8);
  assert.ok(history.companies.SNOW.coverage.shortfallReason);
  for (const mode of ['annual-reference', 'ttm']) {
    const { snapshot, draft } = fixture('SNOW', mode);
    const def = claimsDefinition(snapshot);
    const value = calculateCurrent(snapshot, draft);
    assert.ok(snapshot.ebit < 0);
    near(draft.normalizationDelta, 0);
    near(draft.assumptions.targetMargin, .25);
    const convertibles = def.convertibleScenarios;
    assert.equal(convertibles.length, 2);
    near(snapshot.debt, convertibles.reduce((sum, item) => sum + item.carrying, 0));
    assert.equal(value.claimsBridge.conversionChoice, 'principal-only');
    near(value.claimsBridge.allocationShares, def.commonShares + def.employeeAwardShares);
    const converted = calculateCurrent(snapshot, { ...draft, claims: { ...draft.claims, convertibleCase: 'if-converted' } });
    near(
      converted.claimsBridge.allocationShares - value.claimsBridge.allocationShares,
      convertibles.reduce((sum, item) => sum + item.conversionShares, 0),
    );
    near(def.cappedCalls.reduce((sum, item) => sum + item.shares * (item.cap - item.strike), 0), 985.77);
    const high = { ...draft, assumptions: { ...draft.assumptions, otherAssets: draft.assumptions.otherAssets + 150000 } };
    const highValue = calculateCurrent(snapshot, high);
    assert.equal(highValue.claimsBridge.conversionChoice, 'if-converted');
    assert.ok(highValue.claimsBridge.rows.some(row => row.label === 'Capped-call asset scenario' && row.amount > 0));
    assert.ok(claimsSensitivity(snapshot, draft).every(row => Number.isFinite(row.perShare)));
  }
  const { snapshot, draft } = fixture('SNOW');
  near(snapshot.revenue, 4683.946 + 2937.744 - 2187.043);
  near(snapshot.shares, 352.455 + 24.964 + .1);
  near(draft.assumptions.otherAssets, 1984.482 + 370.178);
});

test('Meta normalization and Snowflake filed claims survive deterministic Studio simulation', () => {
  for (const ticker of ['META', 'SNOW']) {
    const { company, raw, snapshot, draft } = fixture(ticker);
    const candidate = ticker === 'META' ? {
      ...draft,
      ...metaSettlement,
      damodaran: { ...draft.damodaran, bridge: { ...draft.damodaran?.bridge, otherClaims: metaSettlement.normalizationDelta } },
    } : draft;
    const context = canonicalContext(company, raw, candidate);
    const value = calculateGuidedDamodaran(context, candidate);
    if (ticker === 'SNOW') {
      const { cleanBase, equityBridge } = value.damodaran;
      near(cleanBase.cashTotal, 1707.187 + 637.508 + 1984.482);
      near(equityBridge.crossHoldings, 352.284 + 5.397);
      assert.equal(equityBridge.otherNonOpAssets, 0);
      assert.equal(equityBridge.pricedConvertibles.length, 2);
    }
    const simulation = simulateCurrent(snapshot, candidate, { trials: 5, seed: 'meta-snow' }, context);
    assert.equal(simulation.accepted, 5);
    for (const draw of simulation.draws) near(draw, value.perShare);
  }
});
