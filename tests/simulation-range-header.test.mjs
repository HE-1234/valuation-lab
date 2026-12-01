// Source and parsed-DOM regression. Static-render bounds and native browser
// bounds are separate evidence; this harness does not implement CSS layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {guideFixture} from './simulation-guide-dom-harness.mjs';
import {setLocale} from '../dist/i18n.js';

test('range header: desktop guide CSS keeps sticky scrolling rules inside desktop scope',()=>{
 const css=fs.readFileSync(new URL('../dist/skins/report.css',import.meta.url),'utf8');
 const start=css.indexOf('/* ---------- simulation: a guide beside each settings tab ---------- */');
 const desktop=css.indexOf('@media (min-width: 761px)',start),end=css.indexOf('  & body .rx-mcg[hidden]',desktop);
 assert.ok(start>=0&&start<desktop&&desktop<end,'The desktop media block exists');
 assert.match(css.slice(desktop,end),/position: sticky; top: 84px; max-height: calc\(100vh - 100px\)/);
 assert.match(css.slice(desktop,end),/overflow: auto; overscroll-behavior: contain; scrollbar-width: thin/);
});

for(const phone of [false,true])test(`range header: ${phone?'phone':'desktop'} completed AAPL 5000 retains count, heading and intro in ordered flow across locales and guide switches`,async()=>{
 const h=guideFixture({research:true,ticker:'AAPL',phone,reduced:true,asyncRun:true});
 try{
  h.get('#mc-tab-growthPremium').click();const sd=h.get('#mc-annual-innovation-sd');sd.value='0.1';sd.dispatch('input');await h.flush();
  h.get('#mc-run').click();await h.flush();assert.equal(h.get('#mc-output').getAttribute('data-result-state'),'current');assert.equal(h.runs.filter(r=>r.config.trials===5000).at(-1).result.accepted,5000);
  const heading=h.root.querySelector('.mc-heading'),count=h.root.querySelector('.mc-count'),intro=h.root.querySelector('.mc-intro'),stage=h.root.querySelector('.mc-output-stage'),title=h.get('#mc-title');
  for(const locale of ['zh-Hans','en','zh-Hans','en']){
   setLocale(locale);await h.flush();h.root.querySelector('.rx-mcg-back').click();await h.flush();h.root.querySelector('.rx-mcg-switch').click();await h.flush();
   assert.equal(h.root.querySelector('.mc-heading'),heading);assert.equal(count.parentElement,heading);assert.equal(title.parentElement.parentElement,heading);assert.equal(intro.parentElement,stage);
   assert.equal(heading.parentElement,stage.parentElement);assert.ok(heading.parentElement.children.indexOf(heading)<stage.parentElement.children.indexOf(stage));
   assert.equal(heading.parentElement.classList.contains('rx-mc-right'),!phone);assert.match(count.textContent,/5,000/);assert.equal(h.get('#mc-trials').value,'5000');
   for(const node of [heading,count,intro])assert.doesNotMatch(node.getAttribute('style')||'',/position\s*:\s*(absolute|fixed)|transform\s*:/);
  }
 }finally{setLocale('en');h.cleanup();}
});
