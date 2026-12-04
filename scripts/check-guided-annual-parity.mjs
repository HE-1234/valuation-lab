#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import {fetchReviewedAnnualCases} from '../dist/annual-company-library.js';
import {
 calculateGuidedDamodaran, draftFor, guidedDamodaranContext, loadResearchedBaseCase,
} from '../dist/current-model.js';
import {
 calculateResearchOperating, RESEARCH_PATH, researchDraftFor, setResearchDamodaranContext,
} from '../dist/research-model.js';

const readDist = async path => JSON.parse(await readFile(new URL(path, new URL('../dist/', import.meta.url)), 'utf8'));
const [library, universe, referenceTables, history, renewed, reviewed] = await Promise.all([
 readDist('data/company-base-cases.json'), readDist('data/current-universe.json'),
 readDist('data/damodaran-reference-tables.json'), readDist('data/company-history.json'),
 readDist(RESEARCH_PATH), fetchReviewedAnnualCases(async path => ({ok:true, json:() => readDist(path)})),
]);
const annualByTicker = new Map([...renewed.companies, ...reviewed].map(annual => [annual.ticker, annual]));

function loadAtAnchor(company, entry, detail, annual) {
 const raw = company.snapshots.find(snapshot => snapshot.id === detail.snapshotId);
 if (raw) {
  return {raw, basis:'Filed', draft:loadResearchedBaseCase(
   {...draftFor(company, raw), cutoff:library.asOf}, company, raw, library,
  )};
 }

 // Comparison fixture for a retained forecast/reconstructed anchor. Neither model
 // has a filing at this baseline. Use zero net financial claims and display
 // operating value divided by the latest Guided filing's basic ordinary shares.
 const periodEnd = detail.basis.periodEnd ?? annual.valuationTiming.discountOrigin;
 const shareSource = company.snapshots.find(snapshot => snapshot.id === company.currentSnapshotId);
 const shares = shareSource?.sharesOutstanding ?? shareSource?.shares;
 const synthetic = {
  id:detail.snapshotId, periodEnd, filedAt:detail.asOf, currency:detail.basis.currency,
  facts:{revenue:annual.anchor.revenue, operatingIncome:annual.anchor.EBIT ?? 0},
  snapshotMode:'annual-reference', bookDebtExLeases:0, cash:0, sharesOutstanding:shares,
 };
 const scalar = {
  ...entry, snapshotId:synthetic.id, bySnapshot:undefined, normalization:undefined, bridgeAdditions:undefined,
  annualDetail:{...detail, basis:{...detail.basis, periodEnd, mode:'annual-reference'}},
 };
 const fixture = {...library, companies:{[company.ticker]:scalar}};
 const draft = loadResearchedBaseCase({...draftFor(company, synthetic), cutoff:library.asOf}, company, synthetic, fixture);
 draft.damodaran.cleanup = {capitalizeLeases:false, capitalizeRnD:false};
 return {raw:synthetic, basis:'Proxy', draft};
}

function annualValue(annual, guided, guidedSchedule) {
 const {snapshot, config, options} = guided;
 const {growth, margin, taxRate, directReinvestment, salesCapital, ...operating} = config.operating;
 const d = researchDraftFor(annual);
 const terminal = {moatMode:'durable-moat', roic:d.terminal.roic};
 if (guidedSchedule) d.annual.forEach((row, i) => { row.wacc = guidedSchedule.annualWacc[i]; });
 d.damodaran = {
  cleanup:config.cleanup, bridge:config.bridge, nol0:config.nol0,
  referenceQuote:config.referenceQuote, operating,
  wacc:{...config.wacc, waccTerminal:guidedSchedule?.waccTerminal ?? d.terminal.wacc},
  terminal,
 };
 setResearchDamodaranContext(d, {snapshot, ...options, terminalGrowthDefault:d.terminal.growth});
 return calculateResearchOperating(d).valuation.equityBridge.perShare;
}

const percent = (value, base) => base === 0 ? null : (value - base) / Math.abs(base);
const format = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : '—';
const fmtPct = value => Number.isFinite(value) ? `${(Math.abs(value) < .00005 ? '0.00' : (100 * value).toFixed(2))}%` : '—';

const results = [];
const withholdings = [];
for (const company of universe.companies) {
 const entry = library.companies[company.ticker];
 const annual = annualByTicker.get(company.ticker);
 for (const target of [entry, ...Object.values(entry?.bySnapshot ?? {})]) {
  const detail = target?.annualDetail;
  if (!detail) continue;
  if (!annual) throw new Error(`${company.ticker}: annual source is missing`);
  const {raw, draft, basis} = loadAtAnchor(company, entry, detail, annual);
  if (draft.assumptionProvenance.annualDetail !== true) throw new Error(`${company.ticker}: annual detail did not load`);
  const modelOptions = {referenceTables, historyAnnualRows:history.companies[company.ticker]?.annual ?? []};
  // A current listing quote is unnecessary on a synthetic operating anchor.
  const modelCompany = basis === 'Proxy' ? {...company, referenceQuote:null} : company;
  const guided = guidedDamodaranContext(modelCompany, raw, draft, modelOptions);
  let valuation = calculateGuidedDamodaran(guided, draft);
  let comparisonBasis = basis;
  if (valuation.perShare === null && basis === 'Filed') {
   const bridge = valuation.damodaran.equityBridge;
   const bookDebt = valuation.damodaran.cleanBase.bookDebtExLeases ?? raw.debt;
   withholdings.push(`${company.ticker} (${bridge.warnings.join(', ')})`);
   if (!Number.isFinite(bookDebt)) throw new Error(`${company.ticker}: no disclosed book-debt comparison proxy`);
   guided.config.wacc.marketDebtOverride = bookDebt;
   comparisonBasis = 'Book';
   valuation = calculateGuidedDamodaran(guided, draft);
  }
  const value = valuation.perShare;
  const yby = annualValue(annual, guided);
  const ybyWithGuidedWacc = annualValue(annual, guided, valuation.damodaran.waccSchedule);
  if (![value, yby, ybyWithGuidedWacc].every(Number.isFinite)) throw new Error(`${company.ticker}: per-share comparison unavailable`);
  results.push({
   ticker:company.ticker, currency:detail.basis.currency, basis:comparisonBasis, value, yby,
   gap:percent(value, yby), wacc:percent(ybyWithGuidedWacc, yby),
   residual:yby === 0 ? null : (value - ybyWithGuidedWacc) / Math.abs(yby),
  });
 }
}

if (results.length !== annualByTicker.size) throw new Error('Missing converted annual cases in the comparison');
console.log('| Ticker | CCY | Basis | Guided | Year-by-year | Gap | WACC effect | Residual |');
console.log('|---|---|---|---:|---:|---:|---:|---:|');
for (const row of results.sort((a,b) => a.ticker.localeCompare(b.ticker))) {
 console.log(`| ${row.ticker} | ${row.currency} | ${row.basis} | ${format(row.value)} | ${format(row.yby)} | ${fmtPct(row.gap)} | ${fmtPct(row.wacc)} | ${fmtPct(row.residual)} |`);
}
console.log('\nFiled = common Guided filing bridge. Book = same filing with disclosed book debt as an explicit comparison proxy.');
console.log('Proxy = annual operating anchor, no net financial claims, divided by latest filed ordinary shares.');
console.log('Both models share the baseline, bridge, applicable currency growth cap and whole-year schedule. Partial periods and legacy allocation policies are excluded.');
console.log('WACC effect = change in the Year-by-year value when replayed with Guided’s fitted annual and terminal WACC. Residual = remaining gap on that same WACC path.');
if (withholdings.length) console.log(`Guided withheld per share before the book-debt proxy for ${withholdings.join('; ')}.`);
