import {defaults,validateSnapshot,validDate} from './engine.js';
import {annualDetailForDraft,genericProvenance,researchCaseFor,loadResearchedBaseCase,restoreDraftProvenance,isUntouchedGenericDraft} from './base-cases.js';
import {currentClaimsEvidence} from './current-claims-gates.js';
import {operatingAssumptions,operatingIssues,resolvedMarginPath} from './current-operating.js';
import {valueDamodaranCompany} from './damodaran-engine.js';
import {marginAtYear} from './margin-path.js';
import {capitalPathIssues,capitalSalesCapitalAtYear,isDirectCapitalPath,isYearlyCapitalPath} from './capital-efficiency.js';
import {taxPathIssues,taxRateAtYear} from './tax-path.js';
import {financialDefinition,financialSnapshot,financialIssues} from './financial-model.js';
export {financialDefinition} from './financial-model.js';
export {operatingProfileDefinition,operatingIssues,operatingAssumptions,independentGrowthProfile,resolvedMarginPath,FLEXIBLE_PROFILE_ID} from './current-operating.js';
import {claimsDefinition,claimsDefaults,restoreClaims,claimsIssues,valueCurrentWithClaims,currentEconomicShareBasis} from './current-claims.js';
export {claimsDefinition,claimsDefaults,claimsIssues,valueCurrentWithClaims,currentEconomicShareBasis,claimsSensitivity} from './current-claims.js';
export {researchCaseFor,loadResearchedBaseCase,markDraftEdited,fetchBaseCases} from './base-cases.js';
export {currentClaimsEvidence} from './current-claims-gates.js';
export const REQUIRED_TICKERS=['AAPL','MSFT','AMZN','GOOG','META','NVDA','TSLA','COHR','LITE','AAOI','NBIS','MU','AVGO','TSM'];
// A native-currency ordinary-share result needs no FX conversion. Require the
// filed denominator to match the selected base exactly; an EPS average fails.
export function nativeShareBasisVerified(snapshot){
 const e=snapshot?.raw?.nativeShareBasisEvidence;
 return snapshot?.ticker==='TSM'&&snapshot.currency==='TWD'&&e?.currency==='TWD'
  &&e.originalDocumentVerified===true&&e.periodEnd===snapshot.periodEnd
  &&e.denominatorType==='period-end common shares outstanding'&&e.shareUnits==='millions'
  &&e.fxConversionApplied===false&&e.adrRatio===5&&typeof e.locator==='string'&&e.locator.length>0
  &&/^https:\/\//.test(e.sourceUrl||'')&&validDate(e.filingDate)&&e.filingDate<=String(snapshot.filedAt).slice(0,10)
  &&typeof e.ordinaryShares==='number'&&Number.isFinite(e.ordinaryShares)&&e.ordinaryShares>0
  &&Math.abs(e.ordinaryShares-snapshot.shares)<1e-8;
}
export function currentSnapshot(company,raw){
 const f=raw?.facts||{};const number=(...values)=>{for(const value of values){if(value===null)return null;if(typeof value==='number'&&Number.isFinite(value))return value;}return null;};
 return financialSnapshot({ticker:company.ticker,name:company.name,modelType:raw?.modelType||company.modelType,sector:raw?.sector||company.sector,currency:raw?.currency||company.currency||'',units:'millions',periodEnd:raw?.periodEnd||raw?.fiscalPeriodEnd,filedAt:raw?.filedAt||raw?.filingDate,availableFrom:raw?.availableFrom||raw?.acceptedAt||raw?.filedAt||raw?.filingDate,acceptedAt:raw?.acceptedAt,sourceUrl:raw?.sourceUrl||raw?.sourceURL||'',revenue:number(raw?.revenue,f.revenue),ebit:number(raw?.ebit,raw?.EBIT,raw?.operatingIncome,f.operatingIncome,f.EBIT),cash:number(raw?.cash,f.cash),debt:number(raw?.debt,f.debt,f.totalDebt),shares:number(raw?.shares,f.shares,f.sharesOutstanding),shareBasis:raw?.shareBasis||'',coverShareDate:raw?.coverShareDate||raw?.sharesAsOf||raw?.sharesDate,snapshotMode:raw?.snapshotMode,backtestEligible:false,researchImported:company.researchImported===true||raw?.researchImported===true,raw});
}
export function draftFor(company,raw,{baseCases}={}){
 const cutoff=new Date().toISOString().slice(0,10);
 const d={schemaVersion:5,ticker:company.ticker,snapshotId:raw?.id,step:2,cutoff,assumptions:{...defaults},notes:{},reviewed:[],bridgeReviewed:false,modelReviewed:false,normalizationDelta:0,adjustmentReason:'',adjustmentSource:'',quote:{price:null,date:'',currency:'',sourceUrl:'',basisConfirmed:false,shareBasis:''},waccWorksheet:{riskFree:null,beta:null,equityPremium:null,countryPremium:null,costOfDebt:null,debtWeight:null,tax:null},updatedAt:null,assumptionProvenance:genericProvenance(company,raw,cutoff)};
 const claims=claimsDefaults(currentSnapshot(company,raw));if(claims)d.claims=claims;
 const c=researchCaseFor(baseCases,company,raw);
 return c&&c.asOf.slice(0,10)<=cutoff?loadResearchedBaseCase(d,company,raw,baseCases,{selection:'fresh'}):d;
}
export function currentIssues(snapshot,draft,{includeReview=true}={}){
 const errors=validateSnapshot(snapshot);
 if(!['annual-reference','ttm','annual','FY'].includes(snapshot.snapshotMode))errors.push('Interim/YTD flows are not a full-year baseline. Select FY or TTM; do not annualize them silently.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(draft.cutoff)||!validDate(draft.cutoff))errors.push('Choose a valid valuation date.');
 else if(Date.parse(snapshot.availableFrom)>Date.parse(draft.cutoff+'T23:59:59.999Z'))errors.push('This filing was not available by the valuation date.');
 if(!snapshot.shareBasis)errors.push('The economic share basis is unverified.');
 const r=snapshot.raw||{};
 if(!financialDefinition(snapshot)&&(snapshot.ticker==='JPM'||/bank|insurance|financial/i.test(snapshot.sector||'')||snapshot.modelType&&snapshot.modelType!=='operating-fcff'))errors.push('Financial institutions or specialist models require an equity/regulatory-capital workflow; this operating-company FCFF model is unsuitable.');
 const native=nativeShareBasisVerified(snapshot);
 const fxComparisonOnly='Reporting currency differs from USD quote currency; verified FX and ADR conversion must be applied before per-share comparison.';
 const explicit=[...(r.hardBlockers||[]),...(r.fatalBlockers||[])].filter(x=>!(native&&x===fxComparisonOnly));errors.push(...explicit,...claimsIssues(snapshot,draft),...financialIssues(snapshot,draft),...operatingIssues(snapshot,draft));
 const provenance=draft.assumptionProvenance;if(provenance?.kind==='researched-base-case'&&validDate(provenance.asOf)&&validDate(draft.cutoff)&&provenance.asOf.slice(0,10)>draft.cutoff.slice(0,10))errors.push(`This researched base case includes information through ${provenance.asOf.slice(0,10)}, after the valuation date. Choose that date or later.`);
 // Never infer an ADR conversion or a reporting currency from the US ticker.
 if(snapshot.ticker==='TSM'&&!r.adrConversionVerified&&!native)errors.push('TSM: reporting currency and depositary-share conversion require a verified model-specific mapping. Per-ADR valuation is withheld.');
 if(r.guidedClaimsResolutionId&&!claimsDefinition(snapshot))errors.push('The dated ownership model no longer matches its source inputs.');
 if(snapshot.ticker==='NBIS'&&!(claimsDefinition(snapshot)?.perimeterVerified===true))errors.push('NBIS: business-perimeter comparability, funding and loss-to-profit mechanics require a specialist model. This simplified result is withheld.');
 if(draft.normalizationDelta!==0&&(!draft.adjustmentReason?.trim()||!/^https?:\/\//.test(draft.adjustmentSource||'')))errors.push('Explain and source the EBIT adjustment, or return it to zero.');
 // Review acknowledgements are legacy draft metadata, never financial evidence.
 // Source, date, currency/security and model compatibility above remain hard constraints.
 return [...new Set(errors)];
}
export function calculateCurrent(snapshot,draft){const errors=currentIssues(snapshot,draft);if(errors.length)throw new Error(errors.join(' '));return valueCurrentWithClaims(snapshot,draft);}

export function defaultDamodaranGrowth(company, referenceTables, growth) {
 const reference = referenceTables?.macro?.currencyRiskFree?.[company.currency];
 if (!Number.isFinite(reference?.yield10Y)) return growth;
 const spread = reference.isAAA || reference.useUnadjustedTreasury ? 0 : reference.sovereignDefaultSpread ?? 0;
 return Math.min(growth, Math.max(0, reference.yield10Y - spread));
}

export function guidedAdditionalAmount(draft, key) {
 const provenance = draft.assumptionProvenance;
 const value = draft.assumptions[key];
 const inherited = provenance?.kind === 'researched-base-case' &&
  !provenance.editedKeys?.includes(key) && !provenance.bridgeAdditions?.includes(key) &&
  value === provenance.initialAssumptions?.[key];
 return inherited ? 0 : value;
}

export function guidedDamodaranContext(company, raw, draft, {referenceTables, historyAnnualRows = []} = {}) {
 const a = draft.assumptions;
 const settings = draft.damodaran ?? {};
 const horizonYears = a.years;
 const profile = draft.operatingProfile;
 const directPath = isDirectCapitalPath(draft.capitalPath);
 const directEnabled = directPath && draft.capitalPath.enabled === true;
 const pathIssues = [...taxPathIssues(draft.taxPath, a.tax),
  ...(draft.capitalPath?.enabled || directPath ? capitalPathIssues(draft.capitalPath) : [])];
 if (pathIssues.length) throw new RangeError(pathIssues.join(' '));
 const currency = raw.currency ?? company.currency;
 const analystQuote = draft.quote ?? {};
 const bundledQuote = company.referenceQuote?.date <= draft.cutoff ? company.referenceQuote : null;
 const quoteIsOnBasis = analystQuote.shareBasis === bundledQuote?.shareBasis || analystQuote.basisConfirmed === true;
 const referenceQuote = analystQuote.price == null ? bundledQuote
  : Number.isFinite(analystQuote.price) && analystQuote.price > 0 && validDate(analystQuote.date)
    && analystQuote.date <= draft.cutoff && /^https?:\/\//.test(analystQuote.sourceUrl) && quoteIsOnBasis
    && analystQuote.shareBasis !== 'unmatched' && analystQuote.currency === currency
   ? {...analystQuote, shareBasis: bundledQuote?.shareBasis ?? 'ordinary-common'} : null;
 const interestExpense = settings.wacc?.interestExpense ?? raw.interestExpense;
 const bookDebt = settings.cleanup?.bookDebtExLeases ?? raw.bookDebtExLeases;
 const marketDebt = settings.wacc?.marketDebtOverride;
 const hasDebtInputs = marketDebt === 0 || bookDebt === 0 || Number.isFinite(interestExpense) &&
  (Number.isFinite(bookDebt) || Number.isFinite(marketDebt));
 const hasEquityInputs = settings.wacc?.equityMarketValue > 0 || referenceQuote?.price > 0 && raw.sharesOutstanding > 0;
 const hasPeers = (settings.wacc?.segments?.length ?? company.damodaranMeta?.segmentWeights?.length ?? 0) > 0
  || !!(settings.wacc?.sector ?? company.damodaranMeta?.sector);
 const mode = settings.wacc?.mode ?? (hasDebtInputs && hasEquityInputs && hasPeers ? 'bottom-up' : 'scalar-override');
 const {researchFade, ...waccSettings} = settings.wacc ?? {};
 const inheritedWacc = {};
 // The research curve belongs to the scalar case. Bottom-up rates and timing
 // come from the worksheet, including when an analyst switches between modes.
 if (mode === 'scalar-override' && researchFade) {
  const maturity = Math.min(horizonYears, researchFade.maturityYear);
  inheritedWacc.waccTerminal = researchFade.waccTerminal;
  inheritedWacc.maturityYear = maturity;
  inheritedWacc.fadeStartYear = Math.min(researchFade.fadeStartYear, (waccSettings.maturityYear ?? maturity) - 1);
 }
 const provenance = draft.assumptionProvenance;
 const inheritedAnnualGrowth = provenance?.annualDetail === true &&
  a.terminalGrowth === provenance.initialAssumptions?.terminalGrowth && !provenance.editedKeys?.includes('terminalGrowth');
 const terminalGrowth = inheritedAnnualGrowth ? defaultDamodaranGrowth({currency},referenceTables,a.terminalGrowth) : a.terminalGrowth;
 const terminal = { growth: terminalGrowth, margin: a.targetMargin, roic: a.terminalROIC, ...settings.terminal };
 const scalarTerminalWacc = mode === 'scalar-override' ? waccSettings.waccTerminal ?? inheritedWacc.waccTerminal : undefined;
 const provisionalRoic = terminal.moatMode === 'durable-moat' ? terminal.roic : scalarTerminalWacc ?? a.wacc;
 const terminalTax = terminal.taxRate ?? settings.operating?.marginalTax ?? a.tax;
 const terminalMarginAfterTax = terminal.margin * (1 - terminalTax);
 const lag = settings.operating?.reinvestmentLag ?? 0;
 const matureSalesCapital = terminal.growth > 0 && terminalMarginAfterTax > 0 && provisionalRoic > 0
  ? provisionalRoic / (terminalMarginAfterTax * (lag === 1 ? 1 : 1 + terminal.growth)) : a.salesCapital;
 const maturityYear = Math.min(horizonYears, settings.growth?.maturityYear ?? horizonYears);
 const operatingMaturity = value => {
  if(!Number.isInteger(value)||value<1||value>30)throw new RangeError('Margin and capital maturity must be whole years from 1 to 30.');
  return Math.min(horizonYears,value);
 };
 const explicitYears = profile?.mode === 'annual' ? [a.growth, ...profile.subsequentGrowth] : [a.growth];
 const isFullPath = settings.growth?.mode === 'full-explicit';
 const count = isFullPath ? horizonYears : Math.min(maturityYear, profile?.explicitYears || 1);
 const fadeStartYear = Math.min(maturityYear, Math.max(count, settings.growth?.fadeStartYear ??
  (profile?.mode === 'immediate' || profile?.id === 'linear-v1' ? 1 : profile?.explicitYears || 5)));
 let growth = isFullPath ? {mode:'full-explicit', explicitYears} : {
  mode: profile?.mode === 'annual' ? 'custom-then-fade' : 'hold-and-fade', explicitYears: explicitYears.slice(0, count),
  fadeStartYear, maturityYear, targetValue: terminal.growth,
 };
 const marginMaturity = profile?.schemaVersion === 2 ? profile.marginMaturityYears : horizonYears;
 let margin = {mode:'hold-and-fade', fadeStartYear:0, maturityYear:operatingMaturity(marginMaturity), targetValue:a.targetMargin};
 let salesCapital = a.salesCapital;
 if (profile?.id === 'aaoi-capacity-ramp-v1') {
  const stagedDraft = directPath ? {...draft,capitalPath:undefined} : draft;
  const staged = operatingAssumptions(currentSnapshot(company, raw), stagedDraft, a).yearlyOverrides.slice(0, horizonYears);
  growth = staged.map(row => row.growth);
  margin = staged.map(row => row.margin);
  salesCapital = staged.map(row => row.salesCapital);
 }
 if (draft.marginPath?.enabled) {
  const path = resolvedMarginPath(currentSnapshot(company, raw), draft);
  margin = Array.from({length:horizonYears}, (_, i) => marginAtYear(path, i + 1));
 }
 if (draft.capitalPath?.enabled && !directEnabled) {
  if (!(Number.isFinite(a.salesCapital) && a.salesCapital > 0)) throw new RangeError('Initial sales-to-capital must be positive.');
  const path = {...draft.capitalPath,earlySalesCapital:a.salesCapital,terminalIntensity:1/matureSalesCapital};
  if (isYearlyCapitalPath(path)) {
   path.earlyEndYear = 1;
   path.fadeStartYear = 1 + path.yearlySalesCapital.length;
   path.laterSalesCapital = path.yearlySalesCapital.at(-1) ?? a.salesCapital;
  }
  salesCapital = Array.from({length:horizonYears}, (_, i) => capitalSalesCapitalAtYear(path, i + 1));
 } else if (profile?.id === 'flexible-growth-v1') {
  const capitalMaturity = profile.schemaVersion === 2 ? profile.capitalMaturityYears : horizonYears;
  const capitalHold = profile.schemaVersion === 2 ? profile.capitalHoldYears : profile.explicitYears;
  const maturity = operatingMaturity(capitalMaturity);
  if(!Number.isInteger(capitalHold)||capitalHold<0||capitalHold>capitalMaturity)throw new RangeError('Capital hold must be a whole number from zero through capital maturity.');
  const fadeStart = Math.min(maturity, capitalHold);
  salesCapital = fadeStart === 0 ? Array.from({length:horizonYears},(_,i) =>
   a.salesCapital + (matureSalesCapital-a.salesCapital)*Math.min(1,(i+1)/maturity))
   : {mode:'hold-and-fade', fadeStartYear:fadeStart, maturityYear:maturity,
   highValue:a.salesCapital, targetValue:matureSalesCapital};
 }
 const operating = {growth,margin,salesCapital,marginalTax:a.tax,...settings.operating};
 if (draft.taxPath?.enabled) {
  operating.taxRate = Array.from({length:horizonYears}, (_, i) => taxRateAtYear(draft.taxPath, a.tax, i + 1));
 }
 if (directEnabled) {
  const amounts = draft.capitalPath.yearlyReinvestment;
  operating.directReinvestment = Array.from({length:horizonYears}, (_, i) => amounts[i] ?? null);
 }
 const wacc = {wacc1:a.wacc,marginalTaxRate:operating.marginalTax, ...inheritedWacc, ...waccSettings, mode};
 const otherAssets = guidedAdditionalAmount(draft,'otherAssets');
 const otherClaims = guidedAdditionalAmount(draft,'otherClaims');
 if (![otherAssets,otherClaims].every(number => Number.isFinite(number) && number >= 0)) {
  throw new RangeError('Additional assets and claims must be finite and nonnegative.');
 }
 const inputs = settings.bridge ?? {};
 const manualClaims = inputs.otherClaims == null ? [] : Array.isArray(inputs.otherClaims)
  ? inputs.otherClaims : [{value:inputs.otherClaims}];
 const bridge = {...inputs,
  ...(otherAssets !== 0 && inputs.otherNonOpAssets == null && {otherNonOpAssets:otherAssets}),
  ...(otherClaims !== 0 || manualClaims.length ? {otherClaims:[...(raw.otherClaims ?? []),...manualClaims,
   ...(otherClaims !== 0 ? [{value:otherClaims}] : [])]} : {}),
 };
 const snapshot = {...raw, currency};
 const config = {
  horizonYears, cleanup:{analystNormalizationDelta:draft.normalizationDelta,...settings.cleanup},
  wacc, operating, terminal, bridge, nol0:settings.nol0, tam:settings.tam, referenceQuote,
 };
 return {snapshot, config, options:{company, historyAnnualRows, referenceTables}};
}

export function calculateGuidedDamodaran(context, draft) {
 if (!validDate(draft.cutoff)) throw new RangeError('Choose a valid valuation date.');
 const p = draft.assumptionProvenance;
 if (p?.annualDetail === true && p.annualDetailAsOf > draft.cutoff.slice(0,10)) {
  throw new RangeError(`This annual research uses information through ${p.annualDetailAsOf}. Choose that valuation date or later.`);
 }
 const sourceDate = context.snapshot.availableFrom ?? context.snapshot.filedAt ?? context.snapshot.filingDate;
 if (sourceDate && sourceDate.slice(0,10) > draft.cutoff) throw new RangeError('This filing was not available by the valuation date.');
 if (draft.normalizationDelta !== 0 && (!draft.adjustmentReason?.trim() || !/^https?:\/\//.test(draft.adjustmentSource ?? ''))) {
  throw new RangeError('Explain and source the EBIT adjustment, or return it to zero.');
 }
 const {snapshot, config, options} = context;
 const value = valueDamodaranCompany(snapshot, config, options);
 const {forecast,equityBridge,cleanBase,waccSchedule} = value;
 return {
  damodaran:value, rows:forecast.rows, terminalPV:forecast.pvTerminal, forecastPV:forecast.pvExplicit,
  enterprise:forecast.goingConcernEV, equity:equityBridge.commonEquity, perShare:equityBridge.perShare,
  rawPerShare:equityBridge.rawPerShare, terminalShare:forecast.tvShare,
  assumptions:{...draft.assumptions,wacc:waccSchedule.wacc1,terminalROIC:forecast.terminal.roic},
  operatingProfile:{annualPath:forecast.rows}, adjustedEBIT:cleanBase.ebitAdj,
 };
}
export function quoteComparison(snapshot,draft,value){const q=draft.quote||{};if(!(typeof q.price==='number'&&Number.isFinite(q.price)&&q.price>0))return {status:'missing',message:'No verified current market price. Add a dated, sourced quote to compare.'};if(snapshot.raw?.quoteScope&&q.date>snapshot.raw.quoteScope.through)return {status:'blocked',message:snapshot.raw.quoteScope.note};if(!validDate(q.date)||q.date>draft.cutoff||q.currency!==snapshot.currency||!/^https?:\/\//.test(q.sourceUrl||'')||!q.shareBasis||q.shareBasis!==currentEconomicShareBasis(snapshot,draft))return {status:'blocked',message:'Quote comparison withheld: verify date, matching currency, source and economic share basis.'};return {status:'ready',price:q.price,date:q.date,gap:value.perShare/q.price-1,message:'Value-to-price gap, not an expected return.'};}
export function safeDraft(value,company,raw,{baseCases}={}){
 if(!value||typeof value!=='object'||Array.isArray(value)||value.schemaVersion!==5||value.ticker!==company.ticker||value.snapshotId!==raw?.id)return draftFor(company,raw,{baseCases});
 // Restore saved numbers over the original generic baseline first. Filling a
 // partial legacy draft with new research would silently change user work.
 const base=draftFor(company,raw),untouched=isUntouchedGenericDraft(value,company,raw);
 const d={...base,...value,assumptions:{...base.assumptions},notes:{},quote:{...base.quote}};
 for(const k of Object.keys(base.assumptions))if(typeof value.assumptions?.[k]==='number'&&Number.isFinite(value.assumptions[k]))d.assumptions[k]=value.assumptions[k];
 for(const [k,v]of Object.entries(value.notes||{}))if(typeof v==='string')d.notes[k]=v;
 // Authored paths restore their original scalar inputs.
 // Keep malformed authored inputs invalid rather than silently replacing them.
 const authoredPaths=value.operatingProfile?.id==='flexible-growth-v1'||['marginPath','capitalPath','taxPath'].some(k=>value[k]!==undefined&&value[k]?.enabled!==false);
 if(authoredPaths){if(value.operatingProfile!==undefined)d.operatingProfile=structuredClone(value.operatingProfile);for(const k of Object.keys(base.assumptions))d.assumptions[k]=Object.prototype.hasOwnProperty.call(value.assumptions||{},k)?value.assumptions[k]:null;if(Object.prototype.hasOwnProperty.call(value.assumptions||{},'yearlyOverrides'))d.assumptions.yearlyOverrides=structuredClone(value.assumptions.yearlyOverrides);}
 else if(!value.damodaran)d.assumptions.years=10;
 d.reviewed=Array.isArray(value.reviewed)?value.reviewed.filter(v=>Number.isInteger(v)&&v>=0&&v<8):[];d.step=Number.isInteger(value.step)?Math.max(0,Math.min(7,value.step)):2;d.bridgeReviewed=value.bridgeReviewed===true;d.modelReviewed=value.modelReviewed===true;d.normalizationDelta=authoredPaths?(Object.prototype.hasOwnProperty.call(value,'normalizationDelta')?value.normalizationDelta:null):typeof value.normalizationDelta==='number'&&Number.isFinite(value.normalizationDelta)?value.normalizationDelta:0;
 for(const k of ['cutoff','adjustmentReason','adjustmentSource'])if(typeof d[k]!=='string')d[k]=base[k];
 if(value.quote&&typeof value.quote==='object'){const q=value.quote;d.quote.price=typeof q.price==='number'&&Number.isFinite(q.price)?q.price:null;for(const k of ['date','currency','sourceUrl','shareBasis'])d.quote[k]=typeof q[k]==='string'?q[k]:'';d.quote.basisConfirmed=q.basisConfirmed===true;}
 d.waccWorksheet={...base.waccWorksheet};for(const k of Object.keys(base.waccWorksheet))if(typeof value.waccWorksheet?.[k]==='number'&&Number.isFinite(value.waccWorksheet[k]))d.waccWorksheet[k]=value.waccWorksheet[k];
 for(const path of ['marginPath','capitalPath','taxPath'])if(Object.hasOwn(value,path))d[path]=structuredClone(value[path]);
 const restoredClaims=restoreClaims(value.claims,currentSnapshot(company,raw));if(restoredClaims!==null||Object.prototype.hasOwnProperty.call(value,'claims'))d.claims=restoredClaims;
 d.assumptionProvenance=restoreDraftProvenance(value,d,company,raw);
 // An unedited researched draft also follows a newer research library (a refresh on
 // newer financials, a reworded reason, a newly tagged bridge claim).
 const p=d.assumptionProvenance,unchangedResearch=p?.kind==='researched-base-case'&&p.userEdited===false&&!p.editedKeys?.length;
 const c=untouched||unchangedResearch?researchCaseFor(baseCases,company,raw):null;
 const includeAnnualDetail=p?.annualDetailOptOut!==true;
 const detail=includeAnnualDetail?annualDetailForDraft(c,company,raw,d.cutoff):null;
 if(c&&unchangedResearch&&!untouched&&c.version===p.version&&(detail?.asOf??null)===(p.annualDetailAsOf??null))return d;
 return c&&validDate(d.cutoff)&&c.asOf.slice(0,10)<=d.cutoff.slice(0,10)?loadResearchedBaseCase(d,company,raw,baseCases,{selection:'untouched-upgrade',includeAnnualDetail}):d;
}
export function freezeCurrent(snapshot,draft,context){
 const result=context?calculateGuidedDamodaran(context,draft):calculateCurrent(snapshot,draft);
 const quote=result.damodaran?.referenceQuote;
 const comparison=context?(quote?{status:Number.isFinite(result.perShare)?'ready':'unavailable',price:quote.price,date:quote.date,
  gap:Number.isFinite(result.perShare)?result.perShare/quote.price-1:null}:{status:'missing'}):quoteComparison(snapshot,draft,result);
 return JSON.parse(JSON.stringify({schemaVersion:5,id:globalThis.crypto?.randomUUID?.()||String(Date.now()),createdAt:new Date().toISOString(),
  mode:'current-research',classification:'Conditional educational valuation with sourced dated financials and analyst assumptions.',snapshot,draft,result,quoteComparison:comparison}));
}
export function waccWorksheet({riskFree,beta,equityPremium,countryPremium,costOfDebt,debtWeight,tax}){const xs=[riskFree,beta,equityPremium,countryPremium,costOfDebt,debtWeight,tax];if(!xs.every(x=>typeof x==='number'&&Number.isFinite(x)))throw Error('Complete all seven worksheet inputs.');if(beta<0||riskFree<0||equityPremium<0||countryPremium<0||costOfDebt<0||debtWeight<0||debtWeight>1||tax<0||tax>1)throw Error('Use nonnegative rates/beta, debt weight 0–100%, and tax 0–100%.');const costOfEquity=riskFree+beta*equityPremium+countryPremium;return {costOfEquity,afterTaxCostOfDebt:costOfDebt*(1-tax),wacc:costOfEquity*(1-debtWeight)+costOfDebt*(1-tax)*debtWeight};}
