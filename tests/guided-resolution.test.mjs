import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {currentSnapshot,draftFor,loadResearchedBaseCase,calculateCurrent,claimsDefinition,claimsSensitivity,valueCurrentWithClaims,defaultDamodaranGrowth,guidedDamodaranContext,calculateGuidedDamodaran} from '../dist/current-model.js';
import {callProxy,allocateAwards} from '../dist/resolved-claims.js';
import {guidedBasesFor} from '../dist/guided-bases.js';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url)));
const u=read('../dist/data/current-universe.json'),cases=read('../dist/data/company-base-cases.json');
const archived={
 AAPL:{ttm:'AAPL-TTM-2026-06-27'},META:{ttm:'META-TTM-2026-06-30'},ASML:{ttm:'ASML-TTM-2026-09-27'},
 TSLA:{'annual-reference':'TSLA-CURRENT-2025-12-31',ttm:'TSLA-TTM-2026-06-30'},
 NBIS:{'annual-reference':'NBIS-ANNUAL-REFERENCE-2025-12-31',ttm:'NBIS-TTM-2026-06-30'},
};
function fixture(ticker,mode='ttm'){
 const c=u.companies.find(c=>c.ticker===ticker),r=c.snapshots.find(s=>s.id===archived[ticker]?.[mode]);
 assert.ok(r,ticker+' '+mode);
 const s=currentSnapshot(c,r);
 // The independent claims oracles use the earlier Guided operating assumptions.
 const d=loadResearchedBaseCase({...draftFor(c,r),cutoff:'2026-10-21'},c,r,cases,{includeAnnualDetail:false});
 return {c,r,s,d};
}
const near=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
test('debt proxies preserve reported unknowns and have linear per-share materiality',()=>{
 for(const ticker of ['AAPL','META','ASML']){const {r,s,d}=fixture(ticker),p=r.guidedDebtProxy,v=calculateCurrent(s,d);assert.equal(r.facts.debt,null);assert.ok(r.missingFields.includes('debt'));near(s.debt,p.modelDebt);assert.equal(p.status,'explicit-proxy');
  near(calculateCurrent({...s,debt:p.sensitivity.highDebt},d).rawPerShare-v.rawPerShare,p.sensitivity.highDebtPerShareChange);
 }
});
test('option allocation matches a published textbook Black-Scholes case and conserves ownership value',()=>{
 near(callProxy(100,{strike:100,years:1,volatility:.2,rate:.05}),10.450583572,2e-5);
 const tranches=[{shares:2,strike:23,years:5,volatility:.6,rate:.04}];
 for(const method of ['option-proxy','intrinsic','free-awards']){const x=allocateAwards(1000,20,tranches,method);near(x.price*20+x.claim,1000);assert.ok(x.price>0&&x.price<=50);}
 near(allocateAwards(1000,20,tranches,'free-awards').price,1000/22);
});
test('Tesla annual and June match independent source reconciliation and option-pricing oracle',()=>{
 for(const [mode,expected] of [['annual-reference',25.6007400815],['ttm',25.7885352351]]){const {s,d}=fixture('TSLA',mode),v=calculateCurrent(s,d),def=claimsDefinition(s);near(v.perShare,expected,3e-6);assert.equal(s.raw.facts.shares,null);assert.equal(def.optionTranches.length,mode==='ttm'?1:2);assert.ok(v.claimsBridge.additionalClaims>2000);near(v.claimsBridge.basicShares,mode==='ttm'?3949-423.743904:3751-96-423.743904);}
});
test('dated ownership gate fails closed even if its marker is lost or direct caller bypasses currentIssues',()=>{
 for(const ticker of ['TSLA','NBIS']){const {s,d}=fixture(ticker);for(const mutate of [x=>delete x.raw.guidedClaimsResolutionId,x=>x.cash++,x=>x.sourceUrl+='?changed',x=>x.periodEnd='2026-06-29',x=>x.researchImported=true]){const x=structuredClone(s);mutate(x);assert.equal(claimsDefinition(x),null);assert.throws(()=>valueCurrentWithClaims(x,d),/matching source-dated ownership/);}
  assert.throws(()=>calculateCurrent(s,{...d,cutoff:'2026-10-20'}),/not available|after the valuation date/);
 }
});
test('Nebius convertible fair value replaces carrying debt and prefunded warrants enter only once',()=>{
 for(const [mode,premium,expectedShares,fixed]of [['annual-reference',819.3,258.754227,102.7],['ttm',12324.7,299.155245,222.4]]){const {s,d}=fixture('NBIS',mode),v=calculateCurrent(s,d),b=v.claimsBridge;near(b.allocationShares,expectedShares);near(b.rows.find(x=>x.label==='Convertible claim adjustment above carrying debt').amount,premium);near(b.rows.find(x=>x.label==='Disclosed minority and acquisition claims').amount,fixed);assert.equal(d.assumptions.otherClaims,0);near(b.equityBeforeWarrants,v.enterprise+s.cash+d.assumptions.otherAssets-s.debt-fixed-premium-100);assert.equal(v.perShare,0);assert.ok(v.rawPerShare<0);}
});
test('positive-equity Nebius stresses expose reserve and option effects hidden by a zero floor',()=>{
 const {s,d}=fixture('NBIS');d.assumptions.otherAssets+=60000;const base=calculateCurrent(s,d),stress=calculateCurrent(s,{...d,claims:{...d.claims,subsidiaryReserve:1000}});assert.ok(base.perShare>0);assert.ok(stress.perShare<base.perShare);assert.ok(base.perShare-stress.perShare<=900/base.claimsBridge.allocationShares+1e-7);
 const variants=claimsSensitivity(s,d);assert.ok(variants.every(x=>Number.isFinite(x.perShare)));assert.ok(variants.find(x=>x.changes.convertibleCase==='principal-only').perShare>base.perShare);
});
test('all offered Guided bases forecast and withhold per-share values when required inputs are unavailable',()=>{
 const referenceTables=read('../dist/data/damodaran-reference-tables.json');
 const history=read('../dist/data/company-history.json');
 let count=0,complete=0,partial=0;
 for(const company of u.companies)for(const raw of guidedBasesFor(company)){
  const before=structuredClone(raw);
  const draft=draftFor(company,raw,{baseCases:cases});
  draft.cutoff=u.asOf;
  draft.assumptions.terminalGrowth=defaultDamodaranGrowth(company,referenceTables,draft.assumptions.terminalGrowth);
  const context=guidedDamodaranContext(company,raw,draft,{referenceTables,historyAnnualRows:history.companies[company.ticker]?.annual});
  const value=calculateGuidedDamodaran(context,draft);
  const bridge=value.damodaran.equityBridge;
  assert.ok(Number.isFinite(value.enterprise),raw.id);
  assert.equal(value.rows.length,draft.assumptions.years,raw.id);
  const required=['missing-cash','missing-market-debt','missing-primary-shares','missing-distress-recovery-capital'];
  if(bridge.warnings.some(warning=>required.includes(warning))){assert.equal(value.perShare,null,raw.id);partial++;}
  else{assert.ok(Number.isFinite(value.perShare),raw.id);complete++;}
  assert.deepEqual(raw,before,raw.id);
  count++;
 }
 assert.ok(count>u.companies.length);
 assert.ok(complete>0&&partial>0);
});
