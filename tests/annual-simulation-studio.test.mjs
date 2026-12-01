import test from 'node:test';
import assert from 'node:assert/strict';
import {setLocale,t} from '../dist/i18n.js';
import {startStrictSimulationWorkspace} from './annual-simulation-dom-harness.mjs';

function control(harness, selector) {
 const input = harness.mc(selector);
 assert.ok(input, `Missing shipped simulation control ${selector}`);
 return input;
}

function edit(harness, selector, value) {
 const input = control(harness, selector);
 input.value = String(value);
 input.dispatch('input');
 return input;
}

function openSimulation(harness) {
 harness.get('[data-annual-view="simulation"]').click();
 assert.ok(harness.visible(control(harness,'#mc-run')));
}

for (const [ticker,locale,shareCoverage] of [['AAPL','en',false],['GOOG','zh-Hans',true]]) {
 test(`Annual Studio ${ticker} mounts one canonical, dated Monte Carlo distribution (${locale})`,async()=>{
  setLocale(locale);
  const h=await startStrictSimulationWorkspace();
  try {
   h.choose(ticker);
   openSimulation(h);
   assert.deepEqual(h.mountErrors.map(({error})=>error.message),[]);
   const mount=h.mounts.at(-1);
   assert.equal(mount.ticker,ticker);
   assert.equal(mount.damodaranContext.options.company.ticker,ticker);
   assert.equal(h.runs.length,0,'Entering a tab does not start Monte Carlo');
   assert.equal(control(h,'#mc-run').textContent,t('simulationManual.run'));
   assert.equal(h.root.querySelectorAll('#research-mc-run, #research-mc-run, #research-mc-capital-policy').length,2);
   control(h,'#mc-tab-sampling').click();
   edit(h,'#mc-trials',7);
   const seed=control(h,'#mc-seed');
   seed.focus();
   edit(h,'#mc-seed',`studio-${ticker}`);
   assert.equal(h.document.activeElement,seed);
   assert.equal(control(h,'#mc-seed'),seed);
   assert.equal(h.runs.length,0);
   control(h,'#mc-run').click();
   assert.equal(h.runs.length,1);
   const {result}=h.runs[0];
   assert.equal(result.valuationEngine,'damodaran-fcff');
   assert.equal(result.timing.discountOrigin,mount.damodaranContext.snapshot.periodEnd);
   assert.equal(result.accepted,7);
   assert.equal(result.bridgeCoverage.complete,shareCoverage);
   assert.equal(result.quote.status,shareCoverage?'ready':'blocked');
   const basis=control(h,'#mc-value-basis');
   assert.deepEqual(basis.querySelectorAll('option').map(option=>option.value),shareCoverage?['enterprise','perShare']:['enterprise']);
   assert.equal(control(h,'#mc-output').getAttribute('data-result-state'),'current');
   assert.ok(control(h,'#mc-chart'));
   control(h,'#mc-export').click();
   const exported=JSON.parse(await h.exports[0].text());
   assert.equal(exported.valuationEngine,'damodaran-fcff');
   assert.equal(exported.config.seed,`studio-${ticker}`);
   control(h,'#mc-reset-distributions').click();
   assert.equal(control(h,'#mc-export').disabled,true);
   control(h,'#mc-undo-reset').click();
   assert.equal(control(h,'#mc-seed').value,`studio-${ticker}`);
   assert.equal(h.runs.length,1);
   const oldRun=control(h,'#mc-run');
   h.choose(ticker==='AAPL'?'GOOG':'AAPL');
   assert.equal(oldRun.isConnected,false);
   oldRun.click();
   assert.equal(h.runs.length,1,'Detached Run cannot start another simulation');
   h.choose(ticker);
   openSimulation(h);
   assert.equal(control(h,'#mc-seed').value,`studio-${ticker}`);
   assert.equal(h.runs.length,1);
  } finally {
   h.cleanup();
   setLocale('en');
  }
 });
}
