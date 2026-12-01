import assert from 'node:assert/strict';
import test from 'node:test';
import { researchStorageKey } from '../dist/research-model.js';
import { startResearchWorkspace } from './research-workspace-harness.mjs';

for (const ticker of ['CEVA', 'RMBS']) {
  test(`${ticker} keeps unrecognized saved bytes through export, load, undo, and reload`, async () => {
    const initial = await startResearchWorkspace({ filedData: true });
    initial.choose(ticker);
    assert.equal(initial.getState().company.ticker, ticker);
    const key = researchStorageKey(initial.getState().company);
    initial.destroy();

    for (const raw of ['null', '42', '[1,2,3]', '{invalid', JSON.stringify({ ticker, notes: 'Retain incompatible research' })]) {
      const storage = new Map([[key, raw]]);
      let workspace = await startResearchWorkspace({ filedData: true, storage });
      try {
        workspace.choose(ticker);
        assert.ok(workspace.getState().identityError);
        assert.equal(storage.get(key), raw);
        assert.equal(workspace.get('.research-big-value'), null);
        workspace.action('export');
        assert.equal(workspace.downloads.length, 1);
        assert.equal(storage.get(key), raw);
        workspace.action('load');
        assert.equal(workspace.getState().identityError, null);
        workspace.action('undo');
        assert.ok(workspace.getState().identityError);
        assert.equal(storage.get(key), raw);
        workspace.choose('AAPL');
        workspace.choose(ticker);
        assert.equal(storage.get(key), raw);
      } finally {
        workspace.destroy();
      }
      workspace = await startResearchWorkspace({ filedData: true, storage });
      try {
        workspace.choose(ticker);
        assert.ok(workspace.getState().identityError);
        assert.equal(storage.get(key), raw);
      } finally {
        workspace.destroy();
      }
    }
  });
}
