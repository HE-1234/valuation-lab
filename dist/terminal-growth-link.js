// Stable (terminal) growth is one long-run judgment per company, so Guided and
// Year-by-year share it. Whichever view the person last edited wins: the value
// is kept per ticker, pushed live to a mounted view showing the same company,
// and applied when a view next loads that company's draft.
const PREFIX = 'valuation-lab:terminal-growth:';
const EVENT = 'valuation-lab:terminal-growth';
const valid = value => typeof value === 'number' && Number.isFinite(value) && value > -0.5 && value < 0.5;

// Storage and event target are injectable so a test harness can isolate each mount.
export function createTerminalGrowthLink({storage = () => globalThis.localStorage, target = globalThis} = {}) {
  const memory = new Map();
  const store = () => { try { return typeof storage === 'function' ? storage() : storage; } catch { return null; } };
  function linkedTerminalGrowth(ticker) {
    if (!ticker) return null;
    // Browser storage is the record when it works; memory covers disabled storage.
    let record = memory.get(ticker) ?? null;
    try { const stored = store()?.getItem(PREFIX + ticker); if (stored !== undefined) record = JSON.parse(stored ?? 'null') ?? record; } catch {}
    return valid(record?.value) ? record.value : null;
  }
  function shareTerminalGrowth(ticker, value, source) {
    if (!ticker || !valid(value)) return;
    const record = {value, source, at: new Date().toISOString()};
    memory.set(ticker, record);
    try { store()?.setItem(PREFIX + ticker, JSON.stringify(record)); } catch {}
    try { target?.dispatchEvent?.(new CustomEvent(EVENT, {detail: {ticker, value, source}})); } catch {}
  }
  // Calls handler({ticker, value}) for changes made by the other view.
  function onSharedTerminalGrowth(source, handler) {
    if (typeof target?.addEventListener !== 'function') return () => {};
    const listener = event => { if (event.detail?.source !== source) handler(event.detail); };
    target.addEventListener(EVENT, listener);
    return () => target.removeEventListener(EVENT, listener);
  }
  return {linkedTerminalGrowth, shareTerminalGrowth, onSharedTerminalGrowth};
}

export const {linkedTerminalGrowth, shareTerminalGrowth, onSharedTerminalGrowth} = createTerminalGrowthLink();
