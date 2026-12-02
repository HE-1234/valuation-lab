import { computeSensitivityHeatmap, solveReverseDCF } from './damodaran-companions.js';
import { escapeLocalizedText as esc, localizedText, localizeMarkedNodes, registerCatalog, t } from './i18n.js';
import { displayNumber, precisionInputAttributes, readPrecisionInput } from './number-display.js';
import en from './locales/damodaran.en.js';
import zh from './locales/damodaran.zh-Hans.js';

registerCatalog('damodaran', { en, 'zh-Hans': zh });

const key = name => `damodaran.${name}`;
const label = (name, params) => localizedText(key(name), params);
const number = value => displayNumber(value);
const percent = value => Number.isFinite(value) ? `${number(value * 100)}%` : number(value);
// Large amounts (currency millions) read best without decimals.
const asValue = (value, isPct) => isPct ? percent(value) : finite(value) && Math.abs(value) >= 1000 ? displayNumber(value, 0) : number(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fields = names => `<div class="dm-fields">${names.filter(Boolean).join('')}</div>`;
const fact = (name, value, isPct = false, sign = '', mark = '') => [name, asValue(value, isPct), sign, mark];
// A ledger is a quiet two-column list; a bridge row can carry a +, − or = sign.
const ledger = (rows, classes = '') => `<dl class="dm-ledger${classes ? ` ${classes}` : ''}">${rows.map(([name, value, sign = '', mark = '']) =>
  `<div${mark ? ` data-mark="${mark}"` : ''}><dt>${sign ? `<span class="dm-sign" aria-hidden="true">${sign}</span>` : ''}${label(name)}</dt><dd>${value?.html ?? esc(value ?? '—')}</dd></div>`).join('')}</dl>`;
const group = (name, contents) => `<section class="dm-group"><h4 class="dm-group-title">${label(name)}</h4>${contents}</section>`;
const lede = name => `<p class="dm-lede">${label(name)}</p>`;
const micro = (name, params) => `<p class="dm-note">${label(name, params)}</p>`;
// Every Damodaran adjustment is a folded card: a title, a one-line summary of
// what it currently does, and the full worksheet one click away.
const card = (name, body, { hint = '', open = false, props = '', classes = '' } = {}) =>
  `<details class="dm-card${classes ? ` ${classes}` : ''}" data-dm-card="${name}"${open ? ' open' : ''}${props ? ` ${props}` : ''}><summary><span class="dm-card-head"><span class="dm-card-title">${label(name)}</span>${hint ? `<span class="dm-card-hint">${hint}</span>` : ''}</span></summary><div class="dm-card-body">${body}</div></details>`;
const hint = parts => parts.filter(Boolean).map(part => `<span>${part}</span>`).join('');
const optionName = (entries, value) => {
  const found = entries.find(([id]) => String(id) === String(value ?? ''));
  return found ? (found[1] in en ? label(found[1]) : esc(found[1])) : '';
};

function field(name, path, value, { scale = 1, min, max, step = 'any', wide = false } = {}) {
  return `<label class="dm-field${wide ? ' dm-field--wide' : ''}"><span class="dm-field-label">${label(name)}</span><input type="number" inputmode="decimal" data-dm-field="${path}" data-dm-scale="${scale}" step="${step}"${min == null ? '' : ` min="${min}"`}${max == null ? '' : ` max="${max}"`} ${precisionInputAttributes(value, scale)}></label>`;
}

function check(name, path, active) {
  return `<label class="dm-switch"><input type="checkbox" role="switch" data-dm-field="${path}"${active ? ' checked' : ''}><span>${label(name)}</span></label>`;
}

function choices(entries, value) {
  return entries.map(([id, name]) => `<option value="${esc(id)}"${String(value ?? '') === String(id) ? ' selected' : ''}${name in en ? ` data-i18n="${key(name)}"` : ''}>${esc(name in en ? t(key(name)) : name)}</option>`).join('');
}

function selector(name, path, entries, value, { wide = false } = {}) {
  return `<label class="dm-field dm-field--select${wide ? ' dm-field--wide' : ''}"><span class="dm-field-label">${label(name)}</span><select data-dm-field="${path}">${choices(entries, value)}</select></label>`;
}

function weightList(name, path, entries, kind, example) {
  // Three decimals keep any re-saved list within the engine's 0.01-point total tolerance.
  const text = (entries ?? []).map(entry => `${entry[kind]} = ${Number((entry.weight * 100).toFixed(3))}`).join('\n');
  return `<label class="dm-field dm-field--wide dm-field--area"><span class="dm-field-label">${label(name)}</span><textarea data-dm-field="${path}" data-dm-weight="${kind}" rows="3">${esc(text)}</textarea><small>${label('weightHelp', { example })}</small></label>`;
}

const rate = { scale: 100, min: 0, max: 100 };
const signedRate = { scale: 100, min: -99, max: 100 };
const LAG = [[0, 'sameYear'], [1, 'capacityFirst']];
const CONTRACTION = [['zero-floor', 'zeroFloor'], ['release-capital', 'releaseCapital']];
const MOAT = [['no-moat', 'noMoat'], ['durable-moat', 'durableMoat']];

export function damodaranEditorHTML(step, context, value, part) {
  if (!context) return '';
  const { snapshot, config = {}, options = {} } = context;
  const { cleanBase: base, waccSchedule: wacc, equityBridge: equity } = value ?? {};
  const company = options.company;
  const metadata = { ...company?.damodaranMeta, ...snapshot.damodaranMeta, ...config.damodaranMeta };
  const currency = snapshot.currency ?? company?.currency ?? 'USD';
  const horizon = config.horizonYears ?? config.operating?.horizonYears ?? value?.horizonYears ?? 10;
  const numberOfYears = { min: 0, max: horizon, step: 1 };
  const units = micro('amountUnit', { currency });
  if (step === 'quote') {
    const quote = value?.referenceQuote ?? config.referenceQuote ?? options.referenceQuote ?? company?.referenceQuote ?? snapshot.referenceQuote;
    const origin = quote?.sourceUrl?.startsWith('https://') ? ` <a href="${esc(quote.sourceUrl)}" target="_blank" rel="noopener noreferrer">${label('quoteDate', { date: quote.date })}</a>` : '';
    return `<div class="dm-quote">${field('quoteEdit', 'referencePrice', config.referencePrice ?? quote?.price, { min: 0 })}${origin}${!quote ? `<span class="micro">${label('quoteMissing')}</span>` : ''}</div>`;
  }
  if (step === 1) {
    const cleanup = config.cleanup ?? {};
    const research = base?.research;
    const leasesOn = cleanup.capitalizeLeases ?? base?.leases?.enabled ?? (snapshot.operatingLeaseLiabilities > 0 || Boolean(snapshot.leaseSchedule));
    const rdOn = cleanup.capitalizeRnD ?? research?.enabled ?? Boolean(metadata.suggestedRdLifeYears);
    const life = cleanup.amortizableLife ?? research?.amortizableLife ?? metadata.suggestedRdLifeYears ?? 5;
    const normalization = base && [base.ebitAdj, base.ebitReported].every(finite)
      ? base.ebitAdj - base.ebitReported - (base.leaseEbitDelta ?? 0) - (base.rdEbitDelta ?? 0) : 0;
    const bridge = base ? ledger([
      fact('ebitReported', base.ebitReported, false, '', 'start'),
      ...(leasesOn && finite(base.leaseEbitDelta) ? [fact('leaseEbit', base.leaseEbitDelta, false, '+')] : []),
      ...(rdOn && finite(base.rdEbitDelta) ? [fact('rdEbit', base.rdEbitDelta, false, '+')] : []),
      ...(Math.abs(normalization) > 1e-9 ? [fact('normalization', normalization, false, '+')] : []),
      fact('ebit0', base.ebitAdj, false, '=', 'total'),
    ], 'dm-ledger--bridge') : '';
    const facts = base ? ledger([
      fact('revenue0', base.revenue0), fact('ic0', base.investedCapital0), fact('roic0', base.baseROIC, true),
      ...(leasesOn ? [fact('pvol', base.pvol)] : []),
      ...(rdOn ? [fact('researchAsset', base.researchAsset), fact('rdAmortization', base.rdAmortization0)] : []),
      fact('sbc', base.sbcKeptInEbit),
      ...(rdOn && research?.rdHistory?.length ? [['rdHistory', research.rdHistory.map(number).join(' · '), '', 'wide']] : []),
    ]) : '';
    const runMissing = research?.enabled && research.missingYearsCount > 0 ? micro('rdMissing', { count: research.missingYearsCount }) : '';
    const summary = hint([
      leasesOn || rdOn ? [leasesOn && label('hintLeases'), rdOn && label('hintRd', { years: life })].filter(Boolean).join(' + ') : label('hintNoCapitalization'),
      base && finite(base.ebitAdj) ? label('hintEbit', { value: number(base.ebitAdj) }) : '',
    ]);
    return card('accounting', `${lede('accountingLede')}${group('groupCapitalize', `<div class="dm-switches">${
      check('leases', 'cleanup.capitalizeLeases', leasesOn)}${check('rd', 'cleanup.capitalizeRnD', rdOn)}</div>${fields([
      field('rdLife', 'cleanup.amortizableLife', life, { min: 2, max: 10, step: 1 }),
    ])}`)}${base ? group('groupBase', `${bridge}${facts}${runMissing}`) : ''}${group('groupOverrides', `${fields([
      field('nol0', 'nol0', config.nol0 ?? snapshot.nolCarryforward ?? 0, { min: 0 }),
      field('tam', 'tam', config.tam ?? metadata.tam, { min: 0 }),
      field('cashOverride', 'cleanup.cashTotal', cleanup.cashTotal, { min: 0 }),
      field('debtOverride', 'cleanup.bookDebtExLeases', cleanup.bookDebtExLeases, { min: 0 }),
    ])}${units}`)}`, { hint: summary });
  }
  if (step === 3) {
    const operating = config.operating ?? {};
    const effective = operating.effectiveTax ?? base?.effectiveTaxRate0;
    const marginal = operating.marginalTax ?? wacc?.marginalTaxRate;
    const annualNol = value?.forecast?.rows.filter(row => row.nolOpening > 0 && row.ebit > 0).at(-1)?.year;
    return card('operatingTax', `${lede('taxLede')}${fields([
      field('effectiveTax', 'operating.effectiveTax', effective, rate),
      field('marginalTax', 'operating.marginalTax', marginal, rate),
    ])}${annualNol ? micro('nolThrough', { year: annualNol }) : ''}`, {
      hint: hint([finite(effective) && finite(marginal) ? label('hintTax', { effective: percent(effective), marginal: percent(marginal) }) : '', annualNol ? label('hintNol', { year: annualNol }) : '']),
    });
  }
  if (step === 4) {
    const operating = config.operating ?? {};
    const methods = [['direct', 'directInvestment'], ['sales-capital', 'salesCapital']];
    const customInvestment = config.mode === 'full-explicit' ? selector('reinvestmentMethod', 'operating.reinvestmentMethod', methods, operating.reinvestmentMethod ?? 'direct', { wide: true }) : '';
    const lag = operating.reinvestmentLag ?? 0;
    const contraction = operating.contractionPolicy ?? 'zero-floor';
    return card('reinvestment', `${lede('reinvestmentLede')}${fields([
      customInvestment,
      selector('lag', 'operating.reinvestmentLag', LAG, lag),
      selector('contraction', 'operating.contractionPolicy', CONTRACTION, contraction),
    ])}`, { hint: hint([optionName(LAG, lag), optionName(CONTRACTION, contraction)]) });
  }
  if (step === 5) {
    const inputs = config.wacc ?? {};
    const terminal = config.terminal ?? {};
    const rates = options.referenceTables?.macro?.currencyRiskFree?.[currency];
    const regions = inputs.revenueByRegion ?? metadata.revenueByRegion;
    const segments = inputs.segments ?? metadata.segmentWeights;
    const sectorChoices = Object.keys(options.referenceTables?.industries ?? {}).sort().map(sector => [sector, sector]);
    const selectedSector = inputs.sector ?? (segments?.length === 1 ? segments[0].sector : '');
    const riskMode = wacc?.mode ?? inputs.mode ?? 'bottom-up';
    const scalar = riskMode === 'scalar-override';
    const annualWacc = config.mode === 'full-explicit' ? selector('annualWaccMethod', 'operating.annualWaccMode',
      [['explicit', 'explicitWacc'], ['fade', 'fadeWacc']], config.operating?.annualWaccMode ?? 'explicit') : '';
    const stats = wacc ? ledger([
      fact('marketYield', rates?.yield10Y, true), fact('sovereignSpread', rates?.sovereignDefaultSpread, true),
      fact('erpFirm', wacc.erpFirm, true), fact('pureBeta', wacc.betaPureFirm), fact('leveredBeta', wacc.betaLevered),
      ['rating', wacc.syntheticRating], ['ratingTier', wacc.marketCapTier === 'large' ? { html: label('tierLarge') } : wacc.marketCapTier === 'small' ? { html: label('tierSmall') } : null],
      fact('taxShield', wacc.effectiveTaxShield, true), fact('marketDebt', wacc.marketValueDebtTotal), fact('marketEquity', wacc.marketValueEquity),
      fact('discountInitial', wacc.wacc1, true, '', 'total'), fact('discountTerminal', wacc.waccTerminal, true, '', 'total'),
    ]) : '';
    const growth = terminal.growth ?? value?.forecast?.terminal?.growth;
    const moat = terminal.moatMode ?? 'no-moat';
    const waccHint = hint([
      wacc && finite(wacc.wacc1) ? label('hintWacc', { initial: percent(wacc.wacc1), terminal: percent(wacc.waccTerminal) }) : '',
      scalar ? label('scalar') : wacc?.syntheticRating ? label('hintRating', { rating: wacc.syntheticRating }) : '',
    ]);
    const riskCard = () => card('risk', `${lede('riskLede')}${group('groupMethod', fields([
      selector('riskMode', 'wacc.mode', [['bottom-up', 'bottomUp'], ['scalar-override', 'scalar']], riskMode),
      annualWacc,
      ...(scalar ? [field('discountInitial', 'wacc.wacc1', inputs.wacc1 ?? wacc?.wacc1, rate), field('discountTerminal', 'wacc.waccTerminal', inputs.waccTerminal ?? wacc?.waccTerminal, rate)] : []),
    ]))}${group('groupEquity', `${fields([
      field('riskFree', 'wacc.riskFreeRate', inputs.riskFreeRate ?? wacc?.riskFreeRate, { ...rate, max: 50 }),
      field('erpMature', 'wacc.erpMature', inputs.erpMature ?? wacc?.erpMature, rate),
      selector('sector', 'wacc.sector', [['', 'sectorDefault'], ...sectorChoices], selectedSector, { wide: true }),
      weightList('segmentWeights', 'wacc.segments', segments, 'sector', 'Semiconductor = 100'),
      weightList('regionWeights', 'wacc.revenueByRegion', regions, 'region', 'Taiwan = 100'),
    ])}<div class="dm-switches">${check('normalizeWeights', 'wacc.normalizeRegionWeights', inputs.normalizeRegionWeights)}</div>${micro('referenceBasis', { currency })}`)}${group('groupDebt', `${fields([
      field('interest', 'wacc.interestExpense', inputs.interestExpense ?? wacc?.interestExpense ?? snapshot.interestExpense, { min: 0 }),
      field('marketDebtOverride', 'wacc.marketDebtOverride', inputs.marketDebtOverride, { min: 0 }),
      field('maturityYears', 'wacc.weightedDebtMaturityYears', inputs.weightedDebtMaturityYears ?? wacc?.weightedDebtMaturityYears ?? 4, { min: 0 }),
    ])}<div class="dm-switches">${check('countryDebtSpread', 'wacc.includeCountryDebtSpread', inputs.includeCountryDebtSpread)}</div>${units}`)}${group('groupFade', fields([
      field('fadeStart', 'wacc.fadeStartYear', inputs.fadeStartYear ?? wacc?.fadeStartYear ?? Math.min(5, horizon), numberOfYears),
      field('maturity', 'wacc.maturityYear', inputs.maturityYear ?? wacc?.maturityYear ?? horizon, { ...numberOfYears, min: 1 }),
      field('betaMature', 'wacc.matureBeta', inputs.matureBeta ?? wacc?.matureBeta ?? 1, { min: 0 }),
      field('debtWeightMature', 'wacc.matureDebtWeight', inputs.matureDebtWeight ?? wacc?.matureDebtWeight, rate),
    ]))}${stats ? group('groupResult', stats + units) : ''}`, { hint: waccHint });
    const terminalCard = () => card('terminal', `${lede('terminalLede')}${fields([
      field('terminalGrowth', 'terminal.growth', growth, signedRate),
      selector('moat', 'terminal.moatMode', MOAT, moat),
      field('terminalROIC', 'terminal.roic', terminal.roic ?? value?.forecast?.terminal?.roic, { ...rate, max: null }),
      field('terminalTax', 'terminal.taxRate', terminal.taxRate ?? value?.forecast?.terminal?.taxRate, rate),
    ])}`, { hint: hint([finite(growth) ? label('hintGrowth', { growth: percent(growth) }) : '', optionName(MOAT, moat)]) });
    if (part === 'risk') return riskCard();
    if (part === 'terminal') return terminalCard();
    return `${riskCard()}${terminalCard()}`;
  }
  if (step === 6) {
    const inputs = config.bridge ?? {};
    const optionsInput = inputs.options ?? {};
    const filing = snapshot.options ?? {};
    const splitRatio = value?.auditTrail?.shareBasis?.adjustment?.ratio ?? 1;
    const splitCount = amount => Number.isFinite(amount) ? amount * splitRatio : amount;
    const splitStrike = amount => Number.isFinite(amount) ? amount / splitRatio : amount;
    const pFail = inputs.pFail ?? 0;
    // The equity bridge reads top to bottom: operating value, plus what the
    // company owns, minus every other claim, equals common equity.
    const optional = (name, amount, sign) => finite(amount) && Math.abs(amount) > 1e-9 ? [fact(name, amount, false, sign)] : [];
    const bridge = equity ? ledger([
      fact('opValue', equity.valueOpAssets, false, '', 'start'),
      fact('cash', equity.cashTotal, false, '+'),
      ...optional('crossHoldings', equity.crossHoldings, '+'),
      ...optional('otherAssets', equity.otherNonOpAssets, '+'),
      fact('marketDebt', equity.marketDebt, false, '−'),
      ...optional('minority', equity.minorityInterests, '−'),
      ...optional('preferred', equity.preferredValue, '−'),
      ...optional('convertibles', equity.convertibleValue, '−'),
      ...optional('otherClaims', equity.otherClaims, '−'),
      fact('optionValue', equity.optionValue, false, '−'),
      fact('totalEquity', equity.totalEquity, false, '=', 'total'),
      fact('shares', equity.shares, false, '÷'),
    ], 'dm-ledger--bridge') : '';
    const ratingSuggestion = Number.isFinite(wacc?.defaultFailProb)
      ? `<button class="dm-chip" type="button" data-dm-action="suggest-rating" data-dm-value="${wacc.defaultFailProb}">${label('suggestRating')} · ${esc(percent(wacc.defaultFailProb))}</button>` : '';
    const optionCount = optionsInput.count ?? splitCount(filing.count);
    return `${card('distress', `${lede('distressLede')}${group('groupFailure', `${fields([
      field('failure', 'bridge.pFail', pFail, rate),
      selector('proceeds', 'bridge.proceedsFailMode', [['percent-of-ic0', 'recoveryIC'], ['percent-of-ev', 'recoveryEV'], ['fixed-amount', 'recoveryFixed']], inputs.proceedsFailMode ?? 'percent-of-ic0'),
      field('recoveryFraction', 'bridge.recoveryFraction', inputs.recoveryFraction ?? 0.5, rate),
      field('recoveryAmount', 'bridge.proceedsFail', inputs.proceedsFail, { min: 0 }),
      field('assetVolatility', 'bridge.assetVolatility', inputs.assetVolatility ?? 0.4, { ...rate, max: null }),
    ])}${ratingSuggestion ? `<div class="dm-actions">${ratingSuggestion}</div>` : ''}${equity && finite(equity.proceedsFail) && pFail > 0 ? ledger([fact('recoveryValue', equity.proceedsFail)]) : ''}`)}${group('groupHoldings', `<div class="dm-switches">${
      check('scaleHoldings', 'bridge.scaleCrossHoldingsBySectorPB', inputs.scaleCrossHoldingsBySectorPB)}${
      check('scaleMinority', 'bridge.scaleMinorityInterestsBySectorPB', inputs.scaleMinorityInterestsBySectorPB)}</div>`)}${bridge ? group('groupBridge', `${bridge}${units}`) : ''}`, {
      hint: hint([label('hintFailure', { pct: percent(pFail) }), equity && finite(equity.totalEquity) ? label('hintEquity', { value: number(equity.totalEquity) }) : label('hintIncomplete')]),
    })}${card('options', `${lede('optionsLede')}${fields([
      field('optionCount', 'bridge.options.count', optionCount, { min: 0 }),
      field('strike', 'bridge.options.weightedExercisePrice', optionsInput.weightedExercisePrice ?? splitStrike(filing.weightedExercisePrice), { min: 0 }),
      field('optionLife', 'bridge.options.weightedRemainingYears', optionsInput.weightedRemainingYears ?? filing.weightedRemainingYears, { min: 0 }),
      field('optionVolatility', 'bridge.optionVolatility', inputs.optionVolatility ?? 0.35, { ...rate, max: null }),
      selector('optionAnchor', 'bridge.optionAnchor', [['market-price', 'marketPrice'], ['intrinsic-fixed-point', 'intrinsicPrice']], inputs.optionAnchor ?? equity?.anchorMode ?? 'intrinsic-fixed-point', { wide: true }),
      field('primaryShares', 'bridge.primaryShares', inputs.primaryShares ?? equity?.basicShares ?? snapshot.sharesOutstanding, { min: 0 }),
      field('rsus', 'bridge.unvestedRSUs', inputs.unvestedRSUs ?? splitCount(snapshot.unvestedRSUs), { min: 0 }),
    ])}`, { hint: hint([equity && finite(equity.optionValue) ? label('hintOptions', { value: number(equity.optionValue) }) : finite(optionCount) ? '' : label('hintIncomplete')]) })}`;
  }
  return '';
}

// Where each check can be fixed. A "Fix" link opens the step and focuses the
// input; checks without a single input simply explain themselves.
const FIX = {
  'G-01': 'terminal.growth', 'G-02': 'terminal.growth', 'G-03': 'terminal.roic', 'G-05': 'tam', 'G-06': 'operating.marginalTax', 'G-07': 'terminal.growth',
  'missing-revenue-geography': 'wacc.revenueByRegion', 'missing-debt-rate': 'wacc.interestExpense', 'missing-market-debt': 'wacc.marketDebtOverride',
  'missing-cash': 'cleanup.cashTotal', 'missing-primary-shares': 'bridge.primaryShares', 'missing-unvested-rsus': 'bridge.unvestedRSUs',
  'unvalued-employee-options': 'bridge.options.count', 'missing-distress-recovery-capital': 'bridge.proceedsFailMode',
};
const RANK = { error: 0, warning: 1, info: 2 };

export function damodaranGuardrailsHTML(guardrails, value) {
  const all = guardrails?.all ?? [];
  const warnings = new Set([...(value?.waccSchedule?.warnings ?? []), ...(value?.equityBridge?.warnings ?? [])]);
  const call = value?.equityBridge?.equityAsCallOption;
  const missing = [...warnings].filter(name => name in en);
  if (!all.length && !missing.length) return '';
  const fix = id => FIX[id] ? `<button type="button" class="dm-fix" data-dm-action="goto" data-dm-goto="${FIX[id]}">${label('fix')}</button>` : '';
  const items = [...all].sort((a, b) => (RANK[a.severity] ?? 3) - (RANK[b.severity] ?? 3)).map(entry => {
    const action = entry.action?.type === 'clamp-terminal-growth' ? `<button type="button" class="dm-fix" data-dm-action="clamp" data-dm-value="${entry.action.value}">${label('clamp')}</button>`
      : entry.action?.type === 'show-sensitivity-heatmap' ? `<button type="button" class="dm-fix" data-dm-action="heatmap">${label('inspectHeatmap')}</button>` : fix(entry.id);
    const share = entry.id === 'G-05' ? ` ${label('impliedMarketShare', { pct: percent(entry.details.marketShare) })}` : '';
    return `<li class="dm-guardrail-badge" data-severity="${esc(entry.severity)}"><span class="dm-check-id">${esc(entry.id)}</span><span class="dm-check-text">${label(entry.id)}${share}</span>${action}</li>`;
  }).concat(missing.map(name => `<li class="dm-guardrail-badge" data-severity="missing"><span class="dm-check-id" aria-hidden="true">—</span><span class="dm-check-text">${label(name)}</span>${fix(name)}</li>`));
  const errors = all.filter(entry => entry.severity === 'error').length;
  const checks = all.length - errors;
  const worst = errors ? 'error' : all.some(entry => entry.severity === 'warning') ? 'warning' : checks ? 'info' : 'missing';
  const counts = [
    errors ? label('countErrors', { count: errors }) : '',
    checks ? label(checks === 1 ? 'countCheck' : 'countChecks', { count: checks }) : '',
    missing.length ? label(missing.length === 1 ? 'countMissingOne' : 'countMissing', { count: missing.length }) : '',
  ].filter(Boolean).join(' · ');
  return `<div class="dm-guardrails" data-severity="${worst}" data-i18n-aria-label="${key('guardrails')}" role="${guardrails?.hasBlockingErrors ? 'alert' : 'status'}"><details class="dm-checks"${errors ? ' open' : ''}><summary><span class="dm-checks-dot" aria-hidden="true"></span><span class="dm-checks-count">${counts}</span><span class="dm-checks-toggle">${label('review')}</span></summary><ul class="dm-check-list">${items.join('')}</ul>${call ? `<section class="dm-call"><h4 class="dm-group-title">${label('equityOption')}</h4>${ledger([fact('equityOptionValue', call.callPerShare), fact('callProbability', call.probabilityInTheMoney, true)])}</section>` : ''}</details></div>`;
}

export function damodaranCompanionsHTML(view, context, value) {
  if (!context) return '';
  if (view === 'forecast') return card('reverse', `${lede('reverseLede')}<div class="dm-reverse-controls">${selector('reverseDriver', '', [
    ['growth5Y', 'growth5Y'], ['targetMargin', 'targetMargin'], ['salesCapital', 'salesCapital'],
  ], 'growth5Y').replace(' data-dm-field=""', ' data-dm-reverse-driver')}<button class="dm-run" type="button" data-dm-action="reverse">${label('runReverse')}</button></div><div class="dm-reverse-result" data-dm-reverse-result role="status">${!value?.referenceQuote ? micro('noQuote') : ''}</div>`, { open: true, props: 'data-dm-companion="reverse"', classes: 'dm-card--companion' });
  if (view === 'tables') return card('sensitivity', `${lede('sensitivityLede')}<div class="dm-reverse-controls">${selector('sensitivityMode', '', [
    ['margin-vs-wacc', 'marginWacc'], ['stc-vs-growth', 'stcGrowth'],
  ], 'margin-vs-wacc').replace(' data-dm-field=""', ' data-dm-heatmap-mode')}</div><div data-dm-heatmap-result aria-live="polite"></div>`, { open: true, props: 'data-dm-companion="heatmap"', classes: 'dm-card--companion' });
  return '';
}

export function damodaranAnnualLedgerHTML(value) {
  if (!value?.forecast) return '';
  const columns = ['year', 'growth', 'operatingMargin', 'taxRate', 'nol', 'capital', 'roic', 'wacc', 'fcff'];
  return card('forecast', `<div class="table-wrap"><table class="workspace-table dm-forecast-table"><thead><tr>${columns.map(name => `<th scope="col">${label(name)}</th>`).join('')}</tr></thead><tbody>${value.forecast.rows.map(row =>
    `<tr><th scope="row">${row.year}</th>${[percent(row.growth), percent(row.margin), percent(row.taxRate), number(row.nolEnding), number(row.investedCapital), percent(row.impliedROIC), percent(row.wacc), number(row.fcff)].map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`, { classes: 'dm-card--companion' });
}

function parseWeights(input) {
  const result = input.value.trim().split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(/^(.+?)\s*=\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*%?$/i);
    return match && { [input.dataset.dmWeight]: match[1].trim(), weight: Number(match[2]) / 100 };
  });
  return result.every(item => item && Number.isFinite(item.weight)) ? result : undefined;
}

function heatmapHTML(data) {
  const prices = data.cells.flat().filter(cell => cell.valid).map(cell => cell.perShare);
  if (!prices.length) return `<p class="micro">${label('companionUnavailable')}</p>`;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const mode = data.mode === 'margin-vs-wacc';
  return `<p class="dm-heat-legend" aria-hidden="true"><span>${label('heatLow')}</span><i data-level="1"></i><i data-level="2"></i><i data-level="3"></i><i data-level="4"></i><i data-level="5"></i><span>${label('heatHigh')}</span><span class="dm-heat-center">${label('sensitivityCenter')}</span></p><div class="table-wrap"><table class="workspace-table dm-heatmap"><caption class="sr-only">${label(mode ? 'marginWacc' : 'stcGrowth')}</caption>
    <thead><tr><th scope="col">${label(mode ? 'heatCornerMarginWacc' : 'heatCornerStcGrowth')}</th>${data.columns.map(col => `<th scope="col">${esc(percent(col))}</th>`).join('')}</tr></thead>
    <tbody>${data.cells.map((row, index) => `<tr><th scope="row">${esc(asValue(data.rows[index], mode))}</th>${row.map(cell => {
      const level = high === low ? 3 : Math.min(5, 1 + Math.floor((cell.perShare - low) / (high - low) * 5));
      return `<td class="dm-heatmap-cell" data-level="${cell.valid ? level : 1}" data-center="${cell.isCenter}" data-valid="${cell.valid}">${cell.valid ? esc(number(cell.perShare)) : label('invalidCell')}${cell.isCenter ? `<span class="sr-only"> ${label('sensitivityCenter')}</span>` : ''}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// Open whichever tabs, steps and cards hide a field, then focus it. Tabs may
// re-render their panels, so the field is looked up again after each click.
function revealField(root, path) {
  const find = () => root.querySelector(`[data-dm-field="${CSS.escape(path)}"]`);
  let switched = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const input = find();
    const panel = input ? [...root.querySelectorAll('[role="tabpanel"][hidden]')].find(node => node.contains(input)) : null;
    const tab = panel && (root.querySelector(`[role="tab"][aria-controls="${CSS.escape(panel.id)}"]`) ?? root.querySelector(`[role="tab"][aria-controls~="${CSS.escape(panel.id)}"]`));
    if (!tab) break;
    tab.click();
    switched = true;
  }
  // Step changes animate the panel in and re-render the cards, so focus once
  // that settles rather than racing it.
  const finish = () => {
    const input = find();
    if (!input) return;
    for (let node = input.parentElement; node && node !== root; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
    input.scrollIntoView?.({ block: 'center', behavior: matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    input.focus?.({ preventScroll: true });
    const field = input.closest('.dm-field, .dm-switch');
    if (field) {
      field.classList.remove('dm-flash');
      void field.offsetWidth;
      field.classList.add('dm-flash');
      field.addEventListener('animationend', () => field.classList.remove('dm-flash'), { once: true });
    }
  };
  const input = find();
  if (input) for (let node = input.parentElement; node && node !== root; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
  if (switched) setTimeout(finish, 420); else finish();
}

const bindings = new WeakMap();

export function bindDamodaranStudio(root, callbacks) {
  bindings.get(root)?.();
  const { getState, onChange, onRevealHeatmap } = callbacks;
  const computeHeatmap = card => {
    const output = card?.querySelector('[data-dm-heatmap-result]');
    const { context, value } = getState() ?? {};
    if (!output || !context) return;
    try {
      const mode = card.querySelector('[data-dm-heatmap-mode]').value;
      output.innerHTML = heatmapHTML(computeSensitivityHeatmap({ ...context, mode, baseValuation: value }));
    } catch {
      output.innerHTML = `<p class="micro">${label('companionUnavailable')}</p>`;
    }
    localizeMarkedNodes(output);
  };
  const change = event => {
    const input = event.target;
    if (input?.matches?.('[data-dm-heatmap-mode]')) return computeHeatmap(input.closest('details'));
    if (!input?.dataset?.dmField) return;
    let value;
    if (input.dataset.dmWeight) {
      value = parseWeights(input);
      input.setCustomValidity(value === undefined ? t(key('invalidWeightInput')) : '');
      if (value === undefined) return input.reportValidity();
      if (!value.length) value = null;
    } else if (input.type === 'checkbox') value = input.checked;
    else if (input.tagName === 'SELECT') value = input.value === '' ? null : input.dataset.dmField === 'operating.reinvestmentLag' ? Number(input.value) : input.value;
    else {
      if (input.validity?.valid === false) return input.reportValidity();
      value = input.value.trim() ? readPrecisionInput(input, Number(input.dataset.dmScale)) : null;
      if (value !== null && !Number.isFinite(value)) return;
    }
    onChange(input.dataset.dmField, value);
  };
  const click = event => {
    const button = event.target.closest?.('[data-dm-action]');
    if (!button) return;
    const mode = button.dataset.dmAction;
    const { context, value } = getState() ?? {};
    if (mode === 'goto') return revealField(root, button.dataset.dmGoto);
    if (mode === 'clamp') onChange('terminal.growth', Number(button.dataset.dmValue));
    if (mode === 'suggest-rating') onChange('bridge.pFail', Number(button.dataset.dmValue));
    if (mode === 'heatmap') {
      onRevealHeatmap?.();
      const card = root.querySelector('[data-dm-companion="heatmap"]');
      const panel = card?.closest('[role="tabpanel"]');
      if (!onRevealHeatmap && panel) root.querySelector(`[role="tab"][aria-controls="${panel.id}"]`)?.click();
      if (card) {
        card.open = true;
        card.scrollIntoView?.({ block: 'nearest' });
      }
    }
    if (mode !== 'reverse' || !context) return;
    const card = button.closest('details');
    const solveFor = card.querySelector('[data-dm-reverse-driver]').value;
    const result = solveReverseDCF({ ...context, solveFor, baseValuation: value });
    const output = card.querySelector('[data-dm-reverse-result]');
    const isPct = solveFor !== 'salesCapital';
    if (result.status === 'solved') {
      output.innerHTML = `${ledger([
        fact('quote', result.targetPrice), fact('reverseImplied', result.impliedValue, isPct, '', 'total'),
        fact('reverseBase', result.baseCaseValue, isPct), fact('reverseRevenue', result.impliedYearNRevenue),
      ])}${damodaranGuardrailsHTML(result.impliedGuardrails)}`;
    } else if (result.status === 'unbracketed') {
      output.innerHTML = `<p class="micro">${label('unbracketed')}</p>${ledger([
        fact('quote', result.targetPrice), fact('boundaryLow', result.boundaryLowValue), fact('boundaryHigh', result.boundaryHighValue),
      ])}`;
    } else {
      output.innerHTML = `<p class="micro">${label(result.status === 'missing-quote' ? 'noQuote' : 'companionUnavailable')}</p>`;
    }
    localizeMarkedNodes(output);
  };
  const toggle = event => {
    if (event.target?.matches?.('[data-dm-companion="heatmap"][open]')) computeHeatmap(event.target);
  };
  const clearInvalid = event => {
    if (event.target?.dataset?.dmWeight) event.target.setCustomValidity('');
  };
  root.addEventListener('change', change);
  root.addEventListener('click', click);
  root.addEventListener('toggle', toggle, true);
  root.addEventListener('input', clearInvalid);
  const dispose = () => {
    root.removeEventListener('change', change);
    root.removeEventListener('click', click);
    root.removeEventListener('toggle', toggle, true);
    root.removeEventListener('input', clearInvalid);
    if (bindings.get(root) === dispose) bindings.delete(root);
  };
  bindings.set(root, dispose);
  return dispose;
}
