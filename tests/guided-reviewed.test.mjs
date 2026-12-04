import test from 'node:test';
import assert from 'node:assert/strict';
import {mountGuidedDirectory} from '../dist/guided-reviewed.js';
import {researchStorageKey} from '../dist/research-model.js';
import {setLocale} from '../dist/i18n.js';
import {startFiledAnnualWorkspace, studioData, valuationCompanies, currentValuationSnapshot} from './damodaran-workspace-fixture.mjs';
import {minimalDocument} from './research-workspace-harness.mjs';

function withoutStamp(draft) {
 const copy = structuredClone(draft);
 delete copy.updatedAt;
 return copy;
}

test('Guided builds its ready and pending company groups from filings and the verified catalog', () => {
 const document = minimalDocument();
 document.root.innerHTML = '<section id="current"><div id="guided-app"><select id="current-company"><option value="AAPL">Apple</option></select></div></section>';
 const app = document.querySelector('#guided-app');
 const filed = valuationCompanies().map(({ticker,name}) => ({ticker,company:name,readiness:'ready'}));
 app.getCompanyDirectory = () => filed;
 app.chooseCompany = () => assert.fail('Filtering and pending entries must leave the active draft alone');
 const h = mountGuidedDirectory({document,window:new EventTarget(),catalog:studioData('data/atlas-company-catalog-v1.json')});
 const picker = () => document.querySelector('#guided-company-directory');
 try {
  const [ready,pending] = picker().querySelectorAll('optgroup');
  assert.deepEqual(ready.children.map(row => row.value), filed.map(row => row.ticker));
  assert.ok(ready.children.every(row => !row.disabled));
  assert.equal(pending.getAttribute('label'), 'Research pending');
  assert.equal(pending.children.length, 22);
  assert.ok(pending.children.every(row => row.disabled));
  const tickers = pending.children.map(row => row.value);
  assert.deepEqual(tickers, [...tickers].sort((a,b) => a.localeCompare(b,'en')));
  assert.equal(new Set(picker().querySelectorAll('option').map(row => row.value)).size, filed.length + tickers.length);
  setLocale('zh-Hans');
  const search = document.querySelector('#guided-company-search');
  search.value = ' intel foundry ';
  search.oninput();
  assert.equal(picker().querySelector('optgroup').getAttribute('label'), '研究待完成');
  assert.equal(picker().querySelector('option').value, 'INTC');
  assert.ok(picker().querySelector('option').disabled);
  assert.equal(h.choose('INTC'), false);
  assert.equal(h.getSelection(), 'AAPL');
 } finally { h.destroy(); setLocale('en'); }
});

test('reviewed annual cases retain forecast inputs and draft identity through presentation changes', async () => {
 let context;
 const h = await startFiledAnnualWorkspace({simulationMount: (_, options) => { context = options.damodaranContext; }});
 try {
  for (const ticker of ['ARM', 'ASML', 'KLAC', 'MCD', 'NFLX', 'TSM', 'UBER', 'UMC']) {
   h.choose(ticker);
   const company = valuationCompanies().find(row => row.ticker === ticker);
   assert.equal(context.snapshot.id, currentValuationSnapshot(company).id, ticker);
   const latest = withoutStamp(h.getState().draft);
   const result = h.get('#research-results').textContent;
   const writes = h.writes.length;
   let notifications = 0;
   h.setPresentation(() => notifications++);
   for (const panel of ['notes', 'annual', 'terminal', 'timing', 'claims']) {
    h.selectEditor(panel);
    h.selectView('result');
    h.selectMobile('inputs');
   }
   assert.ok(notifications > 0);
   assert.deepEqual(withoutStamp(h.getState().draft), latest, ticker);
   assert.equal(h.writes.length, writes, 'presentation leaves the saved draft alone');
   assert.equal(h.get('#research-results').textContent, result);
   h.setPresentation(null);
  }
 } finally { h.destroy(); }
});

test('pending entries never inherit a previous operating result or editable forecast', async () => {
 const h = await startFiledAnnualWorkspace();
 try {
  h.choose('NFLX');
  let called = 0;
  h.setPresentation(() => called++);
  h.choose('INTC');
  assert.equal(h.getState().readiness, 'research-pending');
  assert.equal(h.getState().draft, null);
  assert.equal(h.get('#research-results'), null);
  assert.equal(h.get('[data-year-field]'), null);
  assert.ok(called >= 2);
  h.choose('UBER');
  assert.equal(h.getState().company.ticker, 'UBER');
  assert.ok(h.get('#research-results'));
 } finally { h.destroy(); }
});

test('an annual forecast edit persists exactly across company switches and Undo', async () => {
 const h = await startFiledAnnualWorkspace();
 try {
  h.choose('NFLX');
  const before = withoutStamp(h.getState().draft);
  const result = h.get('#research-results').textContent;
  const nextMargin = 31.23456789 / 100;
  h.setPresentation(() => {});
  h.input('#annual-year-margin', '31.23456789');
  const edited = withoutStamp(h.getState().draft);
  assert.equal(edited.annual[0].margin, nextMargin);
  assert.notEqual(h.get('#research-results').textContent, result);
  h.choose('UBER');
  h.choose('NFLX');
  assert.deepEqual(withoutStamp(h.getState().draft), edited);
  h.action('undo-edit');
  assert.deepEqual(withoutStamp(h.getState().draft), before);
 } finally { h.destroy(); }
});

test('an invalid saved draft stays unchanged through presentation and locale changes', async () => {
 const template = await startFiledAnnualWorkspace();
 template.choose('NFLX');
 const key = researchStorageKey(template.getState().company);
 template.destroy();
 const raw = '{"unfinished":';
 const storage = new Map([[key, raw]]);
 const h = await startFiledAnnualWorkspace({storage});
 try {
  h.choose('NFLX');
  const error = h.getState().identityError;
  assert.ok(error);
  h.setPresentation(() => {});
  h.selectEditor('claims');
  setLocale('zh-Hans');
  assert.equal(storage.get(key), raw);
  assert.equal(h.getState().identityError, error);
 } finally { setLocale('en'); h.destroy(); }
});
