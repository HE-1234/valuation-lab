import {guidedBasesFor} from './guided-bases.js';
import {displayNumber,precisionInputAttributes,readPrecisionInput,bindPrecisionInputs,setPrecisionInput} from './number-display.js';
import {bindGuidedMessages} from './guided-localization.js';
import {marginPhaseControlsHTML,marginPathChartHTML,yearlyPathFieldsHTML,isYearlyMarginPath,YEARLY_MARGIN_PATH_VERSION,MAX_NEAR_TERM_YEARS} from './margin-path-view.js';
import {capitalPathDefaults,capitalPathIssues,capitalEfficiencyDiagnostics,isDirectCapitalPath,isYearlyCapitalPath,YEARLY_CAPITAL_PATH_VERSION,MAX_YEARLY_CAPITAL_YEARS,MAX_DIRECT_REINVESTMENT_YEARS} from './capital-efficiency.js';
import {taxPathIssues,taxRateAtYear,MAX_YEARLY_TAX_YEARS} from './tax-path.js';
import {capitalPhaseControlsHTML,capitalPathModeDescription,capitalEfficiencyPanelHTML} from './capital-efficiency-view.js';
import {mountSimulation} from './simulation-view.js';
import {enterPanel,cancelMotion,updateFeedback} from './motion.js';
import {prepareFlowTables} from './document-flow.js';
import {currentSnapshot,calculateGuidedDamodaran,defaultDamodaranGrowth,guidedAdditionalAmount,guidedDamodaranContext,safeDraft,freezeCurrent,researchCaseFor,loadResearchedBaseCase,markDraftEdited,fetchBaseCases,currentClaimsEvidence,independentGrowthProfile} from './current-model.js';
import {bindDamodaranStudio,damodaranCompanionsHTML,damodaranEditorHTML,damodaranGuardrailsHTML} from './damodaran-studio.js';
import {localizedText,t} from './i18n.js';
import {linkedTerminalGrowth,shareTerminalGrowth,onSharedTerminalGrowth} from './terminal-growth-link.js';
import {FORMULA_FIELDS,formulaToggleHTML,formulaBoxHTML,formulaBodyHTML,formulaToggleLabel} from './formula-view.js';
import {assumptionEvidence,formatEvidenceValue} from './assumption-history.js';
import {renderHistorySeries,renderHistoryCoverage} from './history-view.js';
import {createContextualEvidencePanel} from './contextual-evidence.js';
import {preloadDefaults} from './my-valuations.js';
import {myValuationsButtonHTML,mountMyValuations} from './my-valuations-view.js';
import {updateGrowthChart,updateProfitChart,renderApprovedEvidence,evidenceComparison,releaseApprovedChart} from './approved-charts.js';

const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=(value,digits=1)=>displayNumber(value,digits);
const pc=v=>Number.isFinite(v)?num(v*100,1)+'%':'—';
const safeURL=u=>/^https?:\/\//.test(u||'')?u:'#';
// Damodaran's order: the story first, then the four value drivers it implies,
// then the bridge to equity. Sources and Details are reference, not steps.
const groups=[{id:1,name:'Story'},{id:2,name:'Growth'},{id:3,name:'Profitability'},{id:4,name:'Investment'},{id:5,name:'Risk'},{id:6,name:'Equity'},{id:0,name:'Sources'},{id:7,name:'Details'}];
let library,company,raw,snapshot,draft,historyData=null,marketReferences=null,baseCases=null,referenceTables=null,storageOkay=true;
let damodaranState={context:null,value:null},releaseDamodaran=()=>{};
let releaseSimulation=()=>{},simulationTimer=null,firstMount=true,evidencePanel=null;
const workspaceViews=new Map(),inputUndo=new Map(),historySelections=new Map(),fullInputUndo=new Set();
const defaultHistoryField={0:'bridge',1:'normalizationDelta',2:'growth',3:'targetMargin',4:'salesCapital',5:'wacc',6:'otherClaims',7:'growth'};
let activeEvidenceName=null;
let currentView='inputs',mobileView='inputs',beforeEvidenceMobile='result',activeEdit=null;
let formulaValue=null;const openFormulas=new Set();
// Saved default versions open once per company per launch; later visits keep session edits.
let guidedDefaults=new Map();const launchedCompanies=new Set();
const app=$('#guided-app'),sessionDrafts=new Map(),undoBaseCases=new Map(),undoOperatingPaths=new Map();
// Locale changes update owned text nodes only; they never render, store, or calculate.
if(typeof bindGuidedMessages==='function')bindGuidedMessages(app);
const key=()=>`valuation-lab-guided-v5:${company.ticker}:${raw?.id}`;
function store({preserveTimestamp=false}={}){
 if(!preserveTimestamp)draft.updatedAt=new Date().toISOString();sessionDrafts.set(key(),JSON.stringify(draft));
 try{localStorage.setItem(key(),JSON.stringify(draft));localStorage.setItem('valuation-lab-guided-selection',JSON.stringify({ticker:company.ticker,id:raw?.id}));}catch{storageOkay=false}
 const scenario=$('#guided-scenario-state');if(scenario)scenario.textContent=draft.assumptionProvenance?.userEdited?'Your edits':'Earlier Guided case';
 const state=$('#base-case-state');if(state)state.textContent=researchState();
 const el=$('#guided-save-state');if(el)el.textContent=storageOkay?'Saved on this device':'Storage unavailable · export before leaving';
}
function download(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function choose(ticker,id){
 evidencePanel?.destroy();evidencePanel=null;activeEvidenceName=null;activeEdit=null;
 company=library.companies.find(c=>c.ticker===ticker)||library.companies[0];
 const launch=!launchedCompanies.has(company.ticker);launchedCompanies.add(company.ticker);
 const bases=guidedBasesFor(company),saveDefault=launch?guidedDefaults.get(company.ticker):null,defaultBase=saveDefault&&bases.find(s=>s.id===saveDefault.row.baseId);
 raw=defaultBase||bases.find(s=>s.id===id)||bases.find(s=>s.id===company.currentSnapshotId)||bases.at(-1)||{};
 snapshot=currentSnapshot(company,raw);let saved;try{saved=defaultBase?structuredClone(saveDefault.draft):JSON.parse(sessionDrafts.get(key())||localStorage.getItem(key())||'null')}catch{}
 draft=safeDraft(saved,company,raw,{baseCases});
 if(!saved){const capped=defaultDamodaranGrowth(company,referenceTables,draft.assumptions.terminalGrowth),p=draft.assumptionProvenance;if(capped!==draft.assumptions.terminalGrowth){draft.assumptions.terminalGrowth=capped;/* An automatic currency cap is part of the starting case, not a user edit. */if(p?.kind==='researched-base-case'&&!p.userEdited&&p.initialAssumptions)p.initialAssumptions.terminalGrowth=capped;}}
 const linkedGrowth=linkedTerminalGrowth(company.ticker);if(linkedGrowth!==null)draft.assumptions.terminalGrowth=linkedGrowth;
 firstMount=true;currentView=workspaceViews.get(key())||'inputs';store();render();
}
function modelContext(candidate=draft){
 return guidedDamodaranContext(company,raw,candidate,{referenceTables,historyAnnualRows:historyData?.companies?.[company.ticker]?.annual||[]});
}
function valueGuided(candidate=draft){return calculateGuidedDamodaran(modelContext(candidate),candidate);}
function refreshWaccFade(){
 const panel=$('#guided-wacc-fade'),input=$('#g-wacc-terminal'),summary=$('#guided-wacc-fade-summary');
 if(!panel)return;
 const {context,value}=damodaranState;
 const wacc=context?.config.wacc,schedule=value?.waccSchedule;
 panel.hidden=wacc?.mode!=='scalar-override'||!Number.isFinite(wacc.waccTerminal);
 if(panel.hidden)return;
 const terminal=schedule?.waccTerminal??wacc.waccTerminal,initial=schedule?.wacc1??wacc.wacc1;
 const maturity=schedule?.maturityYear??wacc.maturityYear??context.config.horizonYears;
 const fadeStart=schedule?.fadeStartYear??wacc.fadeStartYear;
 const year=fadeStart===maturity?maturity+1:maturity;
 const text=Math.abs(terminal-initial)>1e-12&&year<=context.config.horizonYears
  ?localizedText('guided.waccFadeSummary',{rate:num(terminal*100,2)+'%',year}):'';
 if(summary.dataset.message!==text){summary.dataset.message=text;summary.innerHTML=text;}
 summary.hidden=!text;
 if(input!==document.activeElement)setPrecisionInput(input,wacc.waccTerminal,100);
}
function publishDamodaranDetails(){
 refreshWaccFade();
 for(const host of app.querySelectorAll('[data-guided-damodaran-editor]')){
  const focused=host.contains(document.activeElement)?document.activeElement:null;
  if(focused?.tagName==='INPUT'&&['number','text'].includes(focused.type))continue;
  const activeField=focused?.dataset.dmField;
  const open=Array.from(host.querySelectorAll('details'),node=>node.open);
  host.innerHTML=damodaranEditorHTML(Number(host.dataset.guidedDamodaranEditor),damodaranState.context,damodaranState.value,host.dataset.guidedDamodaranPart);
  host.querySelectorAll('details').forEach((node,i)=>{if(open[i]!==undefined)node.open=open[i];});
  bindPrecisionInputs(host);
  if(activeField)host.querySelector(`[data-dm-field="${activeField}"]`)?.focus({preventScroll:true});
 }
}
// Retain the last shared stable-growth edit for this company.
onSharedTerminalGrowth('guided',({ticker,value})=>{
 if(!draft||company?.ticker!==ticker||draft.assumptions.terminalGrowth===value)return;
 draft.assumptions.terminalGrowth=value;markDraftEdited(draft,'terminalGrowth');
 const input=$('#g-terminalGrowth'),range=$('[data-slider="terminalGrowth"]');
 if(input&&input!==document.activeElement)setPrecisionInput(input,value,100);if(range)range.value=String(value*100);
 store();refreshDiagnostics();renderResults(true);
});
function guidedDamodaranChange(path,value){
 rememberEdit('damodaran:'+path);
 const scalarKey={'terminal.growth':'terminalGrowth','terminal.roic':'terminalROIC','wacc.wacc1':'wacc','operating.marginalTax':'tax'}[path];
 if(scalarKey){
  const baseline=draft.assumptionProvenance?.initialAssumptions?.[scalarKey];
  const eligible=scalarKey==='terminalGrowth'&&Number.isFinite(baseline)
   ? defaultDamodaranGrowth(company,referenceTables,baseline) : baseline;
  const scalarValue=value??eligible??draft.assumptions[scalarKey];
  draft.assumptions[scalarKey]=scalarValue;
  if(scalarKey==='terminalGrowth')shareTerminalGrowth(company.ticker,scalarValue,'guided');
  const input=$('#g-'+scalarKey),range=$('[data-slider="'+scalarKey+'"]');
  if(input)setPrecisionInput(input,scalarValue,100);
  if(range)range.value=String(scalarValue*100);
 }
 if(path!=='terminal.growth'){
  const next=structuredClone(draft.damodaran||{}),fields=path.split('.');
  let target=next;
  for(const field of fields.slice(0,-1))target=target[field]??={};
  if(value===null)delete target[fields.at(-1)];else target[fields.at(-1)]=value;
  if(path==='wacc.waccTerminal'&&value===null)delete target.researchFade;
  draft.damodaran=next;
 }
 markDraftEdited(draft,'damodaran:'+path);store();renderResults(true);
}
function earningsUpdateNotice(){
 const d=company.guidedEarningsUpdate;if(!d||draft.cutoff<d.publishedAt)return '';
 const applies=raw.id===d.appliesToSnapshotId;
 const sameQuarter=raw.periodEnd===d.periodEnd&&raw.sourceForm==='10-Q';
 const scenarios=applies?d.legalClaimScenarios.map(amount=>{let price=null;try{
  price=valueGuided({...draft,assumptions:{...draft.assumptions,otherClaims:0},damodaran:{...draft.damodaran,
   bridge:{...draft.damodaran?.bridge,otherClaims:amount}}}).perShare;
 }catch{}return [num(amount,0),num(price,2)];}):[];
 const status=sameQuarter?localizedText('guided.officialQuarter',{filed:raw.filedAt}):esc(applies?d.status:d.priorBase);
 return `<div class="claims-result-note" data-latest-earnings><b>${esc(d.title)}</b><p>${esc(d.note)}</p><p>${status}</p>${applies?`<p><span>Selected EBIT adjustment</span>: ${num(draft.normalizationDelta,0)}m USD · <span>Selected additional claims</span>: ${num(guidedAdditionalAmount(draft,'otherClaims'),0)}m USD</p><details><summary>Settlement reserve sensitivity · same operating case</summary><p>${esc(d.reserve)}</p><p>Each scenario replaces the additional-claims input; all other current assumptions stay fixed.</p>${table('Settlement reserve sensitivity · same operating case',['Reserve proxy · USD millions','USD / share'],scenarios)}</details>`:''}<a href="${esc(safeURL(d.sourceUrl))}" target="_blank" rel="noopener">Latest earnings source ↗</a></div>`;
}
function table(title,head,rows){return `<div class="table-wrap"><table class="workspace-table"><caption><span class="sr-only">${esc(company.ticker)} · ${esc(title)}</span></caption><thead><tr>${head.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map((v,i)=>i===0?`<th scope="row">${v}</th>`:`<td>${v}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`}
function evidenceFor(k){try{return assumptionEvidence(historyData,company.ticker,k,{snapshot,marketReferences,cutoff:draft.cutoff})}catch{return {title:'Company history',series:[],summary:'Verified historical comparison is unavailable for this field.',cautions:[],status:'unavailable'}}}
function historyValue(v,e){try{return formatEvidenceValue(v,e.unit)}catch{return num(v,2)}}
function historySeries(series,unit,title){return renderHistorySeries(series,unit,title)}
const researchLabels={growth:'Initial revenue growth',targetMargin:'Mature operating margin',tax:'Cash tax rate',salesCapital:'Incremental sales / capital',wacc:'Cost of capital',terminalGrowth:'Stable growth',terminalROIC:'Mature marginal ROIC',otherAssets:'Other assets',otherClaims:'Other claims'};
const researchUnit=k=>k==='salesCapital'?'multiple':['otherAssets','otherClaims','normalizationDelta'].includes(k)?snapshot.currency+' millions':'percent';
// "Why this number": the loaded research's value and reason, your value when it differs,
// and which financials the research was written on. Rebuilt each time the panel opens.
function researchRationale(k){
 const p=draft.assumptionProvenance,loaded=p?.kind==='researched-base-case'?p:null,c=researchCaseFor(baseCases,company,raw);
 const reason=loaded?.rationale?.[k]||c?.rationale?.[k]||(k==='normalizationDelta'?c?.normalization?.adjustmentReason:null);if(!reason)return '';
 const money=['otherAssets','otherClaims'].includes(k)||k==='normalizationDelta',claims=money&&k!=='normalizationDelta'&&!loaded?.bridgeAdditions?.includes(k);
 const research=k==='normalizationDelta'?(loaded?.initialNormalization?.normalizationDelta??c?.normalization?.normalizationDelta):claims?0:(loaded?.initialAssumptions?.[k]??c?.assumptions?.[k]);
 const yours=k==='normalizationDelta'?draft.normalizationDelta:claims?guidedAdditionalAmount(draft,k):draft.assumptions[k];
 const show=v=>formatEvidenceValue(v,researchUnit(k))+(money?'m':'');
 const differs=Number.isFinite(research)&&Number.isFinite(yours)&&Math.abs(research-yours)>1e-9;
 const values=differs?t('guided.whyResearchVsYours',{research:show(research),yours:show(yours)}):Number.isFinite(research)?t('guided.whyResearchValue',{research:show(research)}):'';
 const basis=loaded?.researchBasis,asOf=loaded?.asOf||c?.asOf||baseCases.asOf;
 const when=basis&&!basis.sameBaseline?t('guided.whyResearchBasisStale',{period:researchPeriod(basis),date:asOf}):`Research judgment as of ${asOf}. Your input stays editable; the source history below is a separate reference.`;
 return `<details class="driver-rationale" open><summary>${c?.displayLabel||loaded?.displayLabel?'Assumption reasoning':'Base-case reasoning'} <span>${esc(values)}</span></summary><p>${esc(reason)}</p>${claims?`<p class="micro">${esc(t('guided.whyBridgeAlreadyCounts'))}</p>`:''}<p class="micro">${esc(when)}</p></details>`;}
// Which financials the loaded research was written on, e.g. "TTM 2026-06-30".
const researchPeriod=b=>`${b.mode==='ttm'?'TTM':'FY'} ${b.periodEnd}`;
function researchState(){if(isFlexible())return 'Your growth path · stable growth in year '+draft.assumptions.years;const p=draft.assumptionProvenance,c=researchCaseFor(baseCases,company,raw);if(c?.operatingProfile?.id==='aaoi-capacity-ramp-v1'&&draft.operatingProfile?.id!=='aaoi-capacity-ramp-v1')return 'Saved / generic linear path · staged research available';const basis=p?.kind==='researched-base-case'?p.researchBasis:null;
 if(p?.kind==='researched-base-case'){if(basis&&!basis.sameBaseline)return p.userEdited?t('guided.researchBasisEdited',{period:researchPeriod(basis)}):t('guided.researchBasisStale',{period:researchPeriod(basis)});if(basis?.sameBaseline&&!p.userEdited)return t('guided.researchBasisProvisional',{date:p.asOf||'dated'});return p.userEdited?'Your edits · based on researched assumptions':(c?.displayLabel||'Researched base case')+' · '+(p.asOf||'dated');}
 return p?.kind==='user-draft'?'Saved inputs kept · research case ready':'Generic inputs · research case ready';}
function normalizationBanner(){if(!Number.isFinite(draft.normalizationDelta)||draft.normalizationDelta===0)return '';const margin=(snapshot.ebit+draft.normalizationDelta)/snapshot.revenue;return `<div class="base-normalization applied-normalization"><b>Starting EBIT adjusted by ${num(draft.normalizationDelta)}m ${esc(snapshot.currency)}</b><p>Model starting margin: ${pc(margin)}. This is an analyst adjustment; reported EBIT remains unchanged.</p>${draft.adjustmentSource?`<a href="${esc(safeURL(draft.adjustmentSource))}" target="_blank" rel="noopener">Adjustment source ↗</a>`:''}</div>`;}
function hasMatchingGuidedPreset(){return !!researchCaseFor(baseCases,company,raw);}
function completeResearchPanel(){
 if(company.researchImported)return '';
 if(hasMatchingGuidedPreset())return `<section class="guided-research-preset"><b>Company-specific Guided research</b><p>Load the sourced starting assumptions for this financial period into the existing Guided layout. Your notes and saved quote are retained.</p><button id="use-research" class="primary">Use research</button><p id="complete-research-status" role="status"></p></section>`;
 return '';
}
function baseCasePanel(){
 const c=researchCaseFor(baseCases,company,raw);if(!c)return normalizationBanner()+`<p class="base-case-fallback">${draft.assumptionProvenance?.kind==='generic-default'&&!draft.assumptionProvenance?.userEdited?'Generic fallback assumptions':'Saved inputs retained'} · no researched case is available for this exact baseline.</p>`;
 const sources=(c.sourceIds||[]).map(id=>Array.isArray(baseCases.sources)?baseCases.sources.find(s=>s.id===id):baseCases.sources?.[id]).filter(Boolean);
 const status=researchState();
 return `<div class="base-case-control">${normalizationBanner()}${(c.economicChecks?.negativeFCFFYears||[]).length>=5?`<p class="base-case-warning">${esc(c.displayLabel||'Research case')}: negative FCFF in ${c.economicChecks.negativeFCFFYears.length} of 10 forecast years. This simple model does not model the funding needed to sustain that cash burn.</p>`:c.economicChecks?.terminalValueShareOfOperatingEV>.75?`<p class="base-case-warning">Research case: terminal value supplies ${pc(c.economicChecks.terminalValueShareOfOperatingEV)} of operating value, so the mature-growth and return assumptions have an outsized effect.</p>`:''}<div class="base-case-bar"><span id="base-case-state">${esc(status)}</span><button id="load-base-case" class="quiet">Reload earlier Guided inputs</button>${undoBaseCases.has(key())?'<button id="undo-base-case" class="text-button">Undo load</button>':''}</div><p id="base-case-action-status" role="status" class="micro"></p><details id="base-case-panel" class="base-case-panel"><summary><span>Earlier Guided inputs · ${esc(company.ticker)}</span><small>Legacy scalar case & sources</small></summary><p>${esc(c.summary)}</p><p class="micro">Dated ${esc(c.asOf||baseCases.asOf)}. These are analyst judgments, not reported facts, fitted probabilities or investment advice. Loading replaces the model assumptions, stated starting-profit normalization and any named company-specific operating profile. Your notes and quote are retained.</p>${c.normalization?.normalizationDelta?`<div class="base-normalization"><b>Starting operating-profit adjustment: ${esc(formatEvidenceValue(c.normalization.normalizationDelta,snapshot.currency+' millions'))}m ${esc(snapshot.currency)}</b><p>${esc(c.normalization.adjustmentReason)}</p><a href="${esc(safeURL(c.normalization.adjustmentSource))}" target="_blank" rel="noopener">Adjustment source ↗</a></div>`:''}<div class="base-case-comparison">${Object.entries(researchLabels).map(([k,label])=>`<article class="base-case-driver"><div class="base-case-driver-top"><span>${label}</span><strong>${esc(formatEvidenceValue(c.assumptions[k],researchUnit(k)))}${['otherAssets','otherClaims'].includes(k)?'m':''}</strong></div><small class="base-case-current">Current: ${esc(formatEvidenceValue(draft.assumptions[k],researchUnit(k)))}${['otherAssets','otherClaims'].includes(k)?'m':''}</small>${c.rationale?.[k]?`<p>${esc(c.rationale[k])}</p>`:''}</article>`).join('')}</div>${c.reportedAnchors?.length?`<h3>Reported reference points</h3><ul>${c.reportedAnchors.map(a=>`<li>${esc(a.text||`${a.periodEnd}: revenue ${num(a.revenue)}m ${a.currency}; reported operating margin ${pc(a.operatingMargin)}.`)}</li>`).join('')}</ul>`:''}${c.economicChecks?`<h3>What the research case implies</h3><p>Year 10 revenue: ${num(c.economicChecks.revenueMultiple10Years,1)}× the starting level. Negative FCFF: ${(c.economicChecks.negativeFCFFYears||[]).length} of 10 years. ${Number.isFinite(c.economicChecks.terminalValueShareOfOperatingEV)?`Terminal value supplies ${pc(c.economicChecks.terminalValueShareOfOperatingEV)} of operating value.`:'Terminal-value share is not meaningful when operating value is nonpositive.'} These are computed consequences of the proposed assumptions.</p>`:''}${c.bridgePolicy?`<h3>Claims and model limits</h3><p>${esc(typeof c.bridgePolicy==='string'?c.bridgePolicy:c.bridgePolicy.note||'Claims remain unreviewed.')}</p>`:''}${Array.isArray(c.modelLimits)?`<ul>${c.modelLimits.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:typeof c.modelLimits==='string'?`<p>${esc(c.modelLimits)}</p>`:''}${c.uncertainties?.length?`<h3>What could change this case</h3><ul>${c.uncertainties.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}${sources.length?`<ul class="base-case-sources">${sources.map(s=>`<li><a href="${esc(safeURL(s.url||s.sourceUrl||s.href))}" target="_blank" rel="noopener">${esc(s.title||s.label||s.id||'Primary source')} ↗</a></li>`).join('')}</ul>`:''}<a class="base-case-ledger" href="./data/company-base-cases.json" target="_blank" rel="noopener">Complete case and source ledger ↗</a></details></div>`;
}
function bindBaseCase(){
 const loadGuidedResearch=includeAnnualDetail=>{
  const prior=structuredClone(draft);
  // Clear your own tax path and model settings first; the research may bring its own.
  const {taxPath,damodaran,...cleared}=draft;
  draft=loadResearchedBaseCase(cleared,company,raw,baseCases,{includeAnnualDetail});
  undoBaseCases.set(key(),prior);undoOperatingPaths.delete(key());inputUndo.delete(key());activeEdit=null;
  store();render();
 };
 const complete=$('#use-research');if(complete)complete.onclick=()=>{try{if(hasMatchingGuidedPreset()){loadGuidedResearch(true);$('#complete-research-status').textContent='Research assumptions loaded. You can undo this change.';return;}throw Error('No researched case is available for this company yet. Your Guided draft is unchanged.');}catch(error){$('#complete-research-status').textContent=error.message;}};
 const load=$('#load-base-case');if(load)load.onclick=()=>{try{loadGuidedResearch(false);$('#base-case-panel').open=true;$('#base-case-action-status').textContent='Research assumptions loaded. You can undo this change.';}catch(e){$('#base-case-action-status').textContent=e.message}};
 const undo=$('#undo-base-case');if(undo)undo.onclick=()=>{const previous=undoBaseCases.get(key());if(!previous)return;draft=structuredClone(previous);inputUndo.delete(key());activeEdit=null;undoBaseCases.delete(key());store();render();$('#base-case-panel').open=true;$('#base-case-action-status').textContent='Your previous draft has been restored.';};
}
const evidenceAssumption=k=>k==='normalizationDelta'?draft.normalizationDelta:draft.assumptions[k];
function historyPanel(k){
 const e=evidenceFor(k),series=e.series||[],sources=e.sources||[],context=e.contextSeries||[],components=e.components||[];
 const contextBlock=g=>`<div class="history-context"><div class="history-context-title">${esc(g.title)}${g.unit&&!['percent','multiple','x'].includes(g.unit)?` · ${esc(g.unit)}`:''}</div>${historySeries(g.series||[],g.unit,g.title)}</div>`;
 return `<div class="assumption-history" data-history="${k}"><p class="approved-comparison" data-live-evidence-comparison="${k}">${esc(evidenceComparison(e,evidenceAssumption(k),k))}</p><div class="history-heading"><span>${esc(e.title||'Company history')}</span><span class="history-status">${e.kind==='proxy'?'Historical proxy':series.length?'Annual history':'Evidence context'}</span></div>${renderHistoryCoverage(e.coverage)}${series.length?historySeries(series,e.unit,e.title):''}${components.length?`<div class="history-components">${components.map(p=>`<a href="${esc(safeURL(p.sourceUrl))}" target="_blank" rel="noopener"><span>${esc(p.label)}<small>${esc(p.date)}${p.currency?' · '+esc(p.currency):''}</small></span><b>${esc(historyValue(p.value,{unit:p.unit}))}</b></a>`).join('')}</div>`:''}${e.ttm?`<div class="history-ttm"><span>${esc(e.ttm.period)} · separate from FY range</span><b>${esc(historyValue(e.ttm.value,e))}</b></div>`:''}<p class="history-summary">${esc(e.summary||'No verified comparable history in the saved source library.')}</p>${e.range?`<p class="history-range">${esc(e.range.label||'Observed range')} <b>${esc(historyValue(e.range.min,e))}–${esc(historyValue(e.range.max,e))}</b>${Number.isFinite(e.range.median)?` · median ${esc(historyValue(e.range.median,e))}`:''}</p>`:''}${context.slice(0,series.length?1:2).map(contextBlock).join('')}<details class="history-method"><summary>Sources & comparability <span aria-hidden="true">↗</span></summary>${context.slice(series.length?1:2).map(contextBlock).join('')}${e.formula?`<p>${esc(e.formula)}</p>`:''}${(e.cautions||[]).map(c=>`<p>${esc(c.replace('ten-year forecast',draft.assumptions.years+'-year growth forecast'))}</p>`).join('')}${series.filter(p=>!Number.isFinite(p.value)).map(p=>`<p><b>${esc(p.period)} unavailable:</b> ${esc(p.detail||'No verified comparable observation.')}</p>`).join('')}${sources.length?`<ul>${sources.map(s=>`<li><a href="${esc(safeURL(typeof s==='string'?s:s.url||s.sourceUrl||s.sourceURL))}" target="_blank" rel="noopener">${esc(typeof s==='string'?'Original source':s.label||s.title||s.period||'Original source')} ↗</a></li>`).join('')}</ul>`:'<p>Missing evidence is not zero. No historical value is inferred from your assumption.</p>'}</details></div>`;
}
function field(k,label,help,scale=100,unit='%',min=0,max=100,step=.5){
 const assumption=k==='otherAssets'||k==='otherClaims'?guidedAdditionalAmount(draft,k):draft.assumptions[k];
 const value=Number.isFinite(assumption)?Math.round(assumption*scale*1e6)/1e6:'';
 const helpText=help.startsWith('guided.')?localizedText(help):esc(help);
 const waccFade=k==='wacc'?`<section id="guided-wacc-fade" hidden>
  <p id="guided-wacc-fade-summary" class="driver-help"></p>
  <div class="driver-top"><label for="g-wacc-terminal">${localizedText('guided.waccMature')}</label>
  <div class="driver-number"><input id="g-wacc-terminal" type="number" inputmode="decimal" step="any" min="0" max="100" aria-describedby="guided-wacc-fade-summary" ${precisionInputAttributes(null,100)}><span>%</span></div></div>
  <button id="guided-wacc-fade-off" class="text-button" type="button">${localizedText('guided.waccFadeOff')}</button>
 </section>`:'';
 const capitalReturn=k==='salesCapital'?`<section class="economic-insight" aria-labelledby="guided-marginal-roic-label" aria-describedby="guided-marginal-roic-method">
  <strong id="guided-marginal-roic-label">${localizedText('damodaran.impliedMarginalRoic')}</strong><br>
  <small id="guided-marginal-roic-method">${localizedText('damodaran.impliedMarginalRoicMethod')}</small>
  <div id="guided-marginal-roic"></div>
 </section>`:'';
 // Currency amounts can exceed the generic USD-sized slider range (for example TWD).
 if(unit==='m'&&Number.isFinite(value))max=Math.max(max,Math.ceil(value/step)*step);
 const unitDescription=unit==='%'?'Percent':unit==='×'?'Times':unit==='m'?`${snapshot.currency} millions`:unit;
 return `<article class="driver-card${unit==='m'?' driver-card--amount':''}"><div class="driver-top"><label for="g-${k}">${label}<span class="assumption-tag">Your assumption</span></label><div class="driver-number"><input id="g-${k}" type="number" inputmode="decimal" data-assumption="${k}" data-scale="${scale}" ${precisionInputAttributes(assumption,scale)} step="any" aria-describedby="g-hint-${k}"><span>${unit}</span></div></div><input class="driver-range" type="range" data-slider="${k}" data-scale="${scale}" value="${value}" min="${min}" max="${max}" step="${step}" aria-label="${esc(label)}" aria-describedby="g-hint-${k}"><p class="driver-help" id="g-hint-${k}"><span class="sr-only">${esc(unitDescription)}. </span>${k==='targetMargin'?`<span data-visible-help="targetMargin">${helpText}</span>`:helpText}</p>${waccFade}${capitalReturn}${FORMULA_FIELDS.includes(k)?`<div class="field-formula">${formulaToggleHTML(k)}${formulaBoxHTML(k)}</div>`:''}<div class="field-evidence-actions"><button type="button" class="text-button" data-evidence="why-${k}">Why this assumption?</button><button type="button" class="text-button" data-evidence="history-${k}">View history</button></div><div hidden><div data-evidence-source="history-${k}">${historyPanel(k)}</div><div data-evidence-source="why-${k}">${researchRationale(k)||`<p>${helpText}</p><p>This is your editable forward-looking judgment. No researched value is available for this exact field.</p>`}</div></div></article>`;
}
function note(k,label,placeholder='What evidence supports this? What would change your mind?'){return `<details class="research-note"><summary>${label} <span>Optional note</span></summary><label class="sr-only" for="note-${k}">${label}</label><textarea id="note-${k}" data-note="${k}" placeholder="${esc(placeholder)}">${esc(draft.notes[k]||'')}</textarea></details>`}
function sourceEvidence(){
 const fields=[['Revenue',snapshot.revenue],['Operating profit',snapshot.ebit],['Cash & securities',snapshot.cash],['Mapped debt',snapshot.debt],['Shares · millions',snapshot.shares],['Operating margin',snapshot.ebit/snapshot.revenue]];
 return `${earningsUpdateNotice()}<div class="source-facts">${fields.map(([label,v],i)=>`<div><span>${label}</span><b>${i===5?pc(v):num(v)}</b></div>`).join('')}</div><p class="micro">Amounts in ${esc(snapshot.currency)} millions except margin. ${esc(raw.derivation||'Reported filing inputs; no automatic accounting normalization.')}</p><a href="${esc(safeURL(snapshot.sourceUrl))}" target="_blank" rel="noopener">Open original filing ↗</a><details><summary>Field-level evidence ledger</summary>${table('Field-level evidence ledger',['Field','Value','Evidence'],Object.entries(raw.facts||{}).map(([k,v])=>[esc(k),num(v),v===null?'Missing':raw.factEvidence?.[k]?.formula||raw.factEvidence?.[k]?.derivation?'Derived from filing components':raw.factEvidence?.[k]?.originalInlineVerified||raw.factEvidence?.[k]?.originalDocumentVerified?'Original filing verified':'Source-linked']))}<a href="./data/current-universe.json" target="_blank" rel="noopener">Complete source ledger ↗</a></details><p class="design-notebook-link"><a href="./data/design-notebook.html">Design notebook & change log ↗</a></p>`;
}
function isFlexible(){return draft.operatingProfile?.id==='flexible-growth-v1'}
function hasCapitalRatioPath(){return draft.capitalPath?.enabled&&!isDirectCapitalPath(draft.capitalPath);}
function growthTimings(){const p=draft.operatingProfile;return {marginMaturityYears:draft.marginPath?.enabled?draft.marginPath.terminalYear:p?.id==='aaoi-capacity-ramp-v1'?6:p?.schemaVersion===2?p.marginMaturityYears:draft.assumptions.years,capitalHoldYears:hasCapitalRatioPath()?(isYearlyCapitalPath(draft.capitalPath)?1+(draft.capitalPath.yearlySalesCapital?.length||0):draft.capitalPath.fadeStartYear):p?.schemaVersion===2?p.capitalHoldYears:p?.explicitYears||0,capitalMaturityYears:hasCapitalRatioPath()?draft.capitalPath.terminalYear:p?.schemaVersion===2?p.capitalMaturityYears:draft.assumptions.years};}
function timingInputs(kind){
 if(!isFlexible()||(kind==='margin'&&draft.marginPath?.enabled)||(kind==='capital'&&hasCapitalRatioPath()))return '';
 const t=growthTimings(),fields=kind==='margin'?[['marginMaturityYears','Margin reaches target in year',1,30]]:[['capitalHoldYears','Capital efficiency starts changing after year',0,29],['capitalMaturityYears','Capital reaches mature efficiency in year',1,30]];
 return `<section class="operating-timing-controls" aria-label="${kind==='margin'?'Profitability':'Capital efficiency'} timing"><h3>${kind==='margin'?'When does the margin mature?':'When does capital efficiency mature?'}</h3><div class="operating-timing-inputs">${fields.map(([key,label,min,max])=>`<div><label for="timing-${key}">${label}</label><input id="timing-${key}" data-operating-timing="${key}" type="number" inputmode="numeric" min="${min}" max="${max}" step="1" ${precisionInputAttributes(t[key])} aria-describedby="operating-timing-help-${kind}"></div>`).join('')}</div><details class="timing-method"><summary>About separate timing</summary><p id="operating-timing-help-${kind}" class="micro">${kind==='margin'?'The margin then stays at its target. Changing the revenue-growth duration leaves this timing unchanged.':'Initial sales / capital stays fixed through the starting year above, then changes gradually to mature efficiency. Extra revenue still requires extra capital. These timings stay fixed when you change revenue-growth duration.'}</p></details></section>`;
}
function interimMarginDefaults(){const terminalYear=growthTimings().marginMaturityYears||10;return {version:'interim-margin-path-v1',enabled:false,interimMargin:draft.assumptions.targetMargin,interimYear:Math.min(3,terminalYear),declineStartYear:Math.max(Math.min(3,terminalYear),terminalYear-3),terminalYear};}
function guidedMarginDefaults(){return draft.marginPath||interimMarginDefaults();}
function guidedMarginControls(){return marginPhaseControlsHTML('guided',guidedMarginDefaults(),{terminalMargin:draft.assumptions.targetMargin,terminalInput:false,source:'Starting margin uses normalized current EBIT / revenue.',yearlyOption:true});}
function guidedCapitalDefaults(){return draft.capitalPath||{...capitalPathDefaults(draft),enabled:false};}
const forecastSetLimit=max=>Number.isInteger(draft.assumptions.years)?Math.max(1,Math.min(max,draft.assumptions.years)):max;
function guidedCapitalControls(){return capitalPhaseControlsHTML('guided',guidedCapitalDefaults(),{description:capitalPathModeDescription(draft),yearlyOption:true,initialSalesCapital:draft.assumptions.salesCapital,directOption:true,currency:snapshot.currency,directMaxYears:forecastSetLimit(MAX_DIRECT_REINVESTMENT_YEARS)});}
function guidedTaxControls(){
 const path=draft.taxPath,yearly=path?.enabled===true;
 const values=Array.isArray(path?.yearlyTaxRates)?path.yearlyTaxRates.slice(0,MAX_YEARLY_TAX_YEARS):[];
 return `<section class="tax-path-controls" aria-labelledby="tax-path-title" data-path-mode="${yearly?'yearly':'fade'}"><label id="tax-path-title" for="guided-tax-mode">Forecast tax rates</label><select id="guided-tax-mode" aria-describedby="guided-tax-help guided-tax-status"><option value="fade" ${yearly?'':'selected'}>Fade from the latest effective rate to your marginal rate</option><option value="yearly" ${yearly?'selected':''}>Set each year</option></select><p id="guided-tax-help" class="micro">${yearly?'After the last rate you set, the tax rate moves in a straight line to the marginal rate and then holds.':''}</p>${yearly?yearlyPathFieldsHTML('guided','tax',{values,scale:100,maxYears:forecastSetLimit(MAX_YEARLY_TAX_YEARS),legend:'Your cash tax rate for each year · %',terminalYear:path.terminalYear,terminalLabel:'Marginal tax rate reached in year',terminalControl:'data-tax-control="terminalYear"',describedBy:'guided-tax-help guided-tax-status'}):''}<p id="guided-tax-status" class="micro" role="status"></p></section>`;
}
function forecastRowsForPath(){try{return valueGuided().rows;}catch{return [];}}
function yearlyTaxStart(){
 const prior=draft.taxPath;
 if(Array.isArray(prior?.yearlyTaxRates))return {enabled:true,yearlyTaxRates:prior.yearlyTaxRates,terminalYear:prior.terminalYear};
 const rows=forecastRowsForPath(),horizon=forecastSetLimit(30),count=Math.max(1,Math.min(5,horizon-1));
 return {enabled:true,yearlyTaxRates:Array.from({length:count},(_,i)=>rows[i]?.taxRate??draft.assumptions.tax),terminalYear:Math.max(count+1,horizon)};
}
function directReinvestmentStart(){
 const prior=draft.capitalPath;
 if(isDirectCapitalPath(prior)&&Array.isArray(prior.yearlyReinvestment))return {enabled:true,mode:'direct',yearlyReinvestment:prior.yearlyReinvestment};
 const rows=forecastRowsForPath(),count=Math.min(3,forecastSetLimit(MAX_DIRECT_REINVESTMENT_YEARS));
 return {enabled:true,mode:'direct',yearlyReinvestment:Array.from({length:count},(_,i)=>rows[i]?.reinvestment??0)};
}
// The path as the model currently computes it, year by year. Switching to
// "Set each year" starts from these values, so the valuation does not jump.
function modeledPath(kind){
 try{const v=valueGuided(),path=v.operatingProfile?.annualPath;return v.rows.map((r,i)=>kind==='margin'?r.ebit/r.revenue:path?.[i]?.salesCapital??draft.assumptions.salesCapital).map(x=>Number.isFinite(x)?x:null);}
 catch{const a=draft.assumptions,start=(snapshot.ebit+draft.normalizationDelta)/snapshot.revenue,n=Number.isInteger(a.years)?a.years:10;return Array.from({length:n},(_,i)=>kind==='margin'?start+(a.targetMargin-start)*(i+1)/n:a.salesCapital);}
}
const roundTo=(v,step)=>Number.isFinite(v)?Math.round(v/step)*step:v;
function yearlyMarginStart(){
 const prior=draft.marginPath;if(isYearlyMarginPath(prior))return {...structuredClone(prior),enabled:true};
 // Set years run until the current path starts its final straight glide, so
 // the yearly path reproduces it (to the displayed 0.1 pp).
 const values=modeledPath('margin'),maturity=growthTimings().marginMaturityYears||10,interim=prior?.enabled===true?prior:null;
 let k=interim?interim.declineStartYear:draft.operatingProfile?.id==='aaoi-capacity-ramp-v1'?5:Math.min(3,maturity-1),T=interim?interim.terminalYear:maturity;
 k=Math.max(1,Math.min(MAX_NEAR_TERM_YEARS,k||1));T=Math.min(30,Math.max(T||10,k+1));
 return {enabled:true,version:YEARLY_MARGIN_PATH_VERSION,nearTermMargins:Array.from({length:k},(_,i)=>Number(roundTo(values[i]??draft.assumptions.targetMargin,.001).toFixed(4))),terminalYear:T};
}
function yearlyCapitalStart(){
 const prior=draft.capitalPath;if(isYearlyCapitalPath(prior))return {...structuredClone(prior),enabled:true};
 // Set years run until the current path starts fading to its terminal level.
 // A constant ratio never fades inside the forecast, so every year is set.
 const values=modeledPath('capital'),profile=draft.operatingProfile,phased=hasCapitalRatioPath()?prior:null;
 let k,T;
 if(phased){k=phased.fadeStartYear;T=phased.terminalYear;}
 else if(profile?.id==='flexible-growth-v1'){k=profile.schemaVersion===2?profile.capitalHoldYears:profile.explicitYears;T=profile.schemaVersion===2?profile.capitalMaturityYears:draft.assumptions.years;}
 else if(profile?.id==='aaoi-capacity-ramp-v1'){k=7;T=10;}
 else{k=values.length;T=values.length+1;}
 k=Math.max(1,Math.min(MAX_YEARLY_CAPITAL_YEARS,k||1));T=Math.min(30,Math.max(T||10,k+1));
 return {enabled:true,version:YEARLY_CAPITAL_PATH_VERSION,yearlySalesCapital:Array.from({length:k-1},(_,i)=>Number(roundTo(values[i+1]??draft.assumptions.salesCapital,.01).toFixed(2))),terminalYear:T};
}
// Glide value for a year past the set years, used when another year is added.
function glideValue(kind,year){
 if(kind==='margin'){const p=draft.marginPath,m=p.nearTermMargins,k=m.length,last=m[k-1],target=draft.assumptions.targetMargin;return Number(roundTo(year>=p.terminalYear?target:last+(target-last)*(year-k)/(p.terminalYear-k),.001).toFixed(4));}
 const values=modeledPath('capital');return Number(roundTo(values[year-1]??draft.assumptions.salesCapital,.01).toFixed(2));
}
const yearlyStash=new Map();
function resizeYearly(kind,count){
 const paths={margin:['marginPath','nearTermMargins',MAX_NEAR_TERM_YEARS,isYearlyMarginPath],
  capital:['capitalPath','yearlySalesCapital',MAX_YEARLY_CAPITAL_YEARS,isYearlyCapitalPath],
  tax:['taxPath','yearlyTaxRates',forecastSetLimit(MAX_YEARLY_TAX_YEARS)],
  reinvestment:['capitalPath','yearlyReinvestment',forecastSetLimit(MAX_DIRECT_REINVESTMENT_YEARS),isDirectCapitalPath]};
 const [pathKey,valuesKey,max,isMode]=paths[kind],p=draft[pathKey];
 if(!p?.enabled||(isMode&&!isMode(p))||!Number.isInteger(count))return false;
 const k=Math.max(1,Math.min(max,count)),values=Array.isArray(p[valuesKey])?[...p[valuesKey]]:[],first=kind==='capital'?2:1,current=values.length+first-1;
 if(k===current)return false;
 rememberEdit(pathKey+':years');
 // Years you drop are remembered, so shrinking and growing again restores them.
 const stash=yearlyStash.get(key()+kind)||[];
 const rows=kind==='reinvestment'&&k>current?forecastRowsForPath():[];
 const last=values.at(-1);
 const nextValue=year=>{
  if(kind==='reinvestment')return rows[year-1]?.reinvestment??0;
  if(kind==='tax')return Number.isFinite(last)&&Number.isInteger(p.terminalYear)
   ?taxRateAtYear(p,draft.assumptions.tax,year):draft.assumptions.tax;
  return glideValue(kind,year);
 };
 for(let year=k+1;year<=current;year++)stash[year]=values[year-first];
 for(let year=current+1;year<=k;year++)values.push(stash[year]??nextValue(year));
 yearlyStash.set(key()+kind,stash);
 values.length=k-first+1;
 const next={...p,[valuesKey]:values};
 if(kind!=='reinvestment')next.terminalYear=Math.min(30,Math.max(p.terminalYear||0,k+1));
 draft[pathKey]=next;
 markDraftEdited(draft,pathKey);return true;
}
// Year-by-year values for presentation layers (the path chart in the skin).
const pathData=(el,values)=>{for(const [name,value] of Object.entries(values)){const text=String(value);if(el.getAttribute(name)!==text)el.setAttribute(name,text);}};
function publishPaths(value){
 const margin=$('#editor-group-3')?.querySelector('.margin-phase-controls');
 const capital=$('#editor-group-4')?.querySelector('.capital-phase-controls');
 const growth=$('#editor-group-2')?.querySelector('.growth-path-controls'),a=draft.assumptions;
 const rows=value?.rows||[],path=value?.operatingProfile?.annualPath,clean=v=>Number.isFinite(v)?Number(v.toPrecision(10)):null;
 // Growth: year 1 is the headline assumption; "Set each year" adds years 2…N.
 if(growth)pathData(growth,{'data-path':JSON.stringify(rows.map(r=>clean(r.growth))),'data-start':String(clean(a.growth)),'data-mature':String(clean(a.terminalGrowth)),'data-set-years':String(isFlexible()&&draft.operatingProfile.mode==='annual'?draft.operatingProfile.explicitYears:1)});
 if(margin)pathData(margin,{'data-path':JSON.stringify(rows.map(r=>clean(r.ebit/r.revenue))),'data-start':String(clean(value?.damodaran.cleanBase.adjustedMargin0)),'data-mature':String(clean(value?.damodaran.forecast.terminal.margin)),'data-set-years':String(isYearlyMarginPath(draft.marginPath)&&draft.marginPath.enabled?draft.marginPath.nearTermMargins?.length||0:0)});
 const tax=$('#editor-group-3')?.querySelector('.tax-path-controls');
 if(tax){
  const yearly=draft.taxPath?.enabled===true;
  pathData(tax,{'data-path':JSON.stringify(rows.map(r=>clean(r.taxRate))),'data-start':String(clean(draft.damodaran?.operating?.effectiveTax??value?.damodaran.cleanBase.effectiveTaxRate0)),'data-mature':String(clean(yearly?a.tax:value?.damodaran.forecast.terminal.taxRate??a.tax)),'data-set-years':String(yearly?Math.min(rows.length,draft.taxPath.yearlyTaxRates?.length||0):0),'data-max-set':String(forecastSetLimit(MAX_YEARLY_TAX_YEARS))});
 }
 if(capital){
  const terminal=value?.damodaran.forecast.terminal;
  pathData(capital,{'data-path':JSON.stringify(rows.map((r,i)=>clean(path?.[i]?.salesCapital??a.salesCapital))),'data-start':String(clean(a.salesCapital)),'data-mature':String(clean(rows.at(-1)?.salesCapital)),'data-roic':String(clean(terminal?.roic)),'data-set-years':String(isYearlyCapitalPath(draft.capitalPath)&&draft.capitalPath.enabled?1+(draft.capitalPath.yearlySalesCapital?.length||0):0)});
  const linked=capital.querySelector('input[data-linked="salesCapital"]');if(linked&&document.activeElement!==linked&&Number.isFinite(a.salesCapital))setPrecisionInput(linked,a.salesCapital,1);
 }
}
function timelineSummary(){
 if(!isFlexible()&&!hasCapitalRatioPath())return '';
 const timings=growthTimings(),growth=draft.damodaran?.growth;
 if(growth?.mode==='full-explicit')return t('guided.growthFullHelp');
 return t('guided.pathTimingSummary',{growth:growth?.maturityYear??draft.assumptions.years,margin:timings.marginMaturityYears,capital:timings.capitalMaturityYears});
}
// Growth may take up to 15 years to settle; choosing a year past the forecast horizon extends the horizon to it.
const MAX_GROWTH_MATURITY=15;
const yearValues=(count,start=1)=>Array.from({length:Math.max(0,count-start+1)},(_,i)=>i+start);
function hasAnnualGrowth(){return isFlexible()&&draft.operatingProfile.mode==='annual';}
function growthPathControls(){
 const p=draft.operatingProfile, horizon=draft.assumptions.years;
 const explicit=hasAnnualGrowth(), full=draft.damodaran?.growth?.mode==='full-explicit';
 const k=full?horizon:Math.min(horizon,p?.explicitYears||Math.min(5,horizon));
 const maturity=draft.damodaran?.growth?.maturityYear??horizon;
 const fade=Math.min(maturity,draft.damodaran?.growth?.fadeStartYear??(p?.mode==='immediate'||p?.id==='linear-v1'?1:k));
 const mode=full?'full-explicit':p?.mode==='immediate'?'immediate':explicit?'annual'+k:p?.id==='linear-v1'?'legacy':p?.id==='aaoi-capacity-ramp-v1'?'staged':'maintain'+k;
 const fadeChoice=mode==='staged'?['staged','guided.growthStaged']:mode==='legacy'?['legacy','guided.growthLegacy']:['immediate','guided.growthImmediate'];
 const options=[fadeChoice,['maintain'+k,'guided.growthHold'],['annual'+k,'guided.growthExplicit'],['full-explicit','guided.growthFull']];
 const annualInputs=explicit?`<fieldset class="annual-growth-group"><legend>Your annual revenue growth · %</legend><div class="annual-growth-inputs"><div><label for="g-growth">Year 1</label><input id="g-growth" type="number" inputmode="decimal" data-assumption="growth" data-scale="100" step="any" ${precisionInputAttributes(draft.assumptions.growth,100)} aria-describedby="g-hint-growth"></div>${yearValues(k,2).map(year=>`<div><label for="growth-year-${year}">Year ${year}</label><input id="growth-year-${year}" data-annual-growth="${year-2}" type="number" inputmode="decimal" step="any" ${precisionInputAttributes(p.subsequentGrowth?.[year-2],100)} aria-describedby="annual-growth-help"></div>`).join('')}</div><p id="g-hint-growth" class="micro">${localizedText(full?'guided.growthFullHelp':'guided.growthCustomHelp')}</p><details class="annual-growth-method"><summary>How these rates are used</summary><p id="annual-growth-help" class="micro">${localizedText('guided.growthSimulationHelp')}</p></details></fieldset>`:'';
 return `<section class="growth-path-controls" aria-labelledby="growth-path-title" data-max-set="${horizon}"><h3 id="growth-path-title">Revenue growth path</h3><div class="growth-path-selects${explicit?' growth-path-selects--explicit':''}"><div class="growth-pattern-choice"><label for="growth-path-mode">Growth pattern</label><select id="growth-path-mode" aria-describedby="growth-path-help">${options.map(([id,label])=>`<option value="${id}" data-i18n="${label}" ${mode===id?'selected':''}>${esc(t(label))}</option>`).join('')}</select></div>${explicit&&!full?`<div><label for="growth-explicit-years">${localizedText('guided.growthExplicitYears')}</label><select id="growth-explicit-years" aria-describedby="growth-path-help">${yearValues(horizon).map(n=>`<option value="${n}" ${k===n?'selected':''}>${n}</option>`).join('')}</select></div>`:''}${full?'':`<div><label for="growth-fade-start">${localizedText('guided.growthFadeStart')}</label><input id="growth-fade-start" type="number" inputmode="numeric" min="${explicit?k:1}" max="${maturity}" step="1" ${precisionInputAttributes(fade)} aria-describedby="growth-path-help"></div><div><label for="growth-maturity">${localizedText('guided.growthMaturity')}</label><select id="growth-maturity" aria-describedby="growth-path-help">${yearValues(Math.max(MAX_GROWTH_MATURITY,maturity),explicit?k:1).filter(n=>n<=MAX_GROWTH_MATURITY||n===maturity).map(n=>`<option value="${n}" ${maturity===n?'selected':''}>${n}</option>`).join('')}</select></div>`}</div><p id="growth-path-help" class="micro">${localizedText(full?'guided.growthFullHelp':'guided.growthTimingHelp')}</p>${annualInputs}<div id="growth-path-action-status" class="micro" role="status"></div>${undoOperatingPaths.has(key())?'<button id="undo-growth-path" class="text-button">Undo path change</button>':''}<details class="growth-method"><summary>How maturity changes the model</summary><p>${localizedText('guided.growthMethod')}</p><a href="./data/growth-methodology.html" target="_blank" rel="noopener">Formulas, sources & limitations ↗</a></details></section>${explicit?`<div class="field-evidence-actions"><button class="text-button" data-evidence="annual-growth">Why this path? / View history</button></div><div hidden><div class="annual-growth-evidence" data-evidence-source="annual-growth">${researchRationale('growth')}${historyPanel('growth')}</div></div>`:''}`;
}
function changeGrowthPath(mode,years=draft.assumptions.years,focusId='growth-path-mode',timing={}){
 if(!Number.isInteger(years)||years<3||years>30)return;
 const previous=draft.operatingProfile;
 const before={operatingProfile:structuredClone(previous),years:draft.assumptions.years,growth:structuredClone(draft.damodaran?.growth)};
 const full=mode==='full-explicit', annual=full||mode.startsWith('annual');
 const k=full?years:Math.max(1,Math.min(years,Number(mode.match(/\d+$/)?.[0])||previous?.explicitYears||Math.min(5,years)));
 let current=[];try{current=valueGuided().rows;}catch{}
 inputUndo.delete(key());activeEdit=null;
 if(mode==='legacy'||mode==='staged')draft.operatingProfile={schemaVersion:1,id:mode==='staged'?'aaoi-capacity-ramp-v1':'linear-v1'};
 else draft.operatingProfile=independentGrowthProfile(draft,{mode:mode==='immediate'?'immediate':annual?'annual':'maintain',explicitYears:mode==='immediate'?0:k,
  subsequentGrowth:annual?yearValues(k,2).map(year=>previous?.subsequentGrowth?.[year-2]??current[year-1]?.growth??draft.assumptions.terminalGrowth):[]});
 draft.assumptions.years=years;
 const oldSettings=draft.damodaran?.growth??{};
 const M=Math.max(annual?k:1,Math.min(years,timing.maturityYear??oldSettings.maturityYear??years));
 const F=Math.min(M,Math.max(annual?k:1,timing.fadeStartYear??(mode==='immediate'||mode==='legacy'?1:k)));
 draft.damodaran={...draft.damodaran,growth:{mode:full?'full-explicit':annual?'custom-then-fade':'hold-and-fade',...(M!==years&&{maturityYear:M}),fadeStartYear:F}};
 before.appliedProfile=structuredClone(draft.operatingProfile);undoOperatingPaths.set(key(),before);
 markDraftEdited(draft,'operatingProfile');store();render();$('#'+focusId)?.focus?.({preventScroll:true});
}

function restoreGrowthPath(prior){
 const current=draft.operatingProfile,applied=prior.appliedProfile;
 let restored=structuredClone(prior.operatingProfile);
 const changed=(value,original)=>!Object.is(value,original);
 if(restored?.mode==='annual'&&current?.mode==='annual'){
  restored.subsequentGrowth=restored.subsequentGrowth.map((rate,i)=>i<current.subsequentGrowth.length&&
   changed(current.subsequentGrowth[i],applied?.subsequentGrowth?.[i])?current.subsequentGrowth[i]:rate);
 }
 const editedTimings=['marginMaturityYears','capitalHoldYears','capitalMaturityYears'].filter(field=>
  current&&Object.hasOwn(current,field)&&changed(current[field],applied?.[field]));
 if(editedTimings.length&&(!restored||restored.id==='flexible-growth-v1')){
  const previousDraft={...draft,operatingProfile:restored,assumptions:{...draft.assumptions,years:prior.years}};
  restored=restored?independentGrowthProfile(previousDraft):independentGrowthProfile(previousDraft,{mode:'maintain',explicitYears:Math.min(5,prior.years)});
  for(const field of editedTimings)restored[field]=current[field];
 }
 draft.operatingProfile=restored;draft.assumptions.years=prior.years;
 if(draft.damodaran)draft.damodaran.growth=prior.growth;
}

function refreshQuoteBasis(){
 const el=$('#quote-share-basis');if(!el)return;
 const basis=company.referenceQuote?.shareBasis??'ordinary-common',saved=draft.quote.shareBasis;
 el.innerHTML=`<option value="">Choose the quote’s actual share basis</option><option value="${esc(basis)}" data-i18n="guided.quoteBasisLabel" ${saved===basis?'selected':''}>${esc(t('guided.quoteBasisLabel'))}</option>${saved&&saved!==basis&&saved!=='unmatched'?`<option value="${esc(saved)}" selected>Previously saved basis · review after capital change</option>`:''}<option value="unmatched" ${saved==='unmatched'?'selected':''}>Different or unverified security / split basis</option>`;
 el.value=saved||'';
}

function editorBody(step=draft.step){switch(step){
 case 0:return `<div class="editor-intro"><h2 id="guided-step-title" tabindex="-1">Start with the evidence.</h2><p>Every source stays dated. Current financials never enter the historical experiments.</p></div><label for="g-cutoff">Valuation date · UTC</label><input id="g-cutoff" type="date" value="${esc(draft.cutoff)}">${sourceEvidence()}<div class="model-boundary"><b>Model boundaries</b><p>${localizedText('guided.sourceModelScope')}</p></div>${(raw.reviewRequired||[]).length?`<details><summary>Unresolved source questions · ${raw.reviewRequired.length}</summary><ul>${raw.reviewRequired.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''}`;
 case 1:return `<div class="editor-intro"><h2 id="guided-step-title" tabindex="-1">What makes this business work?</h2><p>A useful model begins with a testable story.</p></div>${note('today','Who pays, and for what?','Customers, products, segments, pricing and the economic engine…')}${note('change','What changes, and why?','Growth drivers, competitive advantage and the next evidence to watch…')}${note('break','What could break the story?','Name one or two falsifiable milestones.') }<details><summary>Normalize starting operating profit</summary><p class="micro">A net EBIT adjustment is not a substitute for coherent R&D, lease, reinvestment or stock-compensation restatement.</p><label for="g-normalize">Net EBIT adjustment · ${esc(snapshot.currency)} millions</label><input id="g-normalize" type="number" inputmode="decimal" ${precisionInputAttributes(draft.normalizationDelta)} step="1">${researchRationale('normalizationDelta')}${historyPanel('normalizationDelta')}<label for="g-adjust-reason">Economic reason</label><textarea id="g-adjust-reason">${esc(draft.adjustmentReason)}</textarea><label for="g-adjust-source">Supporting source URL</label><input id="g-adjust-source" type="url" value="${esc(draft.adjustmentSource)}"><p class="micro">A nonzero adjustment requires both a reason and a source.</p></details>`;
 case 2:return `<div class="editor-intro"><span class="eyebrow">YOUR ASSUMPTIONS</span><h2 id="guided-step-title" tabindex="-1">Build a growth story.</h2><p>Start with the company's track record. Make your own forward-looking case.</p></div>${growthPathControls()}${hasAnnualGrowth()?'':field('growth','Year 1 revenue growth',draft.operatingProfile?.id==='aaoi-capacity-ramp-v1'?'Year 1 of the staged capacity profile; later growth follows documented weights toward the stable rate.':isFlexible()?`Year 1 of your revenue-growth path, reaching stable growth in year ${draft.assumptions.years}. ${draft.operatingProfile.mode==='maintain'?'Held through the explicit phase, then fades to stable growth.':draft.operatingProfile.mode==='annual'?'The final explicit rate then fades to stable growth.':'Fades to stable growth at maturity.'}`:'Fades toward stable growth over a ten-year forecast.',100,'%',-30,100,.5)}<div id="approved-growth-path" class="approved-growth-path"></div><details id="approved-growth-explanations" class="approved-secondary-controls"><summary>Growth timing, method & evidence</summary></details><details class="approved-diagnostics"><summary>Revenue scale & capital implications</summary><div id="growth-scale" class="economic-insight"></div></details>${note('growth','Explain your growth story','Customers × spending, price versus volume, capacity and market share…')}`;
 case 3:return `<div class="editor-intro"><span class="eyebrow">YOUR ASSUMPTIONS</span><h2 id="guided-step-title" tabindex="-1">Turn revenue into profit.</h2><p>Operating margin and cash taxes determine earnings before reinvestment.</p></div>${field('targetMargin','Mature operating margin',draft.marginPath?.enabled&&isYearlyMarginPath(draft.marginPath)?'Long-run EBIT margin. Your yearly margins below glide to it by the year you choose, then it holds.':draft.marginPath?.enabled?'Terminal EBIT margin reached in the independent terminal-margin year; the interim path can peak above it.':draft.operatingProfile?.id==='aaoi-capacity-ramp-v1'?'GAAP EBIT margin reached in year 6 through the staged operating profile. The same progression applies in every simulation.':isFlexible()?`EBIT ÷ revenue, not gross or EBITDA margin. Converges from the normalized starting margin by year ${growthTimings().marginMaturityYears}, then stays at this target.`:'EBIT ÷ revenue, not gross or EBITDA margin. Fades from the normalized starting margin.',100,'%',0,70,.5)}${guidedMarginControls()}${timingInputs('margin')}${field('tax','Cash tax rate','guided.cashTaxHelp',100,'%',0,100,.5)}${guidedTaxControls()}<div id="guided-margin-chart"></div><div id="approved-profit-chart" class="approved-profit-chart"></div><details id="approved-profit-explanations" class="approved-secondary-controls"><summary>Margin, tax controls & evidence</summary></details>${note('profit','Explain margins & taxes')}`;
 case 4:return `<div class="editor-intro"><h2 id="guided-step-title" tabindex="-1">What will growth cost?</h2><p>Growth creates value only when it earns enough on the capital it consumes.</p></div>${field('salesCapital',draft.capitalPath?.enabled&&isYearlyCapitalPath(draft.capitalPath)?'Initial incremental sales / capital':hasCapitalRatioPath()?'Early incremental sales / capital':draft.operatingProfile?.id==='aaoi-capacity-ramp-v1'||isFlexible()?'Initial incremental sales / capital':'Incremental sales / capital',draft.capitalPath?.enabled&&isYearlyCapitalPath(draft.capitalPath)?'Year-1 extra revenue per unit of net new capital. It is also Year 1 in your yearly path below.':draft.capitalPath?.enabled&&isDirectCapitalPath(draft.capitalPath)?'Sales / capital drives reinvestment in years without an entered amount.':hasCapitalRatioPath()?'Extra annual revenue per unit of net new capital during the early phase. Set the later efficiency and independent phase dates below.':draft.operatingProfile?.id==='aaoi-capacity-ramp-v1'?'Initial productivity doubles by years 6–7, then capital intensity fades to match terminal margin, tax, growth and ROIC. Higher initial productivity reduces buildout investment.':isFlexible()?`Initial extra revenue per dollar of new invested capital. The separate capital-efficiency timing below determines when this changes. See Details for every annual value.`:'Extra annual revenue per dollar of new invested capital. Higher means less reinvestment.',1,'×',.1,15,.1)}${guidedCapitalControls()}${timingInputs('capital')}${draft.capitalPath?.enabled&&isDirectCapitalPath(draft.capitalPath)?'':`<div class="economic-insight">${draft.capitalPath?.enabled||draft.operatingProfile?.id==='aaoi-capacity-ramp-v1'||isFlexible()?'Initially, each':'Each'} $1 of extra sales requires <b id="capital-per-dollar">${num(1/draft.assumptions.salesCapital,2)}</b> of new capital.</div>`}<section id="guided-capital-diagnostics" aria-label="Live capital-efficiency diagnostics"></section><details><summary>Where this simplification can fail</summary><p>Maintenance replacement, asset lives, construction lead times and financing are not modeled separately. Declining revenue does not automatically release capital.</p></details>${note('investment','Explain capacity & capital needs')}`;
 case 5:return `<div class="editor-intro"><h2 id="guided-step-title" tabindex="-1">What does the long run look like?</h2><p>Keep risk, currency and the economics of mature growth consistent.</p></div>${field('wacc','Cost of capital · WACC','guided.riskScalarHelp',100,'%',1,30,.25)}${field('terminalGrowth','Stable growth','guided.terminalGrowthHelp',100,'%',-5,5,.25)}${field('terminalROIC','Mature marginal ROIC','guided.terminalRoicHelp',100,'%',1,50,.5)}<div class="economic-insight">Stable growth reinvests <b id="stable-reinvestment">${pc(draft.assumptions.terminalGrowth/draft.assumptions.terminalROIC)}</b> of after-tax operating earnings.</div>${note('risk','Explain risk & competitive durability')}`;
 case 6:return `<div class="editor-intro"><h2 id="guided-step-title" tabindex="-1">What belongs to common shareholders?</h2><p>Operating value becomes equity only after accounting for assets and other claims.</p></div>${field('otherAssets','Other nonoperating assets','Only assets excluded from operating cash flows. Amounts in source-currency millions.',1,'m',0,100000,100)}${field('otherClaims','Other claims on equity','guided.additionalClaimsHelp',1,'m',0,100000,100)}${table('Captured source bridge',['Source bridge item',`${esc(snapshot.currency)} millions`],[[company.ticker==='GOOG'?'Captured cash + current marketables (includes equity)':'Captured cash & mapped securities',num(snapshot.cash)],['Mapped debt',num(snapshot.debt)],['Reported basic shares',num(raw.sharesOutstanding,2)]])}<p class="micro">${esc(raw.cashDefinition||'Cash restrictions require judgment.')} ${esc(raw.debtDefinition||'Review mapped debt and leases.')} ${esc(snapshot.shareBasis)}; dated ${esc(snapshot.coverShareDate||'unverified')}.</p><details><summary>Open accounting questions</summary><ul>${[...new Set([...(raw.reviewRequired||[]),...(raw.valuationBlockers||[])])].map(x=>`<li>${esc(x)}</li>`).join('')}</ul><p>Zero extra claims is an illustrative assumption. It is not evidence that no claims exist.</p></details>${note('claims','Explain your claims treatment')}`;
 case 7:return `<div class="editor-intro"><h2 id="guided-step-title" tabindex="-1">Follow every dollar.</h2><p>Cash-flow arithmetic and scenarios for the current assumptions.</p></div><button class="quiet" type="button" id="open-forecast-tables">Open full-width tables</button>${note('challenge','What new evidence would change your mind?')}<button id="freeze-current" class="primary">Export this valuation ↓</button><p id="freeze-status" class="micro" role="status"></p><details><summary>Method & limitations</summary><p>Original educational synthesis of Aswath Damodaran’s public framework. No affiliation or endorsement. Conditional values are not target prices, investment advice or calibrated probabilities.</p><a href="https://pages.stern.nyu.edu/~adamodar/New_Home_Page/webcastvalonline.htm" target="_blank" rel="noopener">Official valuation class ↗</a></details>`;
}}
function quoteForm(){const source=company.referenceQuote?.sourceUrl;return `<details id="market-quote" class="quote-details"><summary>Compare a market price <span>No live feed</span></summary><p class="micro">Use a dated quote with the same currency and economic security. The same-basis dated quote is used for market equity weights and market-anchored options.</p>${source?`<p><a href="${esc(safeURL(source))}" target="_blank" rel="noopener">${localizedText('guided.quoteSource')} ↗</a></p>`:''}<div class="quote-grid"><label for="quote-price">Price / share<input id="quote-price" data-quote="price" type="number" inputmode="decimal" min=".0001" step=".01" ${precisionInputAttributes(draft.quote.price)}></label><label for="quote-date">Quote date<input id="quote-date" data-quote="date" type="date" value="${esc(draft.quote.date)}"></label><label for="quote-currency">Currency<input id="quote-currency" data-quote="currency" type="text" maxlength="3" value="${esc(draft.quote.currency)}" placeholder="${esc(snapshot.currency)}"></label><label for="quote-source">Source URL<input id="quote-source" data-quote="sourceUrl" type="url" value="${esc(draft.quote.sourceUrl)}"></label><label class="quote-basis-field" for="quote-share-basis">Economic share basis<select id="quote-share-basis" data-quote="shareBasis"><option value="">Choose the quote’s actual share basis</option><option value="unmatched" ${draft.quote.shareBasis==='unmatched'?'selected':''}>Different or unverified security / split basis</option></select></label></div><p id="quote-comparison" class="micro" role="status"></p></details>`}
function editorPanes(){return groups.map(g=>`<section id="editor-group-${g.id}" data-editor-group="${g.id}" role="tabpanel" aria-labelledby="group-${g.id}" ${draft.step===g.id?'':'hidden'}>${editorBody(g.id).replaceAll('id="guided-step-title"',`id="guided-step-title-${g.id}"`)}${g.id===5?'<div data-guided-damodaran-editor="5" data-guided-damodaran-part="risk"></div><div data-guided-damodaran-editor="5" data-guided-damodaran-part="terminal"></div>':[1,3,4,6].includes(g.id)?`<div data-guided-damodaran-editor="${g.id}"></div>`:''}</section>`).join('')}
function render(){
 releaseDamodaran();
 const priorCharts=['approved-growth-path','approved-profit-chart'].map(id=>app.querySelector('#'+id)).filter(Boolean),retainedCharts=priorCharts.filter(node=>node.getAttribute('data-identity')===key());
 for(const node of priorCharts)if(!retainedCharts.includes(node))releaseApprovedChart(node);
 cancelMotion(app);
 evidencePanel?.destroy();evidencePanel=null;activeEvidenceName=null;
 releaseSimulation();releaseSimulation=()=>{};if(simulationTimer!==null)clearTimeout(simulationTimer);
 const mode=raw.snapshotMode==='ttm'?'Derived TTM':raw.snapshotMode==='annual-reference'?'Reported FY':'Evidence only';
 app.innerHTML=`<div class="screen-workspace guided-screen" data-view="${currentView}" data-mobile-view="${mobileView}"><div class="studio-toolbar workspace-toolbar"><div class="company-control"><div><label for="current-company">Company</label><select id="current-company">${library.companies.map(c=>`<option value="${esc(c.ticker)}" ${c.ticker===company.ticker?'selected':''}>${esc(c.ticker)} · ${esc(c.name)}</option>`).join('')}</select></div></div><div class="toolbar-model"><span>Model</span><b>Guided</b><small id="guided-scenario-state">${draft.assumptionProvenance?.userEdited?'Your edits':'Earlier Guided case'}</small></div><div class="baseline-control"><label for="current-snapshot">Financial period</label><select id="current-snapshot">${guidedBasesFor(company).map(s=>`<option value="${esc(s.id)}" ${s.id===raw.id?'selected':''}>${esc(s.fiscalLabel||s.snapshotMode+' · '+s.periodEnd)}</option>`).join('')||'<option>Incomplete data</option>'}</select></div><div class="baseline-control"><label for="guided-horizon">${localizedText('guided.forecastHorizon')}</label><input id="guided-horizon" type="number" inputmode="numeric" min="3" max="30" step="1" ${precisionInputAttributes(draft.assumptions.years)}></div><div class="workspace-toolbar-actions"><button id="use-research" class="primary" aria-describedby="guided-load-scope">Use research<span id="guided-load-scope">Loads Guided assumptions</span></button><button id="undo-input" class="quiet" ${inputUndo.has(key())?'':'disabled'}>Undo edit</button><button class="quiet" data-evidence="case">Case & sources</button>${myValuationsButtonHTML()}</div></div><p id="complete-research-status" role="status" class="workspace-notification"></p><nav class="workspace-mobile-tabs" aria-label="Mobile workspace"><button data-mobile-view="result" aria-pressed="${mobileView==='result'}">Result</button><button data-mobile-view="inputs" aria-pressed="${mobileView==='inputs'}">Inputs</button><button data-mobile-view="evidence" aria-pressed="${mobileView==='evidence'}">Evidence</button></nav><div class="studio-columns workspace-main"><section class="workspace-stage" aria-label="Valuation and visualization"><div class="value-column workspace-summary"><div class="approved-company-name"><h2>${esc(company.name)}</h2><span>${esc(company.ticker)}</span></div><div class="valuation-source-context" role="group" aria-label="Financial period and original filing"><span>${mode} · ${esc(snapshot.periodEnd||'unknown period')}</span><a href="${esc(safeURL(snapshot.sourceUrl))}" target="_blank" rel="noopener" aria-label="Original filing for ${esc(company.ticker)} · ${mode} · ${esc(snapshot.periodEnd||'unknown period')}">Filing ↗</a></div><div class="result-context"><span>Provisional claims · illustrative assumptions</span><button class="text-button" data-evidence="quote" id="guided-reference-quote"></button><button class="text-button" data-evidence="limits" id="model-limits-link">Model limits</button></div><div id="guided-results" aria-live="polite"></div></div><nav class="workspace-view-tabs" role="tablist" aria-label="Valuation view">${[['inputs','','Assumptions'],['result','','Forecast'],['simulation','','Valuation range'],['tables','','Annual tables']].map(([id,n,label])=>`<button id="guided-view-${id}" data-workspace-view="${id}" role="tab" aria-selected="${currentView===id}" aria-controls="guided-pane-${id}" tabindex="${currentView===id?'0':'-1'}"><span>${n}</span>${label}</button>`).join('')}</nav><section id="guided-pane-inputs" class="workspace-view approved-history-panel" role="tabpanel" aria-labelledby="guided-view-inputs" ${currentView==='inputs'?'':'hidden'}><div id="approved-evidence"></div></section><section id="guided-pane-result" class="workspace-view pane-scroll" role="tabpanel" aria-labelledby="guided-view-result" ${currentView==='result'?'':'hidden'}><div id="guided-cashflow-visual"></div><div id="guided-reverse-dcf"></div><div class="result-actions"><button class="text-button" data-evidence="quote">Compare a dated quote</button><button class="text-button" data-evidence="case">Research case & sources</button></div></section><section id="guided-pane-simulation" class="workspace-view" role="tabpanel" aria-labelledby="guided-view-simulation" ${currentView==='simulation'?'':'hidden'}><div id="simulation-lab"></div></section><section id="guided-pane-tables" class="workspace-view pane-scroll" role="tabpanel" aria-labelledby="guided-view-tables" ${currentView==='tables'?'':'hidden'}><div id="forecast-detail"></div><div id="guided-sensitivity-heatmap"></div></section></section><section class="assumptions-column workspace-editor" aria-label="Base-case inputs"><div class="assumptions-header"><div><span class="eyebrow">BASE CASE</span><h2>Shape the business</h2></div><span class="auto-status">Live</span></div><div class="assumption-tabs" role="tablist" aria-label="Assumption categories">${groups.map(g=>`<button id="group-${g.id}" role="tab" aria-selected="${draft.step===g.id}" aria-controls="editor-group-${g.id}" data-step="${g.id}" tabindex="${draft.step===g.id?'0':'-1'}">${g.name}</button>`).join('')}</div><div id="assumption-issue" class="assumption-issue" role="note" aria-labelledby="assumption-issue-title" hidden><h3 id="assumption-issue-title">Value withheld</h3><p id="assumption-issue-message"></p></div><div id="assumption-editor" data-group="${draft.step}" aria-labelledby="group-${draft.step}" class="assumption-editor pane-scroll">${editorPanes()}</div><div class="draft-footer"><span id="guided-save-state"></span><button id="export-draft" class="text-button">Export</button></div></section></div><div class="workspace-evidence-host"></div><div hidden class="workspace-evidence-depot"><section data-evidence-source="case">${completeResearchPanel().replace('id="use-research"','id="evidence-use-research"').replace('id="complete-research-status"','id="evidence-complete-research-status"')}${baseCasePanel()}${dataOptions()}</section><section data-evidence-source="quote">${quoteForm()}</section><section data-evidence-source="limits"><details open id="model-limits" class="model-caveats"><summary>Model limits & unresolved claims</summary><p>Nominal FCFF in the filing currency, with lease and R&D adjustments, an annual NOL balance, reinvestment, and a discount rate that can converge to maturity. The equity bridge uses quantified claims and preserves missing disclosures. Assumptions remain editable.</p><ul>${[...new Set([...(raw.reviewRequired||[]),...(raw.valuationBlockers||[])])].map(x=>`<li>${esc(x)}</li>`).join('')}</ul><p>${esc(snapshot.shareBasis)}. Missing claims require judgment; no checkbox can validate them.</p></details></section></div></div>`;
 for(const old of retainedCharts){const placeholder=app.querySelector('#'+old.id);if(placeholder){placeholder.parentNode.insertBefore(old,placeholder);placeholder.remove();}}
 $('#current-company').onchange=e=>choose(e.target.value);$('#current-snapshot').onchange=e=>choose(company.ticker,e.target.value);
 arrangeApprovedGuided();bindEditor();bindBaseCase();bindQuote();bindImport();bindWorkspace();releaseDamodaran=bindDamodaranStudio(app,{getState:()=>damodaranState,onChange:guidedDamodaranChange,onRevealHeatmap:()=>setWorkspaceView('tables')})||(()=>{});bindPrecisionInputs(app);refreshQuoteBasis();store({preserveTimestamp:true});refreshDiagnostics();refreshApprovedEvidence();renderResults(false);prepareFlowTables(app);window.dispatchEvent(new CustomEvent('valuation:guided-render'));
}
// Move supplementary explanations and optional controls into disclosures without
// cloning inputs or breaking their listeners, labels, ARIA or saved values.
function arrangeApprovedGuided(){
 const growth=$('#approved-growth-explanations');
 if(growth){const pane=$('#editor-group-2');for(const node of [$('#growth-path-help'),app.querySelector('.growth-method'),app.querySelector('.annual-growth-method'),$('#g-hint-growth'),...pane.querySelectorAll('.field-evidence-actions')])if(node)growth.appendChild(node);}
 const profit=$('#approved-profit-explanations'),pane=$('#editor-group-3');
 // Each assumption card keeps its own slider, help and Why/History row; the
 // separate-timing note stays beside the timing inputs it explains.
 if(profit&&pane){
  const cards=[...pane.querySelectorAll(':scope > article.driver-card')],actions=name=>[...pane.querySelectorAll('.field-evidence-actions')].find(node=>node.querySelector(`[data-evidence="why-${name}"]`));
  const margin=cards.find(card=>card.querySelector('#g-targetMargin')),tax=cards.find(card=>card.querySelector('#g-tax'));
  const marginActions=actions('targetMargin');if(margin&&marginActions)($('#g-hint-targetMargin')||margin.querySelector('.driver-top')).after(marginActions);
  if(tax){let last=tax.querySelector('.driver-top');for(const node of [$('[data-slider="tax"]'),$('#g-hint-tax'),actions('tax')])if(node&&last){last.after(node);last=node;}}
  profit.hidden=!profit.querySelector(':scope > :not(summary)');
 }
 // The bottom-up WACC builder belongs under the WACC slider and terminal discipline under the stable-growth and ROIC sliders.
 const risk=$('#editor-group-5'),cards=risk?[...risk.querySelectorAll(':scope > article.driver-card')]:[];
 if(cards.length){cards[0].after(risk.querySelector('[data-guided-damodaran-part="risk"]'));cards.at(-1).after(risk.querySelector('[data-guided-damodaran-part="terminal"]'));}
 // "How it's calculated" joins the card's Why/History chips; the open formula
 // sits directly under that row. Growth keeps its own row because its
 // Why/History chips live in the growth-method disclosure.
 for(const wrap of app.querySelectorAll('.field-formula')){
  const card=wrap.parentElement,toggle=wrap.querySelector('[data-formula]'),box=wrap.querySelector('[data-formula-box]');
  const actions=card&&toggle?card.querySelector(`[data-evidence="why-${toggle.dataset.formula}"]`)?.parentElement:null;
  if(!box)continue;
  // The box is a direct child of the card so it can span the card's full width.
  if(!actions||actions.parentElement!==card){card.insertBefore(box,wrap.nextSibling);continue;}
  actions.insertBefore(toggle,actions.children?.[0]??actions.firstChild??null);card.insertBefore(box,actions.nextSibling);wrap.remove();
 }
}
// Open formulas stay open across edits and re-renders and show live numbers.
function setFormulaOpen(k,open){
 const box=app.querySelector(`[data-formula-box="${k}"]`),toggle=app.querySelector(`[data-formula="${k}"]`);if(!box||!toggle)return;
 if(open)openFormulas.add(k);else openFormulas.delete(k);
 box.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
 const label=toggle.querySelector('[data-formula-label]');if(label)label.innerHTML=formulaToggleLabel(open);
 if(open)box.innerHTML=formulaBodyHTML(k,{draft,snapshot,value:formulaValue});
}
function refreshFormulas(){for(const k of openFormulas){const box=app.querySelector(`[data-formula-box="${k}"]`);if(box&&!box.hidden)box.innerHTML=formulaBodyHTML(k,{draft,snapshot,value:formulaValue});}}
function rememberEdit(field){if(activeEdit!==field||!inputUndo.has(key())){inputUndo.set(key(),structuredClone(draft));if(field.startsWith('marginPath:')||field.startsWith('capitalPath:')||field.startsWith('taxPath:')||field==='tax'&&draft.taxPath?.enabled||field==='targetMargin'&&draft.marginPath?.enabled||field==='salesCapital'&&draft.capitalPath?.enabled)fullInputUndo.add(key());else fullInputUndo.delete(key());}activeEdit=field;const button=$('#undo-input');if(button)button.disabled=false;}
function bindWorkspace(){
 const shell=app.querySelector('.screen-workspace');
 app.querySelector('.workspace-main').appendChild(app.querySelector('.workspace-evidence-host'));
 evidencePanel=createContextualEvidencePanel({host:app.querySelector('.workspace-evidence-host'),id:'guided-evidence',onOpen:()=>{shell.dataset.evidenceOpen='true';},onClose:()=>{shell.dataset.evidenceOpen='false';activeEvidenceName=null;if(mobileView==='evidence')setMobileView(beforeEvidenceMobile);}});
 app.querySelectorAll('[data-evidence]').forEach(button=>button.onclick=()=>openEvidence(button.dataset.evidence,button));
 app.querySelectorAll('[data-formula]').forEach(button=>{button.onclick=()=>setFormulaOpen(button.dataset.formula,!openFormulas.has(button.dataset.formula));if(openFormulas.has(button.dataset.formula))setFormulaOpen(button.dataset.formula,true);});
 app.querySelectorAll('[data-workspace-view]').forEach(button=>{button.onclick=()=>setWorkspaceView(button.dataset.workspaceView);button.onkeydown=e=>{const ids=['inputs','result','simulation','tables'],i=ids.indexOf(currentView);let n;if(e.key==='ArrowRight')n=(i+1)%ids.length;else if(e.key==='ArrowLeft')n=(i+ids.length-1)%ids.length;else if(e.key==='Home')n=0;else if(e.key==='End')n=ids.length-1;else return;e.preventDefault();setWorkspaceView(ids[n]);$('#guided-view-'+ids[n]).focus({preventScroll:true});};});
 app.querySelectorAll('[data-mobile-view]').forEach(button=>{if(button.tagName==='BUTTON'||button.tag==='button')button.onclick=()=>{if(button.dataset.mobileView==='evidence'){beforeEvidenceMobile=mobileView;openEvidence('case',button);}else{evidencePanel.close({restoreFocus:false});setMobileView(button.dataset.mobileView);}};});
 $('#undo-input').onclick=()=>{const prior=inputUndo.get(key());if(!prior)return;const full=fullInputUndo.has(key()),retained=full?{}:{notes:draft.notes,quote:draft.quote,simulationConfig:draft.simulationConfig,step:draft.step};draft={...structuredClone(prior),...retained};inputUndo.delete(key());fullInputUndo.delete(key());activeEdit=null;store({preserveTimestamp:full});render();$('#undo-input')?.focus({preventScroll:true});};
 const second=$('#evidence-use-research');if(second)second.onclick=()=>$('#use-research').click();
}
function selectHistory(field,{show=false}={}){
 const selectionKey=key()+':'+draft.step,previous=historySelections.get(selectionKey)||defaultHistoryField[draft.step];
 historySelections.set(selectionKey,field);
 // Editing an already selected metric keeps its sources/why disclosure open.
 // Selecting another metric replaces its context without moving keyboard focus.
 if(evidencePanel?.isOpen&&(previous!==field||show))evidencePanel.close({restoreFocus:false,restorePosition:false});
 if(show){if(currentView!=='inputs')setWorkspaceView('inputs');setMobileView('inputs');}
 refreshApprovedEvidence();
}
function openEvidence(name,invoker,{detail=false}={}){
 if(name.startsWith('history-')&&!detail){selectHistory(name.slice(8),{show:true});return;}
 const node=app.querySelector(`[data-evidence-source="${name}"]`);if(!node)return;
 if(name.startsWith('history-')||name.startsWith('why-'))historySelections.set(key()+':'+draft.step,name.slice(name.startsWith('why-')?4:8));
 refreshApprovedEvidence();cancelMotion(app);if(!evidencePanel.isOpen)beforeEvidenceMobile=mobileView;setMobileView('evidence');
 if(name.startsWith('why-')){const k=name.slice(4),html=researchRationale(k);if(html)node.innerHTML=html;}
 node.hidden=false;for(const d of node.querySelectorAll('details'))if(d.classList?.contains('driver-rationale')||name==='limits')d.open=true;
 activeEvidenceName=name;
 evidencePanel.open({title:name.startsWith('history-')?'Historical evidence & sources':name.startsWith('why-')?'Why this assumption?':name==='limits'?'Model limits':name==='quote'?'Dated market comparison':'Research case & sources',nodes:[node],invoker,key:name,focus:detail,reveal:false,restorePosition:false});
 refreshApprovedEvidence();
}
function setMobileView(view){mobileView=view;const shell=app.querySelector('.screen-workspace');shell.dataset.mobileView=view;app.querySelectorAll('[data-mobile-view]').forEach(b=>{if(b.tagName==='BUTTON'||b.tag==='button')b.setAttribute('aria-pressed',String(b.dataset.mobileView===view));});}
function setWorkspaceView(view){if(!['inputs','result','simulation','tables'].includes(view))return;const changed=currentView!==view;if(changed)cancelMotion(app);evidencePanel?.close({restoreFocus:false,restorePosition:false});currentView=view;workspaceViews.set(key(),view);const shell=app.querySelector('.screen-workspace');shell.dataset.view=view;for(const name of ['inputs','result','simulation','tables']){$('#guided-pane-'+name).hidden=name!==view;const b=$('#guided-view-'+name);b.setAttribute('aria-selected',String(name===view));b.setAttribute('tabindex',name===view?'0':'-1');}if(changed)enterPanel($('#guided-pane-'+view));refreshDamodaranCompanions();}

function bindEditor(){
 const waccTerminal=$('#g-wacc-terminal');
 waccTerminal.onchange=()=>{
  if(waccTerminal.validity?.valid===false)return waccTerminal.reportValidity();
  const rate=readPrecisionInput(waccTerminal,100);
  guidedDamodaranChange('wacc.waccTerminal',Number.isFinite(rate)?rate:null);
 };
 $('#guided-wacc-fade-off').onclick=()=>{
  activeEdit=null;
  guidedDamodaranChange('wacc.waccTerminal',null);
  $('#g-wacc').focus({preventScroll:true});
 };
 app.querySelectorAll('[data-step]').forEach(b=>{b.onclick=()=>go(+b.dataset.step);b.onkeydown=e=>{const index=groups.findIndex(g=>g.id===draft.step);let next;if(e.key==='ArrowRight')next=(index+1)%groups.length;else if(e.key==='ArrowLeft')next=(index+groups.length-1)%groups.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=groups.length-1;else return;e.preventDefault();go(groups[next].id);$('#group-'+groups[next].id)?.focus({preventScroll:true})}});
 app.querySelectorAll('[data-assumption]').forEach(el=>{el.addEventListener('focus',()=>selectHistory(el.dataset.assumption));});
 app.querySelectorAll('[data-slider]').forEach(el=>{el.addEventListener('focus',()=>selectHistory(el.dataset.slider));});
 app.querySelectorAll('[data-annual-growth]').forEach(el=>{el.addEventListener('focus',()=>selectHistory('growth'));});
 app.querySelectorAll('[data-operating-timing]').forEach(el=>{el.addEventListener('focus',()=>selectHistory(el.dataset.operatingTiming==='marginMaturityYears'?'targetMargin':'salesCapital'));});
 $('#g-normalize')?.addEventListener('focus',()=>selectHistory('normalizationDelta'));
 app.querySelectorAll('[data-assumption]').forEach(el=>el.oninput=()=>updateAssumption(el.dataset.assumption,el.value,el.dataset.scale,false));
 app.querySelectorAll('[data-slider]').forEach(el=>el.oninput=()=>updateAssumption(el.dataset.slider,el.value,el.dataset.scale,true));
 app.querySelectorAll('[data-note]').forEach(el=>el.oninput=()=>{draft.notes[el.dataset.note]=el.value;markDraftEdited(draft,'note:'+el.dataset.note);store()});
 $('#export-draft').onclick=()=>download(`${company.ticker}-valuation-draft.json`,{company,raw,draft});
 mountMyValuations({model:'guided',root:app,context:()=>{let perShare=null;try{perShare=valueGuided().perShare}catch{}return {ticker:company.ticker,baseId:raw.id,baseLabel:raw.fiscalLabel||raw.id,perShare,currency:snapshot.currency,draft:structuredClone(draft)};},
  open:(row,saved)=>{launchedCompanies.add(row.ticker);sessionDrafts.set(`valuation-lab-guided-v5:${row.ticker}:${row.baseId}`,JSON.stringify(saved));choose(row.ticker,row.baseId);}});
 if($('#g-cutoff'))$('#g-cutoff').onchange=e=>{rememberEdit('cutoff');draft.cutoff=e.target.value;markDraftEdited(draft,'cutoff');store();render()};
 if($('#g-normalize'))$('#g-normalize').oninput=e=>{selectHistory('normalizationDelta');rememberEdit('normalizationDelta');draft.normalizationDelta=e.target.value===''?NaN:Number(e.target.value);markDraftEdited(draft,'normalizationDelta');store();renderResults(true)};
 for(const [id,k]of [['g-adjust-reason','adjustmentReason'],['g-adjust-source','adjustmentSource']])if($('#'+id))$('#'+id).oninput=e=>{rememberEdit(k);draft[k]=e.target.value;markDraftEdited(draft,k);store();renderResults(true)};
 if($('#guided-margin-mode'))$('#guided-margin-mode').onchange=e=>{activeEdit=null;rememberEdit('marginPath:mode');const mode=e.target.value,prior=draft.marginPath;if(mode==='yearly')yearlyStash.delete(key()+'margin');draft.marginPath=mode==='yearly'?yearlyMarginStart():mode==='phased'?{...(prior&&!isYearlyMarginPath(prior)?prior:interimMarginDefaults()),enabled:true}:{...guidedMarginDefaults(),enabled:false};markDraftEdited(draft,'marginPath');store();render();$('#guided-margin-mode')?.focus({preventScroll:true});};
 app.querySelectorAll('[data-margin-prefix="guided"]').forEach(el=>{el.onfocus=()=>{activeEdit=null;selectHistory('targetMargin');};el.oninput=()=>{rememberEdit('marginPath:'+el.dataset.marginControl);draft.marginPath={...guidedMarginDefaults(),[el.dataset.marginControl]:el.value.trim()===''?NaN:Number(el.value)/Number(el.dataset.scale)};markDraftEdited(draft,'marginPath');store();refreshDiagnostics();renderResults(true);};});
 app.querySelectorAll('[data-margin-year]').forEach(el=>{el.onfocus=()=>{activeEdit=null;selectHistory('targetMargin');};el.oninput=()=>{const p=draft.marginPath;if(!isYearlyMarginPath(p))return;rememberEdit('marginPath:year');const values=[...p.nearTermMargins];values[Number(el.dataset.marginYear)-1]=el.value.trim()===''?NaN:readPrecisionInput(el,100);draft.marginPath={...p,nearTermMargins:values};markDraftEdited(draft,'marginPath');store();refreshDiagnostics();renderResults(true);};});
 const taxMode=$('#guided-tax-mode');
 if(taxMode)taxMode.onchange=()=>{
  activeEdit=null;rememberEdit('taxPath:mode');
  if(taxMode.value==='yearly')yearlyStash.delete(key()+'tax');
  draft.taxPath=taxMode.value==='yearly'?yearlyTaxStart():{...draft.taxPath,enabled:false};
  markDraftEdited(draft,'taxPath');store();render();$('#guided-tax-mode')?.focus({preventScroll:true});
 };
 for(const [kind,pathKey,valuesKey,historyField,scale] of [['tax','taxPath','yearlyTaxRates','tax',100],['reinvestment','capitalPath','yearlyReinvestment','salesCapital',1]]){
  app.querySelectorAll(`[data-${kind}-year]`).forEach(el=>{
   el.addEventListener('focus',()=>{activeEdit=null;selectHistory(historyField);});
   el.oninput=()=>{
    const year=Number(el.dataset[kind+'Year']);
    rememberEdit(pathKey+':year:'+year);
    const path=draft[pathKey],values=[...path[valuesKey]];
    values[year-1]=readPrecisionInput(el,scale);
    draft[pathKey]={...path,[valuesKey]:values};
    markDraftEdited(draft,pathKey);store();refreshDiagnostics();renderResults(true);
   };
  });
 }
 const taxTerminal=$('#guided-tax-terminalYear');
 if(taxTerminal){
  taxTerminal.addEventListener('focus',()=>{activeEdit=null;selectHistory('tax');});
  taxTerminal.oninput=()=>{
   rememberEdit('taxPath:terminalYear');
   draft.taxPath={...draft.taxPath,terminalYear:readPrecisionInput(taxTerminal)};
   markDraftEdited(draft,'taxPath');store();refreshDiagnostics();renderResults(true);
  };
 }
 app.querySelectorAll('[data-capital-year]').forEach(el=>{el.addEventListener('focus',()=>{activeEdit=null;selectHistory('salesCapital');});el.oninput=()=>{const p=draft.capitalPath;if(!isYearlyCapitalPath(p))return;const year=Number(el.dataset.capitalYear);
  if(el.dataset.linked==='salesCapital'){const head=$('#g-salesCapital');if(head&&el.value.trim()!==''&&Number.isFinite(Number(el.value)))setPrecisionInput(head,readPrecisionInput(el,1),1);const slider=$('[data-slider="salesCapital"]');if(slider&&el.value.trim()!=='')slider.value=el.value;updateAssumption('salesCapital',el.value,1,false);return;}
  rememberEdit('capitalPath:year');const values=[...p.yearlySalesCapital];values[year-2]=el.value.trim()===''?NaN:readPrecisionInput(el,1);draft.capitalPath={...p,yearlySalesCapital:values};markDraftEdited(draft,'capitalPath');store();refreshDiagnostics();renderResults(true);};});
 const yearlyCount=(kind,count,focusId)=>{if(!resizeYearly(kind,count))return;store();render();const el=focusId&&$('#'+focusId);el?.focus?.({preventScroll:true});};
 // Commit on change: typing "12" must not pass through a one-year path.
 app.querySelectorAll('[data-yearly-count]').forEach(el=>{el.onchange=()=>{const n=Number(el.value);if(el.value.trim()!==''&&Number.isInteger(n))yearlyCount(el.dataset.yearlyCount,n,el.id);};});
 app.querySelectorAll('[data-yearly-step]').forEach(el=>el.onclick=()=>{const input=app.querySelector(`[data-yearly-count="${el.dataset.yearlyKind}"]`);if(!input)return;const step=Number(el.dataset.yearlyStep);yearlyCount(el.dataset.yearlyKind,Number(input.value)+step,null);const again=app.querySelector(`[data-yearly-step="${step}"][data-yearly-kind="${el.dataset.yearlyKind}"]`);(again&&!again.disabled?again:app.querySelector(`[data-yearly-count="${el.dataset.yearlyKind}"]`))?.focus({preventScroll:true});});
 if($('#guided-capital-mode'))$('#guided-capital-mode').onchange=e=>{
  activeEdit=null;rememberEdit('capitalPath:mode');
  const mode=e.target.value,prior=draft.capitalPath;
  if(mode==='yearly'){
   yearlyStash.delete(key()+'capital');draft.capitalPath=yearlyCapitalStart();
  }else if(mode==='direct'){
   yearlyStash.delete(key()+'reinvestment');draft.capitalPath=directReinvestmentStart();
  }else if(mode==='phased'){
   draft.capitalPath={...(prior?.version===1&&!isDirectCapitalPath(prior)?prior:capitalPathDefaults(draft)),enabled:true};
  }else draft.capitalPath={...guidedCapitalDefaults(),enabled:false};
  markDraftEdited(draft,'capitalPath');store();render();$('#guided-capital-mode')?.focus({preventScroll:true});
 };
 app.querySelectorAll('[data-capital-prefix="guided"]').forEach(el=>{el.addEventListener('focus',()=>{activeEdit=null;selectHistory('salesCapital');});el.oninput=()=>{const field=el.dataset.capitalControl,text=el.value,value=text.trim()===''?NaN:Number(text);rememberEdit('capitalPath:'+field);draft.capitalPath={...guidedCapitalDefaults(),[field]:value};const inputText={...draft.capitalPath.inputText};if(Number.isFinite(value))delete inputText[field];else inputText[field]=text;if(Object.keys(inputText).length)draft.capitalPath.inputText=inputText;else delete draft.capitalPath.inputText;markDraftEdited(draft,'capitalPath');store();refreshDiagnostics();renderResults(true);};});
 if($('#growth-path-mode'))$('#growth-path-mode').onchange=e=>changeGrowthPath(e.target.value,e.target.value==='legacy'||e.target.value==='staged'?10:draft.assumptions.years);
 if($('#growth-explicit-years'))$('#growth-explicit-years').onchange=e=>changeGrowthPath('annual'+e.target.value,draft.assumptions.years,'growth-explicit-years',draft.damodaran?.growth);
 if($('#growth-maturity'))$('#growth-maturity').onchange=e=>{
  const value=Number(e.target.value),minimum=hasAnnualGrowth()?draft.operatingProfile.explicitYears:1;
  if(Number.isInteger(value)&&value>=minimum&&value<=Math.max(MAX_GROWTH_MATURITY,draft.assumptions.years))changeGrowthPath($('#growth-path-mode').value,Math.max(draft.assumptions.years,value),'growth-maturity',{...draft.damodaran?.growth,maturityYear:value});
  else e.target.value=String(draft.damodaran?.growth?.maturityYear??draft.assumptions.years);
 };
 if($('#growth-fade-start'))$('#growth-fade-start').onchange=e=>{
  const value=Number(e.target.value);
  if(Number.isInteger(value)&&value>=Number(e.target.getAttribute('min'))&&value<=Number(e.target.getAttribute('max')))changeGrowthPath($('#growth-path-mode').value,draft.assumptions.years,'growth-fade-start',{...draft.damodaran?.growth,fadeStartYear:value});
 };
 if($('#guided-horizon'))$('#guided-horizon').onchange=e=>{
  const years=Number(e.target.value);
  if(!Number.isInteger(years)||years<3||years>30){setPrecisionInput(e.target,draft.assumptions.years,1);return;}
  const prior=$('#growth-path-mode').value;
  changeGrowthPath(prior==='staged'?'maintain5':prior,years,'guided-horizon',draft.damodaran?.growth);
 };
 app.querySelectorAll('[data-operating-timing]').forEach(el=>el.oninput=()=>{selectHistory(el.dataset.operatingTiming==='marginMaturityYears'?'targetMargin':'salesCapital');rememberEdit('timing:'+el.dataset.operatingTiming);draft.operatingProfile=independentGrowthProfile(draft);draft.operatingProfile[el.dataset.operatingTiming]=el.value===''?NaN:Number(el.value);markDraftEdited(draft,'operatingProfile:'+el.dataset.operatingTiming);store();refreshDiagnostics();renderResults(true);});
 if($('#undo-growth-path'))$('#undo-growth-path').onclick=()=>{
  inputUndo.delete(key());activeEdit=null;
  const prior=undoOperatingPaths.get(key());if(!prior)return;
  restoreGrowthPath(prior);
  markDraftEdited(draft,'operatingProfile:undo');undoOperatingPaths.delete(key());store();render();$('#growth-path-mode')?.focus?.({preventScroll:true});
 };
 app.querySelectorAll('[data-annual-growth]').forEach(el=>el.oninput=()=>{selectHistory('growth');rememberEdit('growth-year:'+el.dataset.annualGrowth);draft.operatingProfile=independentGrowthProfile(draft);draft.operatingProfile.subsequentGrowth[Number(el.dataset.annualGrowth)]=el.value===''?NaN:Number(el.value)/100;markDraftEdited(draft,'growthYear:'+String(Number(el.dataset.annualGrowth)+2));store();refreshDiagnostics();renderResults(true);});
 if($('#open-forecast-tables'))$('#open-forecast-tables').onclick=()=>setWorkspaceView('tables');
 if($('#freeze-current'))$('#freeze-current').onclick=()=>{try{
  download(`${company.ticker}-valuation-${draft.cutoff}.json`,freezeCurrent(snapshot,draft,modelContext()));
  $('#freeze-status').textContent='Version exported. Your working draft stays editable.';
 }catch(e){$('#freeze-status').textContent=e.message}};
}
function updateAssumption(k,value,scale,fromRange){
 selectHistory(k);rememberEdit(k);
 if(k==='growth'&&isFlexible())draft.operatingProfile=independentGrowthProfile(draft);
 draft.assumptions[k]=value===''?NaN:Number(value)/Number(scale);
 if(k==='tax'&&draft.damodaran?.operating)delete draft.damodaran.operating.marginalTax;
 if(k==='wacc')draft.damodaran={...draft.damodaran,wacc:{...draft.damodaran?.wacc,mode:'scalar-override',wacc1:draft.assumptions[k]}};
 if(k==='terminalROIC')draft.damodaran={...draft.damodaran,terminal:{...draft.damodaran?.terminal,moatMode:'durable-moat',roic:draft.assumptions[k]}};
 markDraftEdited(draft,k);
 if(k==='terminalGrowth')shareTerminalGrowth(company.ticker,draft.assumptions[k],'guided');
 const mate=fromRange?$('#g-'+k):$('[data-slider="'+k+'"]');if(mate&&value!==''){if(fromRange)setPrecisionInput(mate,draft.assumptions[k],Number(scale));else mate.value=value;}
 store();refreshDiagnostics();renderResults(true);
}
function bindQuote(){app.querySelectorAll('[data-quote]').forEach(el=>{const update=()=>{draft.quote[el.dataset.quote]=el.dataset.quote==='price'?(el.value===''?null:readPrecisionInput(el,1)):el.value;if(el.dataset.quote==='shareBasis')draft.quote.basisConfirmed=!!el.value&&el.value!=='unmatched';markDraftEdited(draft,'quote:'+el.dataset.quote);store();renderResults(true)};el.oninput=update;if(el.dataset.quote==='shareBasis')el.onchange=update})}
function legacyPathComparison(v){try{const old=valueGuided({...draft,operatingProfile:{schemaVersion:1,id:'linear-v1'},damodaran:{...draft.damodaran,growth:undefined},assumptions:{...draft.assumptions,years:10}});return `<p class="growth-value-comparison">${hasCapitalRatioPath()?'Same scalar inputs and authored capital phases with the legacy 10-year growth path':'Same scalar inputs with the legacy 10-year path'}: ${num(old.perShare,2)} ${esc(snapshot.currency)} / share. Selected flexible path: ${num(v.perShare,2)}; difference ${v.perShare-old.perShare>=0?'+':''}${num(v.perShare-old.perShare,2)}. ${hasCapitalRatioPath()?'Your authored capital dates and later ratio are retained in both comparisons.':'This includes the changed growth, margin timing and capital transition.'}</p>`;}catch{return '';}}
function refreshDiagnostics(){
 const a=draft.assumptions;
 const capitalHelp=$('#guided-capital-help');
 if(capitalHelp)capitalHelp.textContent=capitalPathModeDescription(draft);
 const hint=$('#g-hint-targetMargin')?.querySelector('[data-visible-help="targetMargin"]');
 if(hint&&isFlexible())hint.textContent=hint.textContent.replace(/by year [^,]+,/,`by year ${growthTimings().marginMaturityYears},`);
 const scale=$('#growth-scale');
 if(scale){
  try{
   const v=valueGuided(),terminal=v.damodaran.forecast.terminal;
   const year=draft.damodaran?.growth?.maturityYear??a.years;
   const last=v.rows.find(row=>row.year===year)||v.rows.at(-1);
   const investment=v.rows.reduce((sum,row)=>sum+row.reinvestment,0);
   scale.innerHTML=`In year ${year}, this path reaches <b>${num(last.revenue,0)}m ${esc(snapshot.currency)}</b> in revenue. That is <b>${num(last.revenue/snapshot.revenue,1)}×</b> today’s starting business.${isFlexible()?`<p>Forecast net reinvestment totals ${num(investment,0)}m ${esc(snapshot.currency)}. Mature marginal ROIC: ${pc(terminal.roic)} · terminal reinvestment: ${pc(terminal.reinvestmentRate)} of NOPAT.</p>${Number.isFinite(v.perShare)?legacyPathComparison(v):''}`:''}`;
  }catch{scale.textContent='Revenue scale is unavailable until the path and model inputs are valid.';}
 }
 if($('#capital-per-dollar'))$('#capital-per-dollar').textContent=num(1/a.salesCapital,2);
}

function refreshCapitalDiagnostics(value,error=''){
 const host=$('#guided-capital-diagnostics'),status=$('#guided-capital-status'),issues=capitalPathIssues(draft.capitalPath);
 if(status)status.textContent=issues.join(' ');
 app.querySelectorAll('[data-capital-prefix="guided"]').forEach(el=>el.setAttribute('aria-invalid',String(issues.length>0)));
 app.querySelectorAll('[data-reinvestment-year]').forEach(el=>el.setAttribute('aria-invalid',String(issues.length>0)));
 if(!host)return;const open=$('#guided-capital-annual-detail')?.open;
 const diagnostic=value?capitalEfficiencyDiagnostics({rows:value.rows,annualPath:value.operatingProfile?.annualPath,defaultSalesCapital:draft.assumptions.salesCapital,directReinvestment:damodaranState.context?.config.operating.directReinvestment,anchorRevenue:snapshot.revenue,anchorDate:snapshot.periodEnd,currency:snapshot.currency}):null;
 const readout=$('#guided-marginal-roic');
 if(readout){
  readout.innerHTML=diagnostic?.rows.length?`<div class="yearly-path-grid" role="list">${diagnostic.rows.map(row=>
   `<div class="yearly-path-cell" role="listitem"><small>${localizedText('damodaran.impliedMarginalRoicYear',{year:row.year})}</small><strong>${pc(row.marginalReturnProxy)}</strong></div>`
  ).join('')}</div>`:`<div role="status">${localizedText('damodaran.empty')}</div>`;
 }
 host.innerHTML=capitalEfficiencyPanelHTML(diagnostic,{ticker:company.ticker,currency:snapshot.currency,earlySalesCapital:draft.assumptions.salesCapital,capitalPath:draft.capitalPath,forecastRows:value?.rows||[],error});
 const detail=$('#guided-capital-annual-detail');if(detail&&open)detail.open=true;
}

function fundingDiagnostics(v){
 let cumulative=0,trough=0;for(const r of v.rows){cumulative+=r.fcff;trough=Math.min(trough,cumulative)}
 const negative=v.rows.filter(r=>r.fcff<0).length;
 const opening=`<div class="funding-diagnostic"><b>${negative} of ${v.rows.length} years have negative FCFF.</b><p>Peak cumulative undiscounted operating cash deficit: ${num(-trough,1)}m USD, before financing, minimum liquidity, coupons and obligations. Cash at the selected bridge reference is ${num(v.claimsBridge?.cash??snapshot.cash,1)}m. This is a funding-stress diagnostic; the model does not forecast issuance, default, recovery or a self-funded turnaround.</p></div>`;
 if(company.ticker==='NBIS'){
  const margins=[-.15,.05,.12,.18,.22,.25],variants=[['Existing operating path',null],['Faster margin transition',1],['Faster margins · capital productivity doubled',2]];
  const results=variants.map(([label,scale])=>{try{
   const assumptions={...draft.assumptions,years:v.rows.length,yearlyOverrides:v.rows.map((r,i)=>({growth:r.growth,margin:margins[Math.min(i,5)],taxRate:draft.assumptions.tax,salesCapital:draft.assumptions.salesCapital*scale,wacc:r.wacc}))};
   const result=scale===null?v:valueGuided({...draft,marginPath:undefined,capitalPath:undefined,damodaran:{...draft.damodaran,operating:{growth:assumptions.yearlyOverrides.map(r=>r.growth),margin:assumptions.yearlyOverrides.map(r=>r.margin),salesCapital:assumptions.yearlyOverrides.map(r=>r.salesCapital)}}});
   let balance=0,low=0;for(const r of result.rows){balance+=r.fcff;low=Math.min(low,balance)}
   return [label,num(result.perShare,2),num(result.rawPerShare,2),num(Math.max(0,-low-snapshot.cash),1)];
  }catch{return [label,'Unavailable','—','—']}});
  return opening+`<p>Nebius uses dated continuing operations and a separate ownership-claims model. The displayed default is a slow-transition funding stress, not management guidance or an economically validated fair-value estimate.</p><p>A staged-margin illustration reaches -15%, 5%, 12%, 18%, 22% and then 25% EBIT margin. These are analyst assumptions; revenue growth, reinvestment and discount rate stay unchanged so the effect of the faster profit transition is visible.</p>${table('Operating and funding stresses',['Operating scenario','USD / share','Raw before floor','Cash deficit beyond dated cash · USD m'],results)}<p class="micro">The capital-productivity scenario halves reinvestment per unit of added revenue. These scenarios do not establish financing availability.</p><p class="micro">The 2026 revenue guidance midpoint implies about 504% growth from the 2025 annual base. It is disclosed as a reference rather than substituted into the default; enter it as Year 1 growth to value that path.</p><a href="./data/guided-resolution-evidence.json" target="_blank" rel="noopener">Claims research and assumptions ledger ↗</a>`;
 }
 return opening+`<h3>Margin × capital productivity</h3><p class="micro">Illustrative operating stresses, holding your growth, WACC, terminal assumptions and claims treatment constant. These are conditional alternatives, not calibrated forecasts.</p>${table('Margin and capital-productivity stresses',['Mature EBIT margin','0.8× sales / capital','1.6× sales / capital','2.4× sales / capital'],[.12,.18].map(m=>[pc(m),...[.8,1.6,2.4].map(sc=>{try{return num(valueGuided({...draft,assumptions:{...draft.assumptions,targetMargin:m,salesCapital:sc}}).perShare,2)+' USD'}catch{return 'Unavailable'}})]))}`;
}
function showAssumptionIssue(message='',guardrails=[]){
 const issue=$('#assumption-issue');if(!issue)return;
 const copy=$('#assumption-issue-message');
 if(guardrails.length)copy.innerHTML=guardrails.map(({id})=>`${esc(id)} ${localizedText(`damodaran.${id}`)}`).join(' ');
 else copy.textContent=message;
 issue.hidden=!message;
}
const openingValues=new Map();
function openingChange(v){
 const identity=key(),basis=[snapshot.currency,snapshot.shareBasis,v.claimsBridge?.referenceDate||'',v.claimsBridge?.capitalBasis||''].join('|');
 if(!openingValues.has(identity))openingValues.set(identity,{value:v.perShare,basis,assumptions:structuredClone(draft.assumptions)});
 const start=openingValues.get(identity);
 if(start.basis!==basis)return '<p class="value-change comparison-unavailable">Starting-case comparison is unavailable across different capital or share bases.</p>';
 const delta=v.perShare-start.value,sign=delta>0?'+':delta<0?'−':'',percentage=start.value>0?` · ${sign}${num(Math.abs(delta/start.value)*100,1)}%`:'';
 const changes=[['growth','Near-term growth'],['targetMargin','Mature EBIT margin'],['salesCapital','Sales / capital'],['tax','Cash tax'],['wacc','WACC'],['terminalGrowth','Stable growth'],['terminalROIC','Terminal ROIC']].filter(([field])=>draft.assumptions[field]!==start.assumptions[field]);
 const explanation=changes.length?changes.slice(0,2).map(([field,label])=>`${label}: ${field==='salesCapital'?num(start.assumptions[field],2)+'×':pc(start.assumptions[field])} → ${field==='salesCapital'?num(draft.assumptions[field],2)+'×':pc(draft.assumptions[field])}`).join(' · ')+'. Total effect of all changes since opening.':'Compared with this company and financial period’s opening draft this session.';
 return `<p class="value-change" data-value-change="guided">${sign}${num(Math.abs(delta),2)} ${esc(snapshot.currency)} / share${percentage} from starting case</p><p class="comparison-basis">${esc(explanation)} Model change, not investment return.</p>`;
}
function compactOperatingValue(value,currency){const magnitude=Math.abs(value),scale=magnitude>=1e6?1e6:magnitude>=1000?1000:1,unit=scale===1e6?'T':scale===1000?'B':'M';return `${value<0?'−':''}${currency==='USD'?'$':currency==='TWD'?'NT$':esc(currency)+' '}${num(magnitude/scale,2)}${unit}`;}
function cashflowVisual(v){
 const rows=v.rows,values=rows.flatMap(r=>[r.ebit,r.fcff]),lo=Math.min(0,...values),hi=Math.max(1,...values),span=hi-lo||1,w=720,h=230,left=56,right=704,top=24,bottom=190,y=value=>bottom-(value-lo)/span*(bottom-top),step=(right-left)/rows.length;
 return `<div class="visual-heading"><div><span class="eyebrow">THE OPERATING STORY</span><h2>Growth must become cash.</h2></div><span>${rows.length} years · ${esc(snapshot.currency)} millions</span></div><svg class="cashflow-visual" viewBox="0 0 ${w} ${h}" role="img" aria-label="Annual operating profit and free cash flow. Exact figures in Tables."><line x1="${left}" x2="${right}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" opacity=".25"/>${rows.map((r,i)=>`<rect x="${left+i*step+step*.15}" y="${Math.min(y(0),y(r.ebit))}" width="${step*.3}" height="${Math.max(1,Math.abs(y(0)-y(r.ebit)))}" fill="var(--chart-two)"/><rect x="${left+i*step+step*.49}" y="${Math.min(y(0),y(r.fcff))}" width="${step*.3}" height="${Math.max(1,Math.abs(y(0)-y(r.fcff)))}" fill="var(--accent)"/><text class="chart-year-label${i===0||i===rows.length-1||r.year%5===0?' chart-key-year':''}" x="${left+(i+.5)*step}" y="214" text-anchor="middle" fill="currentColor" font-size="14">${r.year}</text>`).join('')}<text x="8" y="${y(hi)+5}" fill="currentColor" font-size="14">${num(hi>=1000?hi/1000:hi,1)}${hi>=1000?'k':''}</text><text x="8" y="${y(lo)+5}" fill="currentColor" font-size="14">${num(Math.abs(lo)>=1000?lo/1000:lo,1)}${Math.abs(lo)>=1000?'k':''}</text></svg><div class="visual-legend"><span><i style="background:var(--chart-two)"></i>Operating profit</span><span><i style="background:var(--accent)"></i>Free cash flow</span></div><p class="micro">${v.enterprise>0?`Terminal value supplies ${pc(v.terminalShare)} of operating value.`:'Negative operating value is preserved.'} Annual values and reinvestment are in Tables.</p>`;
}
function refreshApprovedEvidence(){
 const host=$('#approved-evidence');if(!host)return;
 const field=historySelections.get(key()+':'+draft.step)||defaultHistoryField[draft.step],e=evidenceFor(field),identity=key()+'|'+draft.cutoff+'|'+field;
 for(const comparison of evidencePanel?.content.querySelectorAll('[data-live-evidence-comparison]')||[]){const k=comparison.dataset.liveEvidenceComparison;comparison.textContent=evidenceComparison(k===field?e:evidenceFor(k),evidenceAssumption(k),k);}
 if(host.getAttribute('data-identity')===identity){const comparison=host.querySelector('[data-approved-comparison]');if(comparison)comparison.textContent=evidenceComparison(e,evidenceAssumption(field),field);return;}
 host.setAttribute('data-field',field);host.setAttribute('data-identity',identity);host.innerHTML=renderApprovedEvidence(e,{key:field,assumption:evidenceAssumption(field)});
 const action=host.querySelector('[data-approved-history]');if(action)action.onclick=()=>{const source=app.querySelector(`[data-evidence-source="history-${field}"]`);if(source){for(const d of source.querySelectorAll('details'))d.open=true;openEvidence('history-'+field,action,{detail:true});}else{activeEvidenceName='approved-'+field;evidencePanel.open({title:e.title||'Reported context',html:historyPanel(field),invoker:action,key:activeEvidenceName,focus:true,reveal:false,restorePosition:false});for(const d of evidencePanel.content.querySelectorAll('details'))d.open=true;}};
}
function refreshApprovedCharts(value){
 const taxIssues=taxPathIssues(draft.taxPath,draft.assumptions.tax),taxStatus=$('#guided-tax-status');
 if(taxStatus)taxStatus.textContent=taxIssues.join(' ');
 for(const selector of ['[data-tax-year]','[data-tax-control]'])app.querySelectorAll(selector).forEach(el=>el.setAttribute('aria-invalid',String(taxIssues.length>0)));
 const horizon=draft.assumptions.years,growth=damodaranState.context?.config.operating.growth;
 const profile=draft.operatingProfile,explicit=profile?.explicitYears??1,mode=growth?.mode==='full-explicit'?'full-explicit':profile?.mode??'maintain';
 const stableYear=growth?.maturityYear??horizon,fadeStartYear=growth?.fadeStartYear;
 updateGrowthChart($('#approved-growth-path'),value?.rows,{stableYear:stableYear===fadeStartYear?stableYear+1:stableYear,forecastYears:horizon,explicitYears:explicit,fadeStartYear,mode,identity:key()});
 const marginChart=$('#guided-margin-chart');if(marginChart)marginChart.innerHTML=marginPathChartHTML(value?.rows?[{year:0,margin:value.damodaran.cleanBase.adjustedMargin0},...value.rows.map(r=>({year:r.year,margin:r.ebit/r.revenue}))]:[],{id:'guided-full-margin',source:'Year 0 is normalized current EBIT / revenue.'});
 publishPaths(value);
 const profit=$('#approved-profit-chart');updateProfitChart(profit,value?.rows,snapshot.currency);profit?.setAttribute('data-identity',key());refreshApprovedEvidence();
}
function guidedStress(key,value,shift){
 const candidate={...draft,assumptions:{...draft.assumptions,[key]:value}};
 if(key==='wacc'){
  candidate.assumptions.wacc=draft.assumptions.wacc;
  candidate.damodaran={...draft.damodaran,wacc:{...draft.damodaran?.wacc,waccShift:(draft.damodaran?.wacc?.waccShift??0)+shift}};
 }
 return valueGuided(candidate);
}
function updateGuidedQuote(referenceQuote,perShare){
 const reference=$('#guided-reference-quote'),comparison=$('#quote-comparison');
 const quote=referenceQuote??(company.referenceQuote?.date<=draft.cutoff?company.referenceQuote:null);
 const priced=quote?`${num(quote.price,2)} ${esc(quote.currency)} · ${esc(quote.date)}`:'';
 if(reference)reference.innerHTML=`${localizedText('guided.datedReferenceQuote')}${priced?` · ${priced}`:''}`;
 if(comparison){
  if(draft.quote.price!==null&&!referenceQuote)comparison.innerHTML=localizedText('guided.quoteInvalid');
  else if(!quote)comparison.innerHTML=localizedText('guided.quoteAsk');
  else if(!Number.isFinite(perShare))comparison.innerHTML=localizedText('guided.quotePartial',{price:num(quote.price,2),currency:quote.currency,date:quote.date});
  else comparison.innerHTML=localizedText('guided.quoteGap',{price:num(quote.price,2),currency:quote.currency,date:quote.date,gap:pc(perShare/quote.price-1)});
 }
}
function refreshDamodaranCompanions(){
 const {context,value}=damodaranState;
 if(!context||!value)return;
 const host=currentView==='result'?$('#guided-reverse-dcf'):currentView==='tables'?$('#guided-sensitivity-heatmap'):null;
 if(!host)return;
 const previous=host.querySelector('details')?.open;
 host.innerHTML=damodaranCompanionsHTML(currentView==='result'?'forecast':'tables',context,value);
 if(previous&&host.querySelector('details'))host.querySelector('details').open=true;
}
function renderResults(edit=false,refreshSimulation=true){
 const results=$('#guided-results'),visual=$('#guided-cashflow-visual');
 cancelMotion(results);cancelMotion(visual);
 let context,v;
 try{
  context=modelContext();
  v=calculateGuidedDamodaran(context,draft);
 }catch(e){
  damodaranState={context:context??damodaranState.context,value:null};formulaValue=null;refreshFormulas();
  if(context)publishDamodaranDetails();
  pathData(results,{'data-bridge':'null','data-sensitivity':'null'});refreshApprovedCharts(null);refreshCapitalDiagnostics(null,e.message);showAssumptionIssue(e.message,e.guardrails?.errors);
  if(visual)visual.innerHTML='<p class="error">Correct the highlighted inputs to see the operating path.</p>';
  const held=typeof releaseSimulation.withhold==='function';releaseSimulation.withhold?.(e.message);releaseSimulation();releaseSimulation=()=>{};
  if(simulationTimer!==null){clearTimeout(simulationTimer);simulationTimer=null;}
  results.innerHTML=`<div class="valuation-unavailable"><span class="eyebrow">MODEL NEEDS EVIDENCE</span><h2>Value withheld.</h2>${e.guardrails?damodaranGuardrailsHTML(e.guardrails,null):`<p>${esc(e.message)}</p>`}${currentClaimsEvidence(snapshot).map(x=>`<p class="claim-source"><a href="${esc(safeURL(x.sourceUrl))}" target="_blank" rel="noopener">${esc(x.sourceSection)} · original filing ↗</a></p>`).join('')}</div>`;
  if(!held)$('#simulation-lab').innerHTML='';
  for(const id of ['guided-reverse-dcf','guided-sensitivity-heatmap','forecast-detail'])if($('#'+id))$('#'+id).innerHTML='';
  updateGuidedQuote(context?.config.referenceQuote,null);prepareFlowTables(app);return;
 }
 const value=v.damodaran,{cleanBase,forecast,equityBridge,waccSchedule}=value;
 damodaranState={context,value};publishDamodaranDetails();formulaValue=v;refreshFormulas();
 showAssumptionIssue();refreshApprovedCharts(v);refreshCapitalDiagnostics(v);
 if(visual)visual.innerHTML=cashflowVisual(v);
 const partial=!Number.isFinite(v.perShare),equityFloor=!partial&&v.equity<0;
 results.innerHTML=`<div class="live-value"><div><span class="eyebrow">${partial?localizedText('guided.partialEquityValue'):equityFloor?'CONDITIONAL EQUITY FLOOR':'PROVISIONAL BASE CASE'}</span><div class="valuation-number">${num(v.perShare,2)}<span>${esc(snapshot.currency)}<small>${raw.adrRatio>1?'/ ordinary share':'/ share'}</small></span></div></div><div class="live-value-meta"><span>${v.rows.length}-year FCFF</span><b>${compactOperatingValue(v.enterprise,snapshot.currency)}</b><small>operating value</small></div></div>${damodaranGuardrailsHTML(value.guardrails,value)}${earningsUpdateNotice()}${!partial?`<details class="approved-summary-details"><summary>Case changes & claims</summary>${openingChange(v)}</details>`:''}${company.ticker==='NBIS'?`<details class="approved-claim-detail"><summary>Funding and operating scenarios</summary>${fundingDiagnostics(v)}</details>`:''}`;
 if(isFlexible()||hasCapitalRatioPath())results.innerHTML+=`<p class="valuation-timing-note"><span>${esc(timelineSummary())}</span></p>`;
 const clean=x=>Number.isFinite(x)?Number(x.toPrecision(10)):null;
 pathData(results,{'data-bridge':JSON.stringify({forecastPV:clean(v.forecastPV),terminalPV:clean(v.terminalPV),enterprise:clean(v.enterprise),equity:clean(v.equity),perShare:clean(v.perShare),years:v.rows.length,currency:snapshot.currency,revenue0:clean(cleanBase.revenue0),revenueN:clean(v.rows.at(-1)?.revenue),ebit0:clean(cleanBase.ebitAdj),ebitN:clean(v.rows.at(-1)?.ebit),reinvestment:clean(v.rows.reduce((sum,row)=>sum+row.reinvestment,0))})});
 const rows=[];
 if(!partial){
  const baseline={...draft.assumptions,wacc:waccSchedule.wacc1};
  for(const [key,step,relative] of [['growth',.02],['targetMargin',.02],['salesCapital',.2,true],['wacc',.01],['terminalGrowth',.005]]){
   if(!Number.isFinite(baseline[key]))continue;
   const at=sign=>{try{return guidedStress(key,relative?baseline[key]*(1+sign*step):baseline[key]+sign*step,sign*step).perShare}catch{return null;}};
   const low=at(-1),high=at(1);
   if(low===null&&high===null||Math.abs((low??v.perShare)-v.perShare)<1e-9&&Math.abs((high??v.perShare)-v.perShare)<1e-9)continue;
   rows.push({key,step,relative:!!relative,value:clean(baseline[key]),low:clean(low),high:clean(high)});
  }
 }
 pathData(results,{'data-sensitivity':JSON.stringify({base:clean(v.perShare),currency:snapshot.currency,rows})});
 if($('#stable-reinvestment'))$('#stable-reinvestment').textContent=pc(forecast.terminal.reinvestmentRate);
 updateGuidedQuote(value.referenceQuote,v.perShare);
 if($('#forecast-detail'))$('#forecast-detail').innerHTML=`<div class="detail-metrics"><div><span>Terminal PV share</span><b>${v.enterprise>0?pc(v.terminalShare):'Not meaningful'}</b></div><div><span>Common equity</span><b>${num(v.equity,0)}m</b></div></div>${company.ticker==='AAOI'?fundingDiagnostics(v):''}${table('Annual cash-flow forecast',['Year','Revenue','EBIT','Reinvestment','FCFF',localizedText('guided.annualNol'),localizedText('guided.annualInvestedCapital'),localizedText('guided.annualRoic'),'WACC'],v.rows.map(r=>[r.year,num(r.revenue),num(r.ebit),num(r.reinvestment),num(r.fcff),num(r.nolEnding),num(r.investedCapital),pc(r.impliedROIC),pc(r.wacc)]))}`;
 refreshDamodaranCompanions();prepareFlowTables(app);
 if(edit){updateFeedback(results.querySelector('.valuation-number'),results);updateFeedback(visual?.querySelector('svg'),visual);}
 if(simulationTimer!==null){clearTimeout(simulationTimer);simulationTimer=null;}
 if(!refreshSimulation)return;
 releaseSimulation.pending?.();
 const mount=()=>{
  releaseSimulation();
  const simulationDraft=draft;
  releaseSimulation=mountSimulation($('#simulation-lab'),snapshot,draft,{
   damodaranContext:{...context,baseValuation:value},animateChange:edit&&!firstMount,
   onConfigChange:config=>{if(draft!==simulationDraft)return;draft.simulationConfig=config;markDraftEdited(draft,'simulationConfig');store();},
  });
  firstMount=false;simulationTimer=null;
 };
 if(edit)simulationTimer=setTimeout(mount,120);else mount();
}

function go(step){
 const previous=draft.step;if(step!==previous)evidencePanel?.close({restoreFocus:false,restorePosition:false});cancelMotion($('#assumption-editor'));draft.step=Math.max(0,Math.min(7,step));store();
 const editor=$('#assumption-editor');editor.setAttribute?.('data-group',String(draft.step));editor.setAttribute?.('aria-labelledby','group-'+draft.step);
 app.querySelectorAll('[data-editor-group]').forEach(pane=>pane.hidden=Number(pane.dataset.editorGroup)!==draft.step);
 app.querySelectorAll('[data-step]').forEach(b=>{b.setAttribute?.('aria-selected',String(+b.dataset.step===draft.step));b.setAttribute?.('tabindex',+b.dataset.step===draft.step?'0':'-1')});
 refreshDiagnostics();refreshApprovedEvidence();if(draft.step===7)setWorkspaceView('tables');else if(currentView!=='inputs')setWorkspaceView('inputs');if(draft.step===6)renderResults(false,false);if(draft.step!==previous)enterPanel($('#editor-group-'+draft.step),step>=previous?1:-1);
}

function dataOptions(){return `<details id="current-data-options" class="data-options"><summary>Data coverage & imports <span>${localizedText('guided.dataCoverage',{count:library.companies.length})}</span></summary><p>Dated issuer/SEC financials, checked as of ${esc(library.asOf)}. No filing or quote refresh runs automatically. Unknown values stay missing; ADR currency conversion and specialist models require verified mappings.</p><p><a href="./data/provider-research.html" target="_blank" rel="noopener">Provider feasibility & rights ↗</a> · <a href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces" target="_blank" rel="noopener">SEC data documentation ↗</a></p><p class="micro">SEC data require server-side caching and audited mappings. No API account, key or backend is connected.</p><h3>Import a sourced company</h3><p class="micro">Local JSON only. Amounts/shares in millions, dated FY/TTM flows and explicit share basis. Imports are not uploaded; export to keep a copy.</p><label for="current-import-file">Company JSON</label><input id="current-import-file" type="file" accept=".json"><button id="current-template" class="quiet">Download schema ↓</button><p id="current-import-status" role="status"></p></details>`}
function bindImport(){
 $('#current-template').onclick=()=>download('current-company-schema.json',{ticker:'REPLACE',name:'Reviewed operating company',modelType:'operating-fcff',sector:'Nonfinancial operating sector',currency:'USD',currentSnapshotId:'REPLACE-FY',snapshots:[{id:'REPLACE-FY',snapshotMode:'annual-reference',periodEnd:'2025-12-31',filingDate:'2026-03-01',sourceUrl:'https://www.sec.gov/Archives/REPLACE',currency:'USD',revenue:null,EBIT:null,cash:null,debt:null,shares:null,shareBasis:'Specify economic common shares and split convention',sharesAsOf:'2025-12-31',valuationBlockers:['Cash, debt, leases, claims and dilution need judgment.'],backtestEligible:false}]});
 $('#current-import-file').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>2e6)throw Error('Use a JSON file smaller than 2 MB.');const c=JSON.parse(await f.text());if(typeof c.ticker!=='string'||typeof c.name!=='string'||!Array.isArray(c.snapshots)||!c.snapshots.length)throw Error('Expected ticker, name and a nonempty snapshots array.');if(!/^[A-Z0-9.-]{1,12}$/.test(c.ticker)||c.snapshots.some(s=>!s||typeof s.id!=='string')||new Set(c.snapshots.map(s=>s.id)).size!==c.snapshots.length)throw Error('Use a valid ticker and unique string snapshot IDs.');library.companies=library.companies.filter(x=>x.ticker!==c.ticker);c.researchImported=true;library.companies.push(c);choose(c.ticker,c.currentSnapshotId);$('#current-data-options').open=true;$('#current-import-status').textContent='Imported on this device. Missing facts and model constraints remain visible.'}catch(e){$('#current-import-status').textContent=e.message}};
}
try{
 const l=await fetch('./data/current-universe.json');if(!l.ok)throw Error('The sourced company library could not be loaded. Historical cases remain available.');library=await l.json();
 await Promise.all([preloadDefaults('guided').then(v=>{guidedDefaults=v}).catch(()=>{}),fetchBaseCases({fetcher:fetch}).then(v=>{baseCases=v}),Promise.all([['./data/company-history.json',v=>historyData=v],['./data/current-market-references.json',v=>marketReferences=v],['./data/damodaran-reference-tables.json',v=>referenceTables=v]].map(async([path,set])=>{try{const r=await fetch(path);if(r.ok)set(await r.json())}catch{}}))]);
 if(!Array.isArray(library.companies)||!library.companies.length)throw Error('No company records available.');let selection;try{selection=JSON.parse(localStorage.getItem('valuation-lab-guided-selection')||'null')}catch{}
 app.chooseCompany=choose;app.companyTickers=library.companies.map(c=>c.ticker);app.getCompanyDirectory=()=>library.companies.map(c=>({ticker:c.ticker,company:c.name,readiness:'ready'}));
 choose(selection?.ticker||'AAPL',selection?.id);window.dispatchEvent(new CustomEvent('valuation:guided-ready'));
}catch(e){app.innerHTML=`<div class="error">${esc(e.message)}</div>`}
