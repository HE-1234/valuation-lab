import {readFileSync} from 'node:fs';
import {calculateResearchOperating,researchDraftFor,setResearchDamodaranContext} from '../dist/research-model.js';
import {simulationResearchDefaults} from '../dist/research-simulation.js';

const read = name => JSON.parse(readFileSync(new URL(`../dist/data/${name}.json`, import.meta.url)));
const universe = read('current-universe');
const referenceTables = read('damodaran-reference-tables');
const histories = read('company-history');

export const filedSimulationCompanies = universe.companies;

export function studioAnnualSimulationFixture(ticker, years = 10) {
 const company = filedSimulationCompanies.find(company => company.ticker === ticker);
 const snapshot = company.snapshots.find(snapshot => snapshot.id === company.currentSnapshotId);
 const terminalGrowth = 0.01;
 let revenue = snapshot.revenue;
 const annual = Array.from({length:years}, (_, index) => {
  // These are test assumptions. The first year anchors to the filed revenue.
  const growth = index === years - 1 ? terminalGrowth : 0.055 - index * 0.001;
  const increase = revenue * growth;
  revenue += increase;
  return {year:index + 1, period:`Year ${index + 1}`, revenue, operatingMargin:0.2, taxRate:0.25,
   reinvestment:increase / 2, wacc:0.10};
 });
 const companyCase = {ticker, currency:company.currency, scenario:'simulation-fixture', forecastHorizonYears:years,
  anchor:{revenue:snapshot.revenue, EBIT:snapshot.EBIT, period:snapshot.periodEnd, periodEnd:snapshot.periodEnd},
  valuationTiming:{discountOrigin:snapshot.periodEnd}, annual,
  terminal:{growth:terminalGrowth, operatingMargin:0.2, taxRate:0.25, ROIC:0.10, wacc:0.10}};
 const draft = researchDraftFor(companyCase);
 setResearchDamodaranContext(draft, {snapshot, company, referenceTables, historyAnnualRows:histories.companies[ticker]?.annual ?? []});
 const result = calculateResearchOperating(draft);
 const damodaranContext = {...result.damodaranContext, baseValuation:result.valuation};
 draft.researchSimulationConfig = simulationResearchDefaults(draft, damodaranContext);
 return {draft, damodaranContext};
}
