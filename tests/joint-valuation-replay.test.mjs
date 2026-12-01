// Read-only integration checks against the canonical valuation engines. This
// prototype deliberately does not introduce a second accounting implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {prepareJointAnnualPaths} from '../dist/joint-annual-path.js';
import {ANNUAL_GROWTH_PATH,ANNUAL_METRIC_PATHS} from '../dist/annual-path-sampling.js';
import {currentAnnualPathContext,createSeededRandom} from '../dist/simulation.js';
import {draftFor,calculateCurrent,valueCurrentWithClaims} from '../dist/current-model.js';
import {researchAnnualPathContext,researchStressDraft,simulateResearch} from '../dist/research-simulation.js';
import {researchDraftFor,calculateResearchOperating} from '../dist/research-model.js';
import {deriveAnnualGrowthHorizon,calculateDerivedReinvestment,DERIVED_CAPITAL_POLICY} from '../dist/annual-growth-horizon.js';
import {fixedCapitalSettlement,operatingInvestment,scaleOperatingInvestment} from '../dist/fixed-capital-funding.js';
import {filedSimulationCompanies,studioAnnualSimulationFixture} from './studio-annual-simulation-fixture.mjs';
import {valueDamodaranCompany} from '../dist/damodaran-engine.js';
const original=JSON.parse(fs.readFileSync(new URL('../dist/data/renewed-research-2026-10-17/cases.json',import.meta.url))).companies;
const near=(a,b,t=1e-11)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const snapshot={ticker:'LESSON',currency:'USD',units:'millions',sourceUrl:'https://example.com/filing',periodEnd:'2024-12-31',filedAt:'2025-02-01',availableFrom:'2025-02-02',revenue:1000,ebit:200,cash:100,debt:200,shares:100,snapshotMode:'annual-reference',shareBasis:'period-end common',backtestEligible:false,raw:{}};
const current=()=>({...draftFor({ticker:'LESSON'},{id:'lesson'}),cutoff:'2026-10-17',modelReviewed:true,bridgeReviewed:true});
const settings=(n,sd)=>({fixedYears:[1,2,3].filter(y=>y<=n),innovationSD:sd,persistence:.6});
function config(context,sd=0) {
 const n=context.baseline.length;
 return {annualPath:settings(n,sd),annualMetrics:{margin:settings(n,sd/2),[context.capital]:settings(n,sd*2),taxRate:settings(n,sd/5),wacc:settings(n,sd/10)},loadings:{growth:.7,margin:.6,[context.capital]:-.4,taxRate:0,wacc:0},observations:[],terminalMode:'scenario-baseline'};
}
function trialDraft(d,path,capitalPolicy='fixed-schedule') {
 const baseline=researchAnnualPathContext(d).baseline;
 const growth=path.growthPath.every((g,i)=>g===baseline[i])?undefined:path.growthPath;
 const result=researchStressDraft(d,{},capitalPolicy,growth);
 for(const [key,values]of Object.entries(path.metricPaths))result.annual.forEach((row,i)=>{
  if(key==='investmentFactor')row.reinvestment=scaleOperatingInvestment(d,row,values[i]);
  else if(key==='reinvestment')row.reinvestment=values[i]+fixedCapitalSettlement(d,row.year);
  else row[key]=values[i];
 });
 return result;
}

test('zero-uncertainty joint paths reproduce all filed Studio companies with the canonical engine',()=>{
 for (const {ticker} of filedSimulationCompanies) {
  const {draft,damodaranContext}=studioAnnualSimulationFixture(ticker);
  const before=structuredClone(draft);
  const config=structuredClone(draft.researchSimulationConfig);
  config.trials=2;
  config.jointAnnual.annualPath.innovationSD=0;
  for (const metric of Object.values(config.jointAnnual.annualMetrics)) metric.innovationSD=0;
  const value=simulateResearch(draft,config,damodaranContext);
  const base=damodaranContext.baseValuation;
  assert.equal(value.valuationEngine,'damodaran-fcff',ticker);
  assert.equal(value.accepted,2,ticker);
  assert.equal(value.bridgeCoverage.complete,base.equityBridge.perShare!==null,ticker);
  assert.ok(value.draws.every(enterprise=>enterprise===base.forecast.goingConcernEV),ticker);
  assert.ok(value.scenarios.every(row=>row.perShare===base.equityBridge.perShare),ticker);
  assert.deepEqual(draft,before);
 }
});

test('Guided joint draws reconcile sequential revenue, tax, investment, FCFF and terminal identity',()=>{
 const d=current(),context=currentAnnualPathContext(snapshot,d),c=config(context,.02),p=prepareJointAnnualPaths(context,c),rng=createSeededRandom('guided-joint');
 for(let t=0;t<80;t++) {
  const path=p.sample(rng),a={...d.assumptions,[ANNUAL_GROWTH_PATH]:path.growthPath,[ANNUAL_METRIC_PATHS]:path.metricPaths};
  const value=valueCurrentWithClaims(snapshot,d,a),m=path.metricPaths;let prior=snapshot.revenue,discount=1,pv=0;
  for(let i=0;i<path.growthPath.length;i++) {
   const revenue=prior*(1+path.growthPath[i]),ebit=revenue*m.margin[i],nopat=ebit-Math.max(0,ebit)*m.taxRate[i],investment=Math.max(0,(revenue-prior)/m.salesCapital[i]);
   discount*=1+m.wacc[i];pv+=(nopat-investment)/discount;prior=revenue;
  }
  const terminalNopat=prior*(1+a.terminalGrowth)*a.targetMargin*(1-a.tax),reinvestment=terminalNopat*a.terminalGrowth/a.terminalROIC;
  const enterprise=pv+(terminalNopat-reinvestment)/(a.wacc-a.terminalGrowth)/discount;
  near(value.enterprise,enterprise);near(value.rawPerShare,(enterprise+snapshot.cash-snapshot.debt)/snapshot.shares);
 }
 const deterministic=prepareJointAnnualPaths(context,config(context)).sample(()=>{throw Error('No draws');});
 assert.equal(valueCurrentWithClaims(snapshot,d,{...d.assumptions,[ANNUAL_GROWTH_PATH]:deterministic.growthPath,[ANNUAL_METRIC_PATHS]:deterministic.metricPaths}).perShare,calculateCurrent(snapshot,d).perShare);
});

test('derived-horizon joint paths apply revenue-responsive capital first, then one annual factor',()=>{
 const company=original.find(c=>c.ticker==='MU'),d=deriveAnnualGrowthHorizon(researchDraftFor(company),company,{growthMaturityYear:15}),context=researchAnnualPathContext(d),c=config(context,.01),p=prepareJointAnnualPaths(context,c),rng=createSeededRandom('derived-joint');
 for(let t=0;t<20;t++) {
  const path=p.sample(rng),replay=trialDraft(d,path,DERIVED_CAPITAL_POLICY),responded=calculateDerivedReinvestment(d,replay.annual,{baselineAnnual:d.annual}),value=calculateResearchOperating(replay);
  replay.annual.forEach((r,i)=>near(r.reinvestment,responded[i]*path.metricPaths.investmentFactor[i]));
  value.rows.forEach(r=>near(r.fcff,r.nopat-r.reinvestment));
  near(value.terminal.reinvestment,value.terminal.nopat*replay.terminal.growth/replay.terminal.roic);
 }
 assert.deepEqual(d.terminal,researchDraftFor(company).terminal);
});

test('sampled annual investment factors replay after the selected revenue response',()=>{
 const {draft,damodaranContext}=studioAnnualSimulationFixture('GOOG');
 const config=structuredClone(draft.researchSimulationConfig);
 config.trials=12;
 config.capitalPolicy='revenue-scaled';
 config.jointAnnual.annualPath.innovationSD=0.01;
 config.jointAnnual.annualMetrics.investmentFactor.innovationSD=0.02;
 const result=simulateResearch(draft,config,damodaranContext);
 assert.equal(result.accepted,12);
 const {snapshot,options,config:baseConfig,baseValuation}=damodaranContext;
 const baseRows=baseValuation.forecast.rows;
 for (const trial of result.scenarios) {
  let revenue=snapshot.revenue;
  const invested=trial.growthPath.map((growth,index)=>{
   revenue*=1+growth;
   return baseRows[index].reinvestment * (revenue/baseRows[index].revenue) * trial.metricPaths.investmentFactor[index];
  });
  const replay=valueDamodaranCompany(snapshot,{...baseConfig,
   operating:{...baseConfig.operating,growth:trial.growthPath,directReinvestment:invested},
  },options);
  near(trial.enterprise,replay.forecast.goingConcernEV);
  near(trial.perShare,replay.equityBridge.perShare);
 }
});
