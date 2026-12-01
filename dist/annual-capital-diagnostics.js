import { fullFiscalRevenue, priorFiscalRevenue } from './annual-revenue-basis.js';
import { operatingCashChange } from './annual-operating-cash.js';
import { fixedCapitalSettlement, operatingInvestment } from './fixed-capital-funding.js';

const finite = Number.isFinite;

// These diagnostics use the engine's forecast when available. Archived drafts
// can still show the ratio implied by their own revenue and investment inputs.
export function annualCapitalDiagnostics(draft, index = 0, { forecast } = {}) {
  const validIndex = Number.isInteger(index) && index >= 0;
  const forecastRow = validIndex ? forecast?.rows?.[index] : null;
  const draftRow = validIndex ? draft?.annual?.[index] : null;
  const row = forecastRow ?? draftRow;
  const previous = draftRow && draft?.anchor ? priorFiscalRevenue(draft, index) : null;
  const hasComparableRevenue = finite(draftRow?.revenue) && draftRow.revenue > 0 && finite(previous) && previous > 0;
  const change = forecastRow ? forecastRow.deltaRevenue
    : hasComparableRevenue ? fullFiscalRevenue(draft, draftRow, index) - previous : null;
  const deltaRevenue = finite(change) ? change : null;
  const usesDraftFunding = !forecastRow && finite(draftRow?.reinvestment);
  const cashChange = usesDraftFunding ? operatingCashChange(draft, index) : 0;
  const operatingBeforeCash = usesDraftFunding ? operatingInvestment(draft, draftRow) : null;
  const funding = forecastRow ? forecastRow.reinvestment : usesDraftFunding ? operatingBeforeCash + cashChange : null;
  const reinvestment = finite(funding) ? funding : null;

  let effectiveMarginalSalesCapital = null;
  let marginalAfterTaxReturnProxy = null;
  let ratioReason = '';
  let proxyReason = '';
  if (deltaRevenue === null) ratioReason = 'Positive current and prior revenue are required.';
  else if (deltaRevenue <= 0) ratioReason = 'Revenue must increase; flat or falling sales do not imply a useful marginal S:C.';
  else if (reinvestment === null || reinvestment <= 0) ratioReason = 'Positive net investment is required; zero investment or a capital release has no meaningful ratio.';
  else {
    const ratio = deltaRevenue / reinvestment;
    if (finite(ratio) && ratio > 0) effectiveMarginalSalesCapital = ratio;
    else ratioReason = 'The ratio is outside the finite positive numerical range.';
  }
  if (effectiveMarginalSalesCapital === null) proxyReason = ratioReason;
  else if (!finite(row?.margin) || row.margin < 0 || row.margin > 1 || !finite(row?.taxRate) || row.taxRate < 0 || row.taxRate > 0.6) {
    proxyReason = 'The proxy requires a nonnegative margin up to 100% and a valid 0–60% operating tax rate; loss years are N/A.';
  } else {
    const proxy = row.margin * (1 - row.taxRate) * effectiveMarginalSalesCapital;
    if (finite(proxy) && (proxy > 0 || row.margin === 0)) marginalAfterTaxReturnProxy = proxy;
    else proxyReason = 'The return proxy is outside the finite numerical range.';
  }

  const terminalROIC = forecast?.terminal?.roic ?? draft?.terminal?.roic;
  return {
    year: row?.year ?? null,
    ...(!forecastRow && draft?.operatingCashFunding ? {
      investmentBeforeOperatingCashReserve: draftRow?.reinvestment,
      scalableInvestmentBeforeCash: operatingBeforeCash,
      changeRequiredOperatingCash: cashChange,
    } : {}),
    ...(!forecastRow && draft?.fixedCapitalFunding ? {
      totalCashFunding: usesDraftFunding ? draftRow.reinvestment + cashChange : null,
      fixedOpeningFunding: fixedCapitalSettlement(draft, draftRow?.year),
    } : {}),
    deltaRevenue,
    reinvestment,
    effectiveMarginalSalesCapital,
    marginalAfterTaxReturnProxy,
    ratioReason,
    proxyReason,
    ...(forecastRow && { impliedROIC: finite(forecastRow.impliedROIC) ? forecastRow.impliedROIC : null }),
    actualROIC: null,
    actualROICReason: 'No verified starting invested-capital base is supplied in this annual research case.',
    terminalROIC: finite(terminalROIC) && terminalROIC > 0 ? terminalROIC : null,
  };
}
