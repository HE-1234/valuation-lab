import test from 'node:test';
import assert from 'node:assert/strict';
import {setLocale} from '../dist/i18n.js';
import {startFiledAnnualWorkspace, studioData, valuationCompanies, currentValuationSnapshot} from './damodaran-workspace-fixture.mjs';

function editShared(workspace, path, value) {
 const field = workspace.get(`[data-dm-field="${path}"]`);
 assert.ok(field, path);
 field.value = String(value);
 workspace.root.dispatch('change', {target: field});
}

test('TSM uses the latest ordinary-share filing and leaves the dated research exhibit intact', async () => {
 const archive = studioData('data/studio-research-presets-2026-10-17-v1.json');
 const preset = archive.presets.find(row => row.ticker === 'TSM');
 assert.equal(preset.bridgeInputs.customerReceiptClaim, 291101.8);
 const company = valuationCompanies().find(row => row.ticker === 'TSM');
 const snapshot = currentValuationSnapshot(company);
 const h = await startFiledAnnualWorkspace();
 try {
  h.choose('TSM');
  const valuation = h.getState().valuation;
  assert.equal(valuation.cleanBase.revenue0, snapshot.revenue);
  assert.equal(valuation.cleanBase.leaseEbitDelta, 0, 'lease expense is already reflected in operating income');
  assert.equal(valuation.equityBridge.basicShares, snapshot.sharesOutstanding);
  assert.equal(valuation.equityBridge.shares, snapshot.sharesOutstanding, 'issued RSUs are already counted');
  assert.equal(valuation.equityBridge.perAdr, 5 * valuation.equityBridge.perOrdinaryShare);
  assert.equal(valuation.referenceQuote.currency, 'TWD');
  assert.ok(valuation.referenceQuote.price > 0);
  assert.deepEqual(studioData('data/studio-research-presets-2026-10-17-v1.json'), archive);
 } finally { h.destroy(); }
});

test('FY and TTM selections use separate filing bases without changing authored annual rows', async () => {
 const h = await startFiledAnnualWorkspace();
 try {
  const company = valuationCompanies().find(row => row.ticker === 'AMZN');
  h.choose(company.ticker);
  const defaultRevenue = h.getState().valuation.cleanBase.revenue0;
  const annualRows = h.getState().draft.annual;
  const picker = h.get('#annual-base-period');
  assert.equal(picker.value, 'ttm');
  assert.equal(defaultRevenue, currentValuationSnapshot(company).revenue);
  h.change('#annual-base-period', 'annual');
  assert.ok(h.getState().valuation.cleanBase.revenue0 > 0);
  assert.notEqual(h.getState().valuation.cleanBase.revenue0, defaultRevenue);
  assert.deepEqual(h.getState().draft.annual, annualRows);
  h.change('#annual-base-period', 'ttm');
  assert.equal(h.getState().valuation.cleanBase.revenue0, defaultRevenue);
 } finally { h.destroy(); }
});

test('saved annual forecast inputs and notes persist through reopening the workspace', async () => {
 const storage = new Map();
 const h = await startFiledAnnualWorkspace({storage});
 h.choose('TSM');
 h.input('#annual-year-margin', '43.0123456789');
 h.input('#research-notes', 'Keep my dated assumptions');
 const saved = h.getState().draft;
 h.destroy();
 const reopened = await startFiledAnnualWorkspace({storage});
 try {
  reopened.choose('TSM');
  assert.deepEqual(reopened.getState().draft, saved);
  assert.equal(reopened.getState().draft.annual[0].margin, 43.0123456789 / 100);
  assert.equal(reopened.getState().draft.notes, 'Keep my dated assumptions');
 } finally { reopened.destroy(); }
});

test('the market-debt shortfall stays visible and Undo removes a temporary analyst override', async () => {
 const h = await startFiledAnnualWorkspace();
 try {
  h.choose('AAPL');
  const base = h.getState().valuation;
  assert.ok(Number.isFinite(base.forecast.goingConcernEV));
  assert.equal(base.equityBridge.perShare, null);
  assert.ok(base.equityBridge.warnings.includes('missing-market-debt'));
  h.selectEditor('terminal');
  editShared(h, 'wacc.marketDebtOverride', 60000);
  const edited = h.getState().valuation;
  assert.equal(edited.equityBridge.marketDebt, 60000);
  assert.ok(Number.isFinite(edited.equityBridge.perShare));
  h.action('undo-edit');
  assert.equal(h.getState().valuation.equityBridge.perShare, null);
 } finally { h.destroy(); }
});

test('complete negative equity preserves signed value and exposes the bilingual zero-floor guardrail', async () => {
 const h = await startFiledAnnualWorkspace();
 try {
  h.choose('GOOG');
  const before = h.getState().valuation;
  assert.ok(before.equityBridge.perShare > 0);
  h.selectEditor('terminal');
  editShared(h, 'wacc.marketDebtOverride', 1e9);
  const stressed = h.getState().valuation;
  assert.ok(stressed.equityBridge.rawPerShare < 0);
  assert.equal(stressed.equityBridge.perShare, 0);
  assert.ok(stressed.guardrails.all.some(finding => finding.id === 'G-08'));
  assert.match(h.get('#research-results').textContent, /floored at zero/);
  setLocale('zh-Hans');
  assert.match(h.get('#research-results').textContent, /每股显示值按零计/);
  h.action('undo-edit');
  assert.equal(h.getState().valuation.equityBridge.perShare, before.equityBridge.perShare);
 } finally { setLocale('en'); h.destroy(); }
});
