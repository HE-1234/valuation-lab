// Parsed-workspace copy contracts. Native browser layout is tested separately.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setLocale } from '../dist/i18n.js';
import { startResearchWorkspace } from './research-workspace-harness.mjs';

const universe = JSON.parse(readFileSync(new URL('../dist/data/current-universe.json', import.meta.url)));
const byTicker = new Map(universe.companies.map(company => [company.ticker, company]));

function expectedBase(company, mode) {
  return company.snapshots.filter(row => row.snapshotMode === mode).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
}

function summarySourceContains(workspace, snapshot) {
  const origin = workspace.get('#research-results .research-date-line');
  assert.ok(origin, snapshot.id);
  const dates = origin.querySelectorAll('time').map(time => time.getAttribute('datetime'));
  assert.deepEqual(dates, [snapshot.periodEnd, snapshot.filedAt], snapshot.id);
  assert.equal(origin.querySelector('a').getAttribute('href'), snapshot.sourceUrl, snapshot.id);
  assert.ok(Math.abs(workspace.getState().valuation.cleanBase.revenue0 - snapshot.revenue) <= snapshot.revenue * 1e-10, snapshot.id);
}

for (const locale of ['en', 'zh-Hans']) {
  test(`Year-by-year ${locale} distinguishes the latest TTM from the last full fiscal year`, async () => {
    setLocale(locale);
    let workspace;
    try {
      workspace = await startResearchWorkspace({ filedData: true });
      for (const ticker of ['UBER', 'AMD', 'ONTO', 'NFLX']) {
        const company = byTicker.get(ticker);
        const annual = expectedBase(company, 'annual-reference');
        const ttm = expectedBase(company, 'ttm');
        assert.ok(ttm.periodEnd > annual.periodEnd, ticker);
        workspace.choose(ticker);
        const original = structuredClone(workspace.getState().draft.annual);
        const toolbar = workspace.get('.toolbar-period');
        const picker = toolbar.querySelector('#annual-base-period');
        assert.equal(picker.value, 'ttm', ticker);
        assert.deepEqual(picker.children.map(option => option.value), ['annual', 'ttm'], ticker);
        assert.match(picker.children[0].textContent, locale === 'en' ? /Last full year/ : /最近完整财年/, ticker);
        assert.match(picker.children[1].textContent, locale === 'en' ? /TTM through/ : /近十二个月/, ticker);
        assert.ok(picker.children[1].textContent.includes(ttm.periodEnd), ticker);
        summarySourceContains(workspace, ttm);
        workspace.change('#annual-base-period', 'annual');
        summarySourceContains(workspace, annual);
        assert.deepEqual(workspace.getState().draft.annual, original, ticker);
        workspace.change('#annual-base-period', 'ttm');
        summarySourceContains(workspace, ttm);
      }
    } finally {
      workspace?.destroy();
      setLocale('en');
    }
  });
}
