import fs from 'node:fs';
import {startResearchWorkspace} from './research-workspace-harness.mjs';

const data = new Map();
export function studioData(path) {
 if (!data.has(path)) data.set(path, JSON.parse(fs.readFileSync(new URL('../dist/' + path, import.meta.url), 'utf8')));
 return structuredClone(data.get(path));
}

export async function fetchStudioData(path) {
 try {
  const value = studioData(path);
  return {ok: true, json: async () => value};
 } catch (error) {
  if (error.code !== 'ENOENT') throw error;
  return {ok: false};
 }
}

export async function startFiledAnnualWorkspace(options = {}) {
 const workspace = await startResearchWorkspace({
  ...options,
  catalogBundle: options.catalogBundle ?? studioData('data/atlas-company-catalog-v1.json'),
  fetcher: options.fetcher ?? (path => options.presetsMissing && path.includes('studio-research-presets-')
   ? Promise.resolve({ok: false}) : fetchStudioData(path)),
 });
 await new Promise(resolve => setImmediate(resolve));
 return workspace;
}

export function valuationCompanies() {
 return studioData('data/current-universe.json').companies;
}

export function currentValuationSnapshot(company) {
 return company.snapshots.find(snapshot => snapshot.id === company.currentSnapshotId);
}
