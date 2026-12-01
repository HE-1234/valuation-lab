// Minimal DOM handler coverage; not browser, touch or screen-reader verification.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {startStudio} from './v7-runtime-harness.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const source=fs.readFileSync(new URL('../dist/guided.js',import.meta.url),'utf8');
const current=h=>{
 h.flush();
 return h.mounts.at(-1).options.damodaranContext.baseValuation;
};

test('flexible view: the default holds five years and horizon stays independent of maturity',async()=>{
 const h=await startStudio();
 assert.equal(h.get('#growth-path-mode').value,'maintain5');
 assert.equal(h.state().assumptions.years,10);
 const a=structuredClone(h.state().assumptions),initial=current(h);
 assert.ok(initial.forecast.rows.slice(0,5).every(row=>row.growth===a.growth));
 near(initial.forecast.rows.at(-1).growth,a.terminalGrowth);
 for(const horizon of [3,12,30]){
  h.change('#guided-horizon',horizon);
  assert.equal(h.focus(),h.get('#guided-horizon'));
  assert.equal(current(h).forecast.rows.length,horizon);
  assert.match(h.get('#guided-results').textContent,new RegExp(horizon+'-year FCFF'));
 }
 h.change('#guided-horizon',12);
 h.change('#growth-fade-start',5);
 h.change('#growth-maturity',9);
 assert.equal(h.focus(),h.get('#growth-maturity'));
 const v=current(h);
 assert.deepEqual(h.state().assumptions,{...a,years:12});
 assert.equal(h.state().damodaran.growth.maturityYear,9);
 near(v.forecast.rows[5].growth,a.growth+(a.terminalGrowth-a.growth)/4);
 assert.ok(v.forecast.rows.slice(8).every(row=>row.growth===a.terminalGrowth));
 assert.match(h.get('#growth-scale').textContent,/In year 9/);
 assert.match(h.get('#growth-scale').textContent,/Forecast net reinvestment totals/);
 assert.match(h.get('#growth-scale').textContent,/Mature marginal ROIC/);
 // A maturity year (up to 15) past the horizon extends the forecast to reach it.
 h.change('#growth-maturity',13);
 assert.equal(h.get('#growth-maturity').value,'13');
 assert.equal(h.state().assumptions.years,13);
 assert.equal(h.state().damodaran.growth.maturityYear??h.state().assumptions.years,13);
});

test('flexible view: explicit annual inputs preserve focus, enforce bounds, clear stale outputs and persist',async()=>{
 const h=await startStudio();
 h.change('#growth-path-mode','annual5');
 assert.equal(h.app.querySelectorAll('[data-annual-growth]').length,4);
 h.change('#guided-horizon',20);
 const input=h.get('#growth-year-3');
 input.focus();
 h.input('#growth-year-3','22.5');
 assert.equal(current(h).forecast.rows[2].growth,.225);
 assert.equal(h.get('#growth-year-3'),input);
 assert.equal(h.focus(),input);
 assert.ok(h.get('[data-history="growth"]'));
 for(const invalid of ['', '-100', '-105']){
  h.input('#growth-year-3',invalid);h.flush();
  assert.match(h.get('#guided-results').textContent,/Value withheld/i);
  assert.equal(h.get('#simulation-lab').innerHTML,'');
  assert.match(h.get('#growth-scale').textContent,/unavailable/);
  h.input('#growth-year-3','22.5');
  assert.equal(current(h).forecast.rows[2].growth,.225);
  assert.equal(h.get('.valuation-unavailable'),null);
 }
 const restored=await startStudio({storage:h.storage});
 assert.equal(restored.get('#growth-year-3').value,'22.5');
 assert.equal(restored.state().assumptions.years,20);
 assert.equal(restored.get('#growth-path-mode').value,'annual5');
 const p=structuredClone(restored.state().operatingProfile);
 restored.change('#growth-maturity',15);
 assert.deepEqual(restored.state().operatingProfile,p);
 restored.change('#current-company','MSFT');
 restored.change('#current-company','AAPL');
 assert.equal(restored.state().assumptions.years,20);
 assert.equal(restored.state().damodaran.growth.maturityYear,15);
 assert.deepEqual(restored.state().operatingProfile,p);
});

test('flexible view: path Undo restores path and horizon, keeping later annual and narrative edits',async()=>{
 const h=await startStudio();
 h.change('#growth-path-mode','immediate');
 h.input('#g-growth','23');
 h.step(1);
 h.input('#note-today','Keep this story');
 h.step(2);
 h.get('#undo-growth-path').click();
 assert.equal(h.state().operatingProfile,undefined);
 assert.equal(h.state().assumptions.growth,.23);
 assert.equal(h.state().notes.today,'Keep this story');
 h.change('#growth-path-mode','annual5');
 h.change('#growth-explicit-years',3);
 const profile=structuredClone(h.state().operatingProfile);
 h.change('#guided-horizon',20);
 h.input('#growth-year-2','31');
 h.get('#undo-growth-path').click();
 assert.equal(h.state().assumptions.years,10);
 assert.deepEqual(h.state().operatingProfile,{...profile,subsequentGrowth:[.31,...profile.subsequentGrowth.slice(1)]});
 assert.equal(current(h).forecast.rows[1].growth,.31);
});

test('flexible view: AAOI uses the latest filing with the same open path and horizon controls',async()=>{
 const h=await startStudio();
 h.change('#current-company','AAOI');
 const initial=h.state('AAOI'),initialValuation=current(h);
 assert.equal(initial.snapshotId,'AAOI-TTM-2026-09-30');
 assert.equal(h.get('#growth-path-mode').value,'maintain5');
 assert.equal(h.get('#operating-profile'),null);
 h.change('#guided-horizon',20);
 assert.equal(current(h).forecast.rows.length,20);
 h.get('#undo-growth-path').click();
 assert.deepEqual(h.state('AAOI').assumptions,initial.assumptions);
 assert.deepEqual(current(h).forecast.rows,initialValuation.forecast.rows);
});

test('flexible view: matching FY research reloads the usual inputs and Undo restores a full explicit draft',async()=>{
 const h=await startStudio();
 h.change('#current-company','AMZN');
 h.change('#current-snapshot','AMZN-CURRENT-2025-12-31');
 h.change('#guided-horizon',20);
 h.change('#growth-path-mode','full-explicit');
 h.input('#growth-year-5','11');
 const prior=h.state('AMZN');
 assert.equal(current(h).forecast.rows[4].growth,.11);
 h.get('#load-base-case').click();
 const loaded=h.state('AMZN');
 assert.equal(loaded.operatingProfile,undefined);
 assert.equal(loaded.damodaran,undefined);
 assert.equal(loaded.assumptions.years,10);
 assert.equal(current(h).forecast.rows.length,10);
 h.get('#undo-base-case').click();
 assert.deepEqual(h.state('AMZN').operatingProfile,prior.operatingProfile);
 assert.deepEqual(h.state('AMZN').assumptions,prior.assumptions);
 assert.deepEqual(h.state('AMZN').damodaran,prior.damodaran);
 assert.equal(current(h).forecast.rows[4].growth,.11);
});

test('flexible view: annual ledger and exported path match the model and controls retain accessible labels',async()=>{
 const h=await startStudio();
 h.change('#current-company','GOOG');
 h.change('#growth-path-mode','annual5');
 h.change('#growth-explicit-years',3);
 h.input('#growth-year-2','20');
 h.input('#growth-year-3','15');
 h.change('#guided-horizon',15);
 h.step(7);
 const detail=h.get('#forecast-detail');
 for(const label of ['Closing NOL','Invested capital','Implied ROIC','WACC'])assert.ok(detail.textContent.includes(label));
 assert.ok(detail.querySelectorAll('table').every(t=>!!t.querySelector('caption')));
 h.get('#freeze-current').click();
 const saved=JSON.parse(await h.downloads.at(-1).text()),v=current(h);
 assert.equal(saved.result.rows.length,15);
 assert.equal(saved.result.operatingProfile.annualPath.length,15);
 assert.deepEqual(saved.draft.operatingProfile,h.state('GOOG').operatingProfile);
 assert.deepEqual(saved.result.damodaran.forecast.rows,v.forecast.rows);
 near(saved.result.perShare,v.equityBridge.perShare);
 h.step(2);
 for(const id of ['growth-path-mode','growth-fade-start','growth-maturity','growth-year-2','growth-year-3']){
  const el=h.get('#'+id);
  assert.ok(h.app.querySelectorAll('label').some(l=>l.getAttribute('for')===id));
  assert.ok(h.get('#'+el.getAttribute('aria-describedby')));
 }
 const css=fs.readFileSync(new URL('../dist/studio.css',import.meta.url),'utf8');
 assert.match(css,/\.growth-path-controls select\{[^}]*min-height:46px[^}]*font-size:16px/);
 assert.match(css,/\.annual-growth-inputs\{[^}]*minmax\(0,1fr\)/);
 assert.match(css,/@media\(max-width:480px\)\{\.growth-path-selects\{grid-template-columns:minmax\(0,1fr\)/);
 assert.doesNotMatch(source,/id="growth[^" ]*"[^>]*type="checkbox"/);
});
