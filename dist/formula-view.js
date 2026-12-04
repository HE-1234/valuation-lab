// "How it's calculated" panels for the Guided inputs. Each panel shows the
// formula an input feeds, then the same formula with the live model's numbers,
// so the reader can follow one input all the way to value. Presentation only:
// every number comes from the valuation that is already on screen.
import {registerCatalog,localizedText} from './i18n.js';
import {displayNumber} from './number-display.js';

registerCatalog('formula',{
 en:{
  show:'How it’s calculated',hide:'Hide calculation',
  pending:'Your numbers appear here once the inputs give a valid value.',
  live:'Live · updates as you edit',
  // growth
  growthNext:'Next year’s revenue',growthNextEq:'Revenue₁ = Revenue₀ × (1 + growth₁)',
  growthLater:'Later years',growthLaterEq:'growthₜ moves from growth₁ to stable growth, then Revenueₜ = Revenueₜ₋₁ × (1 + growthₜ)',
  growthLaterPlug:'{from} → {to} by year {year}; year {year} revenue = {revenue}',
  // margin
  marginToday:'Today’s operating margin',marginTodayEq:'Operating margin = EBIT ÷ Revenue',
  marginTodayNote:'EBIT after the R&D and lease adjustments',
  marginYear:'Operating profit each year',marginYearEq:'EBITₜ = Revenueₜ × marginₜ (the margin moves toward your target)',
  // tax
  taxToday:'Today’s effective tax rate',taxTodayEq:'Effective tax rate = Tax expense ÷ Pre-tax income',
  taxTodayPlug:'Latest filing: {rate}; it moves to your {target} over the forecast',
  taxYear:'After-tax operating profit',taxYearEq:'NOPATₜ = EBITₜ − tax rateₜ × max(0, EBITₜ − NOL carried forward)',
  // sales to capital
  scToday:'Today’s sales-to-capital',scTodayEq:'Sales-to-capital = Revenue ÷ Invested capital',
  scYear:'Reinvestment each year',scYearEq:'Reinvestmentₜ = (Revenueₜ − Revenueₜ₋₁) ÷ sales-to-capitalₜ',
  fcffYear:'Free cash flow to the firm',fcffYearEq:'FCFFₜ = NOPATₜ − Reinvestmentₜ',
  roicYear:'Return this implies',roicYearEq:'Marginal ROIC = after-tax operating margin × sales-to-capital',
  // wacc
  waccKe:'Cost of equity',waccKeEq:'Cost of equity = Risk-free rate + Beta × Equity risk premium (incl. country risk)',
  waccBlend:'Weighted average cost of capital',waccBlendEq:'WACC = E/(D+E) × Cost of equity + D/(D+E) × Pre-tax cost of debt × (1 − tax rate)',
  waccShift:'with your adjustment: {wacc}',
  waccOverride:'You entered this rate directly, so it replaces the bottom-up blend: {wacc}',
  waccBottomUp:'The model is using the bottom-up WACC ({wacc}). The number above applies only if you switch to the override.',
  waccPv:'Discounting a year’s cash flow',waccPvEq:'PVₜ = FCFFₜ ÷ [(1 + WACC₁) × … × (1 + WACCₜ)]',
  // terminal growth
  tvValue:'Terminal value',tvValueEq:'Terminal value = FCFFₙ₊₁ ÷ (terminal WACC − stable growth)',
  tvPv:'What it is worth today',tvPvEq:'PV of terminal value = Terminal value × discount factor for year N',
  tvShare:'{share} of operating value',
  tvCap:'Ceiling',tvCapEq:'Stable growth ≤ risk-free rate',tvCapPlug:'{growth} vs. risk-free {rf}',
  // terminal roic
  rrRate:'Reinvestment needed for stable growth',rrRateEq:'Reinvestment rate = Stable growth ÷ Mature ROIC',
  rrFcff:'Terminal-year cash flow',rrFcffEq:'FCFFₙ₊₁ = NOPATₙ₊₁ × (1 − reinvestment rate)',
  rrNoMoat:'No-moat default: mature ROIC equals terminal WACC ({roic}).',
  // bridge
  bridge:'From operating value to equity',bridgeEq:'Common equity = Operating value + Cash + Other assets − Debt − Other claims ± Other items',
  bridgeOther:'Other items are options, minority interests, preferred stock, convertibles and cross-holdings.',
  perShare:'Value per share',perShareEq:'Value per share = Common equity ÷ Shares',
  year:'Year {year}:',terminal:'Year {year} (terminal):',
 },
 'zh-Hans':{
  show:'查看计算公式',hide:'收起计算',
  pending:'输入有效、得出估值后，这里会显示你的数值。',
  live:'实时 · 随输入更新',
  growthNext:'下一年收入',growthNextEq:'收入₁ = 收入₀ × (1 + 增长率₁)',
  growthLater:'之后各年',growthLaterEq:'增长率ₜ 从增长率₁ 逐步过渡到稳定增长率，收入ₜ = 收入ₜ₋₁ × (1 + 增长率ₜ)',
  growthLaterPlug:'{from} → 第 {year} 年 {to}；第 {year} 年收入 = {revenue}',
  marginToday:'当前营业利润率',marginTodayEq:'营业利润率 = 息税前利润 ÷ 收入',
  marginTodayNote:'息税前利润已含研发与租赁调整',
  marginYear:'每年营业利润',marginYearEq:'息税前利润ₜ = 收入ₜ × 利润率ₜ（利润率向你的目标值靠拢）',
  taxToday:'当前有效税率',taxTodayEq:'有效税率 = 所得税费用 ÷ 税前利润',
  taxTodayPlug:'最新财报：{rate}；预测期内逐步过渡到你设定的 {target}',
  taxYear:'税后营业利润',taxYearEq:'税后营业利润ₜ = 息税前利润ₜ − 税率ₜ × max(0, 息税前利润ₜ − 可结转亏损)',
  scToday:'当前销售资本比',scTodayEq:'销售资本比 = 收入 ÷ 投入资本',
  scYear:'每年再投资',scYearEq:'再投资ₜ = (收入ₜ − 收入ₜ₋₁) ÷ 销售资本比ₜ',
  fcffYear:'公司自由现金流',fcffYearEq:'自由现金流ₜ = 税后营业利润ₜ − 再投资ₜ',
  roicYear:'隐含回报率',roicYearEq:'边际投入资本回报率 = 税后营业利润率 × 销售资本比',
  waccKe:'股权成本',waccKeEq:'股权成本 = 无风险利率 + 贝塔 × 股权风险溢价（含国家风险）',
  waccBlend:'加权平均资本成本',waccBlendEq:'WACC = E/(D+E) × 股权成本 + D/(D+E) × 税前债务成本 × (1 − 税率)',
  waccShift:'加上你的调整后：{wacc}',
  waccOverride:'你直接输入了此利率，它取代自下而上的加权计算：{wacc}',
  waccBottomUp:'模型正在使用自下而上的 WACC（{wacc}）。上方数值仅在切换为手动覆盖时生效。',
  waccPv:'将某年现金流折现',waccPvEq:'现值ₜ = 自由现金流ₜ ÷ [(1 + WACC₁) × … × (1 + WACCₜ)]',
  tvValue:'终值',tvValueEq:'终值 = 自由现金流ₙ₊₁ ÷ (终期 WACC − 稳定增长率)',
  tvPv:'终值的现值',tvPvEq:'终值现值 = 终值 × 第 N 年折现因子',
  tvShare:'占经营价值的 {share}',
  tvCap:'上限',tvCapEq:'稳定增长率 ≤ 无风险利率',tvCapPlug:'{growth}，无风险利率 {rf}',
  rrRate:'稳定增长所需的再投资',rrRateEq:'再投资率 = 稳定增长率 ÷ 成熟期投入资本回报率',
  rrFcff:'终期现金流',rrFcffEq:'自由现金流ₙ₊₁ = 税后营业利润ₙ₊₁ × (1 − 再投资率)',
  rrNoMoat:'默认无护城河：成熟期投入资本回报率等于终期 WACC（{roic}）。',
  bridge:'从经营价值到股权价值',bridgeEq:'普通股权益 = 经营价值 + 现金 + 其他资产 − 债务 − 其他索取权 ± 其他项目',
  bridgeOther:'其他项目包括期权、少数股东权益、优先股、可转债和交叉持股。',
  perShare:'每股价值',perShareEq:'每股价值 = 普通股权益 ÷ 股数',
  year:'第 {year} 年：',terminal:'第 {year} 年（终期）：',
 },
});

export const FORMULA_FIELDS=['growth','targetMargin','tax','salesCapital','wacc','terminalGrowth','terminalROIC','otherAssets','otherClaims'];

const L=(key,params)=>localizedText('formula.'+key,params);
const ok=(...xs)=>xs.every(Number.isFinite);
const pct=x=>Number.isFinite(x)?displayNumber(x*100,1)+'%':'—';
const times=x=>Number.isFinite(x)?displayNumber(x,2)+'×':'—';
const factor=x=>Number.isFinite(x)?x.toLocaleString('en-US',{maximumFractionDigits:4}):'—';
const amount=(x,cur)=>Number.isFinite(x)?displayNumber(x,Math.abs(x)<100?1:0)+'m'+(cur?' '+cur:''):'—';
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// The plug line is "= a op b … = result"; only the result is emphasised.
const plug=(text,result)=>`<span class="formula-plug">${text}${result===undefined?'':` = <b>${result}</b>`}</span>`;
const step=(label,eq,line='')=>`<li><span class="formula-label">${L(label)}</span><span class="formula-eq">${eq.includes('.')?localizedText(eq):L(eq)}</span>${line}</li>`;

// Toggle + empty box for one input; the box is filled when opened.
export function formulaToggleHTML(k){
 return `<button type="button" class="text-button formula-toggle" id="formula-toggle-${k}" data-formula="${k}" aria-expanded="false" aria-controls="formula-${k}"><span class="formula-glyph" aria-hidden="true">ƒx</span><span data-formula-label>${L('show')}</span></button>`;
}
export function formulaBoxHTML(k){return `<div class="formula-box" id="formula-${k}" data-formula-box="${k}" hidden></div>`;}
export const formulaToggleLabel=open=>L(open?'hide':'show');

// ctx: {draft, snapshot, value: Guided result (calculateGuidedDamodaran) or null}
export function formulaBodyHTML(k,{draft,snapshot,value}){
 const cur=snapshot?.currency||'',v=value,d=v?.damodaran,rows=v?.rows||[],r1=rows[0],rn=rows.at(-1);
 const base=d?.cleanBase,t=d?.forecast?.terminal,w=d?.waccSchedule,b=d?.equityBridge,a=draft.assumptions;
 const live=!!(v&&r1);
 const y=(row,key='year')=>row?L(key,{year:row.year})+' ':'';
 const out=[];
 if(k==='growth'){
  out.push(step('growthNext','growthNextEq',live&&ok(base?.revenue0)?plug(`${y(r1)}${amount(base.revenue0)} × (1 + ${pct(r1.growth)})`,amount(r1.revenue,cur)):''));
  out.push(step('growthLater','growthLaterEq',live?`<span class="formula-plug">${L('growthLaterPlug',{from:pct(r1.growth),to:pct(t?.growth??a.terminalGrowth),year:rn.year,revenue:amount(rn.revenue,cur)})}</span>`:''));
 }else if(k==='targetMargin'){
  out.push(step('marginToday','marginTodayEq',live&&ok(base?.ebitAdj,base?.revenue0)?plug(`${amount(base.ebitAdj)} ÷ ${amount(base.revenue0)}`,pct(base.ebitAdj/base.revenue0))+`<span class="formula-note">${L('marginTodayNote')}</span>`:''));
  out.push(step('marginYear','marginYearEq',live?plug(`${y(r1)}${amount(r1.revenue)} × ${pct(r1.margin)}`,amount(r1.ebit,cur))+plug(`${y(rn)}${amount(rn.revenue)} × ${pct(rn.margin)}`,amount(rn.ebit,cur)):''));
 }else if(k==='tax'){
  const latest=live&&ok(base?.effectiveTaxRate0)?{rate:pct(base.effectiveTaxRate0),target:pct(a.tax)}:null;
  out.push(step('taxToday','taxTodayEq',latest?`<span class="formula-plug">${draft.taxPath?.enabled===true?localizedText('guided.taxPathHistoricalRate',latest):L('taxTodayPlug',latest)}</span>`:''));
  out.push(step('taxYear','taxYearEq',live?plug(`${y(r1)}${amount(r1.ebit)} − ${pct(r1.taxRate)} × ${amount(r1.taxableIncome)}`,amount(r1.nopat,cur))+plug(`${y(rn)}${amount(rn.ebit)} − ${pct(rn.taxRate)} × ${amount(rn.taxableIncome)}`,amount(rn.nopat,cur)):''));
 }else if(k==='salesCapital'){
  const direct=draft.capitalPath?.enabled===true&&draft.capitalPath.mode==='direct';
  out.push(step('scToday','scTodayEq',live&&ok(base?.revenue0,base?.investedCapital0)&&base.investedCapital0>0?plug(`${amount(base.revenue0)} ÷ ${amount(base.investedCapital0)}`,times(base.revenue0/base.investedCapital0)):''));
  out.push(step('scYear',direct?'guided.directReinvestmentFormula':'scYearEq',live?(direct?plug(`${y(r1)}${amount(r1.reinvestment,cur)}`):plug(`${y(r1)}${amount(r1.deltaRevenue)} ÷ ${times(r1.salesCapital)}`,amount(r1.reinvestment,cur))):''));
  out.push(step('fcffYear','fcffYearEq',live?plug(`${y(r1)}${amount(r1.nopat)} − ${amount(r1.reinvestment)}`,amount(r1.fcff,cur)):''));
  const ratio=direct?r1?.impliedSalesCapital:r1?.salesCapital;
  const afterTaxMargin=live?(direct?r1.nopat/r1.revenue:r1.margin*(1-r1.taxRate)):NaN;
  out.push(step('roicYear','roicYearEq',ratio>0&&ok(ratio,afterTaxMargin)?plug(`${y(r1)}${pct(afterTaxMargin)} × ${times(ratio)}`,pct(afterTaxMargin*ratio)):''));
 }else if(k==='wacc'){
  const bottomUp=w?.mode==='bottom-up';
  const keOk=live&&ok(w?.riskFreeRate,w?.betaLevered,w?.erpFirm,w?.costOfEquity);
  out.push(step('waccKe','waccKeEq',keOk?plug(`${pct(w.riskFreeRate)} + ${factor(w.betaLevered)} × ${pct(w.erpFirm)}`,pct(w.costOfEquity)):''));
  let blend='';
  if(live&&bottomUp&&ok(w.equityWeight,w.costOfEquity,w.debtWeight)){
   const kd=w.costOfDebtPretax??0,shield=w.effectiveTaxShield??0,raw=w.equityWeight*w.costOfEquity+w.debtWeight*(w.costOfDebtAfterTax??0);
   blend=plug(`${pct(w.equityWeight)} × ${pct(w.costOfEquity)} + ${pct(w.debtWeight)} × ${pct(kd)} × (1 − ${pct(shield)})`,pct(raw));
   if(Math.abs(raw-w.wacc1)>5e-5)blend+=`<span class="formula-plug">${L('waccShift',{wacc:pct(w.wacc1)})}</span>`;
   if(Math.abs((a.wacc??w.wacc1)-w.wacc1)>5e-5)blend+=`<span class="formula-note">${L('waccBottomUp',{wacc:pct(w.wacc1)})}</span>`;
  }else if(live&&w)blend=`<span class="formula-plug">${L('waccOverride',{wacc:pct(w.wacc1)})}</span>`;
  out.push(step('waccBlend','waccBlendEq',blend));
  out.push(step('waccPv','waccPvEq',live?plug(`${y(r1)}${amount(r1.fcff)} × ${factor(r1.discountFactor)}`,amount(r1.pv,cur)):''));
 }else if(k==='terminalGrowth'){
  const tOk=live&&ok(t?.fcff,t?.wacc,t?.growth,t?.value);
  out.push(step('tvValue','tvValueEq',tOk?plug(`${amount(t.fcff)} ÷ (${pct(t.wacc)} − ${pct(t.growth)})`,amount(t.value,cur)):''));
  out.push(step('tvPv','tvPvEq',tOk&&ok(t.discountFactor,t.pv)?plug(`${amount(t.value)} × ${factor(t.discountFactor)}`,amount(t.pv,cur))+(ok(v.terminalShare)&&v.enterprise>0?`<span class="formula-note">${L('tvShare',{share:pct(v.terminalShare)})}</span>`:''):''));
  out.push(step('tvCap','tvCapEq',live&&ok(w?.riskFreeRate)?`<span class="formula-plug">${L('tvCapPlug',{growth:pct(t?.growth??a.terminalGrowth),rf:pct(w.riskFreeRate)})}</span>`:''));
 }else if(k==='terminalROIC'){
  const tOk=live&&ok(t?.growth,t?.roic,t?.reinvestmentRate);
  let rate=tOk?plug(`${pct(t.growth)} ÷ ${pct(t.roic)}`,pct(t.reinvestmentRate)):'';
  if(tOk&&t.moatMode!=='durable-moat')rate+=`<span class="formula-note">${L('rrNoMoat',{roic:pct(t.roic)})}</span>`;
  out.push(step('rrRate','rrRateEq',rate));
  out.push(step('rrFcff','rrFcffEq',tOk&&ok(t.nopat,t.fcff)?plug(`${L('terminal',{year:t.year})} ${amount(t.nopat)} × (1 − ${pct(t.reinvestmentRate)})`,amount(t.fcff,cur)):''));
 }else if(k==='otherAssets'||k==='otherClaims'){
  const bOk=live&&ok(b?.valueOpAssets,b?.cashTotal,b?.marketDebt,b?.commonEquity);
  let line='';
  if(bOk){
   const oa=b.otherNonOpAssets??0,oc=b.otherClaims??0,shown=b.valueOpAssets+b.cashTotal+oa-b.marketDebt-oc,rest=b.commonEquity-shown;
   const restText=Math.abs(rest)>=.5?` ${rest<0?'−':'+'} ${amount(Math.abs(rest))}`:'';
   line=plug(`${amount(b.valueOpAssets)} + ${amount(b.cashTotal)} + ${amount(oa)} − ${amount(b.marketDebt)} − ${amount(oc)}${restText}`,amount(b.commonEquity,cur));
   if(restText)line+=`<span class="formula-note">${L('bridgeOther')}</span>`;
  }
  out.push(step('bridge','bridgeEq',line));
  out.push(step('perShare','perShareEq',bOk&&ok(b.shares,b.rawPerShare)?plug(`${amount(b.commonEquity)} ÷ ${displayNumber(b.shares,1)}m`,`${displayNumber(b.rawPerShare,2)} ${cur}`):''));
 }else return '';
 return `<ol class="formula-steps">${out.join('')}</ol><p class="formula-status">${L(live?'live':'pending')}</p>`;
}
