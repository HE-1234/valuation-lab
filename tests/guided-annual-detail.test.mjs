import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fetchReviewedAnnualCases} from '../dist/annual-company-library.js';
import {
 draftFor, guidedDamodaranContext, loadResearchedBaseCase, markDraftEdited, researchCaseFor, safeDraft,
} from '../dist/current-model.js';
import {marginPathIssues, marginAtYear} from '../dist/margin-path.js';
import {taxPathIssues} from '../dist/tax-path.js';
import {capitalPathIssues} from '../dist/capital-efficiency.js';
import {resolveDriverPath} from '../dist/damodaran-fcff.js';
import translations from '../dist/locales/guided-case-pairs.js';

const readDist = async path => JSON.parse(await readFile(new URL(`../dist/${path}`, import.meta.url), 'utf8'));
const [library, universe, renewed, increments] = await Promise.all([
 readDist('data/company-base-cases.json'), readDist('data/current-universe.json'),
 readDist('data/renewed-research-2026-10-17/cases.json'),
 fetchReviewedAnnualCases(async path => ({ok:true, json:() => readDist(path.replace(/^\.\//, ''))})),
]);
const companyFor = ticker => universe.companies.find(c => c.ticker === ticker);
const rawFor = (company, id) => company.snapshots.find(raw => raw.id === id);
const load = (c, raw, cases = library, options) => loadResearchedBaseCase(
 {...draftFor(c, raw), cutoff:cases.asOf}, c, raw, cases, options,
);
const saved = draft => JSON.parse(JSON.stringify(draft));
const translationsByEnglish = new Map(translations);

test('converted base cases retain full-year source inputs and exact reason translations', () => {
 const converted = new Map();
 for (const [ticker, entry] of Object.entries(library.companies)) {
  for (const target of [entry, ...Object.values(entry.bySnapshot ?? {})]) {
   const d = target.annualDetail;
   if (!d) continue;
   assert.ok(!converted.has(ticker), ticker);
   converted.set(ticker, d);
   if (d.basis.mode !== 'research-anchor') {
    assert.equal(target.snapshotId, d.snapshotId, ticker);
    const company = companyFor(ticker);
    const raw = rawFor(company, d.snapshotId);
    assert.ok(researchCaseFor(library, company, raw)?.annualDetail, ticker);
   } else {
    assert.equal(target, entry, ticker);
    assert.equal(rawFor(companyFor(ticker), d.snapshotId), undefined);
   }
  }
 }
 assert.equal(converted.size, 36);
 for (const c of [...renewed.companies, ...increments]) {
  const d = converted.get(c.ticker);
  assert.ok(d, c.ticker);
  const rows = c.annual.slice(0, 15);
  const growth = rows.map((row, i) => row.revenue / (i === 0 ? c.anchor.revenue : rows[i - 1].revenue) - 1);
  assert.deepEqual([d.assumptions.growth, ...d.operatingProfile.subsequentGrowth], growth, c.ticker);
  assert.equal(d.assumptions.years, c.annual.length, c.ticker);
  assert.equal(d.assumptions.wacc, rows[0].wacc, c.ticker);
  assert.equal(d.assumptions.terminalROIC, c.terminal.ROIC, c.ticker);
  assert.deepEqual(d.marginPath.nearTermMargins, rows.map(r => r.operatingMargin), c.ticker);
  assert.deepEqual(d.taxPath.yearlyTaxRates, rows.map(r => r.taxRate), c.ticker);
  assert.deepEqual(d.capitalPath.yearlyReinvestment, rows.map(r => r.reinvestment), c.ticker);
  assert.deepEqual(marginPathIssues({...d.marginPath, startMargin:0, terminalMargin:d.assumptions.targetMargin}), []);
  assert.deepEqual(taxPathIssues(d.taxPath,d.assumptions.tax), []);
  assert.deepEqual(capitalPathIssues(d.capitalPath), []);
  assert.match(d.rationale.wacc, /first full year's WACC/);
  for (const reason of Object.values(d.rationale)) assert.match(translationsByEnglish.get(reason) ?? '', /[\p{Script=Han}]/u, c.ticker);
 }
});

test('exact snapshot loads annual paths through the Guided context and survives a saved round trip', () => {
 const c = companyFor('MU');
 const raw = rawFor(c, library.companies.MU.snapshotId);
 assert.ok(researchCaseFor(library,c,raw,{allowEarlier:false})?.annualDetail);
 const draft = load(c,raw);
 const detail = library.companies.MU.annualDetail;
 const {config} = guidedDamodaranContext(c,raw,draft);
 assert.equal(draft.assumptionProvenance.annualDetail,true);
 assert.equal(draft.assumptionProvenance.rationale.wacc,detail.rationale.wacc);
 assert.deepEqual(config.operating.growth.explicitYears,[detail.assumptions.growth,...detail.operatingProfile.subsequentGrowth]);
 assert.deepEqual(config.operating.margin,detail.marginPath.nearTermMargins);
 assert.deepEqual(config.operating.taxRate,detail.taxPath.yearlyTaxRates);
 assert.deepEqual(config.operating.directReinvestment,detail.capitalPath.yearlyReinvestment);
 assert.equal(config.wacc.mode,'scalar-override');
 assert.equal(config.wacc.wacc1,detail.assumptions.wacc);
 assert.ok(config.operating.growth.explicitYears.some((growth,i)=>growth<0&&config.operating.directReinvestment[i]>0));
 const restored = safeDraft(saved(draft),c,raw,{baseCases:library});
 assert.equal(restored.assumptionProvenance.userEdited,false);
 assert.equal(restored.assumptionProvenance.annualDetail,true);
 assert.deepEqual(restored.capitalPath,detail.capitalPath);
 const edited = saved(draft);
 edited.taxPath.yearlyTaxRates[0] += .01;
 assert.equal(safeDraft(edited,c,raw,{baseCases:library}).assumptionProvenance.userEdited,true);
});

test('a same-baseline date fallback loads detail and an older-baseline fallback drops all paths', () => {
 const c = companyFor('TSM');
 const raw = rawFor(c,library.companies.TSM.snapshotId);
 assert.equal(researchCaseFor(library,c,raw).researchBasis?.sameBaseline,true);
 assert.equal(load(c,raw).assumptionProvenance.annualDetail,true);

 const apple = companyFor('AAPL');
 const {bySnapshot, ...beforeRefresh} = library.companies.AAPL;
 const olderOnly = {...library,companies:{AAPL:beforeRefresh}};
 const newer = rawFor(apple,apple.currentSnapshotId);
 const choice = researchCaseFor(olderOnly,apple,newer);
 assert.equal(choice.researchBasis?.sameBaseline,false);
 assert.equal(choice.researchBasis?.snapshotId,beforeRefresh.snapshotId);
 const draft = load(apple,newer,olderOnly);
 assert.equal(draft.assumptions.growth,choice.assumptions.growth);
 for (const key of ['annualDetail','operatingProfile','marginPath','taxPath','capitalPath']) {
  assert.equal(draft[key],undefined,key);
 }
 assert.equal(draft.assumptionProvenance.annualDetail,undefined);
});

test('malformed detail is discarded while the exact scalar case stays usable', () => {
 const c = companyFor('MU');
 const raw = rawFor(c,library.companies.MU.snapshotId);
 const invalidEdits = [
  d => { d.operatingProfile.subsequentGrowth.length -= 1; },
  d => { delete d.marginPath.nearTermMargins[1]; },
  d => { d.taxPath.yearlyTaxRates[0] = '0.25'; },
  d => { d.capitalPath.yearlyReinvestment[0] = Infinity; },
  d => { d.assumptions.wacc = d.assumptions.terminalGrowth; },
  d => { d.asOf = '2026-02-30'; },
  d => { d.otherAssumptions = {growth:9}; },
 ];
 for (const edit of invalidEdits) {
  const entry = structuredClone(library.companies.MU);
  edit(entry.annualDetail);
  const bad = {...library,companies:{MU:entry}};
  const choice = researchCaseFor(bad,c,raw,{allowEarlier:false});
  assert.ok(choice);
  assert.equal(choice.annualDetail,undefined);
  const draft = load(c,raw,bad);
  assert.deepEqual(draft.assumptions,entry.assumptions);
  assert.equal(draft.taxPath,undefined);
  assert.equal(draft.assumptionProvenance.annualDetail,undefined);
 }
});

test('saved scalar drafts upgrade when annual research arrives and explicit choices persist', () => {
 const c = companyFor('MU');
 const entry = library.companies.MU;
 const raw = rawFor(c,entry.snapshotId);
 const {annualDetail, ...scalar} = entry;
 const older = {...library,companies:{MU:scalar}};
 const before = load(c,raw,older);
 const upgraded = safeDraft(saved(before),c,raw,{baseCases:library});
 assert.equal(upgraded.assumptionProvenance.annualDetail,true);
 assert.equal(upgraded.assumptionProvenance.userEdited,false);

 const edited = markDraftEdited(before,'growth');
 assert.equal(safeDraft(saved(edited),c,raw,{baseCases:library}).assumptionProvenance.annualDetail,undefined);
 const optedOut = load(c,raw,library,{includeAnnualDetail:false});
 assert.equal(safeDraft(saved(optedOut),c,raw,{baseCases:library}).assumptionProvenance.annualDetail,undefined);
});

test('a longer source keeps 15 authored years and fades on the original horizon', () => {
 const c = companyFor('MSFT');
 const entry = structuredClone(library.companies.MSFT);
 const raw = rawFor(c,entry.snapshotId);
 const d = entry.annualDetail;
 d.assumptions.years = 20;
 for (const key of ['marginPath','taxPath','capitalPath']) d[key].terminalYear = 20;
 const draft = load(c,raw,{...library,companies:{MSFT:entry}});
 const {config} = guidedDamodaranContext(c,raw,draft);
 const growth = resolveDriverPath(config.operating.growth,20,d.assumptions.growth);
 assert.deepEqual(growth.slice(0,15),[d.assumptions.growth,...d.operatingProfile.subsequentGrowth]);
 assert.equal(growth[19],d.assumptions.terminalGrowth);
 assert.equal(config.operating.margin[15],marginAtYear({...d.marginPath,startMargin:0,terminalMargin:d.assumptions.targetMargin},16));
 assert.equal(config.operating.margin[19],d.assumptions.targetMargin);
 assert.equal(config.operating.taxRate[19],d.assumptions.tax);
 assert.deepEqual(config.operating.directReinvestment.slice(15),[null,null,null,null,null]);
});
