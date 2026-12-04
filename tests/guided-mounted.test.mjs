import test from 'node:test';
import assert from 'node:assert/strict';
import {startStudio} from './v7-runtime-harness.mjs';
import {studioData} from './damodaran-workspace-fixture.mjs';
import {minimalDocument} from './research-workspace-harness.mjs';
import {mountGuidedDirectory} from '../dist/guided-reviewed.js';
const visible=node=>!!node&&!node.hidden&&(!node.parentElement||visible(node.parentElement));
async function mounted(){
 const legacy=await startStudio();
 const document=minimalDocument(),body=document.createElement('body'),page=document.createElement('section');
 document.root=body;document.body=body;body.dataset.workspacePage='current';page.id='current';
 body.appendChild(page);page.appendChild(legacy.app);
 const controller=mountGuidedDirectory({document,window:legacy.window,catalog:studioData('data/atlas-company-catalog-v1.json')});
 assert.ok(controller,'the directory mounts with Guided alone');
 const activate=pageName=>{body.dataset.workspacePage=pageName;legacy.window.dispatchEvent(new legacy.CustomEvent('valuation:page-activate',{detail:{page:pageName}}));};
 return {legacy,controller,activate,close(){controller.destroy();},get:s=>document.querySelector(s)};
}
test('supported legacy harness dispatches real ready/render events and preserves listener semantics',async()=>{
 const h=await startStudio();assert.ok(h.get('#current-company'));
 let render=0;const listener=()=>render++;h.window.addEventListener('valuation:guided-render',listener,{once:true});
 h.app.chooseCompany('MSFT');h.app.chooseCompany('AAPL');assert.equal(render,1);
 const event=new h.CustomEvent('cancelable',{detail:{company:'AAPL'},cancelable:true});
 h.window.addEventListener('cancelable',e=>e.preventDefault());assert.equal(h.window.dispatchEvent(event),false);assert.equal(event.detail.company,'AAPL');
});
test('actual JSON import updates the directory and survives leaving and returning to Guided',async()=>{
 const h=await mounted();h.controller.choose('AAPL');
 const imported=structuredClone(h.legacy.library.companies.find(c=>c.ticker==='AAPL'));imported.ticker='QAIMPORT';imported.name='Distinct imported company';
 const file=h.get('#current-import-file');assert.ok(file,'actual import control');file.files=[{size:10000,text:async()=>JSON.stringify(imported)}];await file.onchange({target:file});assert.match(h.get('#current-import-status').textContent,/Imported on this device/);
 assert.equal(h.get('#current-company').value,'QAIMPORT');assert.equal(h.controller.getSelection(),'QAIMPORT');assert.equal(h.get('#guided-company-directory').value,'QAIMPORT');
 assert.match(h.get('#guided-company-directory').textContent,/Distinct imported company/);
 h.activate('workbench');h.activate('current');
 assert.equal(h.controller.getSelection(),'QAIMPORT');assert.equal(h.get('#current-company').value,'QAIMPORT');assert.equal(h.legacy.app.hidden,false);
 h.controller.choose('UBER');h.controller.choose('QAIMPORT');assert.equal(h.get('#current-company').value,'QAIMPORT');h.close();
});
test('import replacing a filed ticker updates the Guided company name and keeps one directory entry',async()=>{
 const h=await mounted();const imported=structuredClone(h.legacy.library.companies[0]);imported.ticker='UBER';imported.name='User imported Uber';
 const file=h.get('#current-import-file');file.files=[{size:10000,text:async()=>JSON.stringify(imported)}];await file.onchange({target:file});assert.match(h.get('#current-import-status').textContent,/Imported on this device/);
 h.controller.choose('UBER');assert.equal(h.get('#guided-company-directory').value,'UBER');assert.equal(h.legacy.app.hidden,false);
 const entries=h.get('#guided-company-directory').querySelectorAll('[value="UBER"]');
 assert.equal(entries.length,1);assert.match(entries[0].textContent,/User imported Uber/);h.close();
});
test('a disabled pending result leaves the active case and its controls available',async()=>{
 const h=await mounted();try{
  h.controller.choose('NVMI');
  const draft=h.legacy.state('NVMI'),search=h.get('#guided-company-search');
  search.value=' intel foundry ';search.oninput();
  assert.ok(h.get('#guided-company-directory').querySelector('[value="INTC"]').disabled);
  assert.equal(h.controller.choose('INTC'),false);
  assert.equal(h.controller.getSelection(),'NVMI');
  assert.deepEqual(h.legacy.state('NVMI'),draft);
  assert.equal(h.get('#current-company').value,'NVMI');assert.equal(h.legacy.app.hidden,false);
  h.legacy.step(6);assert.ok(visible(h.get('#editor-group-6')));
  assert.ok(visible(h.get('[data-guided-damodaran-editor="6"]')));
 }finally{h.close();}
});
test('Guided navigation selects the mobile result and keeps the forecast tab usable',async()=>{
 const h=await mounted();try{
  h.controller.choose('NFLX');h.legacy.step(6);
  const mobile=h.get('button[data-mobile-view="result"]');mobile.click();
  assert.equal(h.legacy.get('.guided-screen').dataset.mobileView,'result');assert.equal(mobile.getAttribute('aria-pressed'),'true');
  const forecast=h.get('[data-workspace-view="result"]');forecast.focus();forecast.click();
  assert.equal(forecast.getAttribute('aria-selected'),'true');assert.ok(visible(h.get('#guided-pane-result')));
 }finally{h.close();}
});
test('filed companies mount all six live steps without changing financial inputs',async()=>{
 const h=await mounted();try{
  for(const ticker of ['ARM','ASML','MCD','NFLX','TSM','UBER','UMC']){
   h.controller.choose(ticker);const before=h.legacy.state(ticker);
   for(let step=1;step<=6;step++){
    h.legacy.step(step);
    assert.equal(h.legacy.state(ticker).step,step,ticker);
    assert.ok(visible(h.get('#editor-group-'+step)));
   }
   const after=h.legacy.state(ticker);
   assert.deepEqual(after.assumptions,before.assumptions);assert.deepEqual(after.damodaran,before.damodaran);
   assert.equal(after.normalizationDelta,before.normalizationDelta);
  }
 }finally{h.close();}
});
