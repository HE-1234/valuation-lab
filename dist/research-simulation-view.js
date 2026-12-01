import {displayNumber} from './number-display.js';
import {jointDefaults, isJoint} from './joint-simulation-config.js';
import {DEFAULT_SIMULATION_TRIALS} from './simulation-count-policy.js';
import {hasResearchReferencePolicy} from './research-reference-defaults.js';
import {referenceStatusMessage} from './research-reference-status.js';
import './annual-metrics-i18n.js';
import {t, localizedText} from './i18n.js';
import {annualMessage, annualMessageKey, annualLabel, annualTextHTML} from './annual-localization.js';
import {annualPathDefaults} from './annual-path-sampling.js';
import {DERIVED_CAPITAL_POLICY} from './annual-growth-horizon.js';
import {mountSimulation} from './simulation-view.js';
import {
 simulationResearchDefaults, validateResearchSimulationConfig, simulateResearch, simulateResearchAsync,
 researchAnnualPathContext, RESEARCH_SIMULATION_DRIVER_LABELS, RESEARCH_SIMULATION_DRIVER_DESCRIPTIONS,
} from './research-simulation.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(value,digits=2)=>displayNumber(value,digits);
const viewBases=new Map();

export function annualResearchSimulationAdapter(draft,damodaranContext){
 const key=draft.caseId;
 const source=damodaranContext?.snapshot;
 const currency=source?.currency??draft.currency;
 const derived=draft.schemaVersion===2;
 const usesReferencePreset=hasResearchReferencePolicy(draft);
 const researchDistributions=draft.incrementalResearch?null:draft.researchPreset?.defaultSimulationConfig;
 const presetVersion=draft.researchPreset?.version??draft.researchPreset?.presetId;
 const hasPerShare=Number.isFinite(damodaranContext?.baseValuation?.equityBridge.perOrdinaryShare);
 let basis=viewBases.get(key)||(hasPerShare?'perShare':'enterprise');
 let lastQuoteDate='';
 const shareMode=(damodaranContext?.config?.bridge??damodaranContext?.config?.bridgeConfig)?.shareMode;
 const ordinaryShares=source?.adrRatio>1||currency!=='USD'||/\bordinary\b/i.test(source?.shareBasis??draft.shareBasis??'');
 const shareName=shareMode==='adr'?'ADS':ordinaryShares?'ordinary':'common';
 const shareLabel=`Conditional ${shareName}-share value`;
 const name=()=>basis==='perShare'?shareLabel:'Operating enterprise value';
 const unit=()=>basis==='perShare'?`${currency} / ${shareName} share`:`${currency} million EV`;
 const effectiveConfig=config=>derived&&config&&typeof config==='object'&&!Array.isArray(config)
  ?{...config,capitalPolicy:DERIVED_CAPITAL_POLICY}:config;
 const annualContext=()=>researchAnnualPathContext(draft,damodaranContext);
 const validate=config=>effectiveConfig(validateResearchSimulationConfig(config));
 const defaults=()=>{
  const model=simulationResearchDefaults(draft,damodaranContext);
  const horizon=damodaranContext?.baseValuation?.horizonYears??draft.annual.length;
  const fresh=researchDistributions
   ?{...model,...structuredClone(researchDistributions),method:'annual-path',annualPath:annualPathDefaults(horizon)}:model;
  return jointDefaults({...effectiveConfig(fresh),trials:DEFAULT_SIMULATION_TRIALS},{horizon,capital:'investmentFactor'});
 };
 const relationshipsMarkup=config=>{
  const note=isJoint(config)?'':`<p class="micro" data-i18n="annual.copy.8a63274d15ce">Growth paths and the other stress draws are independent. This is an explicit modeling assumption. The revenue-scaled policy links investment to the sampled revenue path; it does not estimate correlations. Signed investment, releases and customer advances keep their existing sign. Declining revenue never automatically creates a release.</p>`;
  const label='<span data-i18n="annual.copy.57d54aef5302">How investment responds to revenue</span>';
  if(derived){
   return `<label for="mc-capital-policy">${label}<select id="mc-capital-policy" disabled><option value="${DERIVED_CAPITAL_POLICY}" selected data-i18n="annual.copy.96371ad6db98">Committed spending floor plus growth</option></select></label><p class="micro">${localizedText('annual.simulation.derived',{ratio:fmt(draft.derivedForecast?.marginalSalesCapital)})}</p>${note}`;
  }
  return `<label for="mc-capital-policy">${label}<select id="mc-capital-policy"><option value="fixed-schedule" ${config.capitalPolicy==='fixed-schedule'?'selected':''} data-i18n="annual.copy.37a629ce21bd">Keep reviewed absolute investment</option><option value="revenue-scaled" ${config.capitalPolicy==='revenue-scaled'?'selected':''} data-i18n="annual.copy.1e436d5d1aeb">Scale investment with scenario revenue</option></select></label><p class="micro">${localizedText('simulation.dmAnnualInvestment')}</p>${note}`;
 };
 const renderMessage=field=>{
  const message=presentationMessage(field);
  return message?t(message.key,message.params):'';
 };
 const outputMarkup=result=>{
  const enterpriseParams={currency},shareParams={name:annualLabel(shareLabel),currency};
  const shareOption=result.bridgeCoverage.complete
   ?`<option value="perShare" ${basis==='perShare'?'selected':''} data-i18n="annual.simulation.shareOption" data-i18n-params="${esc(JSON.stringify(shareParams))}">${esc(t('annual.simulation.shareOption',shareParams))}</option>`:'';
  const bridgeNote=result.bridgeCoverage.complete?localizedText('annual.simulation.shareBridge',{share:annualLabel(shareName)})
   :annualTextHTML('Common-share output is withheld: the dated capital or share bridge is unresolved.');
  const allFixed=!['annual-path','joint-annual-path'].includes(result.config.method)&&Object.values(result.config.drivers).every(spec=>spec.type==='fixed');
  return `<div class="mc-output-choice"><label for="mc-value-basis"><span data-i18n="annual.copy.69670a8f9477">Chart value</span><select id="mc-value-basis"><option value="enterprise" ${basis==='enterprise'?'selected':''} data-i18n="annual.simulation.enterpriseOption" data-i18n-params="${esc(JSON.stringify(enterpriseParams))}">${esc(t('annual.simulation.enterpriseOption',enterpriseParams))}</option>${shareOption}</select></label><p class="micro">${bridgeNote} ${allFixed?annualTextHTML('All inputs are Fixed. The single bar is this one selected case, not an estimated confidence range.'):''}</p></div>`;
 };
 const summaryMarkup=result=>{
  const coverage=localizedText('annual.simulation.coverage',{accepted:fmt(result.bridgeCoverage.accepted,0),total:fmt(result.bridgeCoverage.total,0)});
  const capitalDescription=damodaranContext?localizedText('simulation.dmAnnualInvestment'):annualTextHTML(result.method?.capitalDescription??'');
  return `<div class="mc-bridge-summary"><p>${capitalDescription}</p><p><b data-i18n="annual.copy.08caf5f8267d">Dated equity coverage:</b> ${coverage}</p></div>`;
 };
 const adapter={
  ...(usesReferencePreset?{referenceStatusMessage:config=>referenceStatusMessage(config,annualContext(),value=>{
   const checked=validate(value);
   if(!derived&&checked.capitalPolicy===DERIVED_CAPITAL_POLICY)throw Error('Derived capital policy requires a version-2 annual horizon draft.');
   return checked;
  })}:{}),
  id:'annual-research',idPrefix:'research-',savedConfig:draft.researchSimulationConfig,captureDraft:()=>structuredClone(draft),
  labels:RESEARCH_SIMULATION_DRIVER_LABELS,annualPathContext:annualContext,
  tabNames:{growthPremium:'Growth',marginShift:'Margin shift',investmentMultiplier:'Investment',waccShift:'WACC shift'},
  defaultNote:researchDistributions?t('annual.simulation.presetDefaults',{version:presetVersion??''}):undefined,
  defaults,validate,
  simulate:(config,runDraft=draft)=>simulateResearch(runDraft,config,damodaranContext),
  simulateAsync:(config,options,runDraft=draft)=>simulateResearchAsync(runDraft,config,{...options,damodaranContext}),
  profileNote:RESEARCH_SIMULATION_DRIVER_DESCRIPTIONS.growthPremium,
  driverFallbacks:{growthPremium:{low:-.05,mode:0,high:.05},marginShift:{low:-.05,mode:0,high:.05},investmentMultiplier:{low:.75,mode:1,high:1.25},waccShift:{low:-.015,mode:0,high:.015}},
  relationshipsMarkup,
  collectSettings:(config,find)=>{const input=find('#mc-capital-policy');if(input)config.capitalPolicy=input.value;},
  bindSettings:(find,changed)=>{const input=find('#mc-capital-policy');if(input)input.onchange=changed;},
  samplingMarkup:()=>'<p class="micro" data-i18n="annual.copy.aaa67f350434">Operating EV is available for every company with a valid annual path. A common-share chart is offered only when all accepted scenarios have a valid dated capital and share bridge. Results remain conditional on unresolved claims.</p>',
  normalizeResult:raw=>{
   lastQuoteDate=raw.quote?.date??raw.timing.date;
   if(basis==='perShare'&&!raw.bridgeCoverage.complete)basis='enterprise';
   const display=basis==='perShare'?raw.perShare:raw.enterprise;
   return {...raw,...display,units:raw.units,enterprise:raw.enterprise,equity:raw.equity,perShare:raw.perShare,
    displayBasis:basis,displayUnits:unit(),zeroEquityCount:basis==='perShare'?raw.zeroEquityCount:0,
    zeroEquityShare:basis==='perShare'?raw.zeroEquityShare:0,
    quote:basis==='perShare'&&raw.quote?raw.quote:{status:'blocked',message:'Operating enterprise value is not a quoted common-share price.'}};
  },
  valueUnit:()=>renderMessage('valueUnit'),valuePhrase:()=>renderMessage('valuePhrase'),axisLabel:()=>renderMessage('axisLabel'),
  valueColumn:()=>renderMessage('valueColumn'),tableCaption:()=>renderMessage('tableCaption'),
  outputMarkup,summaryMarkup,
  bindOutput:(find,repaint)=>{const input=find('#mc-value-basis');input.onchange=()=>{
   const restoreFocus=document.activeElement===input;
   basis=input.value;viewBases.set(key,basis);repaint();
   if(restoreFocus)find('#mc-value-basis')?.focus?.({preventScroll:true});
  };},
  errorMessage:annualMessage,presentationKey:annualMessageKey,presentationMessage,
 };
 function presentationMessage(field){
  const isShare=basis==='perShare',share=annualLabel(shareName);
  if(damodaranContext&&field==='fixedNote')return {key:'simulation.dmMethod',params:{}};
  if(researchDistributions&&field==='defaultNote')return {key:'annual.simulation.presetDefaults',params:{version:presetVersion??''}};
  if(usesReferencePreset&&['introduction','defaultNote'].includes(field))return {key:'annualReference.'+(field==='defaultNote'?'defaults':field),params:{}};
  const generalMessages={introduction:'scopeResearch',defaultNote:'defaults',uncertaintyNote:'note',fixedNote:'fixedFacts'};
  if(generalMessages[field])return {key:'annualMetrics.'+generalMessages[field],params:{}};
  if(field==='valueUnit')return {key:isShare?'annual.simulation.unitShare':'annual.simulation.unitEnterprise',params:{currency,share}};
  if(field==='valuePhrase')return {key:isShare?'annual.simulation.phraseShare':'annual.simulation.phraseEnterprise',params:{currency,share}};
  if(field==='axisLabel')return {key:isShare?'annual.simulation.axisShare':'annual.simulation.axisEnterprise',params:{currency,share:share.toUpperCase()}};
  if(field==='valueColumn')return {key:annualMessageKey(isShare?'Value / share':'Operating EV · millions'),params:{}};
  if(field==='tableCaption')return {key:'annual.simulation.caption',params:{name:annualLabel(name()),unit:renderMessage('valueUnit')}};
  if(field==='quoteNote')return {key:'annual.simulation.quote',params:{name:annualLabel(name()),date:lastQuoteDate}};
  const message=annualMessageKey(adapter[field]);
  return message?{key:message,params:{}}:null;
 }
 return adapter;
}

export function mountAnnualResearchSimulation(root,{draft,companyCase,onConfigChange,...options}){
 if(!root)return ()=>{};
 const source=options.damodaranContext?.snapshot;
 const snapshot={ticker:draft.ticker,currency:source?.currency??draft.currency,periodEnd:source?.periodEnd??draft.discountOrigin,
  raw:{id:source?.id??draft.caseId},sourceUrl:source?.sourceUrl??companyCase?.sourceUrl};
 return mountSimulation(root,snapshot,draft,{...options,onConfigChange,adapter:annualResearchSimulationAdapter(draft,options.damodaranContext)});
}
