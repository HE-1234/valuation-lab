import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocale } from '../dist/i18n.js';
import { startStudio } from './v7-runtime-harness.mjs';
import { fetchStudioData, startFiledAnnualWorkspace, studioData } from './damodaran-workspace-fixture.mjs';

const claimsInput = path => `[data-dm-field="${path}"]`;

function editSharedControl(workspace, path, value) {
  const input = workspace.get(claimsInput(path));
  assert.ok(input, path);
  input.value = String(value);
  // The compact test DOM does not bubble native events to the root listener.
  workspace.root.dispatch('change', { target: input });
}

test('shared Year-by-year claims keep exact assumption precision across locale, export, and reload', async () => {
  const storage = new Map();
  // The June filing leaves market debt unresolved. Keep the scenario on that
  // baseline even when a newer filing provides enough data to derive market debt.
  const universe = studioData('data/current-universe.json');
  const apple = universe.companies.find(company => company.ticker === 'AAPL');
  const june = apple.snapshots.find(snapshot => snapshot.id === 'AAPL-TTM-2026-06-27');
  assert.ok(june);
  apple.snapshots = [june];
  apple.currentSnapshotId = june.id;
  const fetcher = async path => path === './data/current-universe.json'
    ? { ok: true, json: async () => structuredClone(universe) }
    : fetchStudioData(path);
  const mount = () => startFiledAnnualWorkspace({ fetcher, storage });
  let annual = await mount();
  try {
    annual.choose('AAPL');
    annual.selectEditor('claims');
    const original = annual.getState().valuation;
    assert.ok(Number.isFinite(original.forecast.goingConcernEV));
    assert.equal(original.equityBridge.perShare, null);
    assert.ok(original.equityBridge.warnings.includes('missing-market-debt'));
    assert.match(annual.get('#annual-editor-panel-claims').textContent, /Employee stock options/);

    // Scenario input only, never a reported value or a company preset.
    const debtOverride = 92125.123456789;
    editSharedControl(annual, 'wacc.marketDebtOverride', debtOverride);
    assert.equal(annual.getState().draft.damodaran.wacc.marketDebtOverride, debtOverride);
    const updated = annual.getState().valuation;
    assert.equal(updated.forecast.goingConcernEV, original.forecast.goingConcernEV);
    assert.equal(updated.equityBridge.marketDebt, debtOverride);
    assert.ok(Number.isFinite(updated.equityBridge.perShare));
    assert.doesNotMatch(annual.get('#research-results').textContent, /Market debt is unavailable/);

    setLocale('zh-Hans');
    assert.match(annual.get('#annual-editor-panel-claims').textContent, /员工股票期权/);
    assert.equal(annual.getState().draft.damodaran.wacc.marketDebtOverride, debtOverride);
    annual.action('export');
    assert.equal(annual.downloads.at(-1).value.equityBridge.marketDebt, debtOverride);

    annual.destroy();
    annual = await mount();
    annual.choose('AAPL');
    assert.equal(annual.getState().draft.damodaran.wacc.marketDebtOverride, debtOverride);
    assert.equal(annual.getState().valuation.equityBridge.perShare, updated.equityBridge.perShare);
    editSharedControl(annual, 'wacc.marketDebtOverride', '');
    assert.equal(annual.getState().valuation.equityBridge.perShare, null);
    assert.ok(annual.getState().valuation.equityBridge.warnings.includes('missing-market-debt'));
  } finally {
    annual.destroy();
    setLocale('en');
  }
});

test('Guided shows the guardrail for NBIS and TSM without a link to the retired tab', async () => {
  const guided = await startStudio();
  for (const ticker of ['NBIS', 'TSM']) {
    guided.change('#current-company', ticker);
    guided.input('#g-terminalGrowth', '20');
    assert.ok(guided.get('.valuation-unavailable'), ticker);
    assert.equal(guided.get('[data-guided-open-annual]'), null, ticker);
    assert.equal(guided.get('#current-company').value, ticker);
  }
});
