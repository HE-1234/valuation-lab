// Separate authored assumptions are tested without rewriting source facts or engine defaults.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {valueCompany, defaults} from '../dist/engine.js';
import {currentSnapshot, REQUIRED_TICKERS} from '../dist/current-model.js';
import {operatingAssumptions} from '../dist/current-operating.js';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url),'utf8'));
const ledger=read('../dist/data/company-base-cases.json');
const universe=read('../dist/data/current-universe.json');
const company=t=>universe.companies.find(c=>c.ticker===t);
const archiveDate='2026-10-17';
const original=Object.fromEntries(REQUIRED_TICKERS.map(t=>{
 const entry=ledger.companies[t];
 const review=[entry,...Object.values(entry.bySnapshot||{})].find(c=>c.asOf===archiveDate&&c.economicChecks&&Array.isArray(c.stressIllustrations));
 assert.ok(review,t+' original operating case');
 return [t,review];
}));
const raw=t=>company(t).snapshots.find(s=>s.id===original[t].snapshotId);
// The November TSM filing supplies a more precise TTM for the same September period.
// The October scenario is reproduced from its dated, explicitly sourced input tuple.
const archivedOperating=t=>{
 const source=raw(t),anchor=original[t].reportedAnchors.find(a=>a.snapshotId===source.id)??original[t].reportedAnchors[0];
 return {...currentSnapshot(company(t),source),revenue:anchor.revenue,ebit:anchor.operatingIncome};
};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`);

test('base-case ledger retains the fourteen October operating hypotheses within the full universe',()=>{
 assert.equal(ledger.schemaVersion,1);assert.equal(Object.keys(ledger.companies).length,56);
 assert.deepEqual(Object.keys(original).sort(),[...REQUIRED_TICKERS].sort());
 const tuples=new Set();
 for(const [t,c] of Object.entries(original)){
  assert.equal(c.ticker,t);assert.equal(c.snapshotId,raw(t).id);assert.equal(c.currency,company(t).currency);
  assert.match(c.classification,t==='AAOI'?/conditional staged.*not a validated/:/judgment|provisional/);assert.ok(c.summary.length>30);assert.ok(c.uncertainties.length>=2);
  assert.deepEqual(Object.keys(c.assumptions).sort(),Object.keys(defaults).sort());
  assert.ok(Object.values(c.assumptions).every(Number.isFinite));
  assert.equal(c.assumptions.years,10);assert.ok(c.assumptions.wacc>c.assumptions.terminalGrowth);assert.ok(c.assumptions.terminalROIC>c.assumptions.terminalGrowth);
  assert.ok(c.assumptions.terminalGrowth<=.03);assert.ok(c.assumptions.salesCapital>0);
  for(const k of Object.keys(defaults))assert.ok(c.rationale[k]?.length>30,`${t}: ${k}`);
  tuples.add(JSON.stringify(c.assumptions));
 }
 assert.equal(tuples.size,14);
});

test('base-case sources, dates and reported anchors are separately attributable',()=>{
 const ids=new Set(Object.values(original).flatMap(c=>[...c.sourceIds,...c.reportedAnchors.flatMap(a=>a.sourceIds)]));
 for(const id of ids){const s=ledger.sources[id];
  assert.match(s.url,/^https:\/\//,id);assert.ok(s.title);assert.ok(s.classification);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(s.publishedAt),id);assert.ok(s.publishedAt<=archiveDate,id);
 }
 for(const [t,c] of Object.entries(original)){
  for(const id of c.sourceIds)assert.ok(ledger.sources[id],`${t}: ${id}`);
  for(const a of c.reportedAnchors){assert.ok(a.publishedAt<=c.asOf);for(const id of a.sourceIds)assert.ok(ledger.sources[id]);}
  const a=c.reportedAnchors[0],f=raw(t).facts;
  if(t==='TSM'){assert.equal(a.periodEnd,raw(t).periodEnd);assert.ok(Math.abs(a.revenue-f.revenue)<1);assert.ok(Math.abs(a.operatingIncome-f.operatingIncome)<1);}
  else{near(a.revenue,f.revenue);near(a.operatingIncome,f.operatingIncome);}
  near(a.operatingMargin,a.operatingIncome/a.revenue);
 }
 assert.match(ledger.methodology.evidence,/structural breaks/i);
 assert.match(ledger.methodology.validation,/No stock price/);
});

test('base-case WACC components recompute as dated assumptions with explicit currency treatment',()=>{
 for(const c of Object.values(original)){
  const w=c.waccBuild;assert.equal(w.asOf,archiveDate);assert.equal(w.riskFreeObservationDate,'2026-10-16');
  near(w.riskFreeUSD,.0509);near(w.equityRiskPremium,.045);
  assert.match(w.equityRiskPremiumClassification,/not a current estimate/);
  const ke=w.riskFreeUSD+w.assumedLeveredBeta*w.equityRiskPremium+w.assumedExtraEquityRisk;
  const kd=w.riskFreeUSD+w.assumedDebtSpreadUSD;
  const usd=ke*(1-w.assumedDebtWeight)+kd*(1-w.normalizedTax)*w.assumedDebtWeight;
  near(ke,w.assumedCostOfEquityUSD);near(kd,w.assumedPretaxCostOfDebtUSD);near(usd,w.unroundedWaccUSD);
  const nominal=c.ticker==='TSM'?(1+usd)*(1+w.currencyConversion.assumedTWDInflation)/(1+w.currencyConversion.assumedUSDInflation)-1:usd;
  near(nominal,w.unroundedWaccInModelCurrency);near(Math.round(nominal/.005)*.005,w.selectedWacc);near(w.selectedWacc,c.assumptions.wacc);
  assert.match(w.classification,/analyst/);assert.match(w.limits,/Not a live beta/);
 }
 assert.equal(original.TSM.waccBuild.currency,'TWD');
 assert.ok(original.TSM.waccBuild.currencyConversion);
});

test('operating paths and source-linked MU normalization reproduce exactly in the protected engine',()=>{
 for(const [t,c] of Object.entries(original)){
  const s=archivedOperating(t);
  // Pure operating mathematics only; this is deliberately not calculateCurrent or an equity-bridge approval.
  const m={...s,cash:0,debt:0,shares:1,ebit:s.ebit+(c.normalization?.normalizationDelta||0),provisionalBridge:true};
  const v=valueCompany(m,operatingAssumptions(s,{cutoff:archiveDate,normalizationDelta:c.normalization?.normalizationDelta||0,assumptions:c.assumptions,...(c.operatingProfile?{operatingProfile:c.operatingProfile}:{})},c.assumptions)),e=c.economicChecks;
  near(e.startingModelMargin,m.ebit/m.revenue);near(e.firstYearRevenue,v.rows[0].revenue);near(e.year10Revenue,v.rows.at(-1).revenue);
  near(e.revenueMultiple10Years,v.rows.at(-1).revenue/s.revenue);near(e.impliedRevenueCAGR10Years,e.revenueMultiple10Years**.1-1);
  near(v.rows[0].growth,c.assumptions.growth);near(v.rows.at(-1).growth,c.assumptions.terminalGrowth);near(v.rows.at(-1).margin,c.assumptions.targetMargin);
  near(e.firstYearNetReinvestmentToRevenue,v.rows[0].reinvestment/v.rows[0].revenue);
  near(e.terminalReinvestmentRate,c.assumptions.terminalGrowth/c.assumptions.terminalROIC);
  assert.deepEqual(e.negativeFCFFYears,v.rows.filter(r=>r.fcff<0).map(r=>r.year));
  assert.equal(e.operatingEVPositive,v.enterprise>0);assert.equal(e.publicPerShareResult,null);
  if(v.enterprise>0)near(e.terminalValueShareOfOperatingEV,v.terminalShare);else assert.equal(e.terminalValueShareOfOperatingEV,null);
 }
 const mu=original.MU;assert.equal(mu.normalization.normalizationDelta,-52724.2);assert.equal(mu.normalization.normalizedStartingMargin,.35);
 assert.match(mu.normalization.adjustmentSource,/mu-20260903/);assert.match(mu.normalization.adjustmentReason,/not a reported restatement/);
 assert.equal(raw('MU').facts.operatingIncome,99340,'normalization must not replace reported EBIT');
});

test('illustrative stresses are finite and retain actual funding/terminal fragility',()=>{
 for(const [t,c] of Object.entries(original)){
  assert.equal(c.stressIllustrations.length,2);
  const s=archivedOperating(t),m={...s,cash:0,debt:0,shares:1,ebit:s.ebit+(c.normalization?.normalizationDelta||0),provisionalBridge:true};
  const profileDraft={cutoff:archiveDate,normalizationDelta:c.normalization?.normalizationDelta||0,assumptions:c.assumptions,...(c.operatingProfile?{operatingProfile:c.operatingProfile}:{})};
  const base=valueCompany(m,operatingAssumptions(s,profileDraft,c.assumptions));
  for(const x of c.stressIllustrations){
   const v=valueCompany(m,operatingAssumptions(s,profileDraft,{...c.assumptions,...x.assumptions}));assert.ok(Number.isFinite(v.enterprise),t);near(x.year10RevenueMultiple,v.rows.at(-1).revenue/s.revenue);
   assert.equal(x.perShareValue,null);assert.match(x.classification,/not a confidence interval/);
   if(base.enterprise>0)near(x.operatingValueRelativeToBase,v.enterprise/base.enterprise);else assert.equal(x.operatingValueRelativeToBase,null);
  }
 }
 for(const t of ['AAOI','NBIS']){if(t==='NBIS')assert.equal(original[t].modelSuitability.status,'unsupported-linear-ramp');else assert.match(original[t].modelSuitability.status,/staged/);assert.equal(original[t].modelSuitability.economicallyValidated,false);assert.equal(original[t].economicChecks.operatingEVPositive,false);assert.match(original[t].modelLimits.join(' '),/negative operating enterprise value/);}
 for(const t of ['AMZN','TSLA','COHR','LITE'])assert.match(original[t].modelLimits.join(' '),/after year 10/);
});

test('dated claims assumptions and structural or cyclical caveats remain identified as judgments',()=>{
 for(const c of Object.values(original)){
  assert.ok(Number.isFinite(c.assumptions.otherClaims));assert.ok(Number.isFinite(c.assumptions.otherAssets));
  assert.ok(c.rationale.otherClaims.length>30);assert.ok(c.rationale.otherAssets.length>30);
  if(typeof c.bridgePolicy==='object'){
   assert.equal(c.bridgePolicy.zeroMeansVerifiedAbsent,false);assert.equal(c.bridgePolicy.preserveExistingGates,true);
  }else assert.match(c.bridgePolicy,/proxy|dated ownership/i);
 }
 for(const t of ['AAOI','GOOG'])assert.equal(original[t].bridgePolicy.numericResultPolicy,'available-only-with-valid-source-matched-claims-model');
 assert.match(original.TSM.bridgePolicy.numericResultPolicy,/withhold/);
 assert.match(original.COHR.modelLimits.join(' '),/structural break/);
 assert.match(original.AVGO.modelLimits.join(' '),/acquisitions/);
 assert.match(original.NBIS.modelLimits.join(' '),/Yandex/);
 assert.match(original.MU.modelLimits.join(' '),/revenue itself is not normalized/);
 assert.match(original.TSM.modelLimits.join(' '),/USD ADR/);
});
