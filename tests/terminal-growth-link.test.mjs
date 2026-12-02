import test from 'node:test';
import assert from 'node:assert/strict';
import {createTerminalGrowthLink} from '../dist/terminal-growth-link.js';
import {startStudio} from './v7-runtime-harness.mjs';

const memoryStorage = () => { const map = new Map(); return {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v))}; };

test('terminal growth link: the latest edit is kept per company and reaches only the other view', () => {
  const target = new EventTarget(), storage = memoryStorage();
  const guided = createTerminalGrowthLink({storage, target}), annual = createTerminalGrowthLink({storage, target});
  const seen = {guided: [], annual: []};
  const stopGuided = guided.onSharedTerminalGrowth('guided', detail => seen.guided.push(detail));
  annual.onSharedTerminalGrowth('annual', detail => seen.annual.push(detail));
  assert.equal(guided.linkedTerminalGrowth('AAPL'), null);
  guided.shareTerminalGrowth('AAPL', 0.023, 'guided');
  assert.equal(annual.linkedTerminalGrowth('AAPL'), 0.023);
  assert.equal(annual.linkedTerminalGrowth('NFLX'), null);
  assert.deepEqual(seen, {guided: [], annual: [{ticker: 'AAPL', value: 0.023, source: 'guided'}]});
  annual.shareTerminalGrowth('AAPL', 0.026, 'annual');
  assert.equal(guided.linkedTerminalGrowth('AAPL'), 0.026);
  assert.deepEqual(seen.guided, [{ticker: 'AAPL', value: 0.026, source: 'annual'}]);
  stopGuided();annual.shareTerminalGrowth('AAPL', 0.02, 'annual');
  assert.equal(seen.guided.length, 1);
});

test('terminal growth link: invalid values are ignored and blocked storage falls back to memory', () => {
  const blocked = {getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }};
  const link = createTerminalGrowthLink({storage: blocked, target: new EventTarget()});
  for (const value of [NaN, Infinity, null, '0.02', 0.9]) link.shareTerminalGrowth('AAPL', value, 'guided');
  assert.equal(link.linkedTerminalGrowth('AAPL'), null);
  link.shareTerminalGrowth('AAPL', 0.021, 'guided');
  assert.equal(link.linkedTerminalGrowth('AAPL'), 0.021);
});

test('Guided shares an edited stable growth and applies a shared one when the company loads', async () => {
  const h = await startStudio();
  h.step(5);h.input('#g-terminalGrowth', '2.3');
  assert.equal(JSON.parse(h.storage.get('valuation-lab:terminal-growth:AAPL')).value, 0.023);
  // A later Year-by-year edit for AAPL is applied when Guided next loads AAPL.
  h.storage.set('valuation-lab:terminal-growth:AAPL', JSON.stringify({value: 0.027, source: 'annual'}));
  const fresh = await startStudio({storage: h.storage});
  assert.equal(fresh.get('#g-terminalGrowth').value, '2.7');
  assert.equal(fresh.state().assumptions.terminalGrowth, 0.027);
});
