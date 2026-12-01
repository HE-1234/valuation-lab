const MESSAGES = {
  'G-01': 'Perpetual growth exceeds the currency-matched risk-free rate.',
  'G-02': 'Terminal WACC must exceed perpetual growth.',
  'G-03': 'Terminal ROIC must support perpetual growth. A positive growth rate requires sustainable reinvestment.',
  'G-04': 'The forecast implies a high return on invested capital. Review the operating margin, sales-to-capital ratio, and terminal moat assumptions.',
  'G-05': 'Final-year revenue exceeds the addressable market.',
  'G-06': 'Review the geographic or structural reasons for projecting tax below the marginal rate.',
  'G-07': 'Terminal value accounts for more than 85% of going-concern operating value.',
  'G-08': 'The equity bridge is negative. The displayed common-share value is floored at zero.',
};

const finite = Number.isFinite;

function findings(all) {
  const errors = all.filter(finding => finding.severity === 'error');
  return {
    hasBlockingErrors: errors.length > 0,
    errors,
    warnings: all.filter(finding => finding.severity === 'warning'),
    infos: all.filter(finding => finding.severity === 'info'),
    all,
  };
}

export function evaluateGuardrails(context = {}) {
  const { waccSchedule, forecast, equityBridge, terminalValidationError, industryROIC, tam } = context;
  const terminal = context.terminal ?? forecast?.terminal ?? {};
  const finalYear = context.finalYear ?? forecast?.rows?.at(-1) ?? {};
  const failed = terminalValidationError?.details;
  const riskFreeRate = context.riskFreeRate ?? waccSchedule?.riskFreeRate ?? failed?.riskFreeRate;
  const marginalTaxRate = context.marginalTaxRate ?? waccSchedule?.marginalTaxRate;
  const growth = terminal.growth ?? context.terminalGrowth ?? failed?.growth;
  const wacc = terminal.wacc ?? context.waccTerminal ?? waccSchedule?.waccTerminal ?? failed?.wacc;
  const roic = terminal.roic ?? context.terminalROIC ?? failed?.roic;
  const reinvestmentRate = terminal.reinvestmentRate ?? context.terminalReinvestmentRate ?? failed?.reinvestmentRate;
  const all = [];
  const add = (id, severity, details, action) => {
    all.push({ id, severity, message: MESSAGES[id], details, ...(action && { action }) });
  };

  if ((finite(growth) && finite(riskFreeRate) && growth > riskFreeRate) || terminalValidationError?.code === 'G-01') {
    const action = finite(riskFreeRate) ? { type: 'clamp-terminal-growth', value: riskFreeRate } : undefined;
    add('G-01', 'error', { growth, riskFreeRate }, action);
  }
  if ((finite(growth) && finite(wacc) && wacc <= growth) || terminalValidationError?.code === 'G-02') {
    add('G-02', 'error', { growth, wacc });
  }
  const invalidDurableMoat = terminal.moatMode === 'durable-moat' && finite(growth) && (!finite(roic) || roic <= growth);
  const unsustainableGrowth = finite(growth) && growth > 0 && (
    (roic != null && (!finite(roic) || roic <= growth)) ||
    (reinvestmentRate != null && !(reinvestmentRate > 0 && reinvestmentRate < 1)) ||
    (finite(roic) && finite(reinvestmentRate) && Math.abs(reinvestmentRate - growth / roic) > 1e-9)
  );
  if (invalidDurableMoat || unsustainableGrowth || terminalValidationError?.code === 'G-03') {
    add('G-03', 'error', { growth, roic, reinvestmentRate });
  }

  const finalROIC = finalYear.impliedROIC ?? context.finalROIC;
  const aboveIndustry = finite(finalROIC) && finite(industryROIC) && finalROIC > 2.5 * industryROIC;
  if (aboveIndustry || (finite(finalROIC) && finalROIC > 0.35) || (finite(roic) && roic > 0.35)) {
    add('G-04', 'warning', { finalROIC, industryROIC, terminalROIC: roic });
  }
  const finalRevenue = finalYear.revenue ?? context.finalRevenue;
  if (finite(tam) && tam > 0 && finite(finalRevenue) && finalRevenue > tam) {
    add('G-05', 'warning', { finalRevenue, tam, marketShare: finalRevenue / tam });
  }
  const finalTaxRate = finalYear.taxRate ?? context.finalTaxRate;
  const terminalTaxRate = terminal.taxRate ?? context.terminalTaxRate;
  if (finite(marginalTaxRate) && ((finite(finalTaxRate) && finalTaxRate < marginalTaxRate) ||
      (finite(terminalTaxRate) && terminalTaxRate < marginalTaxRate))) {
    add('G-06', 'warning', { finalTaxRate, terminalTaxRate, marginalTaxRate });
  }

  const valueOpAssets = equityBridge?.valueOpAssets ?? context.valueOpAssets;
  const goingConcernEV = forecast?.goingConcernEV ?? context.goingConcernEV;
  const pvTerminal = forecast?.pvTerminal ?? context.pvTerminal;
  if (finite(valueOpAssets) && valueOpAssets > 0 && finite(goingConcernEV) && goingConcernEV !== 0 && finite(pvTerminal)) {
    const terminalValueShare = pvTerminal / goingConcernEV;
    if (finite(terminalValueShare) && terminalValueShare > 0.85) {
      add('G-07', 'info', { terminalValueShare }, { type: 'show-sensitivity-heatmap' });
    }
  }
  const totalEquity = equityBridge?.totalEquity ?? equityBridge?.totalEquityValue ?? context.totalEquity;
  const valueOfCommonEquity = equityBridge?.valueOfCommonEquity ?? equityBridge?.commonEquity ?? context.valueOfCommonEquity;
  if ((finite(totalEquity) && totalEquity < 0) || (finite(valueOfCommonEquity) && valueOfCommonEquity < 0)) {
    const rawPerShare = equityBridge?.rawPerShare ?? context.rawPerShare;
    add('G-08', 'warning', { totalEquity, valueOfCommonEquity, rawPerShare },
      { type: 'show-equity-option', intrinsicValuePerShare: 0 });
  }

  return findings(all);
}

export class DamodaranValidationError extends RangeError {
  constructor(result) {
    const guardrails = Array.isArray(result) ? findings(result) : result;
    const { errors } = guardrails;
    super(errors.map(finding => `${finding.id} ${finding.message}`).join(' ') || 'Invalid valuation assumptions.');
    this.name = 'DamodaranValidationError';
    this.code = errors[0]?.id;
    this.guardrails = guardrails;
    this.errors = errors;
  }
}
