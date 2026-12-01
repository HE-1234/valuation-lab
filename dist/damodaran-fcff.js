const DEFAULT_HORIZON = 10;

function validateHorizon(years) {
  if (!Number.isInteger(years) || years < 3 || years > 30) {
    throw new RangeError('Forecast horizon must be an integer from 3 through 30 years.');
  }
}

function finite(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite.`);
  return value;
}

export class TerminalValidationError extends RangeError {
  constructor(code, message, details) {
    super(message);
    this.name = 'TerminalValidationError';
    this.code = code;
    this.details = details;
  }
}

export function resolveDriverPath(spec, horizonYears = DEFAULT_HORIZON, startAnchor) {
  validateHorizon(horizonYears);
  const mode = spec.mode ?? 'hold-and-fade';
  if (!['hold-and-fade', 'custom-then-fade', 'full-explicit'].includes(mode)) {
    throw new RangeError(`Unsupported forecast path mode: ${mode}.`);
  }
  const explicit = spec.explicitYears ?? [];
  const useHighValue = mode === 'hold-and-fade' && spec.fadeStartYear !== 0
    && Array.isArray(explicit) && explicit.length === 0 && spec.highValue != null;
  const years = useHighValue ? [spec.highValue] : explicit;
  if (!Array.isArray(years) || !Array.from(years).every(Number.isFinite)) {
    throw new RangeError('Explicit forecast years must be finite.');
  }
  const count = years.length;
  const maturity = spec.maturityYear ?? horizonYears;
  const defaultFade = Math.min(5, maturity);
  const fade = spec.fadeStartYear ?? (mode === 'custom-then-fade' ? Math.max(count, defaultFade) : defaultFade);
  if (!Number.isInteger(fade) || !Number.isInteger(maturity) || fade < 0 || maturity < Math.max(1, fade) || maturity > horizonYears) {
    throw new RangeError('Fade start and maturity must satisfy 0 ≤ F ≤ M ≤ horizon, with maturity at least year 1.');
  }
  if (mode === 'full-explicit') {
    if (count !== horizonYears) throw new RangeError('A full explicit path requires a value for every forecast year.');
    return years.slice();
  }
  if (mode === 'custom-then-fade' && (count < 1 || count > fade)) {
    throw new RangeError('The fade start must be at or after the last custom forecast year.');
  }
  if (mode === 'hold-and-fade' && (count > 1 || (fade > 0 && count !== 1))) {
    throw new RangeError('A hold-and-fade path holds one high value through the fade start year.');
  }

  const anchor = fade === 0 ? finite(startAnchor, 'Opening anchor') : years.at(-1);
  const target = finite(spec.targetValue, 'Mature driver value');
  return Array.from({ length: horizonYears }, (_, index) => {
    const year = index + 1;
    if (year <= count) return years[index];
    if (year <= fade) return anchor;
    if (year >= maturity) return target;
    return anchor + (target - anchor) * ((year - fade) / (maturity - fade));
  });
}

function resolveDriver(input, horizon, anchor, name, isValid) {
  const path = Array.isArray(input) ? resolveDriverPath({ mode: 'full-explicit', explicitYears: input }, horizon)
    : typeof input === 'number' ? Array(horizon).fill(input) : resolveDriverPath(input, horizon, anchor);
  if (!path.every(value => Number.isFinite(value) && isValid(value))) {
    throw new RangeError(`${name} forecast path contains an invalid value.`);
  }
  return path;
}

function prepareTerminal(config, schedule, marginalTaxRate) {
  const growth = finite(config.growth ?? 0, 'Terminal growth');
  if (growth <= -1) throw new RangeError('Terminal growth must be greater than −100%.');
  const riskFreeRate = finite(schedule.riskFreeRate, 'Risk-free rate');
  const wacc = finite(schedule.waccTerminal, 'Terminal WACC');
  if (growth > riskFreeRate) {
    throw new TerminalValidationError('G-01', 'Terminal growth exceeds the risk-free rate.', { growth, riskFreeRate });
  }
  if (wacc <= growth) {
    throw new TerminalValidationError('G-02', 'Terminal WACC must exceed terminal growth.', { growth, wacc });
  }
  const moatMode = config.moatMode ?? 'no-moat';
  if (moatMode !== 'no-moat' && moatMode !== 'durable-moat') throw new RangeError(`Unsupported terminal moat mode: ${moatMode}.`);
  const roic = moatMode === 'no-moat' ? wacc : config.roic ?? (config.roicSpread == null ? undefined : wacc + config.roicSpread);
  const reinvestmentRate = growth > 0 ? growth / roic : 0;
  if ((moatMode === 'durable-moat' && (!Number.isFinite(roic) || roic <= growth)) ||
      (growth > 0 && !(reinvestmentRate > 0 && reinvestmentRate < 1))) {
    throw new TerminalValidationError('G-03', 'Terminal ROIC must exceed growth and support positive reinvestment when growth is positive.',
      { growth, roic, reinvestmentRate });
  }
  const taxRate = finite(config.taxRate ?? marginalTaxRate, 'Terminal tax rate');
  if (taxRate < 0 || taxRate > 1) throw new RangeError('Terminal tax rate must be between 0% and 100%.');
  return { growth, wacc, roic, moatMode, reinvestmentRate, taxRate };
}

export function forecastFCFF({ cleanBase, waccSchedule, operatingConfig = {}, terminalConfig = {}, nol0 }) {
  const horizonYears = operatingConfig.horizonYears ?? waccSchedule.annualWacc?.length ?? DEFAULT_HORIZON;
  validateHorizon(horizonYears);
  const revenue0 = finite(cleanBase.revenue0, 'Base revenue');
  if (revenue0 <= 0) throw new RangeError('Base revenue must be positive.');
  let investedCapital = cleanBase.investedCapital0 == null ? null : finite(cleanBase.investedCapital0, 'Opening invested capital');
  let nol = finite(nol0 ?? 0, 'Opening NOL');
  if (nol < 0) throw new RangeError('Opening NOL must be nonnegative.');
  const lag = operatingConfig.reinvestmentLag ?? operatingConfig.lag ?? 0;
  if (lag !== 0 && lag !== 1) throw new RangeError('Reinvestment lag must be 0 or 1 year.');
  const contraction = operatingConfig.contractionPolicy ?? 'zero-floor';
  if (contraction !== 'zero-floor' && contraction !== 'release-capital') throw new RangeError(`Unsupported contraction policy: ${contraction}.`);
  const direct = operatingConfig.directReinvestment ?? [];
  if (!Array.isArray(direct) || direct.length > horizonYears || !direct.every(value => value == null || Number.isFinite(value))) {
    throw new RangeError('Direct reinvestment entries must be finite or unset within the forecast horizon.');
  }

  const openingMargin = cleanBase.adjustedMargin0 ?? (cleanBase.ebitAdj == null ? undefined : cleanBase.ebitAdj / revenue0);
  const effectiveTax = operatingConfig.effectiveTax ?? cleanBase.effectiveTaxRate0 ?? 0;
  const marginalTax = operatingConfig.marginalTax ?? waccSchedule.marginalTaxRate ?? 0.25;
  const terminalParameters = prepareTerminal(terminalConfig, waccSchedule, marginalTax);
  const marginTarget = terminalConfig.margin ?? operatingConfig.targetMargin ?? operatingConfig.margin?.targetValue;
  const defaultMargin = openingMargin == null ? marginTarget ?? NaN : {
    fadeStartYear: 0, targetValue: marginTarget ?? openingMargin,
  };
  const growth = resolveDriver(operatingConfig.growth ?? {
    highValue: operatingConfig.growth5Y ?? terminalParameters.growth, targetValue: terminalParameters.growth,
  }, horizonYears, terminalParameters.growth, 'Revenue growth', value => value > -1);
  const margin = resolveDriver(operatingConfig.margin ?? defaultMargin,
    horizonYears, openingMargin, 'Operating margin', value => value <= 1);
  const taxRate = resolveDriver(operatingConfig.taxRate ?? { highValue: effectiveTax, targetValue: marginalTax },
    horizonYears, effectiveTax, 'Tax rate', value => value >= 0 && value <= 1);
  const salesCapital = resolveDriver(operatingConfig.salesCapital ?? cleanBase.baseSalesToCapital ?? NaN,
    horizonYears, cleanBase.baseSalesToCapital, 'Sales-to-capital', value => value > 0);
  const wacc = resolveDriver(operatingConfig.wacc ?? waccSchedule.annualWacc ?? waccSchedule.wacc1 ?? terminalParameters.wacc,
    horizonYears, waccSchedule.wacc1, 'WACC', value => value > -1);

  const revenues = [revenue0];
  for (const rate of growth) revenues.push(finite(revenues.at(-1) * (1 + rate), 'Forecast revenue'));
  const terminalRevenue = finite(revenues.at(-1) * (1 + terminalParameters.growth), 'Terminal revenue');
  revenues.push(terminalRevenue);
  let discountFactor = 1;
  let pvExplicit = 0;
  const rows = growth.map((rate, index) => {
    const year = index + 1;
    const revenue = revenues[year];
    const ebit = revenue * margin[index];
    const nolOpening = nol;
    const taxableIncome = Math.max(0, ebit - nolOpening);
    nol = Math.max(0, nolOpening - ebit);
    const taxes = taxableIncome * taxRate[index];
    const nopat = ebit - taxes;
    const deltaRevenue = revenues[year + lag] - revenues[index + lag];
    const ratio = salesCapital[index];
    const modelReinvestment = deltaRevenue / ratio;
    const reinvestment = direct[index] ?? (contraction === 'zero-floor' ? Math.max(0, modelReinvestment) : modelReinvestment);
    const impliedSalesCapital = direct[index] != null && reinvestment !== 0 ? deltaRevenue / reinvestment : null;
    const investedCapitalOpening = investedCapital;
    if (investedCapital !== null) investedCapital += reinvestment;
    const fcff = nopat - reinvestment;
    discountFactor /= 1 + wacc[index];
    const pv = fcff * discountFactor;
    pvExplicit += pv;
    const impliedROIC = investedCapital > 0 ? nopat / investedCapital : null;
    const impliedROICBeginning = investedCapitalOpening > 0 ? nopat / investedCapitalOpening : null;
    if (![ebit, nol, nopat, reinvestment, discountFactor, pv, pvExplicit,
      investedCapital ?? 0, impliedROIC ?? 0, impliedROICBeginning ?? 0, impliedSalesCapital ?? 0].every(Number.isFinite)) {
      throw new RangeError(`Forecast year ${year} exceeded the model's numeric limits.`);
    }
    return {
      year, revenue, growth: rate, margin: margin[index], ebit, nolOpening, nolEnding: nol, taxableIncome,
      taxRate: taxRate[index], taxes, nopat, deltaRevenue, reinvestment, fcff, investedCapitalOpening, investedCapital,
      impliedROIC, impliedROICBeginning, salesCapital: ratio, impliedSalesCapital, wacc: wacc[index], discountFactor, pv,
    };
  });

  const terminalMargin = finite(marginTarget ?? margin.at(-1), 'Terminal operating margin');
  if (terminalMargin > 1) throw new RangeError('Terminal operating margin must not exceed 100%.');
  const ebit = terminalRevenue * terminalMargin;
  const nopat = ebit * (1 - terminalParameters.taxRate);
  const reinvestment = nopat * terminalParameters.reinvestmentRate;
  const fcff = nopat * (1 - terminalParameters.reinvestmentRate);
  const value = fcff / (terminalParameters.wacc - terminalParameters.growth);
  const pvTerminal = value * discountFactor;
  const goingConcernEV = pvExplicit + pvTerminal;
  const tvShare = goingConcernEV === 0 ? null : pvTerminal / goingConcernEV;
  if (![ebit, nopat, reinvestment, fcff, value, pvTerminal, goingConcernEV, tvShare ?? 0].every(Number.isFinite)) {
    throw new RangeError('Terminal value exceeded the model’s numeric limits.');
  }
  const terminal = { ...terminalParameters, year: horizonYears + 1, revenue: terminalRevenue, margin: terminalMargin,
    ebit, nopat, reinvestment, fcff, value, discountFactor, pv: pvTerminal };
  return { horizonYears, rows, terminal, pvExplicit, pvTerminal, goingConcernEV, tvShare };
}
