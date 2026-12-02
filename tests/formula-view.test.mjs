import test from 'node:test';
import assert from 'node:assert/strict';
import {startStudio} from './v7-runtime-harness.mjs';
import {FORMULA_FIELDS} from '../dist/formula-view.js';

const numbers = text => [...text.matchAll(/-?[\d,]+(?:\.\d+)?/g)].map(m => Number(m[0].replace(/,/g, '')));

test('every Guided input has a "How it’s calculated" toggle that opens live numbers', async () => {
  const h = await startStudio();
  for (const k of FORMULA_FIELDS) {
    const toggle = h.get(`[data-formula="${k}"]`), box = h.get(`[data-formula-box="${k}"]`);
    assert.ok(toggle && box, k);
    assert.equal(toggle.getAttribute('aria-controls'), box.id);
    assert.equal(box.hidden, true, k);
    toggle.click();
    assert.equal(box.hidden, false, k);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(box.querySelectorAll('li').length >= 2, k);
    assert.ok(box.querySelectorAll('.formula-plug').some(line => line.querySelector('b')), `${k} shows a computed result`);
  }
  // Outside growth, the toggle joins the card's Why/History chips.
  assert.ok(h.get('[data-formula="wacc"]').parentElement.querySelector('[data-evidence="why-wacc"]'));
});

test('an open formula follows edits and reconciles with the forecast', async () => {
  const h = await startStudio();
  h.step(2);
  h.get('[data-formula="growth"]').click();
  h.input('#g-growth', '10');
  h.flush();
  const plug = h.get('[data-formula-box="growth"]').querySelector('.formula-plug').textContent;
  const [, revenue0, growth, revenue1] = numbers(plug);
  assert.equal(growth, 10);
  assert.ok(Math.abs(revenue0 * 1.1 - revenue1) <= 1, plug);
  // It stays open across a step change and closes on a second click.
  h.step(3);h.step(2);
  assert.equal(h.get('[data-formula-box="growth"]').hidden, false);
  h.get('[data-formula="growth"]').click();
  assert.equal(h.get('[data-formula-box="growth"]').hidden, true);
});
