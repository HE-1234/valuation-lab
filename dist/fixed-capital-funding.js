const FUNDING_IDENTITY = 'Retain the reviewed fixed opening-capital funding amount and year.';

export function fixedCapitalFunding(draft) {
 return draft?.fixedCapitalFunding;
}

export function fixedCapitalSettlement(draft, year) {
 const schedule = fixedCapitalFunding(draft)?.schedule;
 if (!Array.isArray(schedule)) return 0;
 const amount = schedule.find(row => row?.year === year)?.amount;
 return Number.isFinite(amount) ? amount : 0;
}

export function operatingInvestment(draft, row) {
 return row.reinvestment - fixedCapitalSettlement(draft, row.year);
}

export function scaleOperatingInvestment(draft, row, multiplier) {
 if (multiplier === 1) return row.reinvestment;
 const fixed = fixedCapitalSettlement(draft, row.year);
 return (row.reinvestment - fixed) * multiplier + fixed;
}

export function fixedCapitalFundingIssues(draft, sourceCase) {
 const funding = fixedCapitalFunding(draft);
 if (sourceCase && JSON.stringify(funding) !== JSON.stringify(fixedCapitalFunding(sourceCase))) return [FUNDING_IDENTITY];
 if (funding === undefined) return [];
 const schedule = funding?.schedule;
 if (!Array.isArray(schedule) || !schedule.length || (funding.currency && draft.currency && funding.currency !== draft.currency)) {
  return [FUNDING_IDENTITY];
 }
 const byYear = new Map();
 for (const row of schedule) {
  if (!Number.isInteger(row?.year) || row.year < 1 || byYear.has(row.year) || !Number.isFinite(row.amount) || row.amount < 0) {
   return [FUNDING_IDENTITY];
  }
  byYear.set(row.year, row);
 }
 const errors = new Set();
 function checkAmount(year, amount) {
  const settlement = byYear.get(year);
  if (!(settlement?.amount > 0 && Number.isFinite(amount) && amount < settlement.amount)) return;
  if (settlement.kind === 'customer-advance-runoff') {
   errors.add('Total investment cannot be below the selected fixed customer-advance runoff.');
  } else if (year === 1) {
   errors.add('Year 1 total investment cannot be below the fixed opening capex-payable settlement.');
  } else {
   errors.add(FUNDING_IDENTITY);
  }
 }
 for (const rows of [draft.annual, draft.derivedForecast?.baselineAnnual]) {
  if (!Array.isArray(rows)) continue;
  for (const row of rows) {
   const fixed = byYear.get(row?.year)?.amount ?? 0;
   checkAmount(row?.year, row?.reinvestment);
   if ((row?.openingCapitalPayableSettlement !== undefined && row.openingCapitalPayableSettlement !== fixed) ||
       (row?.fixedOpeningFunding !== undefined && row.fixedOpeningFunding !== fixed)) errors.add(FUNDING_IDENTITY);
  }
 }
 for (const [year, amount] of Object.entries(draft.derivedForecast?.investmentOverrides ?? {})) checkAmount(Number(year), amount);
 return [...errors];
}
