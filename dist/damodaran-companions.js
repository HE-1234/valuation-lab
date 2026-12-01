import { valueDamodaranCompany } from './damodaran-engine.js';

const bounds = {
  growth5Y: [-0.50, 2],
  targetMargin: [-0.50, 0.90],
  salesCapital: [0.10, 25],
};
const minAnnualGrowth = -1 + Number.EPSILON;

const perShare = result => result.equityBridge.perOrdinaryShare;
const referencePriceOf = result => result.referenceQuote?.price ?? null;

function caseDrivers(result) {
  return {
    growth5Y: result.forecast.rows[0].growth,
    targetMargin: result.forecast.terminal.margin,
    salesCapital: result.forecast.rows[0].salesCapital,
    wacc: result.waccSchedule.waccTerminal,
  };
}

function mapDriver(path, update) {
  if (typeof path === 'number') return update(path);
  if (Array.isArray(path)) return path.map(update);
  return {
    ...path,
    ...(Number.isFinite(path.highValue) && { highValue: update(path.highValue) }),
    ...(Number.isFinite(path.targetValue) && { targetValue: update(path.targetValue) }),
    ...(path.explicitYears && { explicitYears: path.explicitYears.map(update) }),
  };
}

function shiftGrowthPath(path, delta, rows, terminalGrowth, baseTerminalGrowth, strict) {
  const bounded = rate => strict ? rate : Math.max(minAnnualGrowth, rate);
  if (path && typeof path === 'object' && !Array.isArray(path) && path.mode !== 'full-explicit' && path.fadeStartYear !== 0) {
    const shift = rate => bounded(rate + delta);
    return {
      ...path,
      ...(Number.isFinite(path.highValue) && { highValue: shift(path.highValue) }),
      ...(path.explicitYears && { explicitYears: path.explicitYears.map(shift) }),
      ...(path.targetValue === baseTerminalGrowth && { targetValue: terminalGrowth }),
    };
  }
  const maturity = path?.maturityYear ?? rows.length;
  const fadeStart = Math.max(1, path?.fadeStartYear ?? Math.min(5, maturity));
  return rows.map(({ year, growth }) => {
    const weight = year <= fadeStart ? 1 : Math.max(0, (maturity - year) / (maturity - fadeStart));
    return bounded(growth + delta * weight);
  });
}

function shiftMarginPath(path, delta, strict) {
  const shift = margin => strict ? margin + delta : Math.min(1, margin + delta);
  if (path && typeof path === 'object' && !Array.isArray(path) && path.mode !== 'full-explicit' && Number.isFinite(path.targetValue)) {
    return { ...path, targetValue: shift(path.targetValue) };
  }
  return mapDriver(path, shift);
}

function scenarioConfig(config, scenario, baseline) {
  const operating = { ...(config.operating ?? config.operatingConfig) };
  const terminal = { ...(config.terminal ?? config.terminalConfig), ...scenario.terminal };
  const wacc = { ...(config.wacc ?? config.waccConfig) };
  const drivers = caseDrivers(baseline);
  const rows = baseline.forecast.rows;
  const baseTerminalGrowth = baseline.forecast.terminal.growth;
  const terminalGrowth = terminal.growth ?? baseTerminalGrowth;

  if (scenario.annualPaths?.growth == null) {
    const delta = (scenario.growth5Y ?? drivers.growth5Y) - drivers.growth5Y;
    if (delta !== 0) {
      operating.growth = shiftGrowthPath(operating.growth, delta, rows, terminalGrowth, baseTerminalGrowth, scenario.strictPaths);
    } else if (operating.growth?.targetValue === baseTerminalGrowth && terminalGrowth !== baseTerminalGrowth) {
      operating.growth = { ...operating.growth, targetValue: terminalGrowth };
    }
  }
  if (Number.isFinite(scenario.targetMargin) && scenario.targetMargin !== drivers.targetMargin) {
    if (operating.margin != null && scenario.annualPaths?.margin == null) {
      operating.margin = shiftMarginPath(operating.margin, scenario.targetMargin - drivers.targetMargin, scenario.strictPaths);
    }
    terminal.margin = scenario.targetMargin;
  }
  if (Number.isFinite(scenario.salesCapital) && scenario.salesCapital !== drivers.salesCapital && scenario.annualPaths?.salesCapital == null) {
    const scale = scenario.salesCapital / drivers.salesCapital;
    operating.salesCapital = mapDriver(operating.salesCapital ?? drivers.salesCapital, ratio => ratio * scale);
  }
  if (scenario.waccShift != null && scenario.waccShift !== 0) {
    wacc.waccShift = (wacc.waccShift ?? 0) + scenario.waccShift;
    if (operating.wacc != null && scenario.annualPaths?.wacc == null) {
      operating.wacc = mapDriver(operating.wacc, rate => rate + scenario.waccShift);
    }
  }
  for (const [key, path] of Object.entries(scenario.annualPaths ?? {})) {
    if (path != null) operating[key] = path;
  }
  return { ...config, operating, terminal, wacc };
}

export function repriceDamodaranScenario({ snapshot, config = {}, options, baseValuation }, scenario = {}) {
  const baseline = baseValuation ?? valueDamodaranCompany(snapshot, config, options);
  return valueDamodaranCompany(snapshot, scenarioConfig(config, scenario, baseline), options);
}

function markPrice(valuation) {
  const price = perShare(valuation);
  return Number.isFinite(price) ? price : null;
}

export function solveReverseDCF({ snapshot, config = {}, options, solveFor = 'growth5Y', targetPrice, baseValuation }) {
  if (!Object.hasOwn(bounds, solveFor)) throw new RangeError(`Unsupported Reverse DCF driver: ${solveFor}.`);
  let baseline;
  try {
    baseline = baseValuation ?? valueDamodaranCompany(snapshot, config, options);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { status: 'invalid', solveFor, message: error.message };
  }
  targetPrice ??= referencePriceOf(baseline);
  if (!(Number.isFinite(targetPrice) && targetPrice > 0)) {
    return { status: 'missing-quote', solveFor, message: 'Enter a positive reference price for Reverse DCF.' };
  }
  const basePrice = markPrice(baseline);
  if (basePrice === null) return { status: 'invalid', solveFor, message: 'Per-share valuation is unavailable.' };

  const baseCaseValue = caseDrivers(baseline)[solveFor];
  const solved = (impliedValue, valuation) => ({
    status: 'solved', solveFor, targetPrice, impliedValue, baseCaseValue, basePrice,
    delta: impliedValue - baseCaseValue, impliedPrice: markPrice(valuation),
    impliedYearNRevenue: valuation.forecast.rows.at(-1).revenue, impliedGuardrails: valuation.guardrails,
  });
  const tolerance = 1e-6;
  if (Math.abs(basePrice - targetPrice) <= tolerance) return solved(baseCaseValue, baseline);

  // Reverse DCF isolates the selected driver even if EBIT would change a near-term debt tax shield.
  const fixedWacc = baseline.forecast.rows.map(row => row.wacc);
  const fixedConfig = {
    ...config,
    wacc: { ...(config.wacc ?? config.waccConfig), dynamicTaxShield: false },
    operating: { ...(config.operating ?? config.operatingConfig), wacc: fixedWacc },
  };
  const at = value => {
    try {
      const valuation = repriceDamodaranScenario({ snapshot, config: fixedConfig, options, baseValuation: baseline }, { [solveFor]: value });
      return { valuation, price: markPrice(valuation) };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return { valuation: null, price: null };
    }
  };

  let [low, high] = bounds[solveFor];
  const lowResult = at(low);
  const highResult = at(high);
  const unbracketed = {
    status: 'unbracketed', solveFor, targetPrice, basePrice, baseCaseValue,
    message: 'The reference price is outside the values bracketed by this driver.',
    boundaryLowValue: lowResult.price, boundaryHighValue: highResult.price,
  };
  if (lowResult.price === null || highResult.price === null) return unbracketed;
  let lowResidual = lowResult.price - targetPrice;
  const highResidual = highResult.price - targetPrice;
  if (Math.abs(lowResidual) <= tolerance) return solved(low, lowResult.valuation);
  if (Math.abs(highResidual) <= tolerance) return solved(high, highResult.valuation);
  if (Math.sign(lowResidual) === Math.sign(highResidual)) return unbracketed;

  for (let iteration = 0; iteration < 80; iteration += 1) {
    const midpoint = (low + high) / 2;
    const { valuation, price } = at(midpoint);
    if (price === null) return unbracketed;
    const residual = price - targetPrice;
    if (Math.abs(residual) <= tolerance || high - low <= 1e-12) return solved(midpoint, valuation);
    if (Math.sign(residual) === Math.sign(lowResidual)) {
      low = midpoint;
      lowResidual = residual;
    } else {
      high = midpoint;
    }
  }
  return unbracketed;
}

export function computeSensitivityHeatmap({ snapshot, config = {}, options, mode = 'margin-vs-wacc', baseValuation }) {
  if (!['margin-vs-wacc', 'stc-vs-growth'].includes(mode)) throw new RangeError(`Unsupported sensitivity view: ${mode}.`);
  const baseline = baseValuation ?? valueDamodaranCompany(snapshot, config, options);
  const drivers = caseDrivers(baseline);
  const referencePrice = referencePriceOf(baseline);
  const marginView = mode === 'margin-vs-wacc';
  const offsets = marginView ? [-0.01, -0.005, 0, 0.005, 0.01] : [-0.04, -0.02, 0, 0.02, 0.04];
  const rows = marginView
    ? [-0.02, -0.01, 0, 0.01, 0.02].map(delta => drivers.targetMargin + delta)
    : [0.75, 0.875, 1, 1.125, 1.25].map((scale, i) => i === 2 ? drivers.salesCapital : Math.max(0.050001, drivers.salesCapital * scale));
  const columns = offsets.map(delta => (marginView ? drivers.wacc : drivers.growth5Y) + delta);
  const context = { snapshot, config, options, baseValuation: baseline };
  const cells = rows.map((rowValue, r) => columns.map((colValue, c) => {
    const isCenter = r === 2 && c === 2;
    let price = null;
    let rawPerShare = null;
    let error = null;
    try {
      const result = isCenter ? baseline : repriceDamodaranScenario(context,
        marginView ? { targetMargin: rowValue, waccShift: offsets[c] } : { salesCapital: rowValue, growth5Y: colValue });
      price = markPrice(result);
      rawPerShare = Number.isFinite(result.equityBridge.rawPerShare) ? result.equityBridge.rawPerShare : null;
      if (price === null) error = 'valuation-unavailable';
    } catch (cause) {
      if (!(cause instanceof RangeError)) throw cause;
      error = cause.code ?? cause.message;
    }
    return { rowValue, colValue, perShare: price, rawPerShare, valid: price !== null, error,
      vsPricePct: price !== null && referencePrice > 0 ? (price / referencePrice) - 1 : null, isCenter };
  }));
  return { mode, rows, columns, cells, referencePrice };
}
