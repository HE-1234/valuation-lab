import assert from 'node:assert/strict';
import test from 'node:test';
import { forecastFCFF, resolveDriverPath } from '../dist/damodaran-fcff.js';

const hold = (highValue, fadeStartYear, maturityYear, targetValue = highValue) => ({
  mode: 'hold-and-fade', explicitYears: [highValue], fadeStartYear, maturityYear, targetValue,
});
const custom = (explicitYears, fadeStartYear, maturityYear, targetValue) => ({
  mode: 'custom-then-fade', explicitYears, fadeStartYear, maturityYear, targetValue,
});
const full = explicitYears => ({ mode: 'full-explicit', explicitYears });

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`);
}

function samePath(actual, expected) {
  assert.equal(actual.length, expected.length);
  expected.forEach((value, index) => near(actual[index], value));
}

function scenario(horizonYears = 10) {
  return {
    cleanBase: { revenue0: 100, adjustedMargin0: 0.18, effectiveTaxRate0: 0.12, investedCapital0: 50 },
    waccSchedule: { annualWacc: Array(horizonYears).fill(0.12), waccTerminal: 0.09, riskFreeRate: 0.04, marginalTaxRate: 0.25 },
    operatingConfig: {
      horizonYears, growth: hold(0.20, Math.min(5, horizonYears), horizonYears, 0.03),
      margin: hold(0.20, Math.min(2, horizonYears), horizonYears),
      taxRate: hold(0.25, Math.min(2, horizonYears), horizonYears),
      salesCapital: hold(2, Math.min(2, horizonYears), horizonYears),
    },
    terminalConfig: { growth: 0.03, margin: 0.20 },
    nol0: 0,
  };
}

test('holds growth through F, fades linearly to M, and supports horizons from 3 to 30', () => {
  samePath(resolveDriverPath(hold(0.20, 5, 10, 0.03), 10), [
    0.20, 0.20, 0.20, 0.20, 0.20, 0.166, 0.132, 0.098, 0.064, 0.03,
  ]);
  samePath(resolveDriverPath(custom([0.30, 0.25, 0.20], 4, 8, 0.04), 12), [
    0.30, 0.25, 0.20, 0.20, 0.16, 0.12, 0.08, 0.04, 0.04, 0.04, 0.04, 0.04,
  ]);
  const immediate = resolveDriverPath({ ...hold(0.2, 0, 8), explicitYears: [] }, 15, -0.05);
  samePath(resolveDriverPath({ ...hold(0.2, 2, 4, 0.04), explicitYears: [], highValue: 0.2 }, 4), [0.2, 0.2, 0.12, 0.04]);
  near(immediate[0], -0.01875);
  near(immediate[7], 0.2);
  near(immediate.at(-1), 0.2);
  for (const n of [3, 11, 30]) assert.equal(resolveDriverPath(full(Array(n).fill(0.02)), n).length, n);
  for (const n of [2, 30.5, 31]) assert.throws(() => resolveDriverPath(full([]), n), RangeError);
  assert.throws(() => resolveDriverPath(full([0.1]), 3), /explicit|years/i);
  assert.throws(() => resolveDriverPath(custom([0.2, 0.1], 1, 3, 0.04), 3), /fade|explicit/i);
});

test('Golden Vector 3 tracks losses and NOL consumption over a 12-year custom case', () => {
  const args = scenario(12);
  args.operatingConfig.growth = custom([0.20, 0.15], 4, 12, 0.03);
  args.operatingConfig.margin = custom([-0.10, 0, 0.10], 3, 6, 0.20);
  args.nol0 = 20;
  const result = forecastFCFF(args);
  const [y1, y2, y3, y4] = result.rows;
  near(y1.revenue, 120);
  near(y1.ebit, -12);
  near(y1.taxes, 0);
  near(y1.nolEnding, 32);
  near(y2.revenue, 138);
  near(y2.taxes, 0);
  near(y2.nolEnding, 32);
  near(y3.revenue, 158.7);
  near(y3.ebit, 15.87);
  near(y3.taxableIncome, 0);
  near(y3.nolEnding, 16.13);
  near(y4.nolEnding, 0);
  near(y4.taxes, (y4.ebit - 16.13) * 0.25);
  near(result.terminal.reinvestmentRate, 1 / 3);
  near(result.terminal.roic, 0.09);
  near(result.terminal.value, result.terminal.nopat / 0.09);
});

test('reinvestment can lead growth, release capital, or use explicit annual dollars', () => {
  const args = scenario(3);
  args.operatingConfig.growth = full([0.20, -0.10, 0.25]);
  args.operatingConfig.reinvestmentLag = 1;
  const first = forecastFCFF(args).rows[0];
  near(first.reinvestment, 0);
  args.operatingConfig.contractionPolicy = 'release-capital';
  const lead = forecastFCFF(args);
  near(lead.rows[0].reinvestment, -6);
  near(lead.rows[0].investedCapital, 44);
  near(lead.rows[0].impliedROIC, lead.rows[0].nopat / 44);
  near(lead.rows[2].reinvestment, (lead.terminal.revenue - lead.rows[2].revenue) / 2);
  args.operatingConfig.reinvestmentLag = 0;
  args.operatingConfig.directReinvestment = [null, 8, null];
  const same = forecastFCFF(args);
  near(same.rows[0].reinvestment, 10);
  near(same.rows[1].reinvestment, 8);
  near(same.rows[1].impliedSalesCapital, -12 / 8);
  near(same.rows[1].investedCapital, 68);
});

test('uses annual compound discount factors and a distinct stable discount rate', () => {
  const args = scenario(3);
  args.waccSchedule.annualWacc = [0.20, 0.13, 0.10];
  const result = forecastFCFF(args);
  near(result.rows.at(-1).discountFactor, 1 / (1.20 * 1.13 * 1.10));
  near(result.pvExplicit, result.rows.reduce((total, row) => total + row.pv, 0));
  near(result.pvTerminal, result.terminal.value * result.rows.at(-1).discountFactor);
  near(result.goingConcernEV, result.pvExplicit + result.pvTerminal);
  near(result.terminal.value, result.terminal.nopat / 0.09);
  args.terminalConfig.moatMode = 'durable-moat';
  args.terminalConfig.roic = 0.15;
  const moat = forecastFCFF(args);
  near(moat.terminal.reinvestmentRate, 0.20);
  assert.ok(moat.pvTerminal > result.pvTerminal);
});

test('Golden Vector 4 floors reinvestment for shrinking perpetual revenue', () => {
  const args = scenario(10);
  args.cleanBase.revenue0 = 1000;
  args.operatingConfig.growth = full(Array(10).fill(0));
  args.terminalConfig = { growth: -0.02, margin: 100 / (980 * 0.75) };
  const result = forecastFCFF(args);
  near(result.terminal.nopat, 100);
  near(result.terminal.reinvestmentRate, 0);
  near(result.terminal.fcff, 100);
  near(result.terminal.value, 909.0909090909091);
});

test('blocks invalid terminal economics and leaves unavailable invested capital diagnostic null', () => {
  const args = scenario(3);
  args.cleanBase.investedCapital0 = null;
  const result = forecastFCFF(args);
  assert.equal(result.rows[0].investedCapital, null);
  assert.equal(result.rows[0].impliedROIC, null);
  assert.ok(Number.isFinite(result.goingConcernEV));
  assert.throws(() => forecastFCFF({ ...args, terminalConfig: { ...args.terminalConfig, growth: 0.05 } }), { code: 'G-01' });
  assert.throws(() => forecastFCFF({ ...args, waccSchedule: { ...args.waccSchedule, waccTerminal: 0.03 } }), { code: 'G-02' });
  assert.throws(() => forecastFCFF({ ...args, terminalConfig: { ...args.terminalConfig, moatMode: 'durable-moat', roic: 0.02 } }), { code: 'G-03' });
});

test('defaults to holding reported effective tax through year five and fading to marginal tax', () => {
  const args = scenario(10);
  delete args.operatingConfig.taxRate;
  const result = forecastFCFF(args);
  samePath(result.rows.map(row => row.taxRate), [0.12, 0.12, 0.12, 0.12, 0.12, 0.146, 0.172, 0.198, 0.224, 0.25]);
  near(result.terminal.taxRate, 0.25);
});
