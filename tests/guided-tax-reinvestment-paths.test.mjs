import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startStudio} from './v7-runtime-harness.mjs';
import {calculateGuidedDamodaran,currentSnapshot,draftFor,guidedDamodaranContext,safeDraft} from '../dist/current-model.js';
import {capitalEfficiencyDiagnostics,capitalPathIssues} from '../dist/capital-efficiency.js';
import {taxPathIssues} from '../dist/tax-path.js';
import {currentDamodaranSimulationAssumptions,simulateCurrent,SIMULATION_DRIVER_KEYS} from '../dist/simulation.js';
import {repriceDamodaranScenario} from '../dist/damodaran-companions.js';

const company={ticker:'PATH',name:'Path Company',currency:'USD'};
const raw={id:'path-fy',currency:'USD',revenue:1000,operatingIncome:150,bookEquity:400,
 bookDebtExLeases:0,cashTotal:85,interestExpense:0,sharesOutstanding:100};
const referenceTables=JSON.parse(readFileSync(new URL('../dist/data/damodaran-reference-tables.json',import.meta.url)));
const taxPath={enabled:true,yearlyTaxRates:[.1,.18],terminalYear:6};
const capitalPath={enabled:true,mode:'direct',yearlyReinvestment:[20,0,-10]};
const draft=()=>{
 const d=draftFor(company,raw);
 Object.assign(d.assumptions,{years:8,growth:.12,targetMargin:.21,terminalGrowth:.02,wacc:.10,salesCapital:2,tax:.26});
 d.damodaran={wacc:{mode:'scalar-override',riskFreeRate:.04},operating:{effectiveTax:.14}};
 return d;
};
const context=d=>guidedDamodaranContext(company,raw,d,{referenceTables});
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} ≠ ${expected}`);

test('Guided yearly tax rates override the operating path, fade linearly, then hold',()=>{
 const d=draft();
 d.taxPath=taxPath;
 d.damodaran.operating.taxRate=.15;
 d.damodaran.nol0=100;
 const c=context(d),rates=[.1,.18,.20,.22,.24,.26,.26,.26];
 assert.equal(c.config.operating.taxRate.length,c.config.horizonYears);
 c.config.operating.taxRate.forEach((rate,i)=>close(rate,rates[i]));
 const {rows}=calculateGuidedDamodaran(c,d);
 assert.deepEqual(rows.map(r=>r.taxRate),c.config.operating.taxRate);
 assert.ok(rows[0].taxableIncome<rows[0].ebit);
 close(rows[0].taxes,rows[0].taxableIncome*.1);
});

test('Guided direct reinvestment uses exact amounts and a null tail on the existing ratio path',()=>{
 const d=draft();
 d.damodaran.operating.reinvestmentLag=1;
 const before=calculateGuidedDamodaran(context(d),d);
 d.damodaran.operating.directReinvestment=[99];
 d.capitalPath=capitalPath;
 const c=context(d),direct=c.config.operating.directReinvestment;
 assert.deepEqual(direct,[20,0,-10,null,null,null,null,null]);
 const {rows}=calculateGuidedDamodaran(c,d);
 assert.deepEqual(rows.slice(0,3).map(r=>r.reinvestment),capitalPath.yearlyReinvestment);
 assert.deepEqual(rows.slice(3).map(r=>r.reinvestment),before.rows.slice(3).map(r=>r.reinvestment));
 const diagnostic=capitalEfficiencyDiagnostics({rows,annualPath:rows,directReinvestment:direct,anchorRevenue:raw.revenue}).rows;
 close(diagnostic[0].salesCapital,rows[0].deltaRevenue/20);
 close(diagnostic[0].marginalReturnProxy,rows[0].nopat/rows[0].revenue*diagnostic[0].salesCapital);
 assert.equal(diagnostic[1].salesCapital,null);
 assert.equal(diagnostic[1].marginalReturnProxy,null);
 assert.ok(diagnostic[2].salesCapital<0);
 assert.equal(diagnostic[2].marginalReturnProxy,null);
 assert.equal(diagnostic[3].salesCapital,before.rows[3].salesCapital);
});

test('Disabled paths preserve the default valuation and saved operating overrides',()=>{
 const d=draft();
 const original=context(d);
 assert.equal(original.config.operating.taxRate,undefined);
 assert.equal(original.config.operating.directReinvestment,undefined);
 const {rows}=calculateGuidedDamodaran(original,d);
 assert.deepEqual(rows.slice(0,5).map(r=>r.taxRate),Array(5).fill(.14));
 close(rows.at(-1).taxRate,d.assumptions.tax);
 const off={...d,taxPath:{...taxPath,enabled:false},capitalPath:{...capitalPath,enabled:false}};
 assert.deepEqual(context(off),original);
 assert.deepEqual(calculateGuidedDamodaran(context(off),off).rows,rows);
 d.damodaran.operating.taxRate=.15;
 d.damodaran.operating.directReinvestment=[92];
 assert.deepEqual(context(off),context(d));
});

test('Safe restore clones authored paths and keeps malformed values invalid after saving',()=>{
 const d=draft();
 const saved={...d,taxPath,capitalPath};
 const restored=safeDraft(saved,company,raw);
 assert.deepEqual(restored.taxPath,taxPath);
 assert.deepEqual(restored.capitalPath,capitalPath);
 assert.notEqual(restored.taxPath.yearlyTaxRates,taxPath.yearlyTaxRates);
 assert.notEqual(restored.capitalPath.yearlyReinvestment,capitalPath.yearlyReinvestment);
 assert.ok(restored.assumptionProvenance.userEdited);
 const invalidTaxes=[null,{...taxPath,yearlyTaxRates:{}},{...taxPath,yearlyTaxRates:[]},
  {...taxPath,yearlyTaxRates:[.1,NaN]},{...taxPath,yearlyTaxRates:[1.01]},
  {...taxPath,terminalYear:2},{...taxPath,terminalYear:31}];
 const invalidReinvestment=[{...capitalPath,enabled:'true'},{...capitalPath,yearlyReinvestment:'20'},
  {...capitalPath,yearlyReinvestment:[]},{...capitalPath,yearlyReinvestment:[20,NaN]},
  {...capitalPath,yearlyReinvestment:Array(31).fill(20)},{...capitalPath,extra:1}];
 for(const [key,variants,issues] of [
  ['taxPath',invalidTaxes,path=>taxPathIssues(path,d.assumptions.tax)],
  ['capitalPath',invalidReinvestment,capitalPathIssues],
 ]){
  for(const variant of variants){
   const serialized=JSON.parse(JSON.stringify({...d,[key]:variant}));
   const restored=safeDraft(serialized,company,raw);
   assert.deepEqual(restored[key],serialized[key]);
   assert.ok(issues(restored[key]).length);
   assert.throws(()=>context(restored),RangeError);
  }
 }
 const invalidMarginal=safeDraft({...saved,assumptions:{...d.assumptions,tax:null}},company,raw);
 assert.equal(invalidMarginal.assumptions.tax,null);
 assert.throws(()=>context(invalidMarginal),/Marginal tax rate/);
});

test('Guided Monte Carlo scales direct amounts by the inverse sales / capital draw',()=>{
 const d={...draft(),taxPath,capitalPath};
 const c=context(d),baseValuation=calculateGuidedDamodaran(c,d).damodaran;
 const baseline=currentDamodaranSimulationAssumptions({...c,baseValuation}),draw=baseline.salesCapital*2;
 const drivers=Object.fromEntries(SIMULATION_DRIVER_KEYS.map(k=>[k,{type:'fixed',value:k==='salesCapital'?draw:baseline[k]}]));
 const config={method:'legacy',trials:3,seed:'direct-reinvestment',drivers};
 const result=simulateCurrent(currentSnapshot(company,raw),d,config,{...c,baseValuation});
 assert.equal(result.accepted,3);
 const expected=repriceDamodaranScenario({...c,baseValuation},{salesCapital:draw,
  annualPaths:{directReinvestment:[10,0,-5,null,null,null,null,null]}});
 assert.ok(result.scenarios.every(s=>Math.abs(s.enterprise-expected.forecast.goingConcernEV)<1e-9));
 assert.deepEqual(c.config.operating.directReinvestment,[20,0,-10,null,null,null,null,null]);
});

test('Annual Monte Carlo applies year-specific capital draws and can still sample tax',()=>{
 const d={...draft(),taxPath,capitalPath};
 const c=context(d),baseValuation=calculateGuidedDamodaran(c,d).damodaran;
 const config={method:'annual-path',trials:3,seed:'annual-direct-reinvestment',
  annualPath:{fixedYears:[],innovationSD:0,persistence:0},
  annualMetrics:{salesCapital:{fixedYears:[],innovationSD:.1,persistence:0},taxRate:{fixedYears:[],innovationSD:.01,persistence:0}}};
 const result=simulateCurrent(currentSnapshot(company,raw),d,config,{...c,baseValuation});
 assert.equal(result.accepted,3);
 for(const scenario of result.scenarios){
  const {metricPaths,growthPath}=scenario,baseRows=baseValuation.forecast.rows;
  assert.notDeepEqual(metricPaths.taxRate,baseRows.map(r=>r.taxRate));
  const directReinvestment=c.config.operating.directReinvestment.map((amount,i)=>amount===null?null:
   amount*baseRows[i].salesCapital/metricPaths.salesCapital[i]);
  const expected=repriceDamodaranScenario({...c,baseValuation},{
   annualPaths:{...metricPaths,growth:growthPath,directReinvestment}});
  close(scenario.enterprise,expected.forecast.goingConcernEV);
 }
});

test('Guided inputs publish tax set years, retain them on reload, and undo reinvestment edits',async()=>{
 const h=await startStudio();
 h.step(3);
 assert.equal(h.get('#guided-tax-mode').value,'fade');
 assert.equal(h.get('.tax-path-controls').dataset.setYears,'0');
 h.change('#guided-tax-mode','yearly');
 h.input('#guided-tax-year-1','11.5');
 h.flush();
 assert.equal(h.state().taxPath.yearlyTaxRates[0],.115);
 assert.equal(JSON.parse(h.get('.tax-path-controls').dataset.path)[0],.115);
 assert.equal(Number(h.get('.tax-path-controls').dataset.setYears),h.state().taxPath.yearlyTaxRates.length);
 assert.ok(h.state().assumptionProvenance.editedKeys.includes('taxPath'));
 h.change('#guided-tax-mode','fade');
 assert.equal(h.get('.tax-path-controls').dataset.setYears,'0');
 h.get('#undo-input').click();
 assert.equal(h.get('#guided-tax-mode').value,'yearly');
 h.step(4);
 h.change('#guided-capital-mode','direct');
 const initial=h.state().capitalPath.yearlyReinvestment[0];
 h.input('#guided-reinvestment-year-1','12345.6');
 h.flush();
 assert.equal(h.state().capitalPath.yearlyReinvestment[0],12345.6);
 assert.ok(h.get('#guided-capital-diagnostics').textContent.includes('Implied sales / capital in year 1'));
 assert.equal(h.mounts.at(-1).options.damodaranContext.baseValuation.forecast.rows[0].reinvestment,12345.6);
 h.get('#undo-input').click();
 assert.equal(h.state().capitalPath.yearlyReinvestment[0],initial);
 const reopened=await startStudio({storage:h.storage});
 assert.equal(reopened.get('#guided-capital-mode').value,'direct');
 assert.equal(reopened.state().taxPath.yearlyTaxRates[0],.115);
 assert.equal(reopened.state().capitalPath.yearlyReinvestment[0],initial);
});
