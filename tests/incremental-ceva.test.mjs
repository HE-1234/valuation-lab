import assert from 'node:assert/strict';
import test from 'node:test';
import { startResearchWorkspace } from './research-workspace-harness.mjs';

test('CEVA annual edits revalue the filed base and retain precision, undo, and notes', async () => {
  const storage = new Map();
  let workspace = await startResearchWorkspace({ filedData: true, storage });
  try {
    workspace.choose('CEVA');
    const before = workspace.getState();
    assert.equal(before.company.ticker, 'CEVA');
    assert.equal(before.readiness, 'ready');
    assert.ok(before.valuation?.forecast.rows.length >= 3);

    const revenue = before.draft.annual[0].revenue + 12.34567891234;
    workspace.input('#annual-year-revenue', String(revenue));
    const changed = workspace.getState();
    assert.equal(changed.draft.annual[0].revenue, revenue);
    assert.ok(Math.abs(changed.valuation.forecast.rows[0].revenue - revenue) < 1e-9);
    assert.equal(changed.draft.annual[1].revenue, before.draft.annual[1].revenue);
    workspace.action('undo-edit');
    assert.equal(workspace.getState().draft.annual[0].revenue, before.draft.annual[0].revenue);

    workspace.input('#research-notes', 'Retain CEVA analyst note');
    const growth = workspace.field('terminal', 'growth');
    workspace.input(growth, '25');
    assert.equal(workspace.getState().draft.terminal.growth, 0.25);
    assert.match(workspace.get('#research-results').textContent, /G-01/);
    assert.equal(workspace.get('#research-results').querySelector('.research-big-value'), null);
    workspace.action('undo-edit');
    assert.ok(workspace.getState().valuation);
    workspace.action('export');
    assert.equal(workspace.downloads.at(-1).value.draft.notes, 'Retain CEVA analyst note');
    workspace.choose('AAPL');
    workspace.choose('CEVA');
    assert.equal(workspace.getState().draft.notes, 'Retain CEVA analyst note');
  } finally {
    workspace.destroy();
  }
  workspace = await startResearchWorkspace({ filedData: true, storage });
  try {
    workspace.choose('CEVA');
    assert.equal(workspace.getState().draft.notes, 'Retain CEVA analyst note');
  } finally {
    workspace.destroy();
  }
});
