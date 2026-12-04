// Current-company assumption presets only. Historical freezes and DCF arithmetic
// are deliberately outside this module. A researched case is a dated judgment,
// never a claim that its inputs are reported facts or have been reviewed by a user.
import {defaults,validDate} from './engine.js';
import {FLEXIBLE_PROFILE_ID} from './current-operating.js';
import {marginPathIssues,YEARLY_MARGIN_PATH_VERSION} from './margin-path.js';
import {taxPathIssues} from './tax-path.js';
import {capitalPathIssues} from './capital-efficiency.js';

export const BASE_CASE_PATH='./data/company-base-cases.json';
export const BASE_CASE_PROVENANCE_VERSION=1;
const genericVersion='generic-v1';
const keys=Object.keys(defaults);
const judgmentKeys=keys.filter(k=>k!=='years');
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const text=x=>typeof x==='string'&&x.trim().length>0;
const http=x=>typeof x==='string'&&/^https?:\/\//.test(x);
const clone=x=>structuredClone(x);
const normalizationOf=x=>({normalizationDelta:x?.normalizationDelta??0,adjustmentReason:x?.adjustmentReason??'',adjustmentSource:x?.adjustmentSource??''});
const equalAssumptions=(a,b)=>object(a)&&object(b)&&keys.every(k=>finite(a[k])&&a[k]===b[k]);
const equalNormalization=(a,b)=>['normalizationDelta','adjustmentReason','adjustmentSource'].every(k=>a[k]===b[k]);
const validAssumptions=a=>object(a)&&keys.every(k=>finite(a[k]))&&a.years===10&&a.growth>=-.5&&a.growth<=1&&a.targetMargin>=0&&a.targetMargin<=1&&a.tax>=0&&a.tax<=.6&&a.salesCapital>0&&a.wacc>a.terminalGrowth&&a.wacc<=1&&a.terminalGrowth>=0&&a.terminalGrowth<=.05&&a.terminalROIC>a.terminalGrowth&&a.otherClaims>=0&&a.otherAssets>=0;
const cleanAssumptions=a=>Object.fromEntries(keys.map(k=>[k,a[k]]));
const annualKeys=['years','growth','targetMargin','tax','salesCapital','wacc','terminalGrowth','terminalROIC'];
const annualPaths=['operatingProfile','marginPath','taxPath','capitalPath'];
const onlyKeys=(value,allowed)=>object(value)&&Object.keys(value).every(k=>allowed.includes(k));
const inRange=(x,min,max)=>finite(x)&&x>=min&&x<=max;
const dateOnly=x=>validDate(x)&&x.length===10;
const annualSetYears=15;

function validAnnualWacc(wacc,assumptions){
 return onlyKeys(wacc,['waccTerminal','fadeStartYear','maturityYear'])&&
  inRange(wacc.waccTerminal,0,1)&&wacc.waccTerminal>assumptions.terminalGrowth&&
  Number.isInteger(wacc.fadeStartYear)&&Number.isInteger(wacc.maturityYear)&&
  wacc.fadeStartYear>=1&&wacc.fadeStartYear<wacc.maturityYear&&wacc.maturityYear<=assumptions.years;
}

function validAnnualDetail(d,company,library){
 if(!onlyKeys(d,['snapshotId','asOf','basis','assumptions','rationale','wacc',...annualPaths])||
  !text(d.snapshotId)||!d.snapshotId.startsWith(company.ticker+'-')||!dateOnly(d.asOf)||d.asOf>library.asOf)return false;
 const {basis,assumptions:a,rationale,operatingProfile:p,marginPath:m,taxPath:t,capitalPath:i}=d;
 if(!onlyKeys(basis,['periodEnd','mode','label','currency','revenue'])||!['ttm','annual-reference','research-anchor'].includes(basis.mode)||
  !(dateOnly(basis.periodEnd)||basis.mode==='research-anchor'&&basis.periodEnd===null)||
  !text(basis.label)||!/^[A-Z]{3}$/.test(basis.currency)||!finite(basis.revenue)||basis.revenue<=0)return false;
 if(!onlyKeys(a,annualKeys)||!annualKeys.every(k=>finite(a[k]))||!Number.isInteger(a.years)||!inRange(a.years,3,30)||
  a.growth<=-1||!inRange(a.targetMargin,0,1)||a.targetMargin===0||!inRange(a.tax,0,1)||a.salesCapital<=0||
  !inRange(a.wacc,0,1)||!inRange(a.terminalGrowth,0,.05)||a.wacc<=a.terminalGrowth||a.terminalROIC<=a.terminalGrowth)return false;
 if(!onlyKeys(rationale,annualKeys)||!annualKeys.every(k=>text(rationale[k])))return false;
 const n=Math.min(a.years,annualSetYears),fadeYear=Math.max(n+1,a.years);
 if(!onlyKeys(p,['schemaVersion','id','mode','explicitYears','subsequentGrowth'])||p.schemaVersion!==1||p.id!==FLEXIBLE_PROFILE_ID||
  p.mode!=='annual'||p.explicitYears!==n||!Array.isArray(p.subsequentGrowth)||p.subsequentGrowth.length!==n-1||
  !Array.from(p.subsequentGrowth).every(x=>finite(x)&&x>-1))return false;
 if(!onlyKeys(m,['enabled','version','nearTermMargins','terminalYear'])||m.enabled!==true||m.version!==YEARLY_MARGIN_PATH_VERSION||
  m.nearTermMargins?.length!==n||!Array.from(m.nearTermMargins??[]).every(finite)||m.terminalYear!==fadeYear||
  marginPathIssues({...m,startMargin:0,terminalMargin:a.targetMargin}).length)return false;
 return t?.enabled===true&&t.yearlyTaxRates?.length===n&&t.terminalYear===fadeYear&&!taxPathIssues(t,a.tax).length&&
  i?.enabled===true&&i.mode==='direct'&&i.yearlyReinvestment?.length===n&&i.terminalYear===fadeYear&&!capitalPathIssues(i).length;
}

// A bounded optional read: delayed or missing research must not prevent access
// to the financial library or relabel generic inputs as researched.
export async function fetchBaseCases({fetcher=globalThis.fetch,timeoutMs=3000}={}){
 if(typeof fetcher!=='function')return null;
 const controller=typeof AbortController==='function'?new AbortController():null;
 let timer;
 try{
  const request=(async()=>{const r=await fetcher(BASE_CASE_PATH,controller?{signal:controller.signal}:undefined);if(!r?.ok)return null;const data=await r.json();return data?.schemaVersion===1&&object(data.companies)&&object(data.sources)?data:null;})();
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller?.abort();resolve(null);},Math.max(1,timeoutMs));});
  return await Promise.race([request,timeout]);
 }catch{return null;}finally{clearTimeout(timer);}
}

// Every check a stored case must pass regardless of which financial baseline it is used on.
function verifiedCase(library,company,c){
 if(!object(c)||c.ticker!==company.ticker||!text(c.snapshotId)||!validDate(c.asOf)||!validDate(library.asOf)||c.asOf>library.asOf||!text(c.summary)||!validAssumptions(c.assumptions))return null;
 if(!object(c.rationale)||!judgmentKeys.every(k=>text(c.rationale[k])))return null;
 if(!Array.isArray(c.sourceIds)||!c.sourceIds.length||!c.sourceIds.every(id=>{const s=library.sources[id];return object(s)&&http(s.url)&&text(s.title)&&(!s.publishedAt||(validDate(s.publishedAt)&&s.publishedAt.slice(0,10)<=c.asOf.slice(0,10)));}))return null;
 const normalization=normalizationOf(c.normalization);
 if(!finite(normalization.normalizationDelta)||typeof normalization.adjustmentReason!=='string'||typeof normalization.adjustmentSource!=='string')return null;
 if(normalization.normalizationDelta!==0&&(!text(normalization.adjustmentReason)||!http(normalization.adjustmentSource)))return null;
 const {annualDetail,...scalar}=c,detail={};
 if(validAnnualDetail(annualDetail,company,library)){
  const {wacc,...annualPathsAndInputs}=annualDetail;
  detail.annualDetail=validAnnualWacc(wacc,annualDetail.assumptions)?annualDetail:annualPathsAndInputs;
 }
 return clone({...scalar,...detail,classification:text(c.classification)?c.classification:library.classification||'Dated educational research assumptions',assumptions:cleanAssumptions(c.assumptions),normalization,version:text(library.version)?library.version:`schema-${library.schemaVersion}:${library.asOf}`,sourcePath:BASE_CASE_PATH,sources:c.sourceIds.map(id=>({id,...library.sources[id]}))});
}
// Researched amounts the filing bridge does not itemize (e.g. a settlement reserve).
// Only these inherited extras reach the bridge; other inherited balances stay zero.
export const bridgeAdditionsOf=c=>Array.isArray(c?.bridgeAdditions)?['otherAssets','otherClaims'].filter(k=>c.bridgeAdditions.includes(k)):[];
// Period a case was researched on: the company's snapshot record, else the id's trailing date.
function basisOf(company,id){
 const s=(company?.snapshots||[]).find(x=>x?.id===id),m=/(\d{4}-\d{2}-\d{2})$/.exec(String(id||''));
 const periodEnd=validDate(s?.periodEnd)?s.periodEnd.slice(0,10):m?.[1]||null;
 return {snapshotId:id,periodEnd,mode:s?.snapshotMode||(/-TTM-/.test(String(id))?'ttm':'annual-reference')};
}

export function annualDetailForDraft(c,company,raw,cutoff){
 const d=c?.annualDetail;
 if(!d||c.snapshotId!==raw?.id||c.fallback&&!c.researchBasis?.sameBaseline||
  d.snapshotId!==raw.id||d.basis.mode==='research-anchor'||!validDate(cutoff)||d.asOf>cutoff.slice(0,10))return null;
 const revenue=raw.facts?.revenue??raw.revenue;
 const mode=['annual','FY'].includes(raw.snapshotMode)?'annual-reference':raw.snapshotMode;
 return finite(revenue)&&Math.abs(revenue-d.basis.revenue)<=Math.max(.001,d.basis.revenue*1e-7)&&
  mode===d.basis.mode&&(raw.currency??company.currency)===d.basis.currency&&
  validDate(raw.periodEnd)&&raw.periodEnd.slice(0,10)===d.basis.periodEnd?d:null;
}

// Exact baseline first. Otherwise the company's newest case researched on the
// same or an earlier period, marked as a fallback: newer financials have loaded
// and the research is not yet refreshed. A fallback on an older baseline drops
// the starting-EBIT adjustment and the dated asset/claim balances, which belong
// to that older balance sheet; growth, margins, tax, risk and terminal judgments
// carry over and say which period they were researched on.
export function researchCaseFor(library,company,raw,{allowEarlier=true}={}){
 if(company?.researchImported===true||raw?.researchImported===true||!text(raw?.id)||library?.schemaVersion!==1||!object(library.companies)||!object(library.sources))return null;
 // A company may carry one case per financial baseline (last full year, TTM).
 const entry=library.companies[company?.ticker];
 if(!object(entry))return null;
 const exact=object(entry.bySnapshot)&&object(entry.bySnapshot[raw.id])?entry.bySnapshot[raw.id]:entry;
 const available=raw.availableFrom||raw.acceptedAt||raw.filedAt||raw.filingDate;
 const availableInTime=c=>!available||(validDate(available)&&validDate(c?.asOf)&&available.slice(0,10)<=c.asOf.slice(0,10));
 if(object(exact)&&exact.snapshotId===raw.id&&availableInTime(exact)){const c=verifiedCase(library,company,exact);if(c)return c;}
 if(!allowEarlier)return null;
 const target=validDate(raw.periodEnd)?raw.periodEnd.slice(0,10):basisOf(company,raw.id).periodEnd;
 if(!target)return null;
 const seen=new Set(),candidates=[];
 for(const item of [entry,...(object(entry.bySnapshot)?Object.values(entry.bySnapshot):[])]){
  if(!object(item)||seen.has(item.snapshotId))continue;seen.add(item.snapshotId);
  const c=verifiedCase(library,company,item),basis=c&&basisOf(company,c.snapshotId);
  if(c&&basis.periodEnd&&basis.periodEnd<=target)candidates.push({c,basis});
 }
 candidates.sort((a,b)=>b.basis.periodEnd.localeCompare(a.basis.periodEnd)||b.c.asOf.localeCompare(a.c.asOf));
 const best=candidates[0];
 if(!best)return null;
 const sameBase=best.c.snapshotId===raw.id;
 return {...best.c,fallback:true,researchBasis:{...best.basis,sameBaseline:sameBase},
  // Dated asset/claim balances are dropped in fallbacks: the loaded filing's own
  // equity bridge supplies cash, securities, debt and holdings. A tagged extra the
  // bridge does not itemize survives only on the same balance sheet.
  assumptions:{...best.c.assumptions,...Object.fromEntries(['otherAssets','otherClaims'].filter(k=>!(sameBase&&bridgeAdditionsOf(best.c).includes(k))).map(k=>[k,0]))},
  // An operating profile staged from one baseline's figures (e.g. AAOI's capacity
  // ramp) cannot run on different financials; the scalar judgments carry over.
  ...(sameBase?{}:{operatingProfile:undefined,normalization:normalizationOf(),researchedNormalization:best.c.normalization})};
}

export function genericProvenance(company,raw,cutoff){
 return {schemaVersion:BASE_CASE_PROVENANCE_VERSION,kind:'generic-default',version:genericVersion,ticker:company.ticker,snapshotId:raw?.id,sourcePath:null,asOf:null,initialCutoff:cutoff,initialAssumptions:{...defaults},initialNormalization:normalizationOf(),userEdited:false,editedKeys:[],selection:'fresh'};
}
function userProvenance(company,raw){
 return {schemaVersion:BASE_CASE_PROVENANCE_VERSION,kind:'user-draft',version:null,ticker:company.ticker,snapshotId:raw?.id,sourcePath:null,asOf:null,userEdited:true,editedKeys:[],selection:'preserved'};
}

// A numeric match alone never proves that a legacy draft was untouched. The
// old app saved on navigation and did not record edits, including same-value
// edits. Only our own explicit generic-origin marker plus an unchanged complete
// authored state permits automatic upgrading after optional research arrives.
export function isUntouchedGenericDraft(draft,company,raw){
 const p=draft?.assumptionProvenance;
 if(['claims',...annualPaths].some(k=>Object.hasOwn(draft||{},k)))return false;
 if(!object(p)||p.schemaVersion!==BASE_CASE_PROVENANCE_VERSION||p.kind!=='generic-default'||p.version!==genericVersion||p.ticker!==company.ticker||p.snapshotId!==raw?.id||p.userEdited!==false||!Array.isArray(p.editedKeys)||p.editedKeys.length)return false;
 // Stable growth may sit below the generic default without a user edit: Guided
 // caps it at the currency's risk-free rate on first visit (e.g. TWD for TSM/UMC).
 const capped={...defaults,terminalGrowth:finite(draft.assumptions?.terminalGrowth)&&draft.assumptions.terminalGrowth>=0&&draft.assumptions.terminalGrowth<defaults.terminalGrowth?draft.assumptions.terminalGrowth:defaults.terminalGrowth};
 if(!equalAssumptions(p.initialAssumptions,defaults)||!equalAssumptions(draft.assumptions,capped)||Object.keys(draft.assumptions).some(k=>!keys.includes(k)))return false;
 if(!text(p.initialCutoff)||draft.cutoff!==p.initialCutoff||!equalNormalization(normalizationOf(draft),normalizationOf())||!equalNormalization(p.initialNormalization||{},normalizationOf()))return false;
 if(!object(draft.notes)||Object.keys(draft.notes).length||draft.bridgeReviewed!==false||draft.modelReviewed!==false||!Array.isArray(draft.reviewed)||draft.reviewed.length)return false;
 const q=draft.quote;
 if(!object(q)||q.price!==null||q.basisConfirmed!==false||['date','currency','sourceUrl','shareBasis'].some(k=>q[k]!==''))return false;
 if(!object(draft.waccWorksheet)||Object.values(draft.waccWorksheet).some(v=>v!==null))return false;
 const known=new Set(['schemaVersion','ticker','snapshotId','step','cutoff','assumptions','notes','reviewed','bridgeReviewed','modelReviewed','normalizationDelta','adjustmentReason','adjustmentSource','quote','waccWorksheet','updatedAt','assumptionProvenance','claims','operatingProfile','marginPath']);
 return !Object.keys(draft).some(k=>!known.has(k));
}

export function restoreDraftProvenance(value,draft,company,raw){
 const p=value?.assumptionProvenance;
 if(company?.researchImported===true||raw?.researchImported===true)return userProvenance(company,raw);
 if(!object(p)||p.schemaVersion!==BASE_CASE_PROVENANCE_VERSION||!['generic-default','researched-base-case','user-draft'].includes(p.kind)||p.ticker!==company.ticker||p.snapshotId!==raw?.id)return userProvenance(company,raw);
 if(p.kind==='user-draft')return userProvenance(company,raw);
 if(!equalAssumptions(p.initialAssumptions,p.initialAssumptions)||!object(p.initialNormalization)||!finite(p.initialNormalization.normalizationDelta)||typeof p.initialNormalization.adjustmentReason!=='string'||typeof p.initialNormalization.adjustmentSource!=='string')return userProvenance(company,raw);
 if(p.kind==='researched-base-case'&&(!text(p.version)||!validDate(p.asOf)||p.sourcePath!==BASE_CASE_PATH))return userProvenance(company,raw);
 if(p.kind==='generic-default'&&(p.version!==genericVersion||!equalAssumptions(p.initialAssumptions,defaults)))return userProvenance(company,raw);
 const editedKeys=Array.isArray(p.editedKeys)?p.editedKeys.filter(k=>typeof k==='string').slice(0,80):[];
 const researched=p.kind==='researched-base-case';
 const initialAnnualModel=researched&&p.annualDetail===true&&dateOnly(p.annualDetailAsOf)&&object(p.initialAnnualModel)
  ?p.initialAnnualModel:null;
 const pathsChanged=initialAnnualModel?!equalState(annualModel(draft),initialAnnualModel):
  draft.capitalPath!==undefined||draft.marginPath!==undefined||draft.taxPath!==undefined||draft.operatingProfile?.id===FLEXIBLE_PROFILE_ID;
 const changed=pathsChanged||!equalAssumptions(value.assumptions,p.initialAssumptions)||!equalNormalization(normalizationOf(value),p.initialNormalization);
 const restored={
  schemaVersion:BASE_CASE_PROVENANCE_VERSION,kind:p.kind,version:p.version,ticker:company.ticker,
  snapshotId:raw?.id,sourcePath:researched?BASE_CASE_PATH:null,asOf:researched?p.asOf:null,
  initialCutoff:typeof p.initialCutoff==='string'?p.initialCutoff:draft.cutoff,
  initialAssumptions:cleanAssumptions(p.initialAssumptions),initialNormalization:normalizationOf(p.initialNormalization),
  userEdited:p.userEdited!==false||changed||editedKeys.length>0,editedKeys,
  selection:typeof p.selection==='string'?p.selection:'preserved',
 };
 if(!researched)return restored;
 const b=p.researchBasis,additions=bridgeAdditionsOf(p);
 return {...restored,
  ...(object(b)&&text(b.snapshotId)&&validDate(b.periodEnd)?{researchBasis:{
   snapshotId:b.snapshotId,periodEnd:b.periodEnd,mode:b.mode==='ttm'?'ttm':'annual-reference',sameBaseline:b.sameBaseline===true,
  }}:{}),
  ...(additions.length?{bridgeAdditions:additions}:{}),
  ...(initialAnnualModel?{annualDetail:true,annualDetailAsOf:p.annualDetailAsOf,initialAnnualModel:clone(initialAnnualModel)}:{}),
  ...(p.annualDetailOptOut===true?{annualDetailOptOut:true}:{}),
  displayLabel:typeof p.displayLabel==='string'?p.displayLabel:'Researched base case',
  classification:typeof p.classification==='string'?p.classification:'Dated educational research assumptions',
  caseSummary:typeof p.caseSummary==='string'?p.caseSummary:'',
  rationale:object(p.rationale)?Object.fromEntries(Object.entries(p.rationale)
   .filter(([k,v])=>[...keys,'normalizationDelta'].includes(k)&&typeof v==='string')):{},
  sources:Array.isArray(p.sources)?p.sources.filter(s=>object(s)&&text(s.title)&&http(s.url))
   .map(s=>({id:typeof s.id==='string'?s.id:'',title:s.title,url:s.url,...(validDate(s.publishedAt)?{publishedAt:s.publishedAt}:{})})):[],
 };
}

export function markDraftEdited(draft,key='assumptions'){
 const p=draft.assumptionProvenance;
 if(!object(p))draft.assumptionProvenance=userProvenance({ticker:draft.ticker},{id:draft.snapshotId});
 draft.assumptionProvenance.userEdited=true;
 const prior=Array.isArray(draft.assumptionProvenance.editedKeys)?draft.assumptionProvenance.editedKeys:[];
 draft.assumptionProvenance.editedKeys=[...new Set([...prior,String(key)])].slice(0,80);
 return draft;
}

function annualModel(draft){
 return Object.fromEntries([...annualPaths,'damodaran'].filter(k=>draft[k]!==undefined).map(k=>[k,draft[k]]));
}
function equalState(a,b){
 if(a===b)return true;
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&Array.from(a).every((v,i)=>equalState(v,b[i]));
 if(!object(a)||!object(b))return false;
 const definedKeys=value=>Object.keys(value).filter(k=>value[k]!==undefined);
 const fields=definedKeys(a);
 return fields.length===definedKeys(b).length&&fields.every(k=>equalState(a[k],b[k]));
}

export function loadResearchedBaseCase(draft,company,raw,library,{selection='explicit-load',includeAnnualDetail=true}={}){
 const c=researchCaseFor(library,company,raw);
 if(!c)throw new Error('A verified researched base case is unavailable for this company. Your draft is unchanged.');
 if(!validDate(draft.cutoff)||draft.cutoff.slice(0,10)<c.asOf.slice(0,10))throw new Error(`This researched base case uses information through ${c.asOf.slice(0,10)}. Choose that valuation date or later before loading it.`);
 // Copy all existing fields, including notes, quote, WACC worksheet, import
 // metadata and custom uncertainty. Only the explicitly selected assumptions
 // and their starting-EBIT normalization are replaced. Caller can retain a full
 // copy for Undo without a storage side effect from this pure operation.
 const detail=includeAnnualDetail?annualDetailForDraft(c,company,raw,draft.cutoff):null;
 const {marginPath:removedMarginPath,capitalPath:removedCapitalPath,taxPath:removedTaxPath,...retainedDraft}=clone(draft);
 const next={...retainedDraft,operatingProfile:c.operatingProfile?clone(c.operatingProfile):undefined,
  assumptions:{...c.assumptions,...detail?.assumptions},...c.normalization};
 if(detail||draft.assumptionProvenance?.annualDetail===true){
  const {growth,wacc,terminal,operating,...otherSettings}=next.damodaran??{};
  next.damodaran=otherSettings;
  if(detail){
   for(const path of annualPaths)next[path]=clone(detail[path]);
   Object.assign(next.damodaran,{
    growth:{mode:detail.assumptions.years<=annualSetYears?'full-explicit':'custom-then-fade'},
    wacc:{mode:'scalar-override',...(detail.wacc?{researchFade:clone(detail.wacc)}:{})},
    terminal:{moatMode:'durable-moat'},
   });
  }
  if(!Object.keys(next.damodaran).length)delete next.damodaran;
 }
 const additions=bridgeAdditionsOf(c);
 next.assumptionProvenance={
  schemaVersion:BASE_CASE_PROVENANCE_VERSION,kind:'researched-base-case',version:c.version,ticker:company.ticker,
  snapshotId:raw.id,sourcePath:BASE_CASE_PATH,asOf:detail&&detail.asOf>c.asOf.slice(0,10)?detail.asOf:c.asOf,
  initialCutoff:draft.cutoff,initialAssumptions:{...next.assumptions},initialNormalization:{...c.normalization},
  displayLabel:text(c.displayLabel)?c.displayLabel:'Researched base case',
  ...(c.fallback?{researchBasis:clone(c.researchBasis)}:{}),
  ...((!c.fallback||c.researchBasis?.sameBaseline)&&additions.length?{bridgeAdditions:additions}:{}),
  classification:c.classification,caseSummary:c.summary,rationale:{...c.rationale,...detail?.rationale},
  sources:c.sources.map(s=>({id:s.id,title:s.title,url:s.url,...(validDate(s.publishedAt)?{publishedAt:s.publishedAt}:{})})),
  ...(detail?{annualDetail:true,annualDetailAsOf:detail.asOf,initialAnnualModel:clone(annualModel(next))}:{}),
  ...(!includeAnnualDetail?{annualDetailOptOut:true}:{}),
  userEdited:false,editedKeys:[],selection,
 };
 return next;
}
