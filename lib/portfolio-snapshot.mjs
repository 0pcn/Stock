import { PORTFOLIO_SOURCES, SPREADSHEET_ID } from './portfolio-sources.mjs';
import { createIndexedAuthStorage } from './browser-auth-storage.mjs';

export function rowsFrom(result) {
  if (Array.isArray(result?.values)) return result.values;
  if (result?.structuredContent) return rowsFrom(result.structuredContent);
  for (const block of result?.content || []) if (block.type === 'text') {
    try { const data = JSON.parse(block.text); if (data.values || data.structuredContent) return rowsFrom(data); } catch {}
  }
  throw new Error('未收到完整的試算表資料，請重新同步。');
}

function validSource(source, entry) {
  if (!Object.hasOwn(PORTFOLIO_SOURCES, source) || !Number.isSafeInteger(entry?.savedAt) || entry.savedAt <= 0 || !Array.isArray(entry.rows)) return false;
  const range = PORTFOLIO_SOURCES[source][1].match(/:([A-Z]+)(\d+)$/);
  const columns = [...range[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
  return entry.rows.length <= Number(range[2]) && entry.rows.every(row => Array.isArray(row) && row.length <= columns && row.every(cell => cell === null || typeof cell === 'string' || (typeof cell === 'number' && Number.isFinite(cell))));
}

function validMarketDate(value) {
  // Date.parse rolls some impossible dates (e.g. February 30) into March.
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

// Only the compact, dated market results belong in the device snapshot.
function validMarket(entry) {
  if (!Number.isSafeInteger(entry?.savedAt) || entry.savedAt <= 0 || !entry.history) return false;
  const { start, end, quotes } = entry.history;
  if (!validMarketDate(start) || !validMarketDate(end) || start >= end || !quotes || Array.isArray(quotes) ||
      typeof quotes !== 'object' || Object.keys(entry.history).length !== 3 || Object.keys(entry).length !== 2) return false;
  const records = Object.entries(quotes);
  return records.length > 0 && records.length <= 1000 && records.every(([code, quote]) =>
    /^\d{4,6}[A-Z]?$/.test(code) && quote && ['證交所', 'FinMind'].includes(quote.source) &&
    Number.isFinite(quote.close) && quote.close > 0 &&
    (quote.opening === null || (Number.isFinite(quote.opening) && quote.opening > 0)) &&
    (quote.cash === null || (Number.isFinite(quote.cash) && quote.cash >= 0)) &&
    (quote.name === undefined || (typeof quote.name === 'string' && quote.name.trim() && quote.name.length <= 100)) &&
    (quote.issue === undefined || (typeof quote.issue === 'string' && /^[\u4e00-\u9fff，]{1,30}$/.test(quote.issue))) &&
    Object.keys(quote).every(key => ['close', 'opening', 'cash', 'source', 'issue', 'name'].includes(key)));
}
function decode(value) {
  try {
    const saved = JSON.parse(value);
    if (saved?.version !== 1 || saved.spreadsheetId !== SPREADSHEET_ID || typeof saved.epoch !== 'string' || !saved.epoch || !saved.sources || Array.isArray(saved.sources) || typeof saved.sources !== 'object' || !Object.entries(saved.sources).every(([source, entry]) => validSource(source, entry))) return null;
    // A broken optional quote cache must neither hide the ledger nor block
    // its own replacement with a valid result on the next sync.
    if (saved.market !== undefined && !validMarket(saved.market)) delete saved.market;
    return saved;
  } catch { return null; }
}

/** Financial rows are device-only, separate from Google authorization. */
export function createPortfolioSnapshot({ store = createIndexedAuthStorage({ databaseName: 'stockfolio-portfolio', storeName: 'snapshots' }), id = () => crypto.randomUUID() } = {}) {
  const key = SPREADSHEET_ID;
  const empty = () => ({ version: 1, spreadsheetId: SPREADSHEET_ID, epoch: id(), sources: {} });
  let snapshot = empty(), persisted = false, generation = 0;
  const ready = (async () => {
    const version = generation;
    try {
      const value = await store.update(key, current => decode(current) ? undefined : JSON.stringify(snapshot));
      if (version === generation) { snapshot = decode(value) || snapshot; persisted = true; }
    } catch { /* A tab can still show data when device storage is unavailable. */ }
  })();
  // Both sources and quotes share one logout epoch. An old tab cannot put
  // either back after this device has cleared the portfolio.
  async function saveEntry(source, entry) {
    const version = generation;
    await ready;
    if (version !== generation) return false;
    const expectedEpoch = snapshot.epoch;
    const currentEntry = saved => source === null ? saved.market : saved.sources[source];
    const withEntry = saved => source === null ? { ...saved, market: entry } :
      { ...saved, sources: { ...saved.sources, [source]: entry } };
    // A slower market response may finish later but refer to an older close.
    const stale = previous => previous && (previous.savedAt > entry.savedAt ||
      (source === null && previous.history.end > entry.history.end));
    if (stale(currentEntry(snapshot))) return false;
    let written = false;
    try {
      const value = await store.update(key, current => {
        const saved = decode(current);
        if (!saved || saved.epoch !== expectedEpoch) return undefined;
        if (stale(currentEntry(saved))) return undefined;
        written = true;
        return JSON.stringify(withEntry(saved));
      });
      const saved = decode(value);
      if (version !== generation) return false;
      if (saved?.epoch !== expectedEpoch) {
        snapshot = empty(); persisted = false;
        return false;
      }
      // A successful quote refresh cannot confirm or replace sheet rows
      // that only exist in memory after a failed device write.
      if (source === null && !persisted) snapshot = { ...snapshot, market: saved.market };
      else { snapshot = saved; persisted = true; }
      return written;
    } catch {
      if (version === generation && snapshot.epoch === expectedEpoch && !stale(currentEntry(snapshot))) {
        snapshot = withEntry(snapshot);
        if (source !== null) persisted = false;
      }
      return false;
    }
  }
  return {
    async load() { await ready; return structuredClone({ sources: snapshot.sources, persisted }); },
    async loadMarket() {
      await ready;
      return structuredClone(snapshot.market);
    },
    async saveMarket(history, savedAt) {
      const entry = { history, savedAt };
      return validMarket(entry) && saveEntry(null, structuredClone(entry));
    },
    async reload() {
      const version = ++generation;
      await ready;
      try {
        const value = await store.read(key);
        if (version === generation) { snapshot = decode(value) || empty(); persisted = Boolean(decode(value)); }
      } catch { if (version === generation) { snapshot = empty(); persisted = false; } }
    },
    async save(source, rows, savedAt) {
      if (!validSource(source, { rows, savedAt })) return false;
      return saveEntry(source, structuredClone({ rows, savedAt }));
    },
    async clear() {
      generation++; snapshot = empty(); persisted = false;
      await ready;
      try { await store.update(key, () => JSON.stringify(snapshot)); persisted = true; return true; }
      catch { return false; } // Earlier data may still be on disk.
    },
  };
}

export function createSavedPortfolioApi({ api, cache = createPortfolioSnapshot(), now = Date.now, events = globalThis, getStorage = () => globalThis.localStorage } = {}) {
  let generation = 0, resetting = Promise.resolve();
  // A market request may finish after logout. Keep the handle used to start
  // it tied to the original portfolio even if IndexedDB is unavailable.
  function marketForSession(version) {
    return {
      async load() {
        await resetting;
        if (version !== generation) return;
        const result = await cache.loadMarket();
        return version === generation ? result : undefined;
      },
      async save(history) {
        await resetting;
        return version === generation && cache.saveMarket(history, now());
      },
    };
  }
  let marketCache = marketForSession(generation);
  const listeners = new Set();
  const plannerKey = `stockfolio.budget.v1:${SPREADSHEET_ID}`;
  const marker = `stockfolio.portfolio-cleared.v1:${SPREADSHEET_ID}`;
  function storageChanged(event) {
    if (event.key !== marker && event.key !== null) return;
    marketCache = marketForSession(++generation);
    resetting = cache.reload();
    for (const listener of listeners) listener('cleared');
  }
  const clearSaved = async () => {
    marketCache = marketForSession(++generation);
    resetting = cache.clear();
    let cleared = await resetting;
    try { getStorage()?.removeItem?.(plannerKey); } catch { cleared = false; }
    try { getStorage()?.setItem(marker, crypto.randomUUID()); } catch {}
    for (const listener of listeners) listener('cleared');
    if (!cleared) throw new Error('Cannot clear saved device data');
  };
  return {
    ...api,
    saved: async () => { await resetting; return cache.load(); },
    get marketCache() { return marketCache; },
    get plannerStore() {
      const version = generation;
      return {
        read: () => version === generation ? getStorage().getItem(plannerKey) : null,
        write(value) {
          if (version === generation) getStorage().setItem(plannerKey, value);
        },
      };
    },
    clearSaved,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) events.addEventListener?.('storage', storageChanged);
      const unsubscribe = api.subscribe?.(listener);
      return () => { unsubscribe?.(); listeners.delete(listener); if (!listeners.size) events.removeEventListener?.('storage', storageChanged); };
    },
    async read(source) {
      const version = generation;
      await resetting;
      if (version !== generation) return { status: 'cancelled' };
      const result = await api.read(source);
      if (version !== generation) return { status: 'cancelled' };
      if (result.status !== 'success') return result;
      const savedAt = now();
      const savedLocally = await cache.save(source, rowsFrom(result.result), savedAt);
      return version === generation ? { ...result, savedAt, savedLocally } : { status: 'cancelled' };
    },
    async logout() {
      let cleared = true;
      try { await clearSaved(); } catch { cleared = false; }
      const result = await api.logout();
      return cleared ? result : { status: 'storage_error', message: 'Google 已登出，但此裝置保存的資料未能清除，請清除瀏覽器的網站資料。' };
    },
  };
}
