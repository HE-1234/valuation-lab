export const MAX_YEARLY_TAX_YEARS = 15;
const validRate = rate => Number.isFinite(rate) && rate >= 0 && rate <= 1;

export function taxPathIssues(path, marginalTax) {
 if (path === undefined) return [];
 if (!path || typeof path !== 'object' || Array.isArray(path)) return ['Choose a valid tax rate path.'];
 if (path.enabled === false) return [];
 const issues = [], rates = path.yearlyTaxRates;
 if (path.enabled !== true || Object.keys(path).some(key => !['enabled','yearlyTaxRates','terminalYear'].includes(key))) {
  issues.push('Choose a valid tax rate path.');
 }
 if (!Array.isArray(rates) || rates.length < 1 || rates.length > MAX_YEARLY_TAX_YEARS) {
  issues.push('Set between 1 and 15 yearly tax rates.');
 } else {
  Array.from(rates).forEach((rate, i) => {
   if (!validRate(rate)) issues.push(`Year ${i + 1} tax rate must be between 0% and 100%.`);
  });
 }
 const count = Array.isArray(rates) ? rates.length : 0;
 if (!Number.isInteger(path.terminalYear) || path.terminalYear <= count || path.terminalYear > 30) {
  issues.push('Choose a whole year after the last set tax rate and no later than year 30.');
 }
 if (!validRate(marginalTax)) issues.push('Marginal tax rate must be between 0% and 100%.');
 return issues;
}

export function taxRateAtYear({yearlyTaxRates, terminalYear}, marginalTax, year) {
 const count = yearlyTaxRates.length;
 if (year <= count) return yearlyTaxRates[year - 1];
 if (year >= terminalYear) return marginalTax;
 const last = yearlyTaxRates.at(-1);
 return last + (marginalTax - last) * ((year - count) / (terminalYear - count));
}
