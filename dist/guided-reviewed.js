import {escapeLocalizedText as esc,getLocale,onLocaleChange} from './i18n.js';
import {directoryEntries,fetchCompanyCatalog,normalizeCompanyQuery} from './company-catalog.js';

const text=(en,zh)=>getLocale()==='zh-Hans'?zh:en;

export function mountGuidedDirectory({document=globalThis.document,window=globalThis.window,catalog=null}={}){
 const page=document.querySelector('#current'),guided=document.querySelector('#guided-app');
 if(!page||!guided?.chooseCompany||!guided?.getCompanyDirectory)return null;

 const directory=document.createElement('section');
 directory.className='guided-company-directory';
 page.insertBefore(directory,guided);
 page.classList.add('guided-directory-mounted');

 let selected,ready,pending;
 function options(query=''){
  const q=normalizeCompanyQuery(query);
  const matched=c=>!q||[c.ticker,c.company,...(c.aliases||[])].some(v=>normalizeCompanyQuery(v).includes(q));
  const matchesReady=ready.filter(matched),matchesPending=pending.filter(matched);
  const group=(rows,label,disabled)=>rows.length
   ? `<optgroup label="${esc(label)}">${rows.map(c=>`<option value="${esc(c.ticker)}"${disabled?' disabled':c.ticker===selected?' selected':''}>${esc(c.ticker)} · ${esc(c.company)}</option>`).join('')}</optgroup>`
   : '';
  return {
   markup:group(matchesReady,text('Original Guided cases','原有引导式案例'),false)+group(matchesPending,text('Research pending','研究待完成'),true),
   hasReady:matchesReady.length>0
  };
 }
 function choose(ticker){
  if(!ready.some(company=>company.ticker===ticker))return false;
  if(ticker===selected)renderDirectory();
  else guided.chooseCompany(ticker);
  return true;
 }
 function renderDirectory(){
  directory.innerHTML=`<div><label for="guided-company-search">${text('Find a company','查找公司')}</label><input id="guided-company-search" type="search" autocomplete="off" placeholder="${text('Ticker or company name','股票代码或公司名称')}"></div><div><label for="guided-company-directory">${text('Company','公司')}</label><select id="guided-company-directory">${options().markup}</select></div><p id="guided-directory-status" role="status"></p>`;
  const search=directory.querySelector('input'),select=directory.querySelector('select'),status=directory.querySelector('[role="status"]');
  select.value=selected;
  search.oninput=()=>{
   const {markup,hasReady}=options(search.value);
   select.innerHTML=markup;select.disabled=!markup;
   // Filtering never selects a different company or writes a draft.
   select.value=selected;
   status.textContent=!markup?text('No matching company.','没有匹配公司。'):hasReady
    ? text('Choose a company from the matching results.','从匹配结果中选择公司。')
    : text('Research pending','研究待完成');
  };
  search.onkeydown=e=>{if(e.key==='Enter'&&!select.disabled){e.preventDefault();if(!choose(select.value))select.focus();}};
  select.onchange=()=>choose(select.value);
 }
 function refreshDirectory(){
  const companies=guided.getCompanyDirectory();
  const ticker=guided.querySelector('#current-company')?.value||companies[0]?.ticker;
  if(ticker===selected&&ready?.length===companies.length&&ready.every((c,i)=>c.ticker===companies[i].ticker&&c.company===companies[i].company))return;
  selected=ticker;
  ready=companies;
  pending=directoryEntries({companies},catalog).filter(c=>c.readiness==='research-pending');
  renderDirectory();
 }
 const releaseLocale=onLocaleChange(renderDirectory);
 window.addEventListener('valuation:guided-render',refreshDirectory);
 refreshDirectory();
 return {choose,getSelection:()=>selected,destroy(){
  releaseLocale();
  window.removeEventListener('valuation:guided-render',refreshDirectory);
  directory.remove();
  page.classList.remove('guided-directory-mounted');
 }};
}

if(typeof document!=='undefined'){
 const start=async()=>{
  if(!document.querySelector('#guided-app')?.chooseCompany)return;
  window.removeEventListener('valuation:guided-ready',start);
  const catalog=await fetchCompanyCatalog().catch(()=>null);
  mountGuidedDirectory({catalog});
 };
 window.addEventListener('valuation:guided-ready',start);
 start();
}
