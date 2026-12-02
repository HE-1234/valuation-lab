import {applyTsmReceiptCorrection,tsmReceiptCorrectionHTML} from './tsm-receipt-correction.js';
import {withTsmDatedConversion} from './tsm-dated-conversion.js';
import {tsmDatedConversionHTML} from './tsm-dated-conversion-view.js';
import {analystAllocationEditorHTML,analystAllocationOutputHTML,enableAnalystAllocation,bindAnalystAllocation,refreshAnalystAllocationLocale,analystReviewedGateHTML} from './analyst-allocation-view.js';
import {basePeriodChoice,basePeriodSelectHTML,rebasedSelected,rebasedSummaryHTML} from './annual-base-period-view.js';
import {applyAllocationDefault} from './annual-allocation-defaults.js';
import {rebaseResearchPath} from './annual-base-period.js';
import {preloadDefaults} from './my-valuations.js';
import {myValuationsButtonHTML,mountMyValuations} from './my-valuations-view.js';
import {latestQuarterEvidenceHTML} from './latest-quarter-evidence.js';
import {displayNumber,precisionInputAttributes,readPrecisionInput,bindPrecisionInputs,setPrecisionInput} from './number-display.js';
import {currentResearchDraft as studioResearchDraft,loadCurrentResearchPreset as loadStudioResearchPreset,currentResearchPresetStatus as researchPresetStatus,terminalReviewFor,TERMINAL_REVIEW_PATH,terminalReviewedResearchDraft} from './current-research-defaults.js';
import {annualRevenueGrowthChartHTML,annualFCFFGrowthChartHTML} from './annual-revenue-growth-chart.js';
import {fetchCompanyCatalog,validateCompanyCatalog,filterUSCompanyCatalog,directoryEntries,resolveCompany} from './company-catalog.js';
import {refreshCompanyPicker,companyPickerHTML,pendingCompanyHTML,coverageHTML,bindCompanyPicker} from './company-catalog-view.js';
import {t, getLocale, onLocaleChange, localizedText} from './i18n.js';
import {annualLabel,annualTextHTML,annualAttribute,annualTableCellHTML,annualSetText,localizeAnnualPresentation,releaseAnnualPresentation} from './annual-localization.js';
import {marginPhaseControlsHTML,marginPathChartHTML} from './margin-path-view.js';
import {applyAnnualMarginPath,defaultAnnualMarginPath,annualMarginOverrides} from './annual-margin-path.js';
import {deriveAnnualGrowthHorizon} from './annual-growth-horizon.js';
import {annualCapitalDiagnostics} from './annual-capital-diagnostics.js';
import {getCurrentCapitalPreset} from './current-capital-presets.js';
import {enterPanel,cancelMotion,updateFeedback} from './motion.js';
import {prepareFlowTables} from './document-flow.js';
import {createContextualEvidencePanel} from './contextual-evidence.js';
import {formatMoneyMillions,formatTimestamp,compactAnnualPeriod,parseDisplayedNumber,comparisonText} from './display-format.js';
import {researchBridgeDefinition,calculateResearchBridge,researchBridgeSensitivity} from './research-claims.js';
import {RESEARCH_PATH,RESEARCH_VERSION,RESEARCH_STORAGE_PREFIX,researchDraftFor,restoreResearchDraft,loadAnnualResearchCase,calculateResearchOperating,terminalNormalizedDraft,researchTimingResult,exportResearchCase,researchDamodaranContext,setResearchDamodaranContext,researchStorageKey} from './research-model.js';
import {researchTextHTML} from './research-summaries.js';
import {fetchStudioPresets,studioPresetFor,STUDIO_PRESETS_PATH} from './studio-research-presets.js';
import * as terminalGrowthLink from './terminal-growth-link.js';
import {bindDamodaranStudio,damodaranAnnualLedgerHTML,damodaranCompanionsHTML,damodaranEditorHTML,damodaranGuardrailsHTML} from './damodaran-studio.js';
import {annualCasesFromUniverse,fetchReviewedAnnualCases,reviewedAnnualPreset} from './annual-company-library.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const num=(value,digits=1)=>displayNumber(value,digits,{missing:'Not computed'});
const pct=n=>finite(n)?`${num(n*100,2)}%`:'Not meaningful';
const amount=(n,c)=>esc(formatMoneyMillions(n,c));
const plain=n=>finite(n)?String(n):'';
const readableKey=key=>String(key??'Unknown').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ').replace(/^./,x=>x.toUpperCase());
function capitalScenarioEdited(d){
 if(!Object.hasOwn(d??{},'currentCapitalScenario'))return false;
 const preset=getCurrentCapitalPreset(d.ticker);
 return !preset||JSON.stringify(d.currentCapitalScenario)!==JSON.stringify(preset.scenario)||JSON.stringify(d.timing)!==JSON.stringify(preset.timing);
}
const annualScenarioLabel=d=>d?.selectedResearchScenario?'Selected Google case':d?.derivedForecast?'Derived analyst scenario':d?.userEdited?'Your annual scenario':capitalScenarioEdited(d)?'Your capital scenario':'Reviewed annual case';
function rationaleHTML(value){
 if(value===null||value===undefined)return '';
 if(Array.isArray(value))return `<ul>${value.map(item=>`<li>${rationaleHTML(item)}</li>`).join('')}</ul>`;
 if(typeof value==='object')return `<dl class="preset-reasoning">${Object.entries(value).filter(([key])=>key!=='sourceUrls').map(([key,item])=>`<dt>${annualTextHTML(readableKey(key))}</dt><dd>${rationaleHTML(item)}</dd>`).join('')}</dl>`;
 return annualTextHTML(value);
}
function terminalReviewHTML(d,ticker){
 const row=terminalReviewFor(ticker);if(!row)return '';
 const applied=!!d?.terminalGrowthReview;
 return `<section class="terminal-growth-review"><h3>${annualTextHTML('Terminal-growth review · October 18, 2026')}</h3><p>${annualTextHTML(applied?'Applied terminal-growth review':'Current research review available; saved inputs are retained.')}</p><p>${annualTextHTML(row.reason)}</p><p>${annualTextHTML('Analyst scenario judgment, not a Damodaran prescription or issuer forecast. Optional annual and terminal uncertainty is supported; the research default holds terminal growth fixed at the reviewed rate. Review date is not a new valuation date.')}</p>${row.recommendedTerminalGrowth!==row.currentTerminalGrowth?`<p>${annualTextHTML(row.transition)}</p>`:''}<p>${link('./data/terminal-growth-review-2026-10-18-v1.html#'+ticker,'Review sources and dated scope')} · ${link(TERMINAL_REVIEW_PATH,'JSON')} · ${annualTextHTML('Original frozen preset and annual source remain unchanged.')}</p></section>`;
}
export function researchPresetHTML(d,bundle,{error=null,ticker=d?.ticker,undoAvailable=false}={}){
 const available=studioPresetFor(bundle,ticker),p=d?.researchPreset;
 if(error)return `<div class="research-warning"><b data-i18n="annual.copy.3ef9bbf5efb7">Complete preset unavailable</b><p>${esc(error)} Existing annual inputs are retained; the complete preset cannot be applied.</p></div>`;
 if(!available)return '';
 const rationale=p?.rationale||available.rationale,config=d?.researchSimulationConfig;
 const current=p?researchPresetStatus(d,bundle):'Saved annual inputs retained · complete research preset available';
 const simulations=config?.drivers?table('Selected Monte Carlo assumptions; percentage-point shifts, investment as a multiple',['Driver','Family','Hyperparameters'],Object.entries(config.drivers).map(([key,rawSpec])=>{const spec=rawSpec&&typeof rawSpec==='object'?rawSpec:{};return [annualTextHTML(readableKey(key)),annualTextHTML(spec.type==='normal'?'Truncated normal':readableKey(spec.type)),Object.entries(spec).filter(([name])=>name!=='type').map(([name,value])=>`${annualTextHTML(readableKey(name))} ${esc(finite(value)?num(value*(key==='investmentMultiplier'?1:100),4):value)}${key==='investmentMultiplier'?'×':' pp'}`).join(' · ')]})):'';
 const sources=rationale?.sourceUrls||[],methodSources=p?.methodologySources||bundle.methodology?.damodaranSources||[];
 return `<section class="research-preset-context" aria-label="Complete research preset" data-i18n-aria-label="annual.copy.6a07842d7885"><div class="preset-heading"><div><span class="eyebrow">${localizedText("annual.research.date",{date:bundle.asOf})}</span><p id="research-preset-state">${annualTextHTML(current)}</p></div></div><p data-i18n="annual.copy.e96c7a4f4e69">Loads all annual, terminal, dated-claims and Monte Carlo inputs together. Full Undo preserves your prior case; notes stay.</p><details class="preset-rationale"><summary data-i18n="annual.copy.630f8635aa40">Why this complete case? · growth, capital and uncertainty</summary><p class="micro">${localizedText("annual.preset.version",{version:p?.version||bundle.version,date:p?.asOf||bundle.asOf,status:annualLabel(p?'Selected preset provenance; your edits remain visible in the controls below.':'The research preset has not replaced this saved draft.')})}</p><p>${annualTextHTML(rationale?.headline||'Company-specific annual economics and conditional uncertainty.')}</p><p><b data-i18n="annual.copy.202f8918c7a0">Revenue-growth duration:</b> ${localizedText("annual.preset.horizon",{years:rationale?.revenueGrowthHorizonYears??d?.forecastHorizonYears})}</p>${rationaleHTML(rationale)}${terminalReviewHTML(d,ticker)}<h3 data-i18n="annual.copy.d84be35a6f76">Model parameter reasoning</h3>${rationaleHTML(p?.parameterRationale||available.parameterRationale)}<h3 data-i18n="annual.copy.1148c513ae98">Monte Carlo settings and reasoning</h3>${simulations}${config?`<p>${localizedText("annual.preset.simulation",{trials:config.trials,seed:config.seed,bins:config.binCount,dependence:config.dependence,policy:config.capitalPolicy})}</p>`:''}${rationaleHTML(p?.simulationRationale||available.simulationRationale)}<p data-i18n="annual.copy.db24f9913803">These distributions are explicit analyst judgments. Their frequencies are conditional model outcomes, not calibrated probabilities. Independent draws are a simplifying assumption; the capital-response policy is a separate relationship.</p>${sources.length?`<ul>${sources.map(url=>`<li>${link(url,'Original research source')}</li>`).join('')}</ul>`:''}${methodSources.length?`<h3 data-i18n="annual.copy.b5b4ca9004f7">Primary methodology examples</h3><ul>${methodSources.map(source=>`<li>${link(source.url,source.title)}${source.use?` · ${annualTextHTML(source.use)}`:''}</li>`).join('')}</ul>`:''}<p>${link(`./data/studio-research-presets-2026-10-17-v1.html#${ticker}`,'Readable company preset report')} · ${link(STUDIO_PRESETS_PATH,'Complete preset and named alternatives (JSON)')}</p></details></section>`;
}
const link=(path,text)=>`<a href="${esc(path)}" target="_blank" rel="noopener">${annualTextHTML(text)} ↗</a>`;
const table=(caption,headers,rows)=>`<div class="research-table-scroll" tabindex="0" role="region" aria-label="${esc(annualLabel(caption))}"${annualAttribute("aria-label",caption)}><table class="research-table"><caption>${annualTextHTML(caption)}</caption><thead><tr>${headers.map(h=>`<th scope="col">${annualTextHTML(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((cell,i)=>i===0?`<th scope="row">${annualTableCellHTML(cell)}</th>`:`<td>${annualTableCellHTML(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const list=xs=>`<ul>${(xs||[]).map(x=>`<li>${annualTextHTML(typeof x==='string'?x:x.message||x.description||JSON.stringify(x))}</li>`).join('')}</ul>`;
const input=(key,value,label,{scale=1,step='any',min,max,group='annual',index}={})=>{
 const raw=finite(value)?value*scale:null,annual=group==='annual',capital=group==='current-capital',formatted=true;
 const digits=annual&&scale!==100?1:2,shown=formatted&&finite(raw)?num(raw,digits):plain(raw);
 return `<input type="${formatted?'text':'number'}" inputmode="decimal" data-research-input="${group}" data-field="${esc(key)}" data-scale="${scale}" ${index===undefined?'':`data-index="${index}"`} ${formatted?`data-raw="${plain(raw)}" data-display-digits="${digits}" ${annual?'aria-describedby="annual-edit-help"':''} title="${esc(t('annual.input.edit'))}"`:''} value="${shown}" step="${step}" ${min===undefined?'':`min="${min}"`} ${max===undefined?'':`max="${max}"`} aria-label="${esc(annualLabel(label))}" data-annual-label="${esc(label)}"${annualAttribute("aria-label",label)}>`;
};

// Presentation-only field feedback. Financial validators remain authoritative.
// Do not project aggregate funding, date-bridge or convergence failures onto cells.
const annualFieldMessages={
 finite:['Enter a finite number; blank is not zero.','请输入有限数值；空白不等于零。'],
 growth:['Use stable growth from 0% to 5%.','稳定增长率须为 0% 至 5%。'],
 margin:['Use a terminal margin above 0% and at most 100%.','终值利润率须大于 0% 且不超过 100%。'],
 tax:['Use terminal tax from 0% to 60%.','终值税率须为 0% 至 60%。'],
 wacc:['Use terminal WACC at most 100%.','终值 WACC 不得超过 100%。'],
 growthWacc:['Check both stable growth and terminal WACC: WACC must exceed growth.','请同时检查稳定增长率和终值 WACC：WACC 须高于增长率。'],
 growthRoic:['Check both stable growth and terminal ROIC: ROIC must exceed growth.','请同时检查稳定增长率和终值 ROIC：ROIC 须高于增长率。'],
 date:['Enter a valid scenario date.','请输入有效的情景日期。'],
 dateFloor:['Use a scenario date on or after the research information date.','情景日期须不早于研究信息日期。'],
 reason:['Explain the timing assumption, including an explicit zero.','请说明时点假设，包括明确填入零的依据。'],
 rate:['Use a stub discount rate above 0% and at most 100%.','短期折现率须大于 0% 且不超过 100%。']
};
const annualFieldMessage=key=>annualFieldMessages[key][getLocale()==='zh-Hans'?1:0];
export function annualFieldIssue(d,group,key,definition){
 const issue=(code,kind='local')=>({message:annualFieldMessage(code),kind});
 const value=group==='terminal'?d.terminal?.[key]:group==='timing'?d.timing?.[key]:d.bridgeInputs?.[key];
 if(group==='terminal'){
  if(!finite(value))return issue('finite');
  if(key==='growth'&&(value<0||value>.05))return issue('growth');
  if(key==='margin'&&(value<=0||value>1))return issue('margin');
  if(key==='taxRate'&&(value<0||value>.6))return issue('tax');
  if(key==='wacc'&&value>1)return issue('wacc');
  const terminal=d.terminal,relations=[];
  if(['growth','wacc'].includes(key)&&finite(terminal.growth)&&finite(terminal.wacc)&&terminal.wacc<=terminal.growth)relations.push(annualFieldMessage('growthWacc'));
  if(['growth','roic'].includes(key)&&finite(terminal.growth)&&finite(terminal.roic)&&terminal.roic<=terminal.growth)relations.push(annualFieldMessage('growthRoic'));
  return relations.length?{message:relations.join(' '),kind:'relationship'}:null;
 }
 if(group==='bridge'){
  if(!definition)return null;
  const actual=Object.hasOwn(d.bridgeInputs||{},key)?value:definition.default;
  // Unknown allowances are explicitly supported; missing-company funding evidence
  // is a model-level limitation, not a malformed number in every claim control.
  if(actual==null&&(d.incrementalResearch||definition.default===null||definition.allowUnknown))return null;
  if(!finite(actual))return issue('finite');
  if(finite(definition.min)&&actual<definition.min||finite(definition.max)&&actual>definition.max){
   const scale=definition.scale??(definition.max===1?100:1),unit=scale===100?'%':'';
   const low=finite(definition.min)?num(definition.min*scale,2)+unit:null,high=finite(definition.max)?num(definition.max*scale,2)+unit:null;
   return {message:getLocale()==='zh-Hans'?low&&high?`数值须为 ${low} 至 ${high}。`:low?`数值须不小于 ${low}。`:`数值须不大于 ${high}。`:low&&high?`Use a value from ${low} to ${high}.`:low?`Use a value at least ${low}.`:`Use a value at most ${high}.`,kind:'local'};
  }
 }
 if(group==='timing'){
  const timing=d.timing||{},validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
  const editableScenario=timing.mode==='as-of-scenario'&&!['AMD','MRVL','SNPS','CRDO','SNDK','ARM'].includes(d.ticker)&&!d.openingStub;
  if(key==='asOf'){
   if(!validDate(value))return issue('date');
   if(editableScenario&&value<d.informationAsOf)return issue('dateFloor');
  }
  if(key==='stubFCFF'&&(!finite(value)&&(value!==null||editableScenario)))return issue('finite');
  if(key==='reason'&&editableScenario&&!String(value||'').trim())return issue('reason');
  if(key==='stubDiscountRate'&&editableScenario&&validDate(timing.asOf)&&timing.asOf<d.discountOrigin&&(!finite(value)||value<=0||value>1))return issue('rate');
 }
 return null;
}
function syncAnnualFieldIssues(root,d,unified=false){
 const definitions=researchBridgeDefinition(d?.ticker,d)?.optionDefinitions||[];
 const controls=[...root.querySelectorAll('[data-research-input]'),...root.querySelectorAll('[data-research-text]')];
 for(const el of controls){
  const group=el.dataset.researchInput||'timing',key=el.dataset.field||el.dataset.researchText;
  if(!['terminal','bridge','timing'].includes(group)||!['asOf','reason'].includes(key)&&!el.dataset.researchInput)continue;
  const id=`annual-field-error-${group}-${key}`,issue=unified&&group==='terminal'?null:annualFieldIssue(d,group,key,definitions.find(field=>field.key===key));
  let message=root.querySelector('#'+id);
  if(!message){message=root.ownerDocument.createElement('small');message.id=id;message.className='annual-field-error';el.parentNode.insertBefore(message,el.nextSibling);}
  message.textContent=issue?.message||'';message.hidden=!issue;
  el.setAttribute('aria-invalid',String(!!issue));
  const descriptions=(el.getAttribute('aria-describedby')||'').split(/\s+/).filter(part=>part&&part!==id);
  if(issue)descriptions.push(id);
  if(descriptions.length)el.setAttribute('aria-describedby',descriptions.join(' '));else el.removeAttribute('aria-describedby');
  if(issue)el.setAttribute('data-annual-error-kind',issue.kind);else el.removeAttribute('data-annual-error-kind');
 }
}

function startingComparison(c,d,startingDraft,current,kind='operating'){
 if(!startingDraft)return '';
 try{
  const baseOperating=calculateResearchOperating(startingDraft),baseTiming=researchTimingResult(startingDraft,baseOperating),nowTiming=researchTimingResult(d,calculateResearchOperating(d));
  if(baseTiming.status!==nowTiming.status||baseTiming.date!==nowTiming.date)return '<p class="value-change comparison-unavailable" data-i18n="annual.copy.98afd8ef4487">Starting-case comparison is unavailable across different valuation dates or timing states.</p>';
  let starting=baseTiming.status==='incomplete'?baseOperating.enterprise:baseTiming.enterprise;
  if(kind==='share')starting=calculateResearchBridge(startingDraft,baseTiming.enterprise,{...(startingDraft.bridgeInputs||{}),calculationDate:baseTiming.date}).rawPerShare;
  if(!finite(starting)||!finite(current))return '';
  const text=comparisonText(current,starting,{money:kind==='operating',currency:d.currency,unit:kind==='share'?` ${d.currency} / ${d.currency==='TWD'?'ordinary share':'share'}`:'',label:'from starting case'});
  return `<p class="value-change" data-value-change="${kind}">${annualTextHTML(text)}</p>`;
 }catch{return '';}
}

function bridgeSensitivityHTML(d,timing){
 if(!finite(timing.enterprise))return '';
 try{
  const rows=researchBridgeSensitivity(d,timing.enterprise,{...(d.bridgeInputs||{}),calculationDate:timing.date});
  if(!rows.length)return '';
  return `<details><summary data-i18n="annual.copy.0650fd2b24cb">Named capital-allocation sensitivities</summary>${table('Common allocation per share; conditional source-date scenarios',['Scenario',`${d.currency} / share`],rows.map(r=>[esc(r.label),finite(r.rawPerShare)?num(r.rawPerShare,2):'Not computed']))}</details>`;
 }catch{return '';}
}
function capitalDiagnosticHTML(bridge,currency){
 if(!finite(bridge?.preclaimResidual))return '';
 return `<p class="research-warning capital-preclaim-diagnostic"><b>${annualTextHTML(bridge.preclaimResidual<0?'No positive common residual in this operating scenario, even before debt.':'Before-debt residual only; common-equity claims remain unresolved.')}</b> ${localizedText(finite(bridge.preclaimPerShare)?'annual.capital.remainingShare':'annual.capital.remaining',{amount:formatMoneyMillions(bridge.preclaimResidual,currency),value:num(bridge.preclaimPerShare,2),currency})}</p>`;
}
function capitalEvidenceHTML(c,d){
 const rows=c.annual.flatMap(r=>Object.entries(r.capitalComponents||{}).filter(([,v])=>finite(v)).map(([key,value])=>[String(r.year),esc(key.replace(/_/g,' ')),num(value,2)]));
 return `<details class="research-card" data-annual-analysis="capital"><summary data-i18n="annual.copy.8873ebaadb93">Original gross-to-net investment evidence</summary><p>${localizedText("annual.capital.evidence",{status:annualLabel(d.userEdited?'Your edited path may no longer reconcile to these original components.':'These components belong to the preserved reviewed case.')})}</p>${rows.length?table('Original capital components, company currency millions',['Year','Component','Amount'],rows):'<p data-i18n="annual.copy.10da721938b0">No complete annual gross-capex, D&A, lease and working-capital decomposition is supplied for this selected case. Its net-investment schedule is an analytical proxy, not proof of a maintenance budget.</p>'}<p class="micro" data-i18n="annual.copy.e1272fd1955a">Missing later components are unmodeled, not zero spending. Customer advances and finance-lease effects enter once under the linked company policy. SBC is already an economic cost in EBIT; its cash-funding addback does not raise economic FCFF.</p>${link(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#selected-case`,'Investment provenance and bounded gaps')}</details>`;
}

function negativeOperatingValueHTML(value){
 return value<0?'<p class="micro" data-i18n="annual.copy.68d3bf8a60b6">Negative operating value is preserved.</p>':'';
}

export function researchResultsHTML(c,d,{identityError=null,region='all',startingDraft=null}={}){
 if(identityError)return region==='analysis'?'':`<div class="error"><h2 data-i18n="annual.copy.14a7890834d5">Saved draft needs attention</h2><p>${annualTextHTML(identityError)}</p><p data-i18n="annual.copy.b55cc8f6c739">Your saved draft has been retained. Export it, or explicitly load the reviewed case. Undo restores the full previous draft.</p></div>`;
 try{
  const r=calculateResearchOperating(d),timing=researchTimingResult(d,r);
  if(r.valuation){
   const view={context:r.damodaranContext,value:r.valuation};
   if(region==='analysis')return `<div id="research-simulation-root"></div><div data-annual-analysis="calculations">${damodaranAnnualLedgerHTML(view.value)}</div>`;
   return annualDamodaranSummary(view,d);
  }
  const operating=timing.status==='incomplete'?r.enterprise:timing.enterprise;
  let bridge=null;
  try{if(timing.status!=='incomplete')bridge=withTsmDatedConversion(d,calculateResearchBridge(d,timing.enterprise,{...(d.bridgeInputs||{}),calculationDate:timing.date}));}catch(error){bridge={message:error.message};}
  const unit=d.currency==='TWD'?'ordinary share':'common share';
  const perShare=bridge?.rawPerShare;
  const card=`<div class="annual-summary-values"><section class="research-value annual-summary-value"><span class="eyebrow">${annualTextHTML(d.userEdited?'YOUR ANNUAL SCENARIO':'REVIEWED ANNUAL CASE')}</span><h2>${annualTextHTML(timing.status==='scenario'?'As-of operating scenario':'Forecast-origin operating value')}</h2><p class="research-big-value">${amount(operating,d.currency)}</p>${negativeOperatingValueHTML(operating)}${startingComparison(c,d,startingDraft,operating)}${researchPathDateHTML(timing.date??d.discountOrigin,d.informationAsOf,null,timing.status==='scenario'?'Scenario date':'Discount origin')}</section><section class="annual-summary-equity"><span class="eyebrow">${annualTextHTML('CONDITIONAL COMMON ALLOCATION')}</span>${finite(perShare)?`<p class="research-equity-value">${num(perShare,2)} <small>${esc(d.currency)} / ${annualTextHTML(unit)}</small></p>${startingComparison(c,d,startingDraft,perShare,'share')}`:analystReviewedGateHTML(d)||'<p class="annual-equity-incomplete" data-i18n="annual.copy.71007c369f03">Common-share value incomplete</p>'}${timing.status==='incomplete'?`<p class="research-warning"><b data-i18n="annual.copy.4fbf73ef45d4">As-of value not computed</b> · ${annualTextHTML('Origin value remains visible while the as-of bridge is incomplete.')}</p>`:''}${!finite(perShare)&&bridge?.message?`<p class="research-warning">${annualTextHTML('The operating calculation remains valid; the equity bridge needs correction.')}</p>`:''}${tsmDatedConversionHTML(bridge)}${capitalDiagnosticHTML(bridge,d.currency)}<button type="button" class="text-button" data-annual-evidence="result" data-i18n="annual.copy.aa47d69b057a">Value &amp; limitations</button></section></div>`;
  const details=`${latestQuarterEvidenceHTML(c)}${timing.message?`<p>${annualTextHTML(timing.message)}</p>`:''}${!finite(perShare)&&bridge?.message?`<p>${annualTextHTML(bridge.message)}</p>`:''}${list([...(r.warnings||[]),...(bridge?.warnings||[])])}${bridgeSensitivityHTML(d,timing)}`;
  if(region==='summary')return card+`<div class="annual-evidence-store" hidden><div id="annual-result-evidence">${details}</div></div>`;
  const rows=r.rows.map(row=>[String(row.year),num(row.revenue),num(row.ebit),num(row.taxes??row.tax),num(row.nopat),num(row.reinvestment),num(row.fcff),pct(row.wacc),num(row.pv)]);
  const analysis=`<div id="research-simulation-root"></div><section class="research-card" data-annual-analysis="transition">${list(r.warnings)}${annualNormalizeButtonHTML()}</section>${capitalEvidenceHTML(c,d)}<section class="research-card" data-annual-analysis="calculations">${table('Every annual cash flow and terminal calculation',['Year','Revenue','EBIT','Operating tax','NOPAT','Net investment','FCFF','WACC','Present value'],rows)}</section>`;
  return region==='analysis'?analysis:card+details+analysis;
 }catch(error){return region==='analysis'?'<div id="research-simulation-root"></div>':`<div class="error" role="status"><h2 data-i18n="annual.copy.b4738b0f4ca1">Check the edited annual inputs</h2><p>${annualTextHTML(error.message)}</p><p data-i18n="annual.copy.6e4c2cadb004">Results are withheld until the inputs are valid. Your draft is retained.</p></div>`;}
}

export function researchEditorHTML(c,d,view=null){
 if(!d||!Array.isArray(d.annual)||!d.terminal)return '<p class="error" data-i18n="annual.copy.76c4f512e083">This saved draft cannot be edited safely. Export it or explicitly load the reviewed case.</p>';
 const fields=[['revenue',`Revenue · ${d.currency}m`,1],['margin','EBIT margin %',100],['taxRate','Operating tax %',100],['reinvestment',`${d.operatingCashFunding?'Investment before cash-reserve change':'Net investment'} · ${d.currency}m`,1],['wacc','WACC %',100]];
 const tfields=[['growth','Stable revenue growth %'],['margin','Terminal EBIT margin %'],['taxRate','Terminal tax %'],['roic','Terminal ROIC %'],['wacc','Terminal WACC %']];
 const forecastAnchor=d.anchor.kind==='management_full_year_forecast';
 const html=`<section class="research-card research-schedule" aria-labelledby="annual-schedule-title"><div class="schedule-heading"><div><span class="eyebrow" data-i18n="annual.copy.1ed6de3645a5">EDIT THE BUSINESS PATH</span><h2 id="annual-schedule-title" data-i18n="annual.copy.dd5e068c36f2">Annual assumptions</h2></div><span class="auto-status" data-i18n="annual.copy.6f42cc29eede">Updates live</span></div><p data-i18n="annual.copy.3ced67d9779b">Revenue levels are independent inputs. Changing one year leaves later years unchanged. Net investment is deducted once.</p>${view?.context?annualFilingAnchorHTML(view.context.snapshot,d.currency):`<div class="annual-anchor"><b>${annualTextHTML(forecastAnchor?'Management forecast anchor':'Reported / source-derived anchor')} · ${annualTextHTML(d.anchor.period)}</b><span>${localizedText("annual.anchor.revenue",{revenue:num(d.anchor.revenue,1),currency:d.currency})}${finite(d.anchor.EBIT)&&d.anchor.revenue>0?` · ${localizedText("annual.anchor.margin",{margin:pct(d.anchor.EBIT/d.anchor.revenue)})}`:''}</span><a href="${esc(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#facts`)}" target="_blank" rel="noopener" data-i18n="annual.copy.eabfe6819374">Original evidence ↗</a></div>`}<p id="annual-edit-help" class="micro">${localizedText("annual.schedule.help",{currency:d.currency})}</p>${table(`Editable annual schedule · ${d.currency} millions; rates in percent`,['Year',...fields.map(x=>x[1])],d.annual.map((r,i)=>[`<span>${localizedText("annual.year",{year:r.year})}</span><small title="${esc(r.period)}">${annualTextHTML(compactAnnualPeriod(r))}</small>`,...fields.map(([key,label,scale])=>input(key,r[key],`Year ${r.year} ${label}`,{scale,index:i}))]))}<details class="period-convention"><summary data-i18n="annual.copy.8305f2aab5f1">Period convention and original labels</summary><p>${annualTextHTML(d.anchor.classification)} ${localizedText("annual.anchor.firstPeriod",{period:annualLabel(d.anchor.firstModeledPeriod)})} ${annualTextHTML(d.anchor.fiscalCalendarCaution||'Calendar-year periods.')}</p>${table('Original source period labels',['Model year','Original period'],d.annual.map(r=>[localizedText('annual.year',{year:r.year}),`<span data-original-source title="${esc(r.period)}">${annualTextHTML(r.period)}</span>`]))}<p data-i18n="annual.copy.711cf2ffaa08">Investment includes capital spending less D&amp;A and operating working-capital / lease effects where separately modeled.</p></details><details class="terminal-editor"><summary data-terminal-summary>${localizedText("annual.terminal.summary",{growth:pct(d.terminal.growth),wacc:pct(d.terminal.wacc)})}</summary><div class="research-field-grid">${tfields.map(([key,label])=>`<label>${annualTextHTML(label)}${input(key,d.terminal[key],label,{group:'terminal',scale:100})}</label>`).join('')}</div></details><p class="micro" data-i18n="annual.copy.43e657da99e2">Capital-component reconciliations describe the original researched path. After editing investment or margin, check the source economics again; the model does not manufacture a replacement gross-capex budget.</p></section>
 <details class="research-card" data-annual-section="timing"><summary data-i18n="annual.copy.39ecbd08229e">Valuation date and partial-year cash flow</summary><label for="research-timing-mode" data-i18n="annual.copy.8db36da76efa">Value basis</label><select id="research-timing-mode" data-research-select="timing"><option value="origin" ${d.timing?.mode==='origin'?'selected':''} data-i18n="annual.copy.d3b1605ba809">Forecast-origin value · no timing assumption</option><option value="as-of-scenario" ${d.timing?.mode==='as-of-scenario'?'selected':''} data-i18n="annual.copy.84187f695342">Explicit as-of timing scenario</option></select><p>${annualTextHTML(forecastAnchor?'The revenue base is management’s FY2026 forecast. It is not an observed TTM period. The remaining October 17–December 31 FCFF must be added and the whole future stream discounted over the extra stub interval.':'The annual stream begins at the reported anchor. An October value must remove already-elapsed FCFF before discounting the remaining stream from October.')}</p><div class="research-field-grid"><label><span data-i18n="annual.copy.ddef9e5a6ef4">Scenario date</span><input id="research-asof" type="date" value="${esc(d.timing?.asOf||'2026-10-17')}" data-research-text="asOf" min="2026-10-17"></label><label>${localizedText('annual.timing.millions',{label:annualLabel(forecastAnchor?'Remaining pre-origin FCFF':'Already-elapsed first-year FCFF')})}${input('stubFCFF',d.timing?.stubFCFF,forecastAnchor?'Remaining pre-origin FCFF':'Already elapsed FCFF',{group:'timing'})}</label>${forecastAnchor||d.ticker==='SNPS'?`<label>${localizedText('annual.timing.stubRate')}${input('stubDiscountRate',d.timing?.stubDiscountRate,'Stub discount rate percent',{group:'timing',scale:100})}</label>`:''}</div><label for="research-stub-reason" data-i18n="annual.copy.8626ad6f42a0">Source or explicit timing assumption</label><textarea id="research-stub-reason" rows="3" data-research-text="reason">${esc(d.timing?.reason||'')}</textarea><p class="micro" data-i18n="annual.copy.1ef724ceedd8">Blank stays unknown. Entering zero is a substantive assumption and needs an explanation. Calendar proration, if chosen, is an analyst assumption; no realized cash flow is inferred. Dated equity-bridge balances need their own roll-forward.</p></details>
 <details class="research-card" data-annual-section="differences"><summary data-i18n="annual.copy.769b1416b333">How Year-by-year differs from Guided</summary><p data-i18n="annual.copy.42226c5b3513">Guided generates a path from broad assumptions. Year-by-year exposes individual annual inputs. Both use discounted cash flow, but their assumption paths are separate and are not synchronized. These annual research cases use reviewed company-specific revenue and margin schedules, direct annual investment, company-specific revenue-growth horizons and dated claim adjustments. Those changes can materially change value without any stock-price target.</p><p data-i18n="annual.copy.041d76567b5b">MU keeps investing during declining sales. AAOI and NBIS start from explicitly forecast FY2026 anchors. AMZN and GOOG use capital/funding reconciliations. Terminal transitions and uncertainty are shown separately rather than hidden in a smooth curve.</p><p class="micro" data-i18n="annual.copy.9df79ba38040">Annual Monte Carlo uses the explicit investment-response policy selected in its controls. The complete preset includes explicit company-specific uncertainty assumptions. Fixed zero-offset stresses reproduce the deterministic case; uncertainty and parameter relationships remain analyst judgments. The Guided simulation remains separate.</p></details>`;
 return html;
}

// This editor changes only the explicit scenario. It never manufactures missing
// claim rows, sources, financing events or reconciliation dates.
function capitalScenarioEditorHTML(c,d){
 const scenario=d.currentCapitalScenario,preset=getCurrentCapitalPreset(c.ticker);
 const load=preset?'<button class="quiet" data-research-action="load-current-capital" data-i18n="annual.copy.7ef4f524ecd7">Use researched capital scenario</button><p class="micro" data-i18n="annual.copy.f35b8308e974">Loads dated capital and matching timing only. Annual operating edits and notes stay; Undo last load restores the previous case.</p>':'';
 if(!scenario||typeof scenario!=='object'||Array.isArray(scenario))return `<p class="research-warning" data-i18n="annual.copy.c2a24922fb18">The saved capital scenario needs correction. Its original data is retained for export.</p>${load}`;
 const numberControl=(path,value,label,min=0)=>`<label>${annualTextHTML(label)}${input(path,value,label,{group:'current-capital',min:min===null?undefined:min})}</label>`;
 const amounts=(rows,path,label)=>Array.isArray(rows)?rows.map((row,index)=>!row||typeof row!=='object'?'<p class="research-warning" data-i18n="annual.copy.aa497cf585a7">Malformed retained claim row; export or reload the capital scenario.</p>':scenario.optionPricing&&['aaoi-note','aaoi-warrant'].includes(row.id)?'':`${numberControl(`${path}.${index}.amount`,row.amount,row.label||row.id, path==='cashAdjustments'?null:0)}<p class="micro">${esc(row.valuationDate||row.date||'')} · ${esc(row.treatment||row.kind||label)}. ${esc(row.rationale||'')}</p>`).join(''):'';
 const pricing=scenario.optionPricing;
 const optionControls=pricing?`<h4 data-i18n="annual.copy.b3621a17092f">Option-inclusive claim approximation</h4><div class="research-field-grid">${[['volatility','Volatility assumption',100],['creditSpread','Credit spread assumption',100],['riskFreeRate','Risk-free rate proxy',100],['dividendYield','Dividend yield assumption',100],['warrantShares','Existing customer warrant shares · millions',1]].map(([key,label,scale])=>`<label>${annualTextHTML(label)}${scale===100?' · %':''}${input('optionPricing.'+key,pricing[key],label,{group:'current-capital',scale,min:0})}</label>`).join('')}</div><p class="micro" data-i18n="annual.copy.8ce9fd8e6fc6">Note and customer-warrant claims are recalculated with operating value in every valuation and simulation draw. Historical 80% volatility is a selected assumption, not current observed volatility. Do not add conversion shares, exercise shares or proceeds again.</p><details><summary data-i18n="annual.copy.dc135bf053af">Contract terms held fixed</summary>${rationaleHTML(Object.fromEntries(Object.entries(pricing).filter(([key])=>!['volatility','creditSpread','riskFreeRate','dividendYield','warrantShares'].includes(key))))}</details>`:'';
 const award=scenario.existingAwardSensitivity;
 const awardControls=award?`<label><span data-i18n="annual.copy.29aa85c8dfa8">Existing employee-award treatment</span><select data-capital-award-method>${[['none','No quantified award adjustment'],['gross-shares','Gross existing-award shares'],['claim','Existing-award value claim']].map(([key,label])=>`<option value="${key}" ${award.method===key?'selected':''}>${annualTextHTML(label)}</option>`).join('')}</select></label><div data-capital-award-panel="gross-shares" ${award.method==='gross-shares'?'':'hidden'}>${numberControl('existingAwardSensitivity.shares',award.shares,'Existing award shares · millions')}</div><div data-capital-award-panel="claim" ${award.method==='claim'?'':'hidden'}>${numberControl('existingAwardSensitivity.claim',award.claim,'Existing award claim · millions')}</div><p class="micro">${esc(award.rationale)} Shares and claim value are mutually exclusive. Selecting another treatment resets the inactive adjustment to zero; Undo edit restores it.</p>`:'';
 const events=Array.isArray(scenario.events)?scenario.events.map((event,index)=>!event||typeof event!=='object'?'<p class="research-warning" data-i18n="annual.copy.038a4d8da552">Malformed retained event; export or reload the capital scenario.</p>':`<section><h4>${esc(event.label||event.id)} · ${esc(event.date)}</h4><p class="micro">Completed ${esc(event.kind)}. ${esc(event.rationale)}</p><div class="research-field-grid">${numberControl(`events.${index}.sharesAdded`,event.sharesAdded,'Completed event shares · millions')}${event.kind==='equity-issuance'?numberControl(`events.${index}.issuePrice`,event.issuePrice,'Completed issue price')+numberControl(`events.${index}.fees`,event.fees,'Completed issue fees · millions'):event.kind==='debt-funding'?numberControl(`events.${index}.cashReceived`,event.cashReceived,'Completed debt cash received · millions'):''}${amounts(event.claimsAdded,`events.${index}.claimsAdded`,'New existing claim')}</div></section>`).join(''):'';
 return `<details class="research-card" open><summary data-i18n="annual.copy.1a6e622337f3">Current capital scenario · editable assumptions</summary><p class="micro">${localizedText("annual.capital.asOf",{date:scenario.asOf,currency:scenario.currency})}</p><div class="research-field-grid">${numberControl('baseline.commonShares',scenario.baseline?.commonShares,'Reference common shares · millions')}${numberControl('baseline.cash',scenario.baseline?.cash,'Reference cash · millions')}${numberControl('operatingCashReserve',scenario.operatingCashReserve,'Operating cash reserve · millions')}</div><h4 data-i18n="annual.copy.4d6bdc555e36">Existing claims and nonoperating assets</h4><div class="research-field-grid">${amounts(scenario.baseline?.claims,'baseline.claims','Existing claim')}${amounts(scenario.nonoperatingAssets,'nonoperatingAssets','Nonoperating asset')}</div>${scenario.cashAdjustments?.length?`<h4 data-i18n="annual.copy.8a843712e795">Cash roll-forward assumptions</h4><div class="research-field-grid">${amounts(scenario.cashAdjustments,'cashAdjustments','Cash adjustment')}</div>`:''}${events}${optionControls}<h4 data-i18n="annual.copy.656598323965">Existing employee awards</h4>${awardControls}<p class="micro" data-i18n="annual.copy.a9c5c6d26fc5">Future cash use is already deducted through negative FCFF. Future fundraising shares and a second funding-deficit deduction are not added automatically. These controls describe existing capital and completed financing; changes are analyst assumptions.</p><details><summary data-i18n="annual.copy.1ebe4d51f4db">Capital scenario sources and limitations</summary><p>${annualTextHTML(scenario.rationale)}</p><p class="micro">${localizedText("annual.capital.references",{cashDate:scenario.baseline?.cashDate??"",shareDate:scenario.baseline?.shareDate??""})}</p><p class="micro" data-i18n="annual.copy.ab2bada493ed">Reference-case rationale below describes the researched starting assumptions. Edited controls and the current result above take precedence.</p>${d.currentCapitalProvenance?.reportPath?`<p>${link(d.currentCapitalProvenance.reportPath,'Read the dated capital scenario review')}</p>`:''}${rationaleHTML(d.currentCapitalProvenance||{})}${(d.currentCapitalProvenance?.sourceUrls||[]).map(url=>link(url,'Original source')).join(' · ')}${list(scenario.unresolved||[])}${(Array.isArray(scenario.sources)?scenario.sources:[]).filter(source=>source&&(typeof source==='string'||typeof source.url==='string')).map(source=>link(typeof source==='string'?source:source.url,typeof source==='string'?'Capital source':source.label||source.date||'Capital source')).join(' · ')}</details>${load}</details>`;
}
export function researchClaimsEditorHTML(c,d){return tsmReceiptCorrectionHTML(d)+analystAllocationEditorHTML(d)+reviewedResearchClaimsEditorHTML(c,d);}
function reviewedResearchClaimsEditorHTML(c,d){
 if(Object.prototype.hasOwnProperty.call(d||{},'currentCapitalScenario'))return capitalScenarioEditorHTML(c,d);
 const definition=researchBridgeDefinition(c.ticker,d);if(!definition)return '';
 const controls=definition.optionDefinitions.map(field=>{
  const value=Object.prototype.hasOwnProperty.call(d.bridgeInputs||{},field.key)?d.bridgeInputs[field.key]:c.incrementalResearch?null:field.default;
  if(field.type==='select')return `<label>${annualTextHTML(field.label)}<select data-research-claim-select="${esc(field.key)}">${field.values.map(v=>`<option value="${esc(v)}" ${v===value?'selected':''}>${annualTextHTML(v)}</option>`).join('')}</select></label>`;
  const scale=field.scale??(field.max===1?100:1),label=field.label+(scale===100?' · %':field.unit?' · '+field.unit:'');
  return `<label>${annualTextHTML(label)}${input(field.key,value,label,{group:'bridge',scale,min:field.min==null?undefined:field.min*scale,max:field.max==null?undefined:field.max*scale})}${value===null?'<small data-i18n="annual.copy.054c3155e34e">Required amount is unknown; blank does not mean zero.</small>':''}</label>`;
 }).join('');
 const currentLoad=getCurrentCapitalPreset(c.ticker)?'<button class="quiet" data-research-action="load-current-capital" data-i18n="annual.copy.7ef4f524ecd7">Use researched capital scenario</button><p class="micro" data-i18n="annual.copy.4023beb4fa7a">Loads dated capital and matching timing only; operating edits stay. Undo last load restores the previous case.</p>':'';
 return `<details class="research-card"><summary data-i18n="annual.copy.4df93dbf8d25">Equity-bridge assumptions and sensitivities</summary><p>${localizedText("annual.claims.references",{capitalDate:definition.referenceDate,shareDate:definition.shareDate})}</p><div class="research-field-grid">${controls}</div><p>${link(definition.sourceUrl,'Original capital-reference source')} · ${link(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#claims`,'Complete claims register')}</p>${c.ticker==='LITE'?`<p>Fresh June defaults use 6,052.9 of disclosed note fair-value adjustment above principal and approximately 200 of capped-call value. Saved numbers and explicit blanks are retained. ${d.bridgeReviewVersion==='legacy-preserved-v1'?'This older saved draft keeps its prior unknown/entered note adjustment and prior call-credit assumption until you choose to load the reviewed values. ':''}${link(definition.reviewPath,'Read the dated bridge review')}</p><button class="quiet" data-research-action="load-bridge" data-i18n="annual.copy.f0929288aa30">Load reviewed June bridge values</button><p class="micro" data-i18n="annual.copy.e782c59a22c2">This changes only the two LITE claim values above. Undo last load restores the full previous draft. The principal-only stress and any other edits stay explicit assumptions.</p>`:''}<p class="micro" data-i18n="annual.copy.80256f8ddadb">Edits update only this annual research draft. Clearing a claim amount leaves it unknown.</p>${currentLoad}</details>`;
}


export function researchOverviewHTML(library){
 const rows=library.companies.map(c=>[`<button type="button" class="text-button" data-research-company="${esc(c.ticker)}">${esc(c.ticker)}</button>`,esc(c.valuationTiming.discountOrigin),esc(c.currency),c.annual.length]);
 return `<details class="research-card"><summary>${annualTextHTML('Reviewed cases · source-specific dates')}</summary>${table('Reviewed annual research overview',['Company','Forecast origin','Currency','Years'],rows)}</details>`;
}

export function researchWorkspaceSummaryHTML(c,d,{identityError=null,startingDraft=null}={}){
 return researchResultsHTML(c,d,{identityError,region:'summary',startingDraft});
}
export function researchPathHTML(c,d,view={}){
 try{
  if(view.error)throw view.error;
  const r=view.operating??calculateResearchOperating(d),values=r.rows.flatMap(row=>[row.nopat,row.reinvestment,row.fcff]),low=Math.min(0,...values),high=Math.max(1,...values),span=high-low||1;
  const unified=Boolean(r.valuation),anchor=unified?{revenue:r.valuation.cleanBase.revenue0,period:view.context?.snapshot.periodEnd}:d.anchor;
  const x=i=>90+i*588/Math.max(1,r.rows.length-1),y=v=>226-(v-low)/span*188;
  const axisQuantity=value=>{const magnitude=Math.abs(value);return magnitude>=1e12?value.toExponential(1):magnitude>=1e9?num(value/1e9,1)+'b':magnitude>=1e6?num(value/1e6,1)+'m':magnitude>=1e3?num(value/1e3,1)+'k':num(value,0);};
  const series=[['fcff','Free cash flow'],['nopat','Operating profit after tax'],['reinvestment','Net investment']];
  const line=key=>r.rows.map((row,i)=>`${i?'L':'M'}${x(i).toFixed(2)},${y(row[key]).toFixed(2)}`).join(' ');
  const labels=[0,Math.floor((r.rows.length-1)/2),r.rows.length-1];
  return `<div class="annual-path-heading"><div><span class="eyebrow">${localizedText('annual.chart.scenario',{scenario:annualLabel(d.derivedForecast?'DERIVED ANALYST SCENARIO':'BASE CASE'),currency:d.currency})}</span><h2 data-i18n="annual.copy.b1fd4983a224">The operating path</h2></div><button type="button" class="text-button" data-annual-evidence="calculations" data-i18n="annual.copy.c4f79935b403">Exact cash flows</button></div><div class="annual-path-legend">${series.map(([key,label])=>`<span class="annual-series-${key}">${annualTextHTML(label)}</span>`).join('')}</div><svg class="annual-path-chart" viewBox="0 0 720 270" role="img" aria-labelledby="annual-chart-title annual-chart-description"><title id="annual-chart-title" data-i18n="annual.chart.title" data-i18n-params="${esc(JSON.stringify({ticker:c.ticker}))}">${esc(t("annual.chart.title",{ticker:c.ticker}))}</title><desc id="annual-chart-description" data-i18n="annual.chart.description" data-i18n-params="${esc(JSON.stringify({years:r.rows.length,currency:d.currency}))}">${esc(t("annual.chart.description",{years:r.rows.length,currency:d.currency}))}</desc>${[low,(low+high)/2,high].map(value=>`<line class="annual-chart-grid" x1="90" x2="678" y1="${y(value)}" y2="${y(value)}"/><text x="80" y="${y(value)+4}" text-anchor="end" font-size="16">${axisQuantity(value)}</text>`).join('')}<line class="annual-chart-zero" x1="90" x2="678" y1="${y(0)}" y2="${y(0)}"/>${series.map(([key])=>`<path class="annual-series-${key}" d="${line(key)}" fill="none" vector-effect="non-scaling-stroke"/>`).join('')}${labels.map(index=>`<text x="${x(index)}" y="252" text-anchor="middle" font-size="16" data-i18n="annual.chart.year" data-i18n-params="${esc(JSON.stringify({year:r.rows[index].year}))}">${esc(t("annual.chart.year",{year:r.rows[index].year}))}</text>`).join('')}</svg>${annualRevenueGrowthChartHTML(r.rows,{anchor,terminalGrowth:r.terminal.growth})}${annualFCFFGrowthChartHTML(r.rows)}<div class="research-stat-grid annual-path-stats"><div><span data-i18n="annual.copy.0ac271c9643b">Full calculation</span><b>${localizedText("annual.results.years",{years:r.rows.length})}</b></div><div><span data-i18n="annual.copy.a09e7d48d743">Terminal PV / origin EV</span><b>${pct(r.terminalShare)}</b></div><div><span data-i18n="annual.copy.13251a8f2c3a">Peak economic deficit</span><b>${amount(r.peakEconomicDeficit,d.currency)}</b></div></div><p class="annual-path-note">${d.derivedForecast&&!d.derivedForecast.revenuePathPreserved?localizedText('annual.chart.selectedHorizon',{horizon:d.derivedForecast.growthMaturityYear,years:r.rows.length}):''}${localizedText("annual.path.negativeYears",{years:r.negativeFCFFYears})}</p>${marginPathChartHTML(unified?[{year:0,margin:r.valuation.cleanBase.adjustedMargin0},...r.rows]:[...(d.marginPath?.startingMarginSource?[{year:0,margin:d.marginPath.startMargin}]:finite(d.anchor.EBIT)&&d.anchor.revenue>0?[{year:0,margin:d.anchor.EBIT/d.anchor.revenue}]:[]),...d.annual.map(row=>({year:row.year,margin:row.margin}))],{id:'annual-full-margin',source:d.marginPath?.startingMarginSource?.label||'Annual forecast margins; no missing historical margin is inferred.'})}<div class="annual-result-actions"><button type="button" class="text-button" data-annual-evidence="transition">${localizedText(r.warnings.length?(r.warnings.length===1?'annual.chart.reviewOne':'annual.chart.reviewMany'):'annual.chart.inspect',{count:r.warnings.length})}</button><button type="button" class="text-button" data-annual-evidence="sources" data-i18n="annual.copy.fe2d25915847">Research &amp; sources</button></div>`;
 }catch(error){return `<div class="annual-chart-empty" role="status"><h2 data-i18n="annual.copy.462a9abeb0bd">Check the annual assumptions</h2><p>${error.guardrails?damodaranGuardrailsHTML(error.guardrails):annualTextHTML(error.message)}</p><p data-i18n="annual.copy.7c0aceec1078">The draft is retained. The path returns when every required input is valid.</p></div>`;}
}
const annualFieldGroups=[
 {key:'growth',title:'Revenue & growth',fields:[['growth','Revenue growth %',100],['revenue','Revenue',1]]},
 {key:'profitability',title:'Margin & tax',fields:[['margin','EBIT margin %',100],['taxRate','Operating tax %',100]]},
 {key:'capital',title:'Investment & discounting',fields:[['reinvestment','Net investment',1],['wacc','WACC %',100]]}
];
export function annualGrowthHorizonHTML(c,d){
 const p=d.derivedForecast,source=p?.sourceForecastHorizonYears??c.forecastHorizonYears;
 return `<section class="annual-growth-horizon" aria-label="Revenue stability horizon" data-i18n-aria-label="annual.copy.64345398e6c6"><label for="annual-growth-horizon" data-i18n="annual.copy.9624b3f2b926">Revenue reaches stable growth in</label><select id="annual-growth-horizon" aria-describedby="annual-growth-horizon-help"><option value="current" ${p?'disabled':'selected'} data-i18n="annual.copy.63e40f22d443">Current path</option>${[10,15,20].map(year=>`<option value="${year}" ${p?.growthMaturityYear===year?'selected':''} data-i18n="annual.results.years" data-i18n-params="${esc(JSON.stringify({years:year}))}">${esc(t("annual.results.years",{years:year}))}</option>`).join('')}</select><p id="annual-growth-horizon-help" class="micro">${localizedText('annual.horizon.summary',{source,years:d.annual.length})} ${p?localizedText('annual.horizon.selected',{horizon:p.growthMaturityYear,early:p.explicitEarlyYears}):localizedText('annual.horizon.choose')} ${localizedText('annual.horizon.separate')} ${p&&d.annual.length>p.growthMaturityYear?localizedText('annual.horizon.longer',{horizon:p.growthMaturityYear,years:d.annual.length}):''}</p>${p?`<p class="annual-derived-label"><b data-i18n="annual.copy.2a6fd091a118">Derived analyst scenario</b><span data-i18n="annual.copy.1230dac4879f"> · original research unchanged</span></p><label for="annual-marginal-sales-capital" data-i18n="annual.copy.17b202272b50">Marginal sales / capital · ×</label><input id="annual-marginal-sales-capital" type="text" inputmode="decimal" data-precision-grammar="annual" ${precisionInputAttributes(p.marginalSalesCapital)} aria-describedby="annual-capital-assumption" title="${esc(t('annual.input.edit'))}"><details id="annual-capital-assumption"><summary data-i18n="annual.copy.07c6dc5e7c61">Why this capital assumption?</summary><p>${annualTextHTML(p.capitalAssumption)}</p><p data-i18n="annual.copy.4dc79bc5ac75">The starting marginal sales / capital assumption is implied by terminal margin, tax, growth and ROIC. It is an analyst sensitivity, not a newly researched capital forecast.</p><p>${annualTextHTML(p.capitalTiming)}</p><p>${link('./data/year-by-year-horizons.html','Read the horizon method and limitations')}</p><p>${annualTextHTML(p.regenerationBasis)}</p>${Object.keys(p.investmentOverrides||{}).length?`<p>${localizedText("annual.capital.overrides",{currency:d.currency})}</p><ul>${Object.entries(p.investmentOverrides).map(([year,value])=>`<li>${localizedText("annual.capital.override",{year,value:num(value,2)})}</li>`).join('')}</ul>`:''}</details><p class="micro" data-i18n="annual.copy.f2ab547761dc">Changing the horizon or capital ratio regenerates revenue and generated investment from the retained pre-change path; manual investment overrides and calendar-year margin, tax and WACC edits are retained. Full Undo restores the preceding draft. Use research restores the complete original case.</p>`:''}</section>`;
}
function annualMarginControlsHTML(c,d){const p=defaultAnnualMarginPath(d),overrides=annualMarginOverrides(d);return marginPhaseControlsHTML('annual',p,{terminalMargin:d.terminal.margin,annual:true,source:p.startingMarginSource?.label||''})+`<p class="micro" id="annual-margin-overrides">${Object.keys(overrides).length?localizedText('annual.margin.overrides',{years:Object.keys(overrides).join(', ')}):''}</p>`;}
function capitalDiagnosticNumber(value,percent=false){
 if(!finite(value))return 'N/A';
 const magnitude=Math.abs(value),scientific=magnitude>=(percent?1e4:1e6)||magnitude>0&&magnitude<(percent?.00005:.005);
 return value.toLocaleString('en-US',{maximumFractionDigits:2,notation:scientific?'scientific':'standard',...(percent?{style:'percent'}:{})});
}
function annualCapitalDiagnosticText(c,d,index){
 const diagnostic=annualCapitalDiagnostics(d,index),row=d.annual[index],source=c.annual[index];
 const sourcePrevious=index?c.annual[index-1]?.revenue:d.anchor.revenue,currentPrevious=index?d.annual[index-1]?.revenue:d.anchor.revenue;
 const reviewed=source&&currentPrevious===sourcePrevious&&[['revenue','revenue'],['margin','operatingMargin'],['taxRate','taxRate'],['reinvestment','reinvestment']].every(([field,sourceField])=>row?.[field]===source[sourceField]);
 return {
  funding:d.operatingCashFunding?`${annualLabel('Required-cash change')}: ${num(diagnostic.changeRequiredOperatingCash,3)} ${d.currency}m. ${annualLabel('Total cash investment')}: ${num(diagnostic.totalCashFunding,3)} ${d.currency}m.`:d.fixedCapitalFunding?`${annualLabel('Operating investment')}: ${num(diagnostic.reinvestment,3)} + ${annualLabel('Fixed opening settlement')}: ${num(diagnostic.fixedOpeningFunding,3)} = ${annualLabel('Total cash investment')}: ${num(diagnostic.totalCashFunding,3)} ${d.currency}m. ${annualLabel('Capital-efficiency ratios use operating investment only.')}`:'',
  basis:t('annual.diagnostic.basis',{year:diagnostic.year??'N/A',basis:annualLabel(reviewed?'reviewed annual inputs':'current annual scenario')}),
  ratio:finite(diagnostic.effectiveMarginalSalesCapital)?`${capitalDiagnosticNumber(diagnostic.effectiveMarginalSalesCapital)}×`:'N/A',
  proxy:capitalDiagnosticNumber(diagnostic.marginalAfterTaxReturnProxy,true),
  reason:[...new Set([diagnostic.ratioReason,diagnostic.proxyReason].filter(Boolean))].map(annualLabel).join(' '),
  formula:t('annual.diagnostic.formula',{year:diagnostic.year??'N/A',revenue:capitalDiagnosticNumber(diagnostic.deltaRevenue),investment:capitalDiagnosticNumber(diagnostic.reinvestment),currency:d.currency}),
  actual:t('annual.diagnostic.actual',{reason:annualLabel(diagnostic.actualROICReason)}),
  terminal:t('annual.diagnostic.terminal',{roic:capitalDiagnosticNumber(diagnostic.terminalROIC,true)})
 };
}
export function annualCapitalDiagnosticsHTML(c,d,index=0){
 const values=annualCapitalDiagnosticText(c,d,index),field=key=>`<span data-annual-capital-diagnostic="${key}">${annualTextHTML(values[key])}</span>`;
 return `<div id="annual-capital-diagnostics" aria-label="Selected-year capital-efficiency diagnostics" data-i18n-aria-label="annual.copy.2d0b1296323c"><p class="micro">${field('basis')}</p><p class="micro" aria-live="polite"><span data-i18n="annual.copy.ddc3ef12f4ce">Effective marginal S:C: </span><b>${field('ratio')}</b><br><span data-i18n="annual.copy.c272ab03ba2b">Marginal after-tax return proxy (not actual ROIC): </span><b>${field('proxy')}</b></p>${d.fixedCapitalFunding||d.annualFundingPolicy?`<p class="micro">${field('funding')}</p>`:''}<p class="micro" data-annual-capital-diagnostic="reason">${annualTextHTML(values.reason)}</p><details><summary data-i18n="annual.copy.cbc9854795ee">How to read capital diagnostics</summary><p class="micro">${field('formula')}</p><p class="micro" data-i18n="annual.copy.0a01c4c3b171">Same-year timing, capacity buildouts, maintenance spending and working-capital changes can distort this proxy. It is not incremental NOPAT divided by invested capital.</p><p class="micro">${field('actual')}</p><p class="micro">${field('terminal')}</p><p class="micro">${link(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#selected-case`,'Original investment evidence')} · ${localizedText("annual.capital.edited")}</p></details></div>`;
}
function annualContextEditorHTML(c,d,index=0,view=null){
 const row=d.annual[index]||d.annual[0],previous=view?(index?d.annual[index-1]?.revenue:view.context?.snapshot.revenue):(index?d.annual[index-1]?.revenue:d.anchor.revenue);
 return `${view?annualHorizonControlHTML(d):annualGrowthHorizonHTML(c,d)}${annualMarginControlsHTML(c,d)}<div class="annual-year-control"><label for="annual-edit-year" data-i18n="annual.copy.21b84a233765">Forecast year</label><select id="annual-edit-year">${d.annual.map((r,i)=>`<option value="${i}" ${i===index?'selected':''} data-i18n="annual.year.period" data-i18n-params="${esc(JSON.stringify({year:r.year,period:annualLabel(compactAnnualPeriod(r))}))}">${esc(t("annual.year.period",{year:r.year,period:annualLabel(compactAnnualPeriod(r))}))}</option>`).join('')}</select></div>${annualFieldGroups.map(group=>`<section class="annual-assumption-group" aria-labelledby="annual-group-${group.key}"><h3 id="annual-group-${group.key}">${annualTextHTML(group.title)}</h3><div class="annual-proxy-grid">${group.fields.map(([field,label,scale])=>{const value=field==='growth'?finite(row.revenue)&&finite(previous)&&previous>0?((row.revenue)/previous-1)*100:null:finite(row[field])?row[field]*scale:null;return `<label for="annual-year-${field}">${annualTextHTML(field==='reinvestment'&&d.annualFundingPolicy?'Entered investment before policy top-up':field==='reinvestment'&&d.operatingCashFunding?'Investment before cash-reserve change':label)}${scale===1?` · ${esc(d.currency)}m`:''}<input id="annual-year-${field}" type="text" inputmode="decimal" data-year-field="${field}" data-scale="${scale}" data-raw="${plain(value)}" data-display-digits="${scale===100?2:1}" value="${finite(value)?num(value,scale===100?2:1):''}" aria-describedby="annual-year-help" title="${esc(t('annual.input.edit'))}"></label>`;}).join('')}</div>${group.key==='capital'&&!view?annualCapitalDiagnosticsHTML(c,d,index):''}<div class="annual-evidence-actions"><button type="button" class="text-button" data-annual-evidence="${group.key}" data-i18n="annual.copy.93e8fd4ed4d3">Why this assumption?</button><button type="button" class="text-button" data-annual-evidence="history" data-evidence-field="${group.key}" data-i18n="annual.copy.dd8f3bf9d92a">View history</button></div></section>`).join('')}<p id="annual-year-help" class="micro" data-i18n="annual.copy.ed3801e28419">Changes affect only the selected year. Growth edits its revenue level; later years stay unchanged. Select a number to edit full precision.</p><p class="annual-input-origin" id="annual-input-origin" role="status"></p>`;
}
function annualHorizonControlHTML(d){
 return `<div class="annual-year-control"><label for="annual-horizon-years" data-i18n="annual.damodaran.horizon">Forecast horizon (years)</label><input type="number" id="annual-horizon-years" min="3" max="30" step="1" ${precisionInputAttributes(d.annual.length)}></div>`;
}
function annualTerminalHTML(d,view=null){
 const terminal=view?.value?.forecast.terminal??d.terminal;
 const fields=[['growth','Stable revenue growth %'],['margin','Terminal EBIT margin %'],['taxRate','Terminal tax %'],['roic','Terminal ROIC %'],['wacc','Terminal WACC %']];
 return `<section class="terminal-editor"><h3 data-terminal-summary>${localizedText("annual.terminal.summary",{growth:pct(terminal.growth),wacc:pct(terminal.wacc)})}</h3><div class="research-field-grid">${fields.map(([key,label])=>`<label>${annualTextHTML(label)}${input(key,terminal[key],label,{group:'terminal',scale:100})}</label>`).join('')}</div>${view?'':'<p class="micro" data-i18n="annual.copy.30ad01e48a68">Terminal investment = NOPAT × growth / ROIC. WACC must exceed stable growth.</p>'}<button type="button" class="text-button" data-annual-evidence="terminal" data-i18n="annual.copy.f17ed2d488e7">Why these assumptions?</button></section>`;
}
function annualAssumptionEvidenceHTML(c,d,presets,key){
 const p=d?.researchPreset||studioPresetFor(presets,c.ticker),r=p?.parameterRationale||{},rationale=p?.rationale||{};
 const choices={growth:['growth','years'],profitability:['targetMargin','marginTimeline','annualTaxRates','tax'],capital:['reinvestment','salesCapital','capitalTimeline','wacc'],terminal:['terminalGrowth','terminalROIC','terminalTransition'],history:['normalizationDelta','currency']};
 const title={growth:'Revenue and growth',profitability:'Margin and operating tax',capital:'Investment and cost of capital',terminal:'Terminal economics',history:'Historical anchor and source periods'}[key]||'Research evidence';
 return `<section id="annual-evidence-${key}"><span class="eyebrow">${localizedText("annual.research.evidence",{ticker:c.ticker})}</span><h2>${title}</h2>${key==='terminal'?terminalReviewHTML(d,c.ticker):''}${(choices[key]||[]).filter(field=>r[field]).map(field=>`<h3>${annualTextHTML(readableKey(field))}</h3><p>${annualTextHTML(r[field])}</p>`).join('')}${key==='history'?`<div class="annual-anchor"><b>${esc(c.anchor.period)} · ${c.anchor.kind==='management_full_year_forecast'?'Management forecast, not actual':'Reported / source-derived anchor'}</b><span>${localizedText("annual.anchor.revenue",{revenue:num(c.anchor.revenue,1),currency:d?.currency||c.currency})}${finite(c.anchor.EBIT)&&c.anchor.revenue>0?` · ${localizedText("annual.anchor.margin",{margin:pct(c.anchor.EBIT/c.anchor.revenue)})}`:''}</span></div><p>${annualTextHTML(c.anchor.classification)} ${annualTextHTML(c.anchor.fiscalCalendarCaution||'Calendar-year periods.')}</p><p data-i18n="annual.copy.1bfe3814d90d">The annual forecast is an analyst scenario. The linked evidence distinguishes reported facts, management statements and judgments.</p>`:''}${!p?'<p data-i18n="annual.copy.ccee99e32e64">No complete preset rationale is available. Original evidence remains available below; no new assumption is inferred.</p>':''}<p>${link(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#${key==='history'?'facts':key==='capital'?'selected-case':'guidance'}`,'Original evidence and historical context')} · ${link(`./data/renewed-research-2026-10-17/dossiers.html#${c.ticker}`,'Full company dossier')}</p>${rationale.sourceUrls?.length?`<ul>${rationale.sourceUrls.map(url=>`<li>${link(url,'Original research source')}</li>`).join('')}</ul>`:''}</section>`;
}

function annualDamodaranSummary(view,draft,startingValue){
 const {value,error,context}=view;
 if(error)return `<div class="error" role="status"><h2 data-i18n="annual.copy.b4738b0f4ca1">Check the edited annual inputs</h2>${error.guardrails?damodaranGuardrailsHTML(error.guardrails):`<p>${annualTextHTML(error.message)}</p>`}<p data-i18n="annual.copy.6e4c2cadb004">Results are withheld until the inputs are valid. Your draft is retained.</p></div>`;
 const {forecast,equityBridge,guardrails}=value,{periodEnd,date,filedAt,sourceUrl}=context.snapshot;
 const currency=draft.currency,operating=equityBridge.valueOpAssets??forecast.goingConcernEV;
 const change=(current,starting,kind)=>finite(current)&&finite(starting)?`<p class="value-change" data-value-change="${kind}">${annualTextHTML(comparisonText(current,starting,{money:kind==='operating',currency,unit:kind==='share'?` ${currency} / ${currency==='TWD'?'ordinary share':'share'}`:'',label:'from starting case'}))}</p>`:'';
 const startEquity=startingValue?.equityBridge;
 const startOperating=startEquity?.valueOpAssets??startingValue?.forecast.goingConcernEV;
 const details=`${researchPathDateHTML(periodEnd??date,filedAt,sourceUrl)}${damodaranAnnualLedgerHTML(value)}`;
 return `<div class="annual-summary-values"><section class="research-value annual-summary-value"><span class="eyebrow">${annualTextHTML(draft.userEdited?'YOUR ANNUAL SCENARIO':'REVIEWED ANNUAL CASE')}</span><h2>${annualTextHTML('Forecast-origin operating value')}</h2><p class="research-big-value">${amount(operating,currency)}</p>${negativeOperatingValueHTML(operating)}${change(operating,startOperating,'operating')}${researchPathDateHTML(periodEnd??date,filedAt,sourceUrl)}</section><section class="annual-summary-equity"><span class="eyebrow">${annualTextHTML('CONDITIONAL COMMON ALLOCATION')}</span>${finite(equityBridge.perShare)?`<p class="research-equity-value">${num(equityBridge.perShare,2)} <small>${esc(currency)} / ${annualTextHTML(currency==='TWD'?'ordinary share':'common share')}</small></p>${change(equityBridge.perShare,startEquity?.perShare,'share')}`:'<p class="annual-equity-incomplete" data-i18n="annual.copy.71007c369f03">Common-share value incomplete</p>'}<button type="button" class="text-button" data-annual-evidence="result" data-i18n="annual.copy.aa47d69b057a">Value &amp; limitations</button></section></div>${damodaranGuardrailsHTML(guardrails,value)}<div class="annual-evidence-store" hidden><div id="annual-result-evidence">${details}</div></div>`;
}

function annualNormalizeButtonHTML(){
 return '<button type="button" class="quiet" data-research-action="normalize" data-i18n="annual.copy.378ce4236046">Load capital-normalized sensitivity</button>';
}

function researchPathDateHTML(periodEnd,filedAt,sourceUrl,label='Discount origin'){
 return `<p class="research-date-line">${annualTextHTML(label)} <time datetime="${esc(periodEnd)}">${esc(formatTimestamp(periodEnd))}</time>${filedAt?` · ${localizedText('annual.date.information')} <time datetime="${esc(filedAt)}">${esc(formatTimestamp(filedAt))}</time>`:''}${sourceUrl?` · ${link(sourceUrl,'Original evidence')}`:''}</p>`;
}

function annualFilingAnchorHTML(snapshot,currency){
 return `<div class="annual-anchor" id="annual-filing-anchor">${annualFilingAnchorFactsHTML(snapshot,currency)}</div>`;
}

function annualFilingAnchorFactsHTML(snapshot,currency){
 const revenue=snapshot.revenue??snapshot.facts?.revenue,ebit=snapshot.EBIT??snapshot.facts?.operatingIncome;
 const source=snapshot.sourceUrl??snapshot.sourceURL;
 return `<b>${localizedText('annual.damodaran.filingBase',{date:snapshot.periodEnd})}</b><span>${localizedText('annual.anchor.revenue',{revenue:num(revenue),currency})}${finite(ebit)&&revenue>0?` · ${localizedText('annual.anchor.margin',{margin:pct(ebit/revenue)})}`:''}</span>${source?link(source,'Original evidence'):''}`;
}

function annualReviewSources(c,snapshot){
 const archive=c.reviewedAnnualCase;
 const sources=(archive?.sources??[]).flatMap(source=>{
  const url=source?.url??source?.sourceUrl;
  return typeof url==='string'&&url.startsWith('https://')?[link(url,source.title??source.label??'Original research source')]:[];
 });
 if(archive?.reportPath)sources.unshift(link(archive.reportPath,'Complete claims register'));
 if(snapshot?.sourceUrl)sources.unshift(link(snapshot.sourceUrl,'Original evidence'));
 return sources.length?`<p>${sources.join(' · ')}</p>`:'';
}

function annualReviewAlternativeButtons(c){
 return (c.reviewedAnnualCase?.alternatives??[]).map(row=>{
  const en=row.buttonLabel??row.label,zh=row.buttonLabelZh??row.labelZh??en;
  return `<button class="quiet" type="button" data-research-action="review-alternative" data-review-alternative="${esc(row.name)}" data-en="${esc(en)}" data-zh="${esc(zh)}">${esc(getLocale()==='zh-Hans'?zh:en)}</button>`;
 }).join('');
}

function resizeAnnualDraft(d,horizon){
 if(!Number.isInteger(horizon)||horizon<3||horizon>30)throw new RangeError('Choose an integer forecast horizon from 3 to 30 years.');
 const annual=d.annual.slice(0,horizon),terminal=d.damodaran?.terminal??{};
 const growth=terminal.growth??d.terminal.growth;
 while(annual.length<horizon){
  const previous=annual.at(-1),year=annual.length+1;
  annual.push({year,period:`Year ${year}`,revenue:previous.revenue*(1+growth),margin:terminal.margin??d.terminal.margin,
   taxRate:terminal.taxRate??d.terminal.taxRate,reinvestment:Math.max(0,previous.reinvestment),wacc:d.damodaran?.wacc?.waccTerminal??d.terminal.wacc});
 }
 d.annual=annual;d.forecastHorizonYears=horizon;
 delete d.derivedForecast;delete d.marginPath;d.schemaVersion=1;d.userEdited=true;
 for(const [key, minimum] of [['fadeStartYear',0],['maturityYear',1]]){
  const value=d.damodaran?.wacc?.[key];if(Number.isInteger(value))d.damodaran.wacc[key]=Math.max(minimum,Math.min(value,horizon));
 }
}

export async function mountResearchWorkspace(root,{fetcher=globalThis.fetch,storage=globalThis.localStorage,download,simulationMount,presetBundle,catalogBundle,navigate=page=>globalThis.document?.querySelector(`[data-tab="${page}"]`)?.click()}={}){
 const loadJson=async path=>{const response=await fetcher(path);return response?.ok?response.json():null;};
 const [archiveResult,universeResult,casesResult,historyResult,referenceResult,catalogResult]=await Promise.allSettled([
  loadJson(RESEARCH_PATH),loadJson('./data/current-universe.json'),loadJson('./data/company-base-cases.json'),
  loadJson('./data/company-history.json'),loadJson('./data/damodaran-reference-tables.json'),
  catalogBundle===undefined?fetchCompanyCatalog(fetcher):Promise.resolve().then(()=>catalogBundle?filterUSCompanyCatalog(validateCompanyCatalog(catalogBundle)):null)
 ]);
 const asset=result=>result.status==='fulfilled'?result.value:null;
 const archive=asset(archiveResult),universe=asset(universeResult),cases=asset(casesResult),history=asset(historyResult),referenceTables=asset(referenceResult);
 const reviewed=archive?.schemaVersion===1&&Array.isArray(archive.companies)?archive:{schemaVersion:1,companies:[]};
 const catalog=asset(catalogResult),catalogError=catalogResult.status==='rejected'?catalogResult.reason.message:null;
 let pendingCompany=null,presets=presetBundle||null,presetError=null;
 const reviewLoad=universe||catalog?fetchReviewedAnnualCases(fetcher):Promise.resolve([]);
 if(presetBundle===undefined&&reviewed.companies.length)try{presets=await fetchStudioPresets(fetcher,reviewed);}catch(error){presetError=error.message;}
 const reviewedCases=await reviewLoad;
 const library={...reviewed,companies:annualCasesFromUniverse(universe,reviewed,{reviewedCases,baseCases:cases,referenceTables})};
 if(!library.companies.length)throw Error('The annual valuation data could not be loaded.');
 const originalPresets=presets?.presets??[];
 const extraPresets=library.companies.map(reviewedAnnualPreset).filter(Boolean);
 const migratedPresets=new Set(extraPresets.map(preset=>preset.ticker));
 presets={asOf:universe?.asOf,version:RESEARCH_VERSION,...presets,presets:[...originalPresets.filter(preset=>!migratedPresets.has(preset.ticker)),...extraPresets]};
 const entries=directoryEntries(library,catalog);
 let presentation=null;
 const present=intent=>presentation?.(intent);
 const workspaceStates=new Map(),editUndo=new Map();let activeEdit=null,editingProxy=null,evidence=null,activeEvidence=null,passiveEvidenceOpen=false,viewAnimation=null;
 const session=new Map(),startingDrafts=new Map(),undo=new Map(),undoRaw=new Map(),undoErrors=new Map(),undoNavigation=new Map();let c,d,identityError=null,retainedRaw=null,storageOkay=true,releaseSimulation=()=>{},simulationGeneration=0;
 const key=()=>researchStorageKey(c);
 const undoKey=()=>researchStorageKey(c,true);
 // The page's own storage shares stable growth with Guided; injected storage (tests) gets its own link.
 const {linkedTerminalGrowth,shareTerminalGrowth,onSharedTerminalGrowth}=storage===globalThis.localStorage?terminalGrowthLink:terminalGrowthLink.createTerminalGrowthLink({storage});
 const read=k=>{if(session.has(k))return session.get(k);try{return storage?.getItem(k)??null;}catch{storageOkay=false;return null;}};
 const write=(k,value)=>{session.set(k,value);try{storage?.setItem(k,value);}catch{storageOkay=false;}};
 const save=({stamp=true}={})=>{if(stamp&&d&&typeof d==='object')d.updatedAt=new Date().toISOString();write(key(),JSON.stringify(d));write(RESEARCH_STORAGE_PREFIX+'selection',c.ticker);const state=root.querySelector('#research-save-state');if(state)annualSetText(state,storageOkay?'Annual draft saved on this device':'Storage unavailable · export before leaving');};
 const exportFile=(name,value)=>{if(download)return download(name,value);const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 // Filed bases (last full year, TTM) shared with Guided; optional, loaded once.
 const filed=Array.isArray(universe?.companies)?{universe,cases,history,referenceTables:referenceTables?.macro?referenceTables:null}:null;let damodaranState=null;const damodaranStarts=new Map(),baseKey=t=>'valuation-lab-annual-base-v1:'+t;
 // Saved default versions open once per company per launch; later visits keep session edits.
 const savedDefaults=await preloadDefaults('annual').catch(()=>new Map()),launchedCompanies=new Set();
 function baseChoice(){
  if(!c||!d||identityError)return null;
  const ui=currentUI();if(ui.base===undefined){try{ui.base=storage?.getItem(baseKey(c.ticker))??null;}catch{ui.base=null;}}
  const choice=basePeriodChoice(c.ticker,d,filed,ui.base);
  if(!choice||!filed?.referenceTables)return choice;
  const options=choice.bases.map(base=>base.kind);
  const latest=choice.bases.reduce((a,b)=>a.periodEnd>=b.periodEnd?a:b);
  return {...choice,native:null,options,kind:options.includes(ui.base)?ui.base:latest.kind};
 }
 function updateDamodaranState(){
  damodaranState=null;
  if(!filed?.referenceTables||identityError)return;
  const company=filed.universe.companies.find(row=>row.ticker===c.ticker),choice=baseChoice();
  if(!company||!choice)return;
  const snapshot=company.snapshots.find(row=>row.id===choice.bases.find(base=>base.kind===choice.kind)?.id);
  if(!snapshot)return;
  const source={snapshot,company,referenceTables:filed.referenceTables,historyAnnualRows:filed.history?.companies?.[c.ticker]?.annual,terminalGrowthDefault:c.terminal.growth};
  setResearchDamodaranContext(d,source);
  const context=researchDamodaranContext(d);
  try{
   const operating=calculateResearchOperating(d);
   damodaranState={context:operating.damodaranContext??context,value:operating.valuation,operating};
  }catch(error){damodaranState={context,error};}
  if(!damodaranStarts.has(snapshot.id)){
   const starting=startingDrafts.get(c.ticker);
   if(starting){setResearchDamodaranContext(starting,source);try{damodaranStarts.set(snapshot.id,calculateResearchOperating(starting).valuation);}catch{}}
  }
 }
 function summaryHTML(){
  if(damodaranState)return annualDamodaranSummary(damodaranState,d,damodaranStarts.get(damodaranState.context?.snapshot.id));
  const choice=baseChoice();if(rebasedSelected(choice)){try{return rebasedSummaryHTML(d,calculateResearchOperating(d),choice);}catch{}}
  return researchWorkspaceSummaryHTML(c,d,{identityError,startingDraft:startingDrafts.get(c.ticker)});
 }
 function choose(ticker){
  evidence?.close({restoreFocus:false});activeEdit=null;
  const selected=resolveCompany(entries,ticker);
  if(selected?.readiness==='research-pending'){
   clearSimulation();cancelMotion(root);evidence?.destroy();evidence=null;activeEvidence=null;viewAnimation?.cancel?.();viewAnimation=null;
   pendingCompany=selected;c=null;d=null;damodaranState=null;identityError=null;retainedRaw=null;renderPending();return;
  }
  pendingCompany=null;
  c=library.companies.find(x=>x.ticker===(selected?.ticker||ticker))||library.companies[0];
  if(!undo.has(c.ticker)){try{const retained=JSON.parse(read(undoKey())||'null');if(retained?.schemaVersion===1&&retained.ticker===c.ticker&&Object.hasOwn(retained,'draft')){undo.set(c.ticker,retained.draft);undoRaw.set(c.ticker,retained.raw);undoErrors.set(c.ticker,retained.error);undoNavigation.set(c.ticker,retained.navigation);}}catch{}}
  if(!launchedCompanies.has(c.ticker)){launchedCompanies.add(c.ticker);const def=savedDefaults.get(c.ticker);if(def){session.set(key(),JSON.stringify(def.draft));if(def.row.baseId)currentUI().base=def.row.baseId;}}
  let saved=null;retainedRaw=null;const raw=read(key());
  try{if(raw!==null)saved=JSON.parse(raw);}catch{retainedRaw=raw;d={unreadableSavedJSON:raw};identityError='Saved annual draft is not valid JSON. It has been retained for export.';render();return;}
  if(raw!==null&&(saved===null||typeof saved!=='object'||Array.isArray(saved))){retainedRaw=raw;d=saved;identityError='Saved annual draft is an unsupported JSON value. It has been retained for export.';render();return;}
  const preset=studioPresetFor(presets,c.ticker);
  const restored=raw===null&&preset?{draft:studioResearchDraft(preset,presets),error:null}:restoreResearchDraft(saved,c);d=raw===null&&!filed?.referenceTables?applyTsmReceiptCorrection(restored.draft):restored.draft;identityError=restored.error;if(d?.marginPath?.inputText&&identityError){const identityProbe=structuredClone(d);delete identityProbe.marginPath;if(Object.hasOwn(d.marginPath.inputText,'terminalMargin'))identityProbe.terminal.margin=d.marginPath.generatedMargins?.at(-1);if(!restoreResearchDraft(identityProbe,c).error)identityError=null;}if(identityError)retainedRaw=raw;
  if(!identityError&&d?.terminal){const linked=linkedTerminalGrowth(c.ticker);if(linked!==null&&(d.terminal.growth!==linked||(d.damodaran?.terminal?.growth!==undefined&&d.damodaran.terminal.growth!==linked)))applyLinkedGrowth(linked);}
  if(!identityError&&!filed?.referenceTables)applyAllocationDefault(d);
  if(!identityError&&!startingDrafts.has(c.ticker))startingDrafts.set(c.ticker,structuredClone(d));render();if(!identityError){if(raw===null)save();else write(RESEARCH_STORAGE_PREFIX+'selection',c.ticker);}
 }
 function savedPerShare(){
  if(damodaranState)return damodaranState.value?.equityBridge.perShare??null;
  const choice=baseChoice(),r=calculateResearchOperating(d);
  if(rebasedSelected(choice)){const base=choice.bases.find(b=>b.kind===choice.kind);return rebaseResearchPath(d,r,base,{otherBase:choice.bases.find(b=>b!==base)||null}).perShare;}
  const timing=researchTimingResult(d,r);if(timing.status==='incomplete')return null;
  return withTsmDatedConversion(d,calculateResearchBridge(d,timing.enterprise,{...(d.bridgeInputs||{}),calculationDate:timing.date})).rawPerShare;
 }
 function savedContext(){
  const choice=baseChoice(),base=choice?.bases.find(b=>b.kind===choice.kind);let perShare=null;try{perShare=savedPerShare();}catch{}
  return {ticker:c.ticker,baseId:choice?.kind||null,baseLabel:base?.kind==='annual'&&Number.isInteger(base.fiscalYear)?`FY${base.fiscalYear}`:base?.periodEnd||c.anchor.period,perShare:finite(perShare)?perShare:null,currency:d.currency,draft:structuredClone(d)};
 }
 function openSaved(row,draft){
  const company=library.companies.find(x=>x.ticker===row.ticker);if(!company)return;
  launchedCompanies.add(row.ticker);session.set(researchStorageKey(company),JSON.stringify(draft));
  if(!workspaceStates.has(row.ticker))workspaceStates.set(row.ticker,{view:'result',editor:'annual',year:0,mobile:'result'});
  if(row.baseId)workspaceStates.get(row.ticker).base=row.baseId;choose(row.ticker);
 }
 function renderPending(){
  root.innerHTML=`<section class="screen-workspace annual-workspace catalog-pending-workspace"><div class="research-toolbar workspace-toolbar">${companyPickerHTML(entries,pendingCompany.id)}</div>${pendingCompanyHTML(pendingCompany)}${coverageHTML(catalog,catalogError)}</section>`;
  bindCompanyPicker(root,entries,pendingCompany.id,choose);localizeAnnualPresentation(root);present();
 }
 function clearSimulation(){simulationGeneration++;releaseSimulation();releaseSimulation=()=>{};}
 async function mountSimulationPanel(){const target=root.querySelector('#research-simulation-root');if(!target||identityError||(typeof document==='undefined'&&!simulationMount))return;if(damodaranState?.error){target.innerHTML=damodaranState.error.guardrails?damodaranGuardrailsHTML(damodaranState.error.guardrails):`<p class="research-warning">${annualTextHTML(damodaranState.error.message)}</p>`;return;}const generation=simulationGeneration,activeDraft=d,damodaranContext=damodaranState?.context;try{const mount=simulationMount||(await import('./research-simulation-view.js')).mountAnnualResearchSimulation;if(generation!==simulationGeneration||activeDraft!==d)return;releaseSimulation=mount(target,{draft:d,companyCase:c,...(damodaranContext?{damodaranContext:{...damodaranContext,baseValuation:damodaranState.value}}:{}),onConfigChange:config=>{if(generation!==simulationGeneration||activeDraft!==d)return;d.researchSimulationConfig=structuredClone(config);save();updatePresetContext();}})||(()=>{});}catch(error){if(generation===simulationGeneration&&activeDraft===d)target.innerHTML=`<p class="research-warning">${localizedText("annual.simulation.loadError",{reason:annualLabel(error.message)})}</p>`;}}
 function updatePresetContext(){const el=root.querySelector('#research-preset-context');if(el){const disclosures=[...el.querySelectorAll('details')].map(node=>node.open);el.innerHTML=researchPresetHTML(d,presets,{error:presetError,ticker:c.ticker,undoAvailable:undo.has(c.ticker)});el.querySelectorAll('details').forEach((node,index)=>{if(index<disclosures.length)node.open=disclosures[index];});}bindActions();localizeAnnualPresentation(root);}
 function useResearch(ticker=c?.ticker||pendingCompany?.ticker,{originPage='renewed',terminalOnly=false,alternative=null}={}){
  const alternativeCase=alternative&&library.companies.find(row=>row.ticker===ticker)?.reviewedAnnualCase?.alternatives?.find(row=>row.name===alternative)?.annualCase;
  const preset=alternativeCase?reviewedAnnualPreset(alternativeCase):studioPresetFor(presets,ticker);if(!preset)throw Error(presetError||'No complete research preset is available for this company.');
  const previousAnnualTicker=c?.ticker||'AAPL';if(ticker!==c?.ticker)choose(ticker);
  if(!terminalOnly&&!alternative&&undo.has(c.ticker)&&!(c.ticker==='TSM'&&!d.tsmReceiptReview)&&researchPresetStatus(d,presets)==='Complete research preset · annual model'){navigate('renewed');return true;}
  const loaded=terminalOnly?{draft:terminalReviewedResearchDraft(preset,presets),undo:structuredClone(d)}:loadStudioResearchPreset(d,preset,presets);if(terminalOnly&&typeof d?.notes==='string')loaded.draft.notes=d.notes;const navigation={page:originPage,previousAnnualTicker};
  undo.set(c.ticker,loaded.undo);undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);undoNavigation.set(c.ticker,navigation);
  write(undoKey(),JSON.stringify({schemaVersion:1,ticker:c.ticker,draft:loaded.undo,raw:retainedRaw,error:identityError,navigation}));
  d=filed?.referenceTables?loaded.draft:applyTsmReceiptCorrection(loaded.draft);identityError=null;retainedRaw=null;editUndo.delete(c.ticker);activeEdit=null;save();render();navigate('renewed');
  annualSetText(root.querySelector('#research-action-status'),'Complete research preset loaded: annual path, horizon, terminal inputs, claims and Monte Carlo. Undo restores the prior draft.');return true;
 }
 function changeGrowthHorizon(value,{marginalSalesCapital}={}){
  if(identityError||value==='current')return;
  try{
   const next=deriveAnnualGrowthHorizon(d,c,{growthMaturityYear:Number(value),...(marginalSalesCapital===undefined?{}:{marginalSalesCapital})});
   undo.set(c.ticker,structuredClone(d));undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);undoNavigation.delete(c.ticker);
   write(undoKey(),JSON.stringify({schemaVersion:1,ticker:c.ticker,draft:undo.get(c.ticker),raw:retainedRaw,error:identityError,navigation:null}));
   editUndo.set(c.ticker,structuredClone(d));d=next;activeEdit=null;save();render();
   root.querySelector(marginalSalesCapital===undefined?'#annual-growth-horizon':'#annual-marginal-sales-capital')?.focus({preventScroll:true});
   annualSetText(root.querySelector('#research-action-status'),`Derived analyst scenario: selected growth horizon ${d.derivedForecast.growthMaturityYear} years; full calculation retains ${d.annual.length} years. Undo edit restores your entire previous draft.`);
  }catch(error){const select=root.querySelector('#annual-growth-horizon');if(select)select.value=String(d.derivedForecast?.growthMaturityYear??'current');annualSetText(root.querySelector('#research-action-status'),error.message);}
 }
 function changeMarginPath(controls,focusId){
  if(identityError)return;
  const requested={...defaultAnnualMarginPath(d),terminalMargin:d.terminal.margin,...controls},before=structuredClone(d),count=d.annual.length;
  const field=root.querySelector('#'+focusId),authoredField=field?.dataset.marginControl;
  if(authoredField&&requested.inputText){requested.inputText={...requested.inputText};delete requested.inputText[authoredField];}
  rememberEdit('marginPath:'+focusId);
  undo.set(c.ticker,before);undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);undoNavigation.delete(c.ticker);
  write(undoKey(),JSON.stringify({schemaVersion:1,ticker:c.ticker,draft:before,raw:retainedRaw,error:identityError,navigation:null}));
  try{d=applyAnnualMarginPath(d,c,requested);save();
   if(focusId==='annual-margin-mode'||count!==d.annual.length){activeEdit=null;render();}
   else{root.querySelectorAll('[data-research-input="annual"][data-field="margin"]').forEach(cell=>{const raw=d.annual[Number(cell.dataset.index)].margin*100;cell.dataset.raw=plain(raw);cell.value=num(raw,2);});root.querySelectorAll('[data-research-input="terminal"][data-field="margin"]').forEach(cell=>{const raw=d.terminal.margin*100;cell.dataset.raw=plain(raw);cell.value=num(raw,2);});syncYearEditor();updateResults();}
   root.querySelector('#'+focusId)?.setAttribute('aria-invalid','false');root.querySelector('#'+focusId)?.focus({preventScroll:true});
   const overrides=root.querySelector('#annual-margin-overrides');if(overrides)overrides.textContent='';
   annualSetText(root.querySelector('#research-action-status'),d.marginPath?.enabled?'Interim margin path applied. Individual margin overrides were replaced; Undo edit restores your entire previous draft.':'Manual yearly margins retained. Disabling phases keeps the current explicit rows; Undo edit restores your entire previous draft.');
  }catch(error){
   // Keep the authored invalid request, not a valid-looking old valuation.
   d=before;d.marginPath={...requested,generatedMargins:requested.generatedMargins||d.annual.map(row=>row.margin),inputText:{...requested.inputText,...(authoredField?{[authoredField]:field.value}:{})}};
   if(Object.hasOwn(controls,'terminalMargin'))d.terminal.margin=controls.terminalMargin;
   d.userEdited=true;save();updateResults();
   annualSetText(root.querySelector('#research-action-status'),'Margin edits retained; valuation and simulation withheld until corrected. '+error.message);
   field?.setAttribute('aria-invalid','true');const mode=root.querySelector('#annual-margin-mode');if(mode)mode.value=d.marginPath?.enabled?'phased':'existing';
  }
 }
 function currentUI(){if(!workspaceStates.has(c.ticker))workspaceStates.set(c.ticker,{view:'result',editor:'annual',year:0,mobile:'result'});return workspaceStates.get(c.ticker);}
 function selectView(view,{focus=false}={}){
  if(!['result','simulation','schedule','inputs'].includes(view))return;evidence?.close({restoreFocus:false});
  const ui=currentUI(),changed=ui.view!==view;if(changed)cancelMotion(root);ui.view=view;const shell=root.querySelector('.screen-workspace');if(shell)shell.setAttribute('data-view',view);
  const main=root.querySelector('.workspace-main');if(main)main.setAttribute('data-view',view);
  root.querySelectorAll('[data-annual-view]').forEach(el=>{const selected=el.dataset.annualView===view;el.setAttribute('aria-selected',String(selected));el.setAttribute('tabindex',selected?'0':'-1');if(selected&&focus)el.focus({preventScroll:true});});
  root.querySelectorAll('[data-annual-pane]').forEach(el=>{el.hidden=el.dataset.annualPane!==view;});
  const editor=root.querySelector('#research-editor');if(editor)editor.hidden=(view==='simulation'||view==='schedule')&&ui.mobile!=='inputs';
  viewAnimation?.cancel?.();viewAnimation=null;
  const target=root.querySelector(`[data-annual-pane="${view}"]`);
  if(changed)viewAnimation=enterPanel(target);
 }
 function selectMobile(view,{keepEditor=false}={}){const ui=currentUI();ui.mobile=view;const shell=root.querySelector('.screen-workspace');if(shell)shell.setAttribute('data-mobile-view',view);root.querySelectorAll('[data-annual-mobile]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.annualMobile===view)));const editor=root.querySelector('#research-editor');if(editor)editor.hidden=(ui.view==='simulation'||ui.view==='schedule')&&view!=='inputs'&&!keepEditor;}
 function selectEditor(panel,{focus=false}={}){
  const changed=currentUI().editor!==panel;if(changed)cancelMotion(root.querySelector('#research-editor'));currentUI().editor=panel;
  root.querySelectorAll('[data-annual-editor]').forEach(el=>{const selected=el.dataset.annualEditor===panel;el.setAttribute('aria-selected',String(selected));el.setAttribute('tabindex',selected?'0':'-1');if(selected&&focus)el.focus({preventScroll:true});});
  root.querySelectorAll('[data-annual-editor-panel]').forEach(el=>{el.hidden=el.dataset.annualEditorPanel!==panel;});
  if(changed)enterPanel(root.querySelector(`[data-annual-editor-panel="${panel}"]`));
 }
 function bindTabKeys(selector,attribute,select){
  const buttons=[...root.querySelectorAll(selector)];buttons.forEach((button,index)=>{button.onclick=()=>select(button.dataset[attribute]);button.onkeydown=e=>{let next;if(e.key==='ArrowRight'||e.key==='ArrowDown')next=(index+1)%buttons.length;else if(e.key==='ArrowLeft'||e.key==='ArrowUp')next=(index+buttons.length-1)%buttons.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=buttons.length-1;else return;e.preventDefault();select(buttons[next].dataset[attribute],{focus:true});};});
 }
 function editablePriorRevenue(index){return index?d.annual[index-1]?.revenue:damodaranState?.context?.snapshot.revenue??d.anchor.revenue;}
 function syncYearEditor(except=null){
  if(identityError||!d?.annual?.length)return;const ui=currentUI();ui.year=Math.min(ui.year,d.annual.length-1);const row=d.annual[ui.year],previous=editablePriorRevenue(ui.year);
  root.querySelectorAll('[data-year-field]').forEach(el=>{if(el===except)return;const field=el.dataset.yearField,value=field==='growth'?finite(row.revenue)&&finite(previous)&&previous>0?((row.revenue)/previous-1)*100:null:finite(row[field])?row[field]*Number(el.dataset.scale):null;
   const schedule=field==='growth'?null:root.querySelector(`[data-research-input="annual"][data-index="${ui.year}"][data-field="${field}"]`),raw=finite(value)?plain(value):schedule?.dataset.raw||'';
   el.dataset.raw=raw;el.value=raw!==''&&finite(Number(raw))?num(Number(raw),Number(el.dataset.displayDigits)):raw;el.setAttribute('title',t('annual.input.edit'));el.setAttribute('aria-invalid',schedule?.getAttribute('aria-invalid')||String(!finite(value)));
  });
  const diagnostic=annualCapitalDiagnosticText(c,d,ui.year);root.querySelectorAll('[data-annual-capital-diagnostic]').forEach(el=>{el.textContent=diagnostic[el.dataset.annualCapitalDiagnostic]??'';});
  const origin=root.querySelector('#annual-input-origin');if(origin){const source=c.annual[ui.year],edited=source&&[['revenue','revenue'],['margin','operatingMargin'],['taxRate','taxRate'],['reinvestment','reinvestment'],['wacc','wacc']].some(([field,sourceField])=>row[field]!==source[sourceField]);annualSetText(origin,!source?'Derived analyst extension · no original research row':edited?'Your edits · this year differs from the reviewed source':'Reviewed annual inputs · this year matches the source');}
 }
 function rememberEdit(id){
  if(identityError||activeEdit===id)return;editUndo.set(c.ticker,structuredClone(d));activeEdit=id;
  root.querySelectorAll('[data-research-action="undo-edit"]').forEach(button=>{button.disabled=false;});
 }
 function openAnnualEvidence(key,invoker,options={}){
   const titles={result:'Value, dates & material limitations',calculations:'Every annual cash flow',transition:'Capital and terminal transition',sources:'Research reasoning & original sources',preset:'The complete researched case',overview:'All reviewed operating cases',history:'Historical anchor and source evidence',growth:'Revenue & growth',profitability:'Margin & operating tax',capital:'Investment & discounting',terminal:'Terminal assumptions'};
   let nodes;
   if(key==='result')nodes=[root.querySelector('#annual-result-evidence')];
   else if(key==='preset')nodes=[root.querySelector('#research-preset-context')];
   else if(key==='sources')nodes=[root.querySelector('#annual-source-evidence')];
   else if(key==='overview')nodes=[root.querySelector('#annual-overview-evidence')];
   else if(key==='calculations')nodes=[root.querySelector('[data-annual-analysis="calculations"]')];
   else if(key==='transition')nodes=[root.querySelector('[data-annual-analysis="transition"]'),root.querySelector('[data-annual-analysis="capital"]')];
   else nodes=[root.querySelector('#annual-evidence-'+key)];
   nodes=nodes.filter(Boolean);nodes.forEach(node=>{if(node.tagName==='DETAILS')node.open=true;for(const details of node.querySelectorAll('details'))details.open=true;});
   passiveEvidenceOpen=options.focus===false;
   try{return evidence?.open({title:titles[key]||'Annual evidence',nodes,invoker,key,...(!nodes.length?{html:'<p data-i18n="annual.copy.e861fd8edbd0">Annual results are unavailable until the input issues are corrected.</p>'}:{}),...options});}
   finally{passiveEvidenceOpen=false;}
 }
 function bindEvidence(){
  root.querySelectorAll('[data-annual-evidence]').forEach(button=>button.onclick=()=>openAnnualEvidence(button.dataset.annualEvidence,button));
 }
 function analysisHTML(){
  if(!damodaranState)return researchResultsHTML(c,d,{identityError,region:'analysis'}).replace('<div id="research-simulation-root"></div>','');
  const {value}=damodaranState;if(!value)return '';
  return `<div data-annual-analysis="calculations">${damodaranAnnualLedgerHTML(value)}</div><div data-annual-analysis="transition">${damodaranGuardrailsHTML(value.guardrails,value)}${annualNormalizeButtonHTML()}</div>${capitalEvidenceHTML(c,d)}`;
 }
 function damodaranDisclosureHTML(step){
  if(!damodaranState?.context)return '';
  const {context,value}=damodaranState;
  return damodaranEditorHTML(step,context,value);
 }
 function damodaranCompanionPanelHTML(view){
  if(!damodaranState?.context)return '';
  const {context,value}=damodaranState;
  return value?damodaranCompanionsHTML(view,context,value):'';
 }
 function updateDamodaranDisclosures(){
  for(const node of root.querySelectorAll('[data-annual-dm-editor]')){
   if(node.contains(root.ownerDocument?.activeElement))continue;
   const step=node.dataset.annualDmEditor;
   const open=[...node.querySelectorAll('details')].map(details=>details.open);
   node.innerHTML=damodaranDisclosureHTML(step==='quote'?step:Number(step));
   node.querySelectorAll('details').forEach((details,index)=>{if(index<open.length)details.open=open[index];});
   bindPrecisionInputs(node);
  }
  for(const view of ['forecast','tables']){
   const node=root.querySelector(`[data-annual-dm-companion="${view}"]`);if(!node)continue;
   const open=node.querySelector('details')?.open;
   node.innerHTML=damodaranCompanionPanelHTML(view);
   const details=node.querySelector('details');if(details&&open)details.open=true;
  }
  const ledger=root.querySelector('#annual-damodaran-ledger');if(ledger)ledger.innerHTML=damodaranState?.value?damodaranAnnualLedgerHTML(damodaranState.value):'';
 }
 const releaseDamodaran=root.addEventListener?bindDamodaranStudio(root,{
  getState:()=>damodaranState??{},onRevealHeatmap:()=>selectView('schedule'),
  onChange(path,value){
   if(!damodaranState?.context||identityError)return;
   rememberEdit('damodaran:'+path);
   const parts=path.split('.'),field=parts.pop();let target=d.damodaran??={};
   for(const part of parts)target=target[part]??={};
   if(value===null)delete target[field];else target[field]=value;
   if(path==='terminal.growth'&&finite(value)){
    d.terminal.growth=value;shareTerminalGrowth(c.ticker,value,'annual');
    for(const control of root.querySelectorAll('[data-research-input="terminal"][data-field="growth"]'))setPrecisionInput(control,value,100);
   }
   d.userEdited=true;save();updateResults();activeEdit=null;
  }
 }):()=>{};
 // Stable growth is shared with Guided: the latest edit in either view wins.
 function applyLinkedGrowth(value){
  d.terminal.growth=value;d.userEdited=true;
  if(d.damodaran?.terminal)d.damodaran.terminal.growth=value;
 }
 const releaseLinkedGrowth=onSharedTerminalGrowth('annual',({ticker,value})=>{
  if(!d?.terminal||identityError||c?.ticker!==ticker)return;
  applyLinkedGrowth(value);
  for(const control of root.querySelectorAll('[data-research-input="terminal"][data-field="growth"]'))if(control!==root.ownerDocument?.activeElement)setPrecisionInput(control,value,100);
  save();updateResults();
 });
 function updateResults(){
  updateDamodaranState();
  syncAnnualFieldIssues(root,d,Boolean(damodaranState));
  const snapshot=damodaranState?.context?.snapshot,anchor=root.querySelector('#annual-filing-anchor');
  if(snapshot&&anchor)anchor.innerHTML=annualFilingAnchorFactsHTML(snapshot,d.currency);
  const selectedTiming=root.querySelector('#annual-filing-timing');
  if(snapshot&&selectedTiming)selectedTiming.innerHTML=researchPathDateHTML(snapshot.periodEnd,snapshot.filedAt,snapshot.sourceUrl);
  const selectedEvidence=root.querySelector('#annual-reviewed-sources');
  if(snapshot&&selectedEvidence)selectedEvidence.innerHTML=annualReviewSources(c,snapshot);
  if(damodaranState)syncYearEditor(editingProxy);
  cancelMotion(root.querySelector('#research-results'));cancelMotion(root.querySelector('#annual-path-result'));
  // Dynamic result sources are regenerated below. Restore them before replacing
  // their parents, then reopen quietly; static source evidence stays mounted.
  const refreshEvidence=evidence?.isOpen&&['result','calculations','transition'].includes(activeEvidence?.key)?{...activeEvidence,disclosures:[...evidence.content.querySelectorAll('details')].map(node=>node.open)}:null;
  if(refreshEvidence)evidence.close({restoreFocus:false,restorePosition:false});
  clearSimulation();updatePresetContext();
  const summary=root.querySelector('#research-results');if(summary)summary.innerHTML=summaryHTML();
  const terminal=damodaranState?.value?.forecast.terminal??d?.terminal;root.querySelectorAll('[data-terminal-summary]').forEach(node=>{node.innerHTML=localizedText("annual.terminal.summary",{growth:pct(terminal?.growth),wacc:pct(terminal?.wacc)});});
  const path=root.querySelector('#annual-path-result');if(path)path.innerHTML=researchPathHTML(c,d,damodaranState??{});
  updateDamodaranDisclosures();
  const analystOutput=root.querySelector('#analyst-allocation-output');if(analystOutput)analystOutput.innerHTML=analystAllocationOutputHTML(d);
  const analysis=root.querySelector('#research-analysis');if(analysis)analysis.innerHTML=analysisHTML();
  const scenario=root.querySelector('#annual-scenario-state');if(scenario)annualSetText(scenario,annualScenarioLabel(d));
  prepareFlowTables(root);localizeAnnualPresentation(root);
  updateFeedback(summary?.querySelector('.annual-summary-values'),summary);updateFeedback(path?.querySelector('svg'),path);
  bindActions();bindEvidence();mountSimulationPanel();present({resultsOnly:true});
  if(refreshEvidence){
   const invoker=root.querySelector(`[data-annual-evidence="${refreshEvidence.key}"]`)||refreshEvidence.invoker;
   openAnnualEvidence(refreshEvidence.key,invoker,{focus:false,reveal:false,restorePosition:false,animate:false});
   evidence.content.querySelectorAll('details').forEach((node,index)=>{if(index<refreshEvidence.disclosures.length)node.open=refreshEvidence.disclosures[index];});
  }
 }
 function bindActions(){root.querySelectorAll('[data-research-action]').forEach(button=>button.onclick=()=>{
  const action=button.dataset.researchAction;
  if(action==='open-analyst-allocation'){if(identityError)return;rememberEdit('open-analyst-allocation');if(!damodaranState)enableAnalystAllocation(d);currentUI().editor='claims';currentUI().mobile='inputs';currentUI().view='result';save();render();present({editor:'claims'});root.querySelector('#annual-editor-panel-claims input')?.focus({preventScroll:true});return;}
  if(action==='undo-edit'){if(!editUndo.has(c.ticker))return;d=structuredClone(editUndo.get(c.ticker));editUndo.delete(c.ticker);activeEdit=null;save({stamp:false});render();return;}
  if(action==='legacy'){if(typeof document!=='undefined'){const picker=document.querySelector('#current-company');if(picker){picker.value=c.ticker;picker.onchange?.({target:picker});}document.querySelector('[data-tab="current"]')?.click();}return;}
  if(action==='export'){
   let output;
   try{output=exportResearchCase(d,c);}
   catch{output={originalResearchCase:c,retainedDraft:d,...(retainedRaw===null?{}:{rawSavedDraft:retainedRaw}),error:identityError||damodaranState?.error?.message||'Invalid edited inputs; no valuation exported.'};}
   if(damodaranState?.value)output.equityBridge=damodaranState.value.equityBridge;
   else if(output.operating&&finite(output.timing.enterprise)){
    try{output.equityBridge=withTsmDatedConversion(d,calculateResearchBridge(d,output.timing.enterprise,{...(d.bridgeInputs||{}),calculationDate:output.timing.date}));}
    catch(error){output.equityBridge={status:'incomplete',equity:null,perShare:null,error:error.message};}
   }
   exportFile(`${c.ticker}-annual-research-${d?.version||RESEARCH_VERSION}.json`,output);return;
  }
  if(action==='terminal-comparison'){try{useResearch(c.ticker,{terminalOnly:true});}catch(error){annualSetText(root.querySelector('#research-action-status'),error.message);}return;}
  if(action==='use-research'||action==='review-alternative'){try{useResearch(c.ticker,{alternative:button.dataset.reviewAlternative});}catch(error){annualSetText(root.querySelector('#research-action-status'),error.message);}return;}
  if(action==='undo'){if(!undo.has(c.ticker))return;editUndo.delete(c.ticker);const navigation=undoNavigation.get(c.ticker);d=structuredClone(undo.get(c.ticker));retainedRaw=undoRaw.get(c.ticker)??null;identityError=undoErrors.get(c.ticker)||restoreResearchDraft(d,c).error;undo.delete(c.ticker);undoRaw.delete(c.ticker);undoErrors.delete(c.ticker);undoNavigation.delete(c.ticker);write(undoKey(),'null');if(retainedRaw!==null)write(key(),retainedRaw);else save({stamp:false});render();if(navigation?.page==='renewed'&&navigation.previousAnnualTicker!==c.ticker)choose(navigation.previousAnnualTicker);if(navigation?.page)navigate(navigation.page);return;}
  if(action==='load'){editUndo.delete(c.ticker);write(undoKey(),'null');undoNavigation.delete(c.ticker);const loaded=loadAnnualResearchCase(d,c);if(d?.tsmReceiptReview)loaded.draft.tsmReceiptReview=structuredClone(d.tsmReceiptReview);undo.set(c.ticker,loaded.undo);undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);d=loaded.draft;identityError=null;retainedRaw=null;save();render();return;}
  if(action==='load-current-capital'&&!identityError){
   const capital=getCurrentCapitalPreset(c.ticker);if(!capital)return;
   if(undo.has(c.ticker)&&JSON.stringify([d.currentCapitalScenario,d.timing,d.currentCapitalProvenance])===JSON.stringify([capital.scenario,capital.timing,capital.provenance]))return;
   editUndo.delete(c.ticker);activeEdit=null;write(undoKey(),'null');undoNavigation.delete(c.ticker);
   undo.set(c.ticker,structuredClone(d));undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);
   write(undoKey(),JSON.stringify({schemaVersion:1,ticker:c.ticker,draft:undo.get(c.ticker),raw:retainedRaw,error:identityError,navigation:null}));
   d=structuredClone(d);d.currentCapitalScenario=structuredClone(capital.scenario);d.currentCapitalProvenance=structuredClone(capital.provenance);d.timing=structuredClone(capital.timing);save();render();return;
  }
  if(action==='load-bridge'&&c.ticker==='LITE'&&!identityError){editUndo.delete(c.ticker);write(undoKey(),'null');undoNavigation.delete(c.ticker);undo.set(c.ticker,structuredClone(d));undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);d=structuredClone(d);d.bridgeInputs||={};const reviewed=researchBridgeDefinition('LITE');for(const field of reviewed.options)d.bridgeInputs[field.key]=field.default;d.bridgeReviewVersion=reviewed.bridgeVersion;save();render();return;}
  if(action==='normalize'){try{const next=terminalNormalizedDraft(d);editUndo.delete(c.ticker);write(undoKey(),'null');undoNavigation.delete(c.ticker);undo.set(c.ticker,structuredClone(d));undoRaw.set(c.ticker,retainedRaw);undoErrors.set(c.ticker,identityError);d=next;identityError=null;save();render();}catch(e){annualSetText(root.querySelector('#research-action-status'),e.message);}return;}
 });}
 function render(){
  cancelMotion(root);
  evidence?.destroy();evidence=null;viewAnimation?.cancel?.();viewAnimation=null;clearSimulation();activeEdit=null;
  if(!identityError&&!startingDrafts.has(c.ticker))startingDrafts.set(c.ticker,structuredClone(d));
  updateDamodaranState();
  const ui=currentUI();if(!identityError)ui.year=Math.min(ui.year,d.annual.length-1);
  const dossier=`./data/renewed-research-2026-10-17/dossiers.html#${c.ticker}`;
  const filing=damodaranState?.context?.snapshot;
  const editorHTML=identityError?'':researchEditorHTML(c,d,damodaranState),scheduleEnd=editorHTML.indexOf('</section>')+10;
  const schedule=identityError?'':editorHTML.slice(0,scheduleEnd).replace(/<details class="terminal-editor">[\s\S]*?<\/details>/,'');
  const timingStart=editorHTML.indexOf('<details class="research-card" data-annual-section="timing">'),differencesStart=editorHTML.indexOf('<details class="research-card" data-annual-section="differences">');
  const timing=identityError?'':editorHTML.slice(timingStart,differencesStart).replace('<details class="research-card" data-annual-section="timing">','<details class="research-card" data-annual-section="timing" open>');
  const differences=identityError?'':editorHTML.slice(differencesStart);
  const editors=[['annual','Year-by-year'],['terminal','Terminal'],['claims','Claims'],['timing','Timing'],['notes','Notes']];
  root.innerHTML=`<section class="screen-workspace annual-workspace" data-view="${ui.view}" data-mobile-view="${ui.mobile}" aria-label="Annual valuation workspace" data-i18n-aria-label="annual.copy.dffb2a995e15"><div class="research-toolbar workspace-toolbar">${companyPickerHTML(entries,c.ticker)}<div class="toolbar-model"><span data-i18n="annual.copy.68c2cc7f0cea">Model</span><b data-i18n="annual.copy.7a44cd6caa09">Year-by-year</b><small id="annual-scenario-state">${annualTextHTML(annualScenarioLabel(d))}</small></div><div class="toolbar-period">${baseChoice()?basePeriodSelectHTML(baseChoice(),d):`<span data-i18n="annual.copy.5b40a44775a8">Financial period</span><b title="${esc(c.anchor.period)}">${annualTextHTML(c.anchor.period)}</b><small>${annualTextHTML(c.anchor.kind==='management_full_year_forecast'?'Management forecast, not actual':'Reported / source-derived anchor')}</small>`}${damodaranState?`<div data-annual-dm-editor="quote">${damodaranDisclosureHTML('quote')}</div>`:''}</div><div class="research-primary-actions"><div class="research-actions">${studioPresetFor(presets,c.ticker)?'<button class="primary" data-research-action="use-research" aria-describedby="research-load-scope" data-i18n="annual.copy.ac759b302d1d">Use research</button>':''}<button class="quiet" data-research-action="undo-edit" ${editUndo.has(c.ticker)?'':'disabled'} data-i18n="annual.copy.7e5f0217c204">Undo edit</button></div><span id="research-load-scope" data-i18n="annual.copy.80401d965dfa">Full annual case + Monte Carlo</span>${identityError?'':myValuationsButtonHTML()}</div><details class="research-action-menu"><summary data-i18n="${undo.has(c.ticker)?'annual.toolbar.caseActionsUndo':'annual.copy.e05d3a59796a'}">${undo.has(c.ticker)?'Case actions · Undo available':'Case actions'}</summary><div class="research-actions">${annualReviewAlternativeButtons(c)}${c.ticker==='GOOG'?`<button class="quiet" data-research-action="terminal-comparison">${annualTextHTML('Compare terminal-only research baseline')}</button>`:''}<button class="quiet" data-research-action="undo" ${undo.has(c.ticker)?'':'disabled'} data-i18n="annual.copy.f72136286722">Undo last case change</button><button class="quiet" data-research-action="load" data-i18n="annual.copy.ec7a21adbacc">Reload original operating path only</button><button class="quiet" data-research-action="export" data-i18n="annual.copy.fb31d62aea8c">Export annual case</button><button class="quiet" data-annual-evidence="preset" data-i18n="annual.copy.ef574a15ba6a">Research preset details</button><button class="quiet" data-annual-evidence="overview" data-i18n="annual.copy.22e4a80b8d44">All reviewed cases</button></div><p class="micro">${localizedText("annual.toolbar.reloadScope",{version:c.incrementalResearch?.version||RESEARCH_VERSION})}</p></details></div><div class="workspace-mobile-tabs" role="group" aria-label="Annual mobile workspace" data-i18n-aria-label="annual.copy.2525e976785c">${[['result','Result'],['inputs','Inputs'],['evidence','Evidence']].map(([key,label])=>`<button type="button" data-annual-mobile="${key}" aria-pressed="${ui.mobile===key}">${annualTextHTML(label)}</button>`).join('')}</div><div class="workspace-main" data-view="${ui.view}"><div class="workspace-stage"><div id="research-results" class="workspace-summary" aria-live="polite">${summaryHTML()}</div><div class="workspace-view-tabs" role="tablist" aria-label="Annual workspace view" data-i18n-aria-label="annual.copy.da40b213d2d2">${[['result','Forecast'],['simulation','Valuation range'],['schedule','Annual tables']].map(([key,label])=>`<button type="button" id="annual-view-${key}" data-annual-view="${key}" role="tab" aria-controls="${key==='inputs'?'research-editor':'annual-'+key+'-view'}" aria-selected="${key===ui.view}" tabindex="${key===ui.view?'0':'-1'}" ${key==='inputs'?'class="workspace-mobile-inputs"':''}>${annualTextHTML(label)}</button>`).join('')}</div><section id="annual-result-view" class="workspace-view pane-scroll" data-annual-pane="result" role="tabpanel" aria-labelledby="annual-view-result" ${ui.view==='result'?'':'hidden'}><div id="annual-path-result">${identityError?'':researchPathHTML(c,d,damodaranState??{})}</div>${damodaranState?`<div data-annual-dm-companion="forecast">${damodaranCompanionPanelHTML('forecast')}</div>`:''}</section><section id="annual-simulation-view" class="workspace-view annual-simulation-view" data-annual-pane="simulation" role="tabpanel" aria-labelledby="annual-view-simulation" ${ui.view==='simulation'?'':'hidden'}><div id="research-simulation-root"></div></section><section id="annual-schedule-view" class="workspace-view pane-scroll annual-schedule-view" data-annual-pane="schedule" role="tabpanel" aria-labelledby="annual-view-schedule" ${ui.view==='schedule'?'':'hidden'}>${schedule}${damodaranState?`<div id="annual-damodaran-ledger">${damodaranState.value?damodaranAnnualLedgerHTML(damodaranState.value):''}</div><div data-annual-dm-companion="tables">${damodaranCompanionPanelHTML('tables')}</div>`:''}</section></div><aside id="research-editor" class="workspace-editor pane-scroll" aria-label="Base-case assumptions" data-i18n-aria-label="annual.copy.eb7bcb3e5e42"><div class="annual-editor-heading"><span class="eyebrow" data-i18n="annual.copy.8b9b7970090e">BASE-CASE ASSUMPTIONS</span><h2 data-i18n="annual.copy.26f810adad32">Edit the annual path</h2></div><div class="annual-context-tabs" role="tablist" aria-label="Base-case input group" data-i18n-aria-label="annual.copy.eb86fc4e43f6">${editors.map(([key,label])=>`<button type="button" id="annual-editor-${key}" data-annual-editor="${key}" role="tab" aria-controls="annual-editor-panel-${key}" aria-selected="${ui.editor===key}" tabindex="${ui.editor===key?'0':'-1'}">${annualTextHTML(label)}</button>`).join('')}</div><section id="annual-editor-panel-annual" class="annual-editor-panel" data-annual-editor-panel="annual" role="tabpanel" aria-labelledby="annual-editor-annual" ${ui.editor==='annual'?'':'hidden'}>${identityError?'<p data-i18n="annual.copy.e1a9332fadaf">Export this retained draft or load the reviewed case to edit.</p>':annualContextEditorHTML(c,d,ui.year,damodaranState)}${damodaranState?`<div data-annual-dm-editor="1">${damodaranDisclosureHTML(1)}</div><div data-annual-dm-editor="4">${damodaranDisclosureHTML(4)}</div>`:''}<div hidden>${annualTextHTML(c.anchor.classification)} ${['ONTO','MRVL'].includes(c.ticker)?annualTextHTML(c.anchor.fiscalCalendarCaution||''):esc(c.anchor.fiscalCalendarCaution||'')} ${esc(d?.currency||c.currency)} millions; rates in percent.</div></section><section id="annual-editor-panel-terminal" class="annual-editor-panel" data-annual-editor-panel="terminal" role="tabpanel" aria-labelledby="annual-editor-terminal" ${ui.editor==='terminal'?'':'hidden'}>${identityError?'':annualTerminalHTML(d,damodaranState)}${damodaranState?`<div data-annual-dm-editor="5">${damodaranDisclosureHTML(5)}</div>`:''}</section><section id="annual-editor-panel-claims" class="annual-editor-panel" data-annual-editor-panel="claims" role="tabpanel" aria-labelledby="annual-editor-claims" ${ui.editor==='claims'?'':'hidden'}>${identityError?'':damodaranState?`<div data-annual-dm-editor="6">${damodaranDisclosureHTML(6)}</div>`:researchClaimsEditorHTML(c,d).replace('<details class="research-card">','<details class="research-card" open>')}</section><section id="annual-editor-panel-timing" class="annual-editor-panel" data-annual-editor-panel="timing" role="tabpanel" aria-labelledby="annual-editor-timing" ${ui.editor==='timing'?'':'hidden'}>${damodaranState?`<div id="annual-filing-timing">${researchPathDateHTML(filing?.periodEnd,filing?.filedAt,filing?.sourceUrl)}</div>`:timing}</section><section id="annual-editor-panel-notes" class="annual-editor-panel" data-annual-editor-panel="notes" role="tabpanel" aria-labelledby="annual-editor-notes" ${ui.editor==='notes'?'':'hidden'}><label for="research-notes" data-i18n="annual.copy.607ad603d6a4">Your reasoning and next evidence to watch</label><textarea id="research-notes" ${identityError?'disabled':''} data-research-text="notes" rows="8">${esc(d?.notes||'')}</textarea><p class="micro" data-i18n="annual.copy.8c3d33e436a6">Notes stay with this annual case. Guided and Historical drafts are separate.</p></section></aside></div><div class="research-statusline workspace-statusbar"><p id="research-action-status" role="status"></p><p id="research-save-state" class="micro"></p></div><div class="annual-evidence-store" hidden><div id="research-preset-context">${researchPresetHTML(d,presets,{error:presetError,ticker:c.ticker,undoAvailable:undo.has(c.ticker)})}</div><div id="research-analysis">${analysisHTML()}</div><section id="annual-source-evidence"><h2>${localizedText('annual.damodaran.sources',{ticker:c.ticker})}</h2><p>${researchTextHTML(c.ticker)}</p><div id="annual-reviewed-sources">${annualReviewSources(c,filing)}</div>${(c.reviewedAnnualCase||c.researchAssumptions)?'':`<p>${link(dossier,'Full company dossier')} · ${link(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#guidance`,'Guidance and outcomes')} · ${link(`./data/renewed-research-2026-10-17/evidence-${c.ticker}.html#management`,'Management evidence')} · ${link('./data/renewed-research-2026-10-17/evidence.json','Structured evidence')}</p>`}<p data-i18n="annual.copy.02fce966214a">Reported facts, management statements and analyst judgments are classified separately. Sources have dated reading scope; coverage is bounded, not a claim to have read every statement.</p>${differences}</section>${['growth','profitability','capital','terminal','history'].map(key=>annualAssumptionEvidenceHTML(c,d,presets,key)).join('')}<div id="annual-overview-evidence">${researchOverviewHTML(library)}</div></div><div id="annual-evidence-host" class="workspace-evidence-host" hidden></div></section>`;
  root.innerHTML+=coverageHTML(catalog,catalogError);
  prepareFlowTables(root);localizeAnnualPresentation(root);
  const host=root.querySelector('#annual-evidence-host');root.querySelector('.workspace-main')?.appendChild(host);let previousMobile=ui.mobile;if(host?.ownerDocument)evidence=createContextualEvidencePanel({host,id:'annual-contextual-evidence',getFocusFallback:()=>[root.querySelector('[data-annual-editor][aria-selected="true"]'),root.querySelector('[data-annual-view][aria-selected="true"]'),root.querySelector('#research-company')],onOpen:({key,invoker})=>{const keepEditor=!root.querySelector('#research-editor')?.hidden;activeEvidence={key,invoker};if(!passiveEvidenceOpen)cancelMotion(root);root.querySelector('.screen-workspace')?.setAttribute('data-evidence-open','true');if(ui.mobile!=='evidence')previousMobile=ui.mobile;host.hidden=false;selectMobile('evidence',{keepEditor});},onClose:()=>{activeEvidence=null;root.querySelector('.screen-workspace')?.setAttribute('data-evidence-open','false');host.hidden=true;selectMobile(previousMobile);}});
  root.querySelectorAll('[data-annual-mobile]').forEach(button=>button.onclick=()=>{const next=button.dataset.annualMobile;if(next==='evidence'){const target=root.querySelector('[data-annual-evidence="sources"]');if(target){openAnnualEvidence('sources',button);}}else{evidence?.close({restoreFocus:false});selectMobile(next);}});
  bindCompanyPicker(root,entries,c.ticker,choose);
  if(!identityError)mountMyValuations({model:'annual',root,context:savedContext,open:openSaved});
  const basePicker=root.querySelector('#annual-base-period');if(basePicker)basePicker.onchange=()=>{const ui=currentUI();ui.base=basePicker.value;try{storage?.setItem(baseKey(c.ticker),ui.base);}catch{}updateResults();};
  root.querySelectorAll('[data-research-company]').forEach(button=>button.onclick=()=>choose(button.dataset.researchCompany));
  root.querySelectorAll('[data-research-input]').forEach(el=>{el.onfocus=()=>{activeEdit=null;};el.onblur=()=>{activeEdit=null;};el.oninput=()=>{
   const group=el.dataset.researchInput,field=el.dataset.field;if(!editingProxy)rememberEdit(`${group}:${el.dataset.index||''}:${field}`);
   const parsed=parseDisplayedNumber(el.value),value=parsed===null?null:parsed/Number(el.dataset.scale||1);
   el.dataset.raw=finite(parsed)||parsed===null?plain(parsed):el.value;el.setAttribute('title',t('annual.input.edit'));
   if(group==='annual')d.annual[Number(el.dataset.index)][field]=value;else if(group==='terminal')d.terminal[field]=value;else if(group==='timing')d.timing[field]=value;else if(group==='bridge'){d.bridgeInputs||={};d.bridgeInputs[field]=value;}
   else if(group==='current-capital'){const parts=field.split('.'),last=parts.pop();let target=d.currentCapitalScenario;for(const part of parts)target=target?.[part];if(target&&Object.prototype.hasOwnProperty.call(target,last))target[last]=value;el.dataset.raw=finite(parsed)||parsed===null?plain(parsed):el.value;el.setAttribute('title',t('annual.input.edit'));el.setAttribute('aria-invalid',String(value===null||!finite(value)));}
   if(group==='annual'){el.dataset.raw=finite(parsed)||parsed===null?plain(parsed):el.value;el.setAttribute('title',t('annual.input.edit'));el.setAttribute('aria-invalid',String(value===null||!finite(value)||(field==='revenue'&&value<=0)||(field==='margin'&&(value<-.5||value>1))||(field==='taxRate'&&(value<0||value>.6))||(field==='wacc'&&(value<=0||value>1))));}
   if(group==='terminal'&&field==='margin'&&d.marginPath?.enabled&&finite(value)&&value>0&&value<=1){try{d=applyAnnualMarginPath(d,c,{...d.marginPath,terminalMargin:value,enabled:true});root.querySelectorAll('[data-research-input="annual"][data-field="margin"]').forEach(cell=>{const raw=d.annual[Number(cell.dataset.index)].margin*100;cell.dataset.raw=plain(raw);cell.value=num(raw,2);});const phase=root.querySelector('#annual-margin-terminalMargin');if(phase)setPrecisionInput(phase,value,100);}catch(error){annualSetText(root.querySelector('#research-action-status'),error.message);}}
   if(group==='annual'&&field==='margin')annualSetText(root.querySelector('#research-action-status'),'Year '+(Number(el.dataset.index)+1)+' margin input updated. The chart follows the explicit yearly values; invalid inputs withhold valuation.');
   const overrideNote=root.querySelector('#annual-margin-overrides');if(overrideNote){const years=Object.keys(annualMarginOverrides(d));overrideNote.textContent=years.length?t('annual.margin.overrides',{years:years.join(', ')}):'';}
   if(group==='terminal'&&damodaranState){
    const overrides=d.damodaran??={};
    if(field==='wacc'){const risk=overrides.wacc??={};risk.mode='scalar-override';risk.waccTerminal=value;}
    else{const terminal=overrides.terminal??={};terminal[field]=value;if(field==='roic')terminal.moatMode='durable-moat';}
   }
   if(group==='terminal'&&field==='growth'&&finite(value))shareTerminalGrowth(c.ticker,value,'annual');
   if(group==='annual'||group==='terminal')d.userEdited=true;save();syncYearEditor(editingProxy);updateResults();
  };});
  const exactFocus=el=>{el.onfocus=()=>{activeEdit=null;el.value=el.dataset.raw;};el.onblur=()=>{activeEdit=null;const raw=el.dataset.raw;if(raw!==''&&finite(Number(raw)))el.value=num(Number(raw),Number(el.dataset.displayDigits));};};
  root.querySelectorAll('[data-research-input]').forEach(exactFocus);
  root.querySelectorAll('[data-research-input="annual"]').forEach(el=>{
   exactFocus(el);el.onkeydown=e=>{if(!['ArrowUp','ArrowDown','Enter'].includes(e.key))return;const shift=e.key==='ArrowUp'||e.key==='Enter'&&e.shiftKey?-1:1,index=Number(el.dataset.index)+shift;if(index<0||index>=d.annual.length)return;e.preventDefault();root.querySelector(`[data-research-input="annual"][data-index="${index}"][data-field="${el.dataset.field}"]`)?.focus();};
  });
  root.querySelectorAll('[data-year-field]').forEach(el=>{
   exactFocus(el);el.oninput=()=>{const ui=currentUI(),field=el.dataset.yearField,parsed=parseDisplayedNumber(el.value);rememberEdit(`annual:${ui.year}:${field}`);el.dataset.raw=finite(parsed)||parsed===null?plain(parsed):el.value;el.setAttribute('title',t('annual.input.edit'));
    const previous=editablePriorRevenue(ui.year),targetField=field==='growth'?'revenue':field;
    const value=parsed===null?null:field==='growth'?finite(previous)&&previous>0?previous*(1+parsed/100):NaN:parsed/Number(el.dataset.scale||1);
    const target=root.querySelector(`[data-research-input="annual"][data-index="${ui.year}"][data-field="${targetField}"]`);
    // Use the same authoritative cell handler; no rounding or separate economics.
    target.value=field==='growth'?(value===null?'':Number.isNaN(value)?finite(parsed)?'NaN':el.value:plain(value)):el.value;
    editingProxy=el;try{target.oninput();}finally{editingProxy=null;}syncYearEditor(el);el.setAttribute('aria-invalid',target.getAttribute('aria-invalid')||'false');
   };
  });
  const marginMode=root.querySelector('#annual-margin-mode');if(marginMode)marginMode.onchange=()=>changeMarginPath({enabled:marginMode.value==='phased'},'annual-margin-mode');
  root.querySelectorAll('[data-margin-prefix="annual"]').forEach(el=>{el.onfocus=()=>{activeEdit=null;};el.onblur=()=>{activeEdit=null;};const edit=()=>{const parsed=parseDisplayedNumber(el.value),value=parsed===null?null:parsed/Number(el.dataset.scale);changeMarginPath({enabled:true,[el.dataset.marginControl]:value},el.id);};el.oninput=edit;el.onchange=()=>{const value=readPrecisionInput(el,Number(el.dataset.scale)),current=el.dataset.marginControl==='terminalMargin'?d.terminal.margin:d.marginPath?.[el.dataset.marginControl];if(!Object.is(current,value)){el.value=String(value*Number(el.dataset.scale));edit();}};});
  const horizon=root.querySelector('#annual-growth-horizon');if(horizon)horizon.onchange=()=>changeGrowthHorizon(horizon.value);
  const openHorizon=root.querySelector('#annual-horizon-years');if(openHorizon)openHorizon.onchange=()=>{
   const years=Number(openHorizon.value);if(years===d.annual.length)return;
   if(!Number.isInteger(years)||years<3||years>30){openHorizon.setAttribute('aria-invalid','true');root.querySelector('#research-action-status').innerHTML=localizedText('annual.damodaran.horizonRange');return;}
   rememberEdit('annual-horizon-years');d.damodaran??={};resizeAnnualDraft(d,years);save();render();root.querySelector('#annual-horizon-years')?.focus({preventScroll:true});
  };
  const marginal=root.querySelector('#annual-marginal-sales-capital');if(marginal)marginal.onchange=()=>{
   const value=readPrecisionInput(marginal),status=root.querySelector('#research-action-status'),error='Enter a positive marginal sales / capital assumption; the previous case is retained.';
   if(!finite(value)||value<=0){marginal.setAttribute('aria-invalid','true');annualSetText(status,error);return;}
   // Repair presentation even when the retained model value needs no change.
   marginal.removeAttribute('aria-invalid');
   if(status?.textContent===annualLabel(error))annualSetText(status,'');
   if(Object.is(value,d.derivedForecast.marginalSalesCapital))return;
   changeGrowthHorizon(d.derivedForecast.growthMaturityYear,{marginalSalesCapital:value});
  };
  const year=root.querySelector('#annual-edit-year');if(year)year.onchange=()=>{activeEdit=null;currentUI().year=Number(year.value);syncYearEditor();};
  root.querySelectorAll('[data-research-text]').forEach(el=>{el.onfocus=()=>{activeEdit=null;};el.onblur=()=>{activeEdit=null;};el.oninput=()=>{if(identityError)return;const key=el.dataset.researchText;rememberEdit('text:'+key);if(key==='notes')d.notes=el.value;else d.timing[key]=el.value;save();if(key!=='notes')updateResults();};});
  bindAnalystAllocation(root,d,{save,rerender:render,updateResults,remember:rememberEdit,endEdit:()=>{activeEdit=null;}});
  root.querySelectorAll('[data-research-claim-select]').forEach(el=>el.onchange=()=>{rememberEdit('claim:'+el.dataset.researchClaimSelect);d.bridgeInputs||={};d.bridgeInputs[el.dataset.researchClaimSelect]=el.value;save();updateResults();});
  const awardMethod=root.querySelector('[data-capital-award-method]');if(awardMethod)awardMethod.onchange=()=>{
   rememberEdit('capital-award-method');const award=d.currentCapitalScenario.existingAwardSensitivity;award.method=awardMethod.value;if(award.method!=='gross-shares')award.shares=0;if(award.method!=='claim')award.claim=0;
   root.querySelectorAll('[data-capital-award-panel]').forEach(panel=>{panel.hidden=panel.dataset.capitalAwardPanel!==award.method;});
   for(const field of ['shares','claim']){const el=root.querySelector(`[data-research-input="current-capital"][data-field="existingAwardSensitivity.${field}"]`);if(el){el.dataset.raw=plain(award[field]);el.value=num(award[field],Number(el.dataset.displayDigits));el.setAttribute('title',t('annual.input.edit'));}}
   save();updateResults();
  };
  const mode=root.querySelector('#research-timing-mode');if(mode)mode.onchange=()=>{rememberEdit('timing-mode');d.timing.mode=mode.value;save();updateResults();};
  const saveState=root.querySelector('#research-save-state');if(saveState)annualSetText(saveState,identityError?'Saved draft retained for recovery':storageOkay?'Annual draft saved on this device':'Storage unavailable · export before leaving');
  bindTabKeys('[data-annual-view]','annualView',selectView);bindTabKeys('[data-annual-editor]','annualEditor',selectEditor);
  syncAnnualFieldIssues(root,d,Boolean(damodaranState));
  selectView(ui.view);selectMobile(ui.mobile);selectEditor(ui.editor);syncYearEditor();bindActions();bindEvidence();mountSimulationPanel();bindPrecisionInputs(root);localizeAnnualPresentation(root);present();
 }
 const refreshLocalizedPresentation=()=>{
  refreshCompanyPicker(root,entries);localizeAnnualPresentation(root);refreshAnalystAllocationLocale(root);
  root.querySelectorAll('[data-review-alternative]').forEach(button=>{button.textContent=getLocale()==='zh-Hans'?button.dataset.zh:button.dataset.en;});
  syncAnnualFieldIssues(root,d,Boolean(damodaranState));
  if(pendingCompany){present();return;}
  if(!identityError&&d?.annual?.length){const values=annualCapitalDiagnosticText(c,d,currentUI().year);root.querySelectorAll('[data-annual-capital-diagnostic]').forEach(node=>{node.textContent=values[node.dataset.annualCapitalDiagnostic]??'';});}
  root.querySelectorAll('[data-raw]').forEach(node=>{node.setAttribute('title',t('annual.input.edit'));});present();
 };
 const releaseLocale=onLocaleChange(refreshLocalizedPresentation);
 choose(read(RESEARCH_STORAGE_PREFIX+'selection')||'AAPL');
 return {choose,useResearch,selectView,selectMobile,selectEditor,getDirectory:()=>structuredClone(entries),setPresentation(callback){presentation=callback;present();},openCompany(ticker){if(!library.companies.some(row=>row.ticker===ticker))throw Error('No reviewed annual case for this company.');choose(ticker);navigate('renewed');},getState:()=>({company:structuredClone(c),draft:structuredClone(d),identityError,readiness:pendingCompany?'research-pending':'ready',catalogCompany:structuredClone(pendingCompany),valuation:structuredClone(damodaranState?.value??null)}),destroy(){releaseDamodaran?.();releaseLinkedGrowth();releaseLocale();releaseAnnualPresentation(root);cancelMotion(root);evidence?.destroy();viewAnimation?.cancel?.();clearSimulation();root.innerHTML='';}};
}

if(typeof document!=='undefined'){
 const root=document.querySelector('#renewed-research-app');
 if(root)mountResearchWorkspace(root,{catalogBundle:undefined,navigate:page=>{if(page==='renewed'&&root.hasAttribute('data-guided-review'))return;document.querySelector(`[data-tab="${page}"]`)?.click();}}).then(workspace=>{root.useResearch=workspace.useResearch;root.openCompany=workspace.openCompany;root.workspace=workspace;window.dispatchEvent(new CustomEvent('valuation:annual-ready'));}).catch(e=>{root.innerHTML=`<div class="error">${annualTextHTML(e.message)}</div>`;localizeAnnualPresentation(root);});
 const open=document.querySelector('#open-renewed-research');if(open)open.onclick=e=>{e.preventDefault();document.querySelector('[data-tab="renewed"]')?.click();};
}
