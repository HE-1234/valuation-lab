import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocale } from '../dist/i18n.js';
import { startStudio } from './v7-runtime-harness.mjs';
import { startResearchWorkspace } from './research-workspace-harness.mjs';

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
  let annual = await startResearchWorkspace({ filedData: true, storage });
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
    annual = await startResearchWorkspace({ filedData: true, storage });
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

test('Guided can open the matching Year-by-year company without replacing either draft', async () => {
  const annual = await startResearchWorkspace({ filedData: true });
  try {
    annual.choose('TSM');
    annual.input('[data-research-text="notes"]', 'Keep this annual note');
    annual.choose('AAPL');
    const guided = await startStudio({ annualWorkspace: annual });
    guided.change('#current-company', 'TSM');
    // Above the currency-matched risk-free rate, the structured result exposes the recovery CTA.
    guided.input('#g-terminalGrowth', '20');
    const before = JSON.stringify(guided.state('TSM'));
    const button = guided.get('[data-guided-open-annual]');
    assert.ok(button);
    button.click();
    assert.equal(annual.getState().company.ticker, 'TSM');
    assert.equal(annual.getState().draft.notes, 'Keep this annual note');
    assert.deepEqual(annual.navigations, ['renewed']);
    assert.equal(JSON.stringify(guided.state('TSM')), before);
  } finally {
    annual.destroy();
  }
});
