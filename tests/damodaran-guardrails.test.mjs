import assert from 'node:assert/strict';
import test from 'node:test';
import { DamodaranValidationError, evaluateGuardrails } from '../dist/damodaran-guardrails.js';

const ruleIds = rules => rules.map(rule => rule.id);

test('G-01 blocks perpetual growth above the risk-free rate and exposes the clamp value', () => {
  const riskFreeRate = 0.04;
  const result = evaluateGuardrails({ riskFreeRate, terminal: { growth: 0.041 } });
  assert.equal(result.hasBlockingErrors, true);
  assert.deepEqual(ruleIds(result.errors), ['G-01']);
  assert.deepEqual(result.errors[0].action, { type: 'clamp-terminal-growth', value: riskFreeRate });
  assert.equal(evaluateGuardrails({ riskFreeRate, terminal: { growth: riskFreeRate } }).hasBlockingErrors, false);
});

test('G-02 requires mature WACC to be strictly above perpetual growth', () => {
  for (const wacc of [0.02, 0.03]) {
    const result = evaluateGuardrails({ terminal: { growth: 0.03, wacc } });
    assert.deepEqual(ruleIds(result.errors), ['G-02']);
  }
  assert.equal(evaluateGuardrails({ terminal: { growth: 0.03, wacc: 0.031 } }).hasBlockingErrors, false);
});

test('G-03 requires supported reinvestment for positive growth and accepts contraction with zero reinvestment', () => {
  for (const terminal of [
    { growth: 0.03, roic: 0.09, reinvestmentRate: 0 },
    { growth: 0.03, roic: 0.03, reinvestmentRate: 1 },
    { growth: 0.03, roic: 0.09, reinvestmentRate: 0.1 },
    { growth: 0.03, moatMode: 'durable-moat' },
  ]) {
    assert.deepEqual(ruleIds(evaluateGuardrails({ terminal }).errors), ['G-03']);
  }
  for (const terminal of [
    { growth: 0.03, roic: 0.09, reinvestmentRate: 1 / 3 },
    { growth: 0, roic: 0.09, reinvestmentRate: 0 },
    { growth: -0.02, roic: 0.09, reinvestmentRate: 0 },
  ]) {
    assert.equal(evaluateGuardrails({ terminal }).hasBlockingErrors, false);
  }
});

test('G-04 flags excessive year-N or stable ROIC and respects exact thresholds', () => {
  const contexts = [
    { industryROIC: 0.10, finalYear: { impliedROIC: 0.26 } },
    { finalYear: { impliedROIC: 0.351 } },
    { terminal: { roic: 0.351 } },
  ];
  for (const context of contexts) {
    assert.deepEqual(ruleIds(evaluateGuardrails(context).warnings), ['G-04']);
  }
  assert.deepEqual(evaluateGuardrails({ industryROIC: 0.10, finalYear: { impliedROIC: 0.25 } }).warnings, []);
  assert.deepEqual(evaluateGuardrails({ finalYear: { impliedROIC: 0.35 }, terminal: { roic: 0.35 } }).warnings, []);
});

test('G-05 reports implied market share using the last forecast year', () => {
  const forecast = { rows: [{ revenue: 50 }, { revenue: 125 }] };
  const result = evaluateGuardrails({ forecast, tam: 100 });
  assert.deepEqual(ruleIds(result.warnings), ['G-05']);
  assert.equal(result.warnings[0].details.marketShare, 1.25);
  assert.deepEqual(evaluateGuardrails({ forecast, tam: 125 }).warnings, []);
  assert.deepEqual(evaluateGuardrails({ forecast, tam: 0 }).warnings, []);
});

test('G-06 reports either annual or stable tax below the marginal rate without blocking', () => {
  const waccSchedule = { marginalTaxRate: 0.25 };
  for (const [finalTaxRate, terminalTaxRate] of [[0.2, 0.25], [0.25, 0.2]]) {
    const forecast = { rows: [{ taxRate: finalTaxRate }], terminal: { taxRate: terminalTaxRate } };
    const result = evaluateGuardrails({ waccSchedule, forecast });
    assert.deepEqual(ruleIds(result.warnings), ['G-06']);
    assert.equal(result.hasBlockingErrors, false);
    assert.equal(result.warnings[0].details.finalTaxRate, finalTaxRate);
    assert.equal(result.warnings[0].details.terminalTaxRate, terminalTaxRate);
    assert.equal(result.warnings[0].details.marginalTaxRate, 0.25);
  }
  assert.deepEqual(evaluateGuardrails({ waccSchedule, finalYear: { taxRate: 0.25 }, terminal: { taxRate: 0.25 } }).warnings, []);
});

test('G-07 uses the going-concern denominator and links terminal-heavy cases to the heatmap', () => {
  const forecast = { pvTerminal: 86, goingConcernEV: 100 };
  const equityBridge = { valueOpAssets: 75 };
  const result = evaluateGuardrails({ forecast, equityBridge });
  assert.deepEqual(ruleIds(result.infos), ['G-07']);
  assert.equal(result.infos[0].details.terminalValueShare, 0.86);
  assert.equal(result.infos[0].action.type, 'show-sensitivity-heatmap');
  assert.deepEqual(evaluateGuardrails({ forecast: { ...forecast, pvTerminal: 85 }, equityBridge }).infos, []);
  assert.deepEqual(evaluateGuardrails({ forecast, equityBridge: { valueOpAssets: 0 } }).infos, []);
  assert.deepEqual(evaluateGuardrails({ forecast: { ...forecast, goingConcernEV: 0 }, equityBridge }).infos, []);
});

test('G-08 preserves signed per-share equity and exposes the zero-display and call-option action', () => {
  for (const equityBridge of [
    { totalEquity: -25, rawPerShare: -0.5 },
    { totalEquity: 25, valueOfCommonEquity: -50, rawPerShare: -0.5 },
  ]) {
    const result = evaluateGuardrails({ equityBridge });
    assert.deepEqual(ruleIds(result.warnings), ['G-08']);
    assert.equal(result.warnings[0].details.rawPerShare, -0.5);
    assert.equal(result.warnings[0].action.type, 'show-equity-option');
    assert.equal(result.warnings[0].action.intrinsicValuePerShare, 0);
    assert.equal(result.hasBlockingErrors, false);
  }
  assert.deepEqual(evaluateGuardrails({ equityBridge: { totalEquity: 0, valueOfCommonEquity: 0, rawPerShare: 0 } }).warnings, []);
});

test('structured validation errors retain the guardrails and blocking entries', () => {
  const guardrails = evaluateGuardrails({ riskFreeRate: 0.04, terminal: { growth: 0.05, wacc: 0.05 } });
  assert.deepEqual(ruleIds(guardrails.all), ['G-01', 'G-02']);
  const error = new DamodaranValidationError(guardrails);
  assert.equal(error.name, 'DamodaranValidationError');
  assert.equal(error.guardrails, guardrails);
  assert.deepEqual(error.errors, guardrails.errors);
  const fromEntries = new DamodaranValidationError(guardrails.errors);
  assert.equal(fromEntries.guardrails.hasBlockingErrors, true);
  assert.deepEqual(fromEntries.errors, guardrails.errors);
});

test('a forecast terminal error supplies missing details and does not duplicate its rule', () => {
  const terminalValidationError = { code: 'G-01', details: { growth: 0.05, riskFreeRate: 0.04 } };
  const guardrails = evaluateGuardrails({ terminalValidationError });
  assert.deepEqual(ruleIds(guardrails.errors), ['G-01']);
  assert.deepEqual(guardrails.errors[0].details, terminalValidationError.details);
  assert.equal(guardrails.errors[0].action.value, 0.04);
});
