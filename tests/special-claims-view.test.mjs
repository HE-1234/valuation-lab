// Synthetic DOM checks for the common Studio claims controls and valuation wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startStudio } from './v7-runtime-harness.mjs';

function selectCompany(studio, ticker) {
  studio.change('#current-company', ticker);
  studio.step(6);
  studio.flush();
}

function changeClaim(studio, path, value) {
  const field = studio.get(`[data-dm-field="${path}"]`);
  assert.ok(field, `${path} must be mounted`);
  field.value = String(value);
  field.oninput?.({ target: field });
  studio.app.dispatchEvent({ type: 'change', target: field });
  studio.flush();
}

const valuation = studio => studio.mounts.at(-1).options.damodaranContext.baseValuation;
const equityBridge = studio => valuation(studio).equityBridge;

test('Guided uses the same claims controls with sourced convertible notes and mandatory preferred stock', async () => {
  const studio = await startStudio();
  selectCompany(studio, 'AAOI');
  assert.equal(equityBridge(studio).perShare, null);
  assert.ok(equityBridge(studio).warnings.includes('missing-cash'));
  assert.ok(equityBridge(studio).pricedConvertibles.some(series => series.value > 0));
  assert.doesNotMatch(studio.get('#guided-results').textContent, /Value withheld/);
  assert.ok(studio.get('[data-dm-field="bridge.pFail"]'));

  selectCompany(studio, 'GOOG');
  assert.ok(Number.isFinite(equityBridge(studio).perShare));
  assert.equal(equityBridge(studio).pricedMandatoryPreferred.length, 2);
  for (const series of equityBridge(studio).pricedMandatoryPreferred) {
    assert.ok(series.dividendPv > 0);
    assert.ok(series.value > series.dividendPv);
  }
  assert.ok(studio.get('[data-dm-field="bridge.pFail"]'));
  assert.equal(studio.get('#bridge-reviewed'), null);
});

test('Guided uses edited distress assumptions in the deterministic bridge and simulation', async () => {
  const studio = await startStudio();
  selectCompany(studio, 'GOOG');
  const original = studio.mounts.at(-1);
  changeClaim(studio, 'bridge.pFail', '20');
  assert.equal(studio.state('GOOG').damodaran.bridge.pFail, 0.20);
  assert.equal(studio.mounts.at(-1).options.damodaranContext.config.bridge.pFail, 0.20);
  assert.equal(equityBridge(studio).pFail, 0.20);
  assert.equal(original.released, true);
  assert.ok(equityBridge(studio).perShare < original.options.damodaranContext.baseValuation.equityBridge.perShare);

  changeClaim(studio, 'bridge.optionAnchor', 'intrinsic-fixed-point');
  assert.equal(studio.mounts.at(-1).options.damodaranContext.config.bridge.optionAnchor, 'intrinsic-fixed-point');
  assert.equal(equityBridge(studio).anchorMode, 'intrinsic-fixed-point');
});

test('Guided restores source cash when a cash override is cleared and retains operating value', async () => {
  const studio = await startStudio();
  selectCompany(studio, 'AAOI');
  const base = valuation(studio).forecast.goingConcernEV;
  assert.ok(Number.isFinite(base));
  assert.equal(equityBridge(studio).perShare, null);

  changeClaim(studio, 'cleanup.cashTotal', '400.125');
  assert.equal(studio.state('AAOI').damodaran.cleanup.cashTotal, 400.125);
  assert.ok(Number.isFinite(equityBridge(studio).perShare));

  changeClaim(studio, 'cleanup.cashTotal', '');
  assert.equal(studio.state('AAOI').damodaran.cleanup.cashTotal, undefined);
  assert.equal(equityBridge(studio).perShare, null);
  assert.ok(Number.isFinite(valuation(studio).forecast.goingConcernEV));
  assert.match(studio.get('#guided-results').textContent, /PER-SHARE VALUE UNAVAILABLE/);
});

test('Guided claims persist separately by company and filing period and can be undone', async () => {
  const studio = await startStudio();
  selectCompany(studio, 'GOOG');
  const latest = studio.state('GOOG').snapshotId;
  const annual = studio.get('#current-snapshot').querySelectorAll('option').find(option => option.value !== latest).value;
  changeClaim(studio, 'bridge.pFail', '15.123');
  studio.change('#current-snapshot', annual);
  studio.step(6);
  studio.flush();
  assert.equal(equityBridge(studio).pFail, 0);
  changeClaim(studio, 'bridge.pFail', '8');

  selectCompany(studio, 'AAPL');
  assert.equal(equityBridge(studio).pFail, 0);
  const reopened = await startStudio({ storage: studio.storage });
  selectCompany(reopened, 'GOOG');
  reopened.change('#current-snapshot', latest);
  reopened.step(6);
  reopened.flush();
  assert.equal(equityBridge(reopened).pFail, 0.15123);
  changeClaim(reopened, 'bridge.pFail', '30');
  reopened.get('#undo-input').click();
  reopened.flush();
  assert.equal(equityBridge(reopened).pFail, 0.15123);
  reopened.change('#current-snapshot', annual);
  reopened.flush();
  assert.equal(equityBridge(reopened).pFail, 0.08);
});

test('Guided displays the equity floor while preserving negative raw value and distressed equity diagnostics', async () => {
  const studio = await startStudio();
  selectCompany(studio, 'GOOG');
  changeClaim(studio, 'wacc.marketDebtOverride', '100000000');
  const bridge = equityBridge(studio);
  assert.equal(bridge.perShare, 0);
  assert.ok(bridge.rawPerShare < 0);
  assert.ok(Number.isFinite(bridge.equityAsCallOption.callPerShare));
  assert.ok(valuation(studio).guardrails.all.some(rule => rule.id === 'G-08'));
  assert.match(studio.get('#guided-results').textContent, /CONDITIONAL EQUITY FLOOR/);
  assert.match(studio.get('#guided-results').textContent, /Equity as a call option/);
});
