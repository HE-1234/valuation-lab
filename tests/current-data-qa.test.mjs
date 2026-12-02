// Independent checks of the delivered data artifact, not a claim of audited accounting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {calculateGuidedDamodaran,currentSnapshot,defaultDamodaranGrowth,draftFor,guidedDamodaranContext,REQUIRED_TICKERS} from '../dist/current-model.js';
import {guidedBasesFor} from '../dist/guided-bases.js';
import {eligibleSnapshots} from '../dist/engine.js';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url),'utf8'));
const load=()=>read('../dist/data/current-universe.json');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7*Math.max(1,Math.abs(b)),`${a} != ${b}`);
test('current data QA: complete requested universe with unique source IDs and current selections',()=>{const d=load();assert.equal(d.schemaVersion,5);assert.deepEqual(d.companies.map(c=>c.ticker).sort(),[...REQUIRED_TICKERS,'AMAT','AMD','ARM','ASML','CAMT','CDNS','CEVA','CRDO','FN','KEYS','KLAC','LRCX','MCD','MRVL','NFLX','NVMI','ONTO','RMBS','SNDK','SNPS','UBER','UMC','MA','SPGI','DUOL','RDDT','HOOD','RKLB','NKE','CMG','CRWD','PANW','BAM','APP','COST','QCOM','ORCL','DELL','ALAB','ADBE','SNOW','BE','V'].sort());for(const c of d.companies){assert.equal(new Set(c.snapshots.map(s=>s.id)).size,c.snapshots.length,c.ticker);assert.ok(c.snapshots.find(s=>s.id===c.currentSnapshotId),c.ticker);}});
test('current data QA: current facts stay separate from historical sources and cannot enter any future backtest',()=>{const d=load(),old=read('../dist/data/companies.json');const oldIds=new Set(old.companies.flatMap(c=>c.snapshots.map(s=>s.id)));for(const c of d.companies)for(const raw of c.snapshots){assert.equal(raw.backtestEligible,false,raw.id);assert.equal(oldIds.has(raw.id),false,raw.id);assert.equal(eligibleSnapshots([currentSnapshot(c,raw)],'2030-01-01').length,0,raw.id);}});
test('current data QA: dated current observations and original source URLs are explicit',()=>{const d=load();for(const c of d.companies)for(const raw of c.snapshots){const s=currentSnapshot(c,raw);assert.match(s.sourceUrl,/^https:\/\//,raw.id);assert.ok(s.currency,raw.id);assert.ok(raw.units.financials.includes('millions'),raw.id);assert.ok(raw.units.shares.includes('millions'),raw.id);assert.ok(Date.parse(s.periodEnd)<=Date.parse(s.filedAt),raw.id);assert.ok(Date.parse(s.filedAt)<=Date.parse(d.asOf+'T23:59:59Z'),raw.id);assert.equal(raw.entryPrice??null,null,raw.id);}});
test('current data QA: every nonnull source fact carries evidence, while missing facts remain null',()=>{for(const c of load().companies)for(const s of c.snapshots){for(const [k,v]of Object.entries(s.facts)){if(v!==null){assert.equal(typeof v,'number',`${s.id} ${k}`);assert.ok(Number.isFinite(v),`${s.id} ${k}`);assert.ok(s.factEvidence[k],`${s.id} ${k} has no evidence`);}else assert.ok(s.missingFields.includes(k),`${s.id} ${k} not declared missing`);}}});
test('current data QA: all retained TTM component arithmetic recomputes independently',()=>{let formulas=0;for(const c of load().companies)for(const s of c.snapshots){if(s.snapshotMode!=='ttm')continue;for(const [key,e]of Object.entries(s.factEvidence||{})){if(e.formula==='annual + currentYTD - priorYTD'){near(s.facts[key],(e.annual.fact.val+e.currentYTD.fact.val-e.priorYTD.fact.val)/1e6);for(const p of [e.annual,e.currentYTD,e.priorYTD]){assert.equal(p.originalInlineVerified,true);assert.match(p.sourceUrl,/^https:\/\//);}formulas++;}if(e.calculation==='FY2025 + current YTD - prior YTD'){const [a,b,c]=e.componentValues;near(s.facts[key],a+b-c);assert.equal(e.components.length,3);formulas++;}}if(s.ttmComponents){for(const [field,key] of [['Revenue','revenue'],['OperatingIncome','operatingIncome']]){const values=['annual','ytd','priorYtd'].map(prefix=>s.ttmComponents[prefix+field]);if(!values.every(Number.isFinite))continue;near(s.facts[key],values[0]+values[1]-values[2]);formulas++;}}assert.equal(s.facts.dilutedShares,null,'Weighted-average diluted shares cannot be added like flows');}assert.ok(formulas>150);});

test('current data QA: every newest annual or TTM snapshot has modeled equity inputs with sourced provenance',()=>{
 const data=load(),referenceTables=read('../dist/data/damodaran-reference-tables.json'),baseCases=read('../dist/data/company-base-cases.json'),history=read('../dist/data/company-history.json');
 let modeled=0,estimated=0;
 for(const company of data.companies){
  const raw=company.snapshots.find(row=>row.id===company.currentSnapshotId);
  const bases=guidedBasesFor(company);
  assert.ok(bases.includes(raw),raw.id);
  assert.ok(bases.every(row=>['annual-reference','ttm'].includes(row.snapshotMode)),raw.id);
  const draft=draftFor(company,raw,{baseCases});draft.cutoff=data.asOf;
  draft.assumptions.terminalGrowth=defaultDamodaranGrowth(company,referenceTables,draft.assumptions.terminalGrowth);
  const context=guidedDamodaranContext(company,raw,draft,{referenceTables,historyAnnualRows:history.companies[company.ticker]?.annual});
  const value=calculateGuidedDamodaran(context,draft),equity=value.damodaran.equityBridge;
  assert.ok(Number.isFinite(value.enterprise),raw.id);
  assert.equal(value.rows.length,draft.assumptions.years,raw.id);
  assert.ok([value.perShare,equity.cashTotal,equity.marketDebt,equity.shares].every(Number.isFinite),raw.id);
  modeled++;
  for(const [field,evidence] of Object.entries(raw.damodaranEvidence??{})){
   if(evidence.status!=='estimated') continue;
   assert.match(evidence.sourceUrl,/^https:\/\//,raw.id+' '+field);
   assert.ok(evidence.locator,raw.id+' '+field);
   assert.notEqual(raw.factEvidence?.[field]?.status,'estimated',raw.id+' '+field);
   estimated++;
  }
  assert.equal(calculateGuidedDamodaran(context,{...draft,bridgeReviewed:true,modelReviewed:true}).perShare,value.perShare,raw.id+' acknowledgements must not change valuation');
 }
 assert.equal(modeled,data.companies.length);
 assert.ok(estimated>0,'modeled estimates retain their provenance');
});

test('current data QA: the dated quotes and foreign security counts keep their reported bases',()=>{
 const data=load();
 for(const company of data.companies){
  assert.equal(company.referenceQuote.date,data.asOf,company.ticker);
  assert.equal(company.referenceQuote.currency,company.currency,company.ticker);
  assert.ok(company.referenceQuote.price>0,company.ticker);
  assert.match(company.referenceQuote.sourceUrl,/^https:\/\//,company.ticker);
 }
 const tsm=data.companies.find(company=>company.ticker==='TSM'),t=tsm.snapshots.find(row=>row.id===tsm.currentSnapshotId);
 assert.equal(t.currency,'TWD');assert.equal(t.quoteCurrency,'USD');assert.equal(t.adrRatio,5);
 assert.match(tsm.referenceQuote.shareBasis,/ordinary/i);assert.equal(t.unvestedRSUsIncludedInShares,true);
 const nbis=data.companies.find(company=>company.ticker==='NBIS'),n=nbis.snapshots.find(row=>row.id===nbis.currentSnapshotId);
 assert.ok(n.prefundedWarrantShares>0);assert.ok(n.unvestedRSUs>0);assert.ok(n.sharesOutstanding>n.prefundedWarrantShares);
});
