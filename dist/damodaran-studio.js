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
const asValue = (value, isPct) => isPct ? percent(value) : number(value);
const fields = names => `<div class="worksheet-grid">${names.join('')}</div>`;
const fact = (name, value, isPct = false) => [name, asValue(value, isPct)];
const ledger = rows => `<div class="source-facts">${rows.map(([name, value]) =>
  `<div><span>${label(name)}</span><b>${esc(value ?? '—')}</b></div>`).join('')}</div>`;
const details = (name, contents, classes = 'driver-card', props = '') =>
  `<details class="${classes}" ${props}><summary>${label(name)}</summary>${contents}</details>`;

function field(name, path, value, { scale = 1, min, max, step = 'any' } = {}) {
  return `<label>${label(name)}<input type="number" inputmode="decimal" data-dm-field="${path}" data-dm-scale="${scale}" step="${step}"${min == null ? '' : ` min="${min}"`}${max == null ? '' : ` max="${max}"`} ${precisionInputAttributes(value, scale)}></label>`;
}

function check(name, path, active) {
  return `<label><input type="checkbox" data-dm-field="${path}"${active ? ' checked' : ''}> ${label(name)}</label>`;
}

function choices(entries, value) {
  return entries.map(([id, name]) => `<option value="${esc(id)}"${String(value ?? '') === String(id) ? ' selected' : ''}${name in en ? ` data-i18n="${key(name)}"` : ''}>${esc(name in en ? t(key(name)) : name)}</option>`).join('');
}

function selector(name, path, entries, value) {
  return `<label>${label(name)}<select data-dm-field="${path}">${choices(entries, value)}</select></label>`;
}

function weightList(name, path, entries, kind, example) {
  const text = (entries ?? []).map(entry => `${entry[kind]} = ${entry.weight * 100}`).join('\n');
  return `<label>${label(name)}<textarea data-dm-field="${path}" data-dm-weight="${kind}" rows="3">${esc(text)}</textarea></label><p class="micro">${label('weightHelp', { example })}</p>`;
}

const rate = { scale: 100, min: 0, max: 100 };
const signedRate = { scale: 100, min: -99, max: 100 };

export function damodaranEditorHTML(step, context, value) {
  if (!context) return '';
  const { snapshot, config = {}, options = {} } = context;
  const { cleanBase: base, waccSchedule: wacc, equityBridge: equity } = value ?? {};
  const company = options.company;
  const metadata = { ...company?.damodaranMeta, ...snapshot.damodaranMeta, ...config.damodaranMeta };
  const currency = snapshot.currency ?? company?.currency ?? 'USD';
  const horizon = config.horizonYears ?? config.operating?.horizonYears ?? value?.horizonYears ?? 10;
  const numberOfYears = { min: 0, max: horizon, step: 1 };
  if (step === 'quote') {
    const quote = value?.referenceQuote ?? config.referenceQuote ?? options.referenceQuote ?? company?.referenceQuote ?? snapshot.referenceQuote;
    const origin = quote?.sourceUrl?.startsWith('https://') ? ` <a href="${esc(quote.sourceUrl)}" target="_blank" rel="noopener noreferrer">${label('quoteDate', { date: quote.date })}</a>` : '';
    return `<div>${field('quoteEdit', 'referencePrice', config.referencePrice ?? quote?.price, { min: 0 })}${origin}${!quote ? `<span class="micro">${label('quoteMissing')}</span>` : ''}</div>`;
  }
  if (step === 1) {
    const cleanup = config.cleanup ?? {};
    const research = base?.research;
    const ledgerHTML = base ? ledger([
      fact('revenue0', base.revenue0), fact('ebit0', base.ebitAdj), fact('ic0', base.investedCapital0), fact('roic0', base.baseROIC, true),
      fact('pvol', base.pvol), fact('leaseEbit', base.leaseEbitDelta), fact('researchAsset', base.researchAsset), fact('rdAmortization', base.rdAmortization0),
      fact('rdEbit', base.rdEbitDelta), fact('sbc', base.sbcKeptInEbit), ['rdHistory', research?.rdHistory?.map(number).join(' · ')],
    ]) : '';
    const runMissing = research?.enabled && research.missingYearsCount > 0
      ? `<p class="micro">${label('rdMissing', { count: research.missingYearsCount })}</p>` : '';
    return details('accounting', `<p class="micro">${label('amountUnit', { currency })}</p>${fields([
      check('leases', 'cleanup.capitalizeLeases', cleanup.capitalizeLeases ?? base?.leases?.enabled ?? (snapshot.operatingLeaseLiabilities > 0 || Boolean(snapshot.leaseSchedule))),
      check('rd', 'cleanup.capitalizeRnD', cleanup.capitalizeRnD ?? research?.enabled ?? Boolean(metadata.suggestedRdLifeYears)),
      field('rdLife', 'cleanup.amortizableLife', cleanup.amortizableLife ?? research?.amortizableLife ?? metadata.suggestedRdLifeYears ?? 5, { min: 2, max: 10, step: 1 }),
      field('nol0', 'nol0', config.nol0 ?? snapshot.nolCarryforward ?? 0, { min: 0 }),
      field('tam', 'tam', config.tam ?? metadata.tam, { min: 0 }),
      field('cashOverride', 'cleanup.cashTotal', cleanup.cashTotal, { min: 0 }),
      field('debtOverride', 'cleanup.bookDebtExLeases', cleanup.bookDebtExLeases, { min: 0 }),
    ])}${ledgerHTML}${runMissing}`, 'driver-card', 'open');
  }
  if (step === 3) {
    const operating = config.operating ?? {};
    const annualNol = value?.forecast?.rows.filter(row => row.nolOpening > 0 && row.ebit > 0).at(-1)?.year;
    return details('operatingTax', fields([
      field('effectiveTax', 'operating.effectiveTax', operating.effectiveTax ?? base?.effectiveTaxRate0, rate),
      field('marginalTax', 'operating.marginalTax', operating.marginalTax ?? wacc?.marginalTaxRate, rate),
    ]) + (annualNol ? `<p class="micro">${label('nolThrough', { year: annualNol })}</p>` : ''));
  }
  if (step === 4) {
    const operating = config.operating ?? {};
    const customInvestment = config.mode === 'full-explicit' ? selector('reinvestmentMethod', 'operating.reinvestmentMethod',
      [['direct', 'directInvestment'], ['sales-capital', 'salesCapital']], operating.reinvestmentMethod ?? 'direct') : '';
    return details('reinvestment', fields([
      customInvestment,
      selector('lag', 'operating.reinvestmentLag', [[0, 'sameYear'], [1, 'capacityFirst']], operating.reinvestmentLag ?? 0),
      selector('contraction', 'operating.contractionPolicy', [['zero-floor', 'zeroFloor'], ['release-capital', 'releaseCapital']], operating.contractionPolicy ?? 'zero-floor'),
    ]));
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
    const annualWacc = config.mode === 'full-explicit' ? selector('annualWaccMethod', 'operating.annualWaccMode',
      [['explicit', 'explicitWacc'], ['fade', 'fadeWacc']], config.operating?.annualWaccMode ?? 'explicit') : '';
    const stats = wacc ? ledger([
      fact('marketYield', rates?.yield10Y, true), fact('sovereignSpread', rates?.sovereignDefaultSpread, true),
      fact('erpFirm', wacc.erpFirm, true), fact('pureBeta', wacc.betaPureFirm), fact('leveredBeta', wacc.betaLevered),
      ['rating', wacc.syntheticRating], ['ratingTier', wacc.marketCapTier === 'large' ? t(key('tierLarge')) : wacc.marketCapTier === 'small' ? t(key('tierSmall')) : null],
      fact('taxShield', wacc.effectiveTaxShield, true), fact('marketDebt', wacc.marketValueDebtTotal), fact('marketEquity', wacc.marketValueEquity),
      fact('discountInitial', wacc.wacc1, true), fact('discountTerminal', wacc.waccTerminal, true),
    ]) : '';
    return `${details('risk', `<p class="micro">${label('referenceBasis', { currency })}</p>${fields([
      selector('riskMode', 'wacc.mode', [['bottom-up', 'bottomUp'], ['scalar-override', 'scalar']], riskMode),
      annualWacc,
      field('riskFree', 'wacc.riskFreeRate', inputs.riskFreeRate ?? wacc?.riskFreeRate, { ...rate, max: 50 }),
      field('erpMature', 'wacc.erpMature', inputs.erpMature ?? wacc?.erpMature, rate),
      field('interest', 'wacc.interestExpense', inputs.interestExpense ?? wacc?.interestExpense ?? snapshot.interestExpense, { min: 0 }),
      field('marketDebtOverride', 'wacc.marketDebtOverride', inputs.marketDebtOverride, { min: 0 }),
      field('maturityYears', 'wacc.weightedDebtMaturityYears', inputs.weightedDebtMaturityYears ?? wacc?.weightedDebtMaturityYears ?? 4, { min: 0 }),
      field('fadeStart', 'wacc.fadeStartYear', inputs.fadeStartYear ?? wacc?.fadeStartYear ?? Math.min(5, horizon), numberOfYears),
      field('maturity', 'wacc.maturityYear', inputs.maturityYear ?? wacc?.maturityYear ?? horizon, { ...numberOfYears, min: 1 }),
      field('betaMature', 'wacc.matureBeta', inputs.matureBeta ?? wacc?.matureBeta ?? 1, { min: 0 }),
      field('debtWeightMature', 'wacc.matureDebtWeight', inputs.matureDebtWeight ?? wacc?.matureDebtWeight, rate),
      check('countryDebtSpread', 'wacc.includeCountryDebtSpread', inputs.includeCountryDebtSpread),
      ...(riskMode === 'scalar-override' ? [field('discountInitial', 'wacc.wacc1', inputs.wacc1 ?? wacc?.wacc1, rate), field('discountTerminal', 'wacc.waccTerminal', inputs.waccTerminal ?? wacc?.waccTerminal, rate)] : []),
    ])}${stats}${selector('sector', 'wacc.sector', [['', 'sectorDefault'], ...sectorChoices], selectedSector)}
      ${weightList('segmentWeights', 'wacc.segments', segments, 'sector', 'Semiconductor = 100')}
      ${weightList('regionWeights', 'wacc.revenueByRegion', regions, 'region', 'Taiwan = 100')}
      ${check('normalizeWeights', 'wacc.normalizeRegionWeights', inputs.normalizeRegionWeights)}`, 'wacc-worksheet')}
    ${details('terminal', fields([
      field('terminalGrowth', 'terminal.growth', terminal.growth ?? value?.forecast?.terminal?.growth, signedRate),
      selector('moat', 'terminal.moatMode', [['no-moat', 'noMoat'], ['durable-moat', 'durableMoat']], terminal.moatMode ?? 'no-moat'),
      field('terminalROIC', 'terminal.roic', terminal.roic ?? value?.forecast?.terminal?.roic, { ...rate, max: null }),
      field('terminalTax', 'terminal.taxRate', terminal.taxRate ?? value?.forecast?.terminal?.taxRate, rate),
    ]))}`;
  }
  if (step === 6) {
    const inputs = config.bridge ?? {};
    const optionsInput = inputs.options ?? {};
    const filing = snapshot.options ?? {};
    const splitRatio = value?.auditTrail?.shareBasis?.adjustment?.ratio ?? 1;
    const splitCount = amount => Number.isFinite(amount) ? amount * splitRatio : amount;
    const splitStrike = amount => Number.isFinite(amount) ? amount / splitRatio : amount;
    const stats = equity ? ledger([
      fact('recoveryValue', equity.proceedsFail), fact('opValue', equity.valueOpAssets), fact('cash', equity.cashTotal),
      fact('crossHoldings', equity.crossHoldings), fact('marketDebt', equity.marketDebt), fact('minority', equity.minorityInterests),
      fact('preferred', equity.preferredValue), fact('convertibles', equity.convertibleValue), fact('otherAssets', equity.otherNonOpAssets),
      fact('otherClaims', equity.otherClaims), fact('optionValue', equity.optionValue), fact('shares', equity.shares), fact('totalEquity', equity.totalEquity),
    ]) : '';
    const ratingSuggestion = Number.isFinite(wacc?.defaultFailProb)
      ? `<button class="quiet" type="button" data-dm-action="suggest-rating" data-dm-value="${wacc.defaultFailProb}">${label('suggestRating')}</button>` : '';
    return `${details('distress', `<p class="micro">${label('amountUnit', { currency })}</p>${fields([
      field('failure', 'bridge.pFail', inputs.pFail ?? 0, rate), ratingSuggestion,
      selector('proceeds', 'bridge.proceedsFailMode', [['percent-of-ic0', 'recoveryIC'], ['percent-of-ev', 'recoveryEV'], ['fixed-amount', 'recoveryFixed']], inputs.proceedsFailMode ?? 'percent-of-ic0'),
      field('recoveryFraction', 'bridge.recoveryFraction', inputs.recoveryFraction ?? 0.5, rate),
      field('recoveryAmount', 'bridge.proceedsFail', inputs.proceedsFail, { min: 0 }),
      check('scaleHoldings', 'bridge.scaleCrossHoldingsBySectorPB', inputs.scaleCrossHoldingsBySectorPB),
      check('scaleMinority', 'bridge.scaleMinorityInterestsBySectorPB', inputs.scaleMinorityInterestsBySectorPB),
      field('assetVolatility', 'bridge.assetVolatility', inputs.assetVolatility ?? 0.4, { ...rate, max: null }),
    ])}${stats}`)}${details('options', fields([
      field('optionCount', 'bridge.options.count', optionsInput.count ?? splitCount(filing.count), { min: 0 }),
      field('strike', 'bridge.options.weightedExercisePrice', optionsInput.weightedExercisePrice ?? splitStrike(filing.weightedExercisePrice), { min: 0 }),
      field('optionLife', 'bridge.options.weightedRemainingYears', optionsInput.weightedRemainingYears ?? filing.weightedRemainingYears, { min: 0 }),
      field('optionVolatility', 'bridge.optionVolatility', inputs.optionVolatility ?? 0.35, { ...rate, max: null }),
      selector('optionAnchor', 'bridge.optionAnchor', [['market-price', 'marketPrice'], ['intrinsic-fixed-point', 'intrinsicPrice']], inputs.optionAnchor ?? equity?.anchorMode ?? 'intrinsic-fixed-point'),
      field('primaryShares', 'bridge.primaryShares', inputs.primaryShares ?? equity?.basicShares ?? snapshot.sharesOutstanding, { min: 0 }),
      field('rsus', 'bridge.unvestedRSUs', inputs.unvestedRSUs ?? splitCount(snapshot.unvestedRSUs), { min: 0 }),
    ]))}`;
  }
  return '';
}

export function damodaranGuardrailsHTML(guardrails, value) {
  const all = guardrails?.all ?? [];
  const warnings = new Set([...(value?.waccSchedule?.warnings ?? []), ...(value?.equityBridge?.warnings ?? [])]);
  const call = value?.equityBridge?.equityAsCallOption;
  if (!all.length && !warnings.size) return '';
  return `<div class="dm-guardrails" data-i18n-aria-label="${key('guardrails')}" role="${guardrails?.hasBlockingErrors ? 'alert' : 'status'}">${all.map(entry => {
    const action = entry.action?.type === 'clamp-terminal-growth' ? `<button type="button" class="quiet" data-dm-action="clamp" data-dm-value="${entry.action.value}">${label('clamp')}</button>`
      : entry.action?.type === 'show-sensitivity-heatmap' ? `<button type="button" class="quiet" data-dm-action="heatmap">${label('inspectHeatmap')}</button>` : '';
    const share = entry.id === 'G-05' ? ` ${label('impliedMarketShare', { pct: percent(entry.details.marketShare) })}` : '';
    return `<div class="dm-guardrail-badge" data-severity="${esc(entry.severity)}"><b>${esc(entry.id)}</b> ${label(entry.id)}${share} ${action}</div>`;
  }).join('')}${[...warnings].filter(name => name in en).map(name => `<div class="dm-guardrail-badge" data-severity="info">${label(name)}</div>`).join('')}
  ${call ? details('equityOption', ledger([fact('equityOptionValue', call.callPerShare), fact('callProbability', call.probabilityInTheMoney, true)])) : ''}</div>`;
}

export function damodaranCompanionsHTML(view, context, value) {
  if (!context) return '';
  if (view === 'forecast') return details('reverse', `<div class="worksheet-grid"><label>${label('reverseDriver')}<select data-dm-reverse-driver>${choices([
    ['growth5Y', 'growth5Y'], ['targetMargin', 'targetMargin'], ['salesCapital', 'salesCapital'],
  ], 'growth5Y')}</select></label><button class="quiet" type="button" data-dm-action="reverse">${label('runReverse')}</button></div><div data-dm-reverse-result role="status">${!value?.referenceQuote ? `<p class="micro">${label('noQuote')}</p>` : ''}</div>`, 'driver-card', 'data-dm-companion="reverse"');
  if (view === 'tables') return details('sensitivity', `<label>${label('sensitivityMode')}<select data-dm-heatmap-mode>${choices([
    ['margin-vs-wacc', 'marginWacc'], ['stc-vs-growth', 'stcGrowth'],
  ], 'margin-vs-wacc')}</select></label><div data-dm-heatmap-result aria-live="polite"></div>`, 'driver-card', 'data-dm-companion="heatmap"');
  return '';
}

export function damodaranAnnualLedgerHTML(value) {
  if (!value?.forecast) return '';
  const columns = ['year', 'growth', 'operatingMargin', 'taxRate', 'nol', 'capital', 'roic', 'wacc', 'fcff'];
  return details('forecast', `<div class="table-wrap"><table class="workspace-table"><thead><tr>${columns.map(name => `<th scope="col">${label(name)}</th>`).join('')}</tr></thead><tbody>${value.forecast.rows.map(row =>
    `<tr><th scope="row">${row.year}</th>${[percent(row.growth), percent(row.margin), percent(row.taxRate), number(row.nolEnding), number(row.investedCapital), percent(row.impliedROIC), percent(row.wacc), number(row.fcff)].map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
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
  return `<div class="table-wrap"><table class="workspace-table dm-heatmap"><caption class="sr-only">${label(mode ? 'marginWacc' : 'stcGrowth')}</caption>
    <thead><tr><th scope="col">${label(mode ? 'marginWacc' : 'stcGrowth')}</th>${data.columns.map(col => `<th scope="col">${esc(percent(col))}</th>`).join('')}</tr></thead>
    <tbody>${data.cells.map((row, index) => `<tr><th scope="row">${esc(asValue(data.rows[index], mode))}</th>${row.map(cell => {
      const level = high === low ? 3 : Math.min(5, 1 + Math.floor((cell.perShare - low) / (high - low) * 5));
      return `<td class="dm-heatmap-cell" data-level="${cell.valid ? level : 1}" data-center="${cell.isCenter}" data-valid="${cell.valid}">${cell.valid ? esc(number(cell.perShare)) : label('invalidCell')}${cell.isCenter ? `<span class="sr-only"> ${label('sensitivityCenter')}</span>` : ''}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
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
        fact('quote', result.targetPrice), fact('reverseImplied', result.impliedValue, isPct),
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
