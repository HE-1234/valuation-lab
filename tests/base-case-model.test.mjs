import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {defaults,valueCompany} from '../dist/engine.js';
import {currentSnapshot,draftFor,safeDraft,currentIssues,calculateCurrent,freezeCurrent,researchCaseFor,loadResearchedBaseCase,markDraftEdited,fetchBaseCases,currentClaimsEvidence} from '../dist/current-model.js';
import {isUntouchedGenericDraft,BASE_CASE_PATH} from '../dist/base-cases.js';
import {simulateCurrent,simulationDefaults} from '../dist/simulation.js';
import {startStudio} from './v7-runtime-harness.mjs';
const universe=JSON.parse(fs.readFileSync(new URL('../dist/data/current-universe.json',import.meta.url)));
const company=universe.companies.find(c=>c.ticker==='AAPL'),raw=company.snapshots.find(s=>s.id==='AAPL-TTM-2026-06-27'),snapshot=currentSnapshot(company,raw);
const assumptions={...defaults,growth:.06,targetMargin:.3,tax:.24,salesCapital:3,wacc:.095,terminalGrowth:.02,terminalROIC:.14};
const baseCases={schemaVersion:1,version:'test-v1',asOf:'2026-10-17',sources:{filing:{title:'Source filing',url:raw.sourceUrl,publishedAt:raw.filingDate}},companies:{AAPL:{ticker:'AAPL',snapshotId:raw.id,asOf:'2026-10-17',summary:'A dated researched teaching case.',assumptions,rationale:Object.fromEntries(Object.keys(defaults).map(k=>[k,`Explicit judgment for ${k}.`])),sourceIds:['filing']}}};
const copy=x=>structuredClone(x);
const fresh=()=>draftFor(company,raw,{baseCases});

test('base cases: fresh exact baseline loads researched numbers and honest version, without user assent',()=>{
 const d=fresh();assert.deepEqual(d.assumptions,assumptions);assert.equal(d.assumptionProvenance.kind,'researched-base-case');assert.equal(d.assumptionProvenance.version,'test-v1');assert.equal(d.assumptionProvenance.sourcePath,BASE_CASE_PATH);assert.deepEqual(d.assumptionProvenance.rationale,baseCases.companies.AAPL.rationale);assert.equal(d.assumptionProvenance.sources[0].url,raw.sourceUrl);assert.deepEqual(d.reviewed,[]);assert.equal(d.modelReviewed,false);assert.equal(d.bridgeReviewed,false);
 const frozen=freezeCurrent(snapshot,d);assert.deepEqual(frozen.draft.assumptionProvenance,d.assumptionProvenance);assert.deepEqual(frozen.draft.assumptions,assumptions);
 assert.deepEqual(calculateCurrent(snapshot,d),valueCompany({...snapshot,provisionalBridge:true},assumptions));
});
test('base cases: imported replacements retain saved work without claiming the bundled research applies',()=>{
 const saved=fresh();saved.notes.growth='Prior thesis';const imported={...company,researchImported:true};
 const restored=safeDraft(saved,imported,raw,{baseCases});assert.deepEqual(restored.assumptions,saved.assumptions);assert.deepEqual(restored.notes,saved.notes);assert.equal(restored.assumptionProvenance.kind,'user-draft');assert.throws(()=>loadResearchedBaseCase(restored,imported,raw,baseCases),/unavailable/);
});
test('base cases: each lookup and draft gets an independent copy',()=>{
 const original=JSON.stringify(baseCases),a=researchCaseFor(baseCases,company,raw),d=fresh();a.assumptions.growth=.99;d.assumptions.targetMargin=.01;assert.equal(JSON.stringify(baseCases),original);assert.equal(fresh().assumptions.targetMargin,.3);
});
test('base cases: missing, mismatched, imported, malformed, unsourced or future evidence falls back honestly',()=>{
 const invalid=[null,{}, {...baseCases,schemaVersion:2}];
 for(const mutate of [c=>c.snapshotId='another-baseline',c=>c.assumptions.years=20,c=>c.assumptions.growth=NaN,c=>c.assumptions.wacc=c.assumptions.terminalGrowth,c=>c.rationale.growth='',c=>c.sourceIds=['missing'],c=>c.normalization={normalizationDelta:50}]){const lib=copy(baseCases);mutate(lib.companies.AAPL);invalid.push(lib);}
 const badSource=copy(baseCases);badSource.sources.filing.publishedAt='2027-01-01';invalid.push(badSource);
 for(const lib of invalid){assert.equal(researchCaseFor(lib,company,raw),null);const d=draftFor(company,raw,{baseCases:lib});assert.deepEqual(d.assumptions,defaults);assert.equal(d.assumptionProvenance.kind,'generic-default');}
 for(const [c,r]of [[{...company,researchImported:true},raw],[company,{...raw,researchImported:true}],[company,{...raw,id:'AAPL-OTHER',periodEnd:undefined}]]){assert.equal(researchCaseFor(baseCases,c,r),null);assert.equal(draftFor(c,r,{baseCases}).assumptionProvenance.kind,'generic-default');}
});

test('base cases: research written before its own filing was available loads as provisional, without dated balances',()=>{
 const lib=copy(baseCases);lib.companies.AAPL.asOf='2026-07-20';lib.sources.filing.publishedAt='2026-07-15';lib.companies.AAPL.assumptions={...assumptions,otherAssets:500,otherClaims:40};
 assert.equal(researchCaseFor(lib,company,raw,{allowEarlier:false}),null);
 const c=researchCaseFor(lib,company,raw);assert.equal(c.fallback,true);assert.equal(c.researchBasis.sameBaseline,true);assert.equal(c.assumptions.otherAssets,0);assert.equal(c.assumptions.otherClaims,0);assert.equal(c.assumptions.tax,assumptions.tax);
});

test('base cases: newer financials fall back to the latest earlier research, labelled, without the old EBIT adjustment, balances or staged profile',()=>{
 const newer={...raw,id:'AAPL-TTM-2026-12-26',periodEnd:'2026-12-26',availableFrom:'2027-01-30T00:00:00Z'};
 const lib=copy(baseCases);Object.assign(lib.companies.AAPL,{assumptions:{...assumptions,otherAssets:900},normalization:{normalizationDelta:50,adjustmentReason:'One-off charge.',adjustmentSource:raw.sourceUrl},operatingProfile:{id:'staged-test'}});
 const older={...copy(lib.companies.AAPL),snapshotId:'AAPL-CURRENT-2025-09-27',assumptions:{...assumptions,tax:.5}};lib.companies.AAPL.bySnapshot={[older.snapshotId]:older};
 assert.equal(researchCaseFor(lib,company,newer,{allowEarlier:false}),null);
 const c=researchCaseFor(lib,company,newer);
 assert.equal(c.fallback,true);assert.equal(c.snapshotId,raw.id,'latest earlier period wins');assert.deepEqual(c.researchBasis,{snapshotId:raw.id,periodEnd:raw.periodEnd.slice(0,10),mode:'ttm',sameBaseline:false});
 assert.equal(c.assumptions.tax,assumptions.tax);assert.equal(c.assumptions.otherAssets,0);assert.equal(c.normalization.normalizationDelta,0);assert.equal(c.operatingProfile,undefined);
 const d=draftFor(company,newer,{baseCases:lib});assert.equal(d.assumptionProvenance.kind,'researched-base-case');assert.equal(d.assumptionProvenance.snapshotId,newer.id);assert.deepEqual(d.assumptionProvenance.researchBasis,c.researchBasis);assert.equal(d.normalizationDelta,0);
 const restored=safeDraft(JSON.parse(JSON.stringify(d)),company,newer,{baseCases:lib});assert.deepEqual(restored.assumptionProvenance.researchBasis,c.researchBasis);assert.equal(restored.assumptionProvenance.userEdited,false);
 assert.equal(researchCaseFor(lib,company,{...raw,id:'AAPL-TTM-2024-12-28',periodEnd:'2024-12-28'}),null,'never borrows research from a later period');
});
test('base cases: unmarked legacy drafts are preserved even when their numbers match generic defaults',()=>{
 const old=draftFor(company,raw);delete old.assumptionProvenance;old.updatedAt='2026-10-17T00:00:00Z';
 const restored=safeDraft(old,company,raw,{baseCases});assert.deepEqual(restored.assumptions,defaults);assert.equal(restored.assumptionProvenance.kind,'user-draft');assert.ok(researchCaseFor(baseCases,company,raw));
 const partial={...old,assumptions:{growth:.11},notes:{growth:'Keep my work'}};const p=safeDraft(partial,company,raw,{baseCases});assert.equal(p.assumptions.growth,.11);assert.equal(p.assumptions.targetMargin,defaults.targetMargin);assert.deepEqual(p.notes,partial.notes);
});
test('base cases: only recorded untouched generic fallback drafts auto-upgrade when research arrives',()=>{
 const old=draftFor(company,raw);assert.ok(isUntouchedGenericDraft(old,company,raw));old.step=7;old.updatedAt='2026-10-17T01:00:00Z';
 const d=safeDraft(old,company,raw,{baseCases});assert.deepEqual(d.assumptions,assumptions);assert.equal(d.step,7);assert.equal(d.assumptionProvenance.selection,'untouched-upgrade');
 const mutations=[d=>d.assumptions.growth=.12,d=>d.notes.growth='My note',d=>d.quote.price=100,d=>d.waccWorksheet.beta=1.1,d=>d.normalizationDelta=100,d=>d.adjustmentReason='My reason',d=>d.reviewed.push(2),d=>d.modelReviewed=true,d=>d.cutoff='2026-10-16',d=>d.simulationConfig=simulationDefaults(defaults),d=>d.customAnalysis={memo:'keep'},d=>markDraftEdited(d,'growth'),d=>{d.notes.bad=42;}];
 for(const mutate of mutations){const changed=draftFor(company,raw);mutate(changed);assert.equal(isUntouchedGenericDraft(changed,company,raw),false);const kept=safeDraft(changed,company,raw,{baseCases});assert.notEqual(kept.assumptionProvenance.kind,'researched-base-case');assert.equal(kept.assumptions.growth,changed.assumptions.growth);}
});
test('base cases: reloading or new research revisions never silently replace an edited researched case',()=>{
 const d=fresh();d.assumptions.growth=.123;d.notes.growth='My custom thesis';markDraftEdited(d,'growth');
 const v2=copy(baseCases);v2.version='test-v2';v2.companies.AAPL.assumptions.growth=.5;
 const kept=safeDraft(d,company,raw,{baseCases:v2});assert.equal(kept.assumptions.growth,.123);assert.equal(kept.assumptionProvenance.version,'test-v1');assert.deepEqual(kept.assumptionProvenance.rationale,d.assumptionProvenance.rationale);assert.deepEqual(kept.assumptionProvenance.sources,d.assumptionProvenance.sources);assert.equal(kept.assumptionProvenance.userEdited,true);assert.deepEqual(kept.notes,d.notes);
 // An unedited researched draft carries no judgment of yours, so it follows the refresh.
 assert.equal(safeDraft(fresh(),company,raw,{baseCases:v2}).assumptions.growth,.5);
 // Even without the UI marker, a changed scalar is recognized during restore.
 const unmarked=fresh();unmarked.assumptions.growth=.22;assert.equal(safeDraft(unmarked,company,raw,{baseCases}).assumptionProvenance.userEdited,true);
});
test('base cases: explicit Load is pure, preserves notes, quotes and custom uncertainty, and can be undone exactly',()=>{
 const before=draftFor(company,raw);before.assumptions.growth=.21;before.notes={growth:'Do not lose this'};before.quote={price:200,date:'2026-10-16',currency:'USD',sourceUrl:'https://example.com',basisConfirmed:false,shareBasis:snapshot.shareBasis};before.waccWorksheet.beta=1.8;before.simulationConfig=simulationDefaults(before.assumptions);before.simulationConfig.drivers.growth={type:'fixed',value:.21};markDraftEdited(before,'growth');
 const undo=copy(before),loaded=loadResearchedBaseCase(before,company,raw,baseCases);assert.deepEqual(before,undo);assert.deepEqual(loaded.assumptions,assumptions);for(const k of ['notes','quote','waccWorksheet','simulationConfig','cutoff','reviewed','bridgeReviewed','modelReviewed'])assert.deepEqual(loaded[k],before[k],k);assert.equal(loaded.assumptionProvenance.selection,'explicit-load');loaded.notes.growth='new';assert.equal(before.notes.growth,'Do not lose this');assert.deepEqual(safeDraft(undo,company,raw,{baseCases}).assumptions,undo.assumptions);
});
test('base cases: sourced EBIT normalization is loaded and persists; scalar model math is unchanged',()=>{
 const lib=copy(baseCases);lib.companies.AAPL.normalization={normalizationDelta:-1000,adjustmentReason:'Analyst through-cycle adjustment, not a reported fact.',adjustmentSource:raw.sourceUrl};
 const d=draftFor(company,raw,{baseCases:lib});assert.equal(d.normalizationDelta,-1000);assert.equal(d.adjustmentSource,raw.sourceUrl);assert.deepEqual(calculateCurrent(snapshot,d),valueCompany({...snapshot,ebit:snapshot.ebit-1000,provisionalBridge:true},assumptions));assert.equal(safeDraft(d,company,raw,{baseCases:lib}).normalizationDelta,-1000);
 const loaded=loadResearchedBaseCase(d,company,raw,baseCases);assert.equal(loaded.normalizationDelta,0);assert.equal(loaded.adjustmentReason,'');assert.equal(loaded.adjustmentSource,'');
});
test('base cases: later research cannot be loaded into or used before its research date',()=>{
 const d=fresh();d.cutoff='2026-10-16';assert.throws(()=>loadResearchedBaseCase(d,company,raw,baseCases),/information through/);assert.ok(currentIssues(snapshot,d).some(x=>/after the valuation date/.test(x)));assert.throws(()=>calculateCurrent(snapshot,d),/after the valuation date/);
});
test('base cases: missing or delayed optional JSON returns a generic-compatible null',async()=>{
 assert.equal(await fetchBaseCases({fetcher:async()=>({ok:false})}),null);
 assert.equal(await fetchBaseCases({fetcher:async()=>{throw Error('offline')}}),null);
 assert.equal(await fetchBaseCases({fetcher:async()=>({ok:true,json:async()=>{throw Error('bad JSON')}})}),null);
 assert.equal(await fetchBaseCases({fetcher:async()=>new Promise(()=>{}),timeoutMs:5}),null);
 const got=await fetchBaseCases({fetcher:async path=>{assert.equal(path,BASE_CASE_PATH);return {ok:true,json:async()=>baseCases}}});assert.deepEqual(got,baseCases);
});
test('current claims: exact affected baselines require a source-specific bridge rather than acknowledgement flags',()=>{
 const affected=new Set(['AAOI-CURRENT-2025-12-31','AAOI-CURRENT-2026-06-30','AAOI-TTM-2026-06-30','GOOG-CURRENT-2026-06-30','GOOG-TTM-2026-06-30']);
 for(const c of universe.companies.filter(c=>['AAOI','GOOG'].includes(c.ticker)))for(const r of c.snapshots.filter(r=>r.filedAt<='2026-10-29')){
  const s=currentSnapshot(c,r),d=draftFor(c,r),e=currentClaimsEvidence(s);assert.equal(e.length,affected.has(r.id)?1:0,r.id);
  if(!affected.has(r.id)){assert.doesNotThrow(()=>calculateCurrent(s,d));continue;}
  assert.match(e[0].sourceUrl,/sec\.gov\/Archives/);assert.ok(e[0].amount>0);
  for(const flags of [{},{bridgeReviewed:true,modelReviewed:true,reviewed:[0,1,2,3,4,5,6,7]}]){
   const missing={...d,...flags,claims:undefined,assumptions:{...d.assumptions,otherClaims:e[0].amount}};
   assert.ok(currentIssues(s,missing).some(x=>/claims|convertible|preferred/i.test(x)));
   assert.throws(()=>calculateCurrent(s,missing),/claims|convertible|preferred/i);assert.throws(()=>simulateCurrent(s,missing,{trials:3}),/claims|convertible|preferred/i);
  }
  if(r.snapshotMode==='latest-quarter')assert.throws(()=>calculateCurrent(s,d),/Interim/);
  else{assert.deepEqual(currentIssues(s,d),[]);assert.ok(Number.isFinite(calculateCurrent(s,d).perShare));}
 }
 const goog=universe.companies.find(c=>c.ticker==='GOOG'),annual=goog.snapshots.find(r=>r.id==='GOOG-CURRENT-2025-12-31');assert.deepEqual(currentClaimsEvidence(currentSnapshot(goog,annual)),[]);
});

test('base cases: all current companies have source-matched researched cases without applying them to other periods',()=>{
 const shipped=JSON.parse(fs.readFileSync(new URL('../dist/data/company-base-cases.json',import.meta.url))),signatures=new Set(),before=JSON.stringify(universe);
 assert.deepEqual(Object.keys(shipped.companies).sort(),universe.companies.map(c=>c.ticker).sort());
 let supported=0,annualDefaults=0;
 for(const c of universe.companies){
  const entry=shipped.companies[c.ticker];let accepted=0;
  for(const raw of c.snapshots){
   const reviewed=entry.bySnapshot?.[raw.id]??entry;
   const available=(raw.availableFrom??raw.acceptedAt??raw.filedAt??raw.filingDate).slice(0,10);
   const exact=reviewed.snapshotId===raw.id&&available<=reviewed.asOf;
   const lookedUp=researchCaseFor(shipped,c,raw,{allowEarlier:false});
   assert.equal(Boolean(lookedUp),exact,raw.id);
   if(!exact){const fallback=researchCaseFor(shipped,c,raw);if(fallback){assert.equal(fallback.fallback,true,raw.id);assert.ok(fallback.researchBasis.periodEnd<=raw.periodEnd.slice(0,10),raw.id);}continue;}
   accepted++;
   const d=draftFor(c,raw,{baseCases:shipped});
   assert.equal(d.assumptionProvenance.kind,'researched-base-case',c.ticker);assert.equal(d.assumptionProvenance.version,shipped.version);
   const annual=reviewed.annualDetail?.snapshotId===raw.id&&reviewed.annualDetail.asOf<=d.cutoff?reviewed.annualDetail:null;
   assert.deepEqual(d.assumptions,{...lookedUp.assumptions,...annual?.assumptions},raw.id);
   assert.equal(d.normalizationDelta,lookedUp.normalization.normalizationDelta);
   if(annual){
    assert.equal(d.assumptionProvenance.annualDetail,true,raw.id);
    for(const path of ['operatingProfile','marginPath','taxPath','capitalPath'])assert.deepEqual(d[path],annual[path],raw.id);
    annualDefaults++;
   }else assert.equal(d.assumptionProvenance.annualDetail,undefined,raw.id);
   assert.equal(d.modelReviewed,false);assert.equal(d.bridgeReviewed,false);signatures.add(JSON.stringify(d.assumptions));
   const s=currentSnapshot(c,raw);
   const scalar=annual?loadResearchedBaseCase(d,c,raw,shipped,{includeAnnualDetail:false}):d;
   assert.deepEqual(scalar.assumptions,lookedUp.assumptions,raw.id);
   if(!currentIssues(s,scalar).length){assert.ok(Number.isFinite(calculateCurrent(s,scalar).perShare));assert.ok(simulateCurrent(s,scalar,{trials:3,seed:'shipped-case-check'}).accepted>0,c.ticker);supported++;}
  }
  assert.ok(accepted>0,c.ticker+' has at least one retained, date-valid researched case');
 }
 assert.ok(signatures.size>=56);assert.ok(annualDefaults>0);assert.ok(supported>0);assert.equal(JSON.stringify(universe),before);
});

test('base cases: Guided can reload earlier inputs, restore annual research, and undo either choice',async()=>{
 const studio=await startStudio();
 studio.app.chooseCompany('MU');
 const initial=studio.state('MU');
 assert.equal(initial.assumptionProvenance.annualDetail,true);
 studio.get('#load-base-case').click();
 const earlier=studio.state('MU');
 assert.equal(earlier.assumptionProvenance.annualDetailOptOut,true);
 assert.deepEqual(earlier.assumptions,studio.baseCases.companies.MU.assumptions);
 for(const key of ['marginPath','taxPath','capitalPath','damodaran'])assert.equal(earlier[key],undefined,key);
 studio.get('#undo-base-case').click();
 assert.deepEqual(studio.state('MU').taxPath,initial.taxPath);
 studio.get('#load-base-case').click();
 studio.get('#use-research').click();
 const reloaded=studio.state('MU');
 assert.equal(reloaded.assumptionProvenance.annualDetail,true);
 for(const key of ['operatingProfile','marginPath','taxPath','capitalPath','damodaran'])assert.deepEqual(reloaded[key],initial[key],key);
 studio.get('#undo-base-case').click();
 assert.equal(studio.state('MU').assumptionProvenance.annualDetailOptOut,true);
});

test('base cases: a tagged claim the bridge does not itemize (META settlement) reaches the bridge; other inherited balances stay zero',async()=>{
 const {guidedAdditionalAmount}=await import('../dist/current-model.js');
 const shipped=JSON.parse(fs.readFileSync(new URL('../dist/data/company-base-cases.json',import.meta.url)));
 const meta=universe.companies.find(c=>c.ticker==='META'),metaRaw=meta.snapshots.find(s=>s.id===shipped.companies.META.snapshotId);
 assert.deepEqual(shipped.companies.META.bridgeAdditions,['otherClaims']);
 const c=researchCaseFor(shipped,meta,metaRaw);assert.equal(c.assumptions.otherClaims,9890);
 const d=draftFor(meta,metaRaw,{baseCases:shipped});
 assert.deepEqual(d.assumptionProvenance.bridgeAdditions,['otherClaims']);
 assert.equal(guidedAdditionalAmount(d,'otherClaims'),9890);assert.equal(guidedAdditionalAmount(d,'otherAssets'),0);
 const restored=safeDraft(copy(d),meta,metaRaw,{baseCases:shipped});assert.equal(guidedAdditionalAmount(restored,'otherClaims'),9890);
 const plain=copy(d);delete plain.assumptionProvenance.bridgeAdditions;assert.equal(guidedAdditionalAmount(plain,'otherClaims'),0);
});

test('base cases: an unedited researched draft follows a newer research library; an edited one is kept',()=>{
 const saved=copy(fresh()),newer=copy(baseCases);newer.version='test-v2';newer.companies.AAPL.assumptions={...assumptions,growth:.07};
 const same=safeDraft(copy(saved),company,raw,{baseCases});assert.deepEqual(same.assumptions,assumptions);assert.equal(same.assumptionProvenance.version,'test-v1');
 const upgraded=safeDraft(copy(saved),company,raw,{baseCases:newer});assert.equal(upgraded.assumptions.growth,.07);assert.equal(upgraded.assumptionProvenance.version,'test-v2');assert.equal(upgraded.assumptionProvenance.selection,'untouched-upgrade');
 const edited=copy(saved);edited.assumptions.growth=.05;markDraftEdited(edited,'growth');
 const kept=safeDraft(edited,company,raw,{baseCases:newer});assert.equal(kept.assumptions.growth,.05);assert.equal(kept.assumptionProvenance.version,'test-v1');
});
