import test from 'node:test';
import assert from 'node:assert/strict';
import {guidedCompanyGroups, REVIEW_STEPS} from '../dist/guided-reviewed.js';
import {researchStorageKey} from '../dist/research-model.js';
import {setLocale} from '../dist/i18n.js';
import {startFiledAnnualWorkspace, valuationCompanies, currentValuationSnapshot} from './damodaran-workspace-fixture.mjs';

function withoutStamp(draft) {
 const copy = structuredClone(draft);
 delete copy.updatedAt;
 return copy;
}

test('directory includes every filed company and keeps pending research separate', async () => {
 const h = await startFiledAnnualWorkspace();
 try {
  const directory = h.getDirectory();
  const readiness = new Map(directory.map(entry => [entry.ticker, entry.readiness]));
  for (const company of valuationCompanies()) assert.equal(readiness.get(company.ticker), 'ready', company.ticker);
  assert.equal(readiness.get('INTC'), 'research-pending');
  const originals = h.library.companies.map(company => company.ticker);
  const groups = guidedCompanyGroups([...directory, {ticker: 'FUTURE', readiness: 'ready'}], originals);
  assert.ok(groups.reviewed.some(company => company.ticker === 'FUTURE'));
  const count = directory.length;
  directory.length = 0;
  assert.equal(h.getDirectory().length, count, 'directory is a defensive copy');
 } finally { h.destroy(); }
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
   for (const step of REVIEW_STEPS) {
    h.selectEditor(step.panels[0]);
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
