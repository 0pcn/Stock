import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createIndexedAuthStorage } from '../lib/browser-auth-storage.mjs';
import { createPortfolioSnapshot, createSavedPortfolioApi } from '../lib/portfolio-snapshot.mjs';
import { SPREADSHEET_ID } from '../lib/portfolio-sources.mjs';

const rows = [['代號', '名稱'], ['0050', '測試 ETF', '上市', 1000, 90, 100, 90000, 100000, 0, 10000]];
const now = Date.now();
function fixture() {
  const indexedDB = new IDBFactory();
  const store = () => createIndexedAuthStorage({ getIndexedDB: () => indexedDB, databaseName: 'stockfolio-portfolio', storeName: 'snapshots' });
  return { store, cache: () => createPortfolioSnapshot({ store: store() }) };
}

test('a reopened device can read the saved stock rows without a Google login or request', async () => {
  const f = fixture();
  const first = createSavedPortfolioApi({ api: { read: async () => ({ status: 'success', result: { values: rows } }) }, cache: f.cache(), now: () => now });
  assert.equal((await first.read('holdings')).savedLocally, true);
  let requests = 0;
  const reopened = createSavedPortfolioApi({ api: { status: async () => ({ connected: false }), read() { requests++; throw new Error('No grant'); } }, cache: f.cache() });
  const saved = await reopened.saved();
  assert.deepEqual(saved.sources.holdings, { rows, savedAt: now });
  assert.equal(saved.persisted, true); assert.equal(requests, 0);
});
test('expiry and failed updates preserve the last successful source and its original timestamp', async () => {
  const f = fixture(); let result = { status: 'success', result: { values: rows } }, listener;
  const api = createSavedPortfolioApi({ api: { read: async () => result, subscribe(fn) { listener = fn; return () => {}; } }, cache: f.cache(), now: () => now });
  await api.read('holdings'); api.subscribe(() => {});
  listener(); result = { status: 'reauthentication_required' };
  assert.equal((await api.read('holdings')).status, 'reauthentication_required');
  assert.equal((await api.saved()).sources.holdings.savedAt, now);
  result = { status: 'upstream_error' }; await api.read('holdings');
  assert.deepEqual((await api.saved()).sources.holdings.rows, rows);
});
test('concurrent source reads merge their snapshots and old responses cannot overwrite newer rows', async () => {
  const f = fixture(), first = f.cache(), second = f.cache();
  await Promise.all([first.load(), second.load()]);
  await Promise.all([first.save('holdings', rows, now), second.save('dividends', [['代號'], ['0050']], now)]);
  assert.deepEqual(Object.keys((await f.cache().load()).sources).sort(), ['dividends', 'holdings']);
  await second.save('holdings', [['new']], now + 1);
  await first.save('holdings', [['old']], now);
  assert.deepEqual((await f.cache().load()).sources.holdings.rows, [['new']]);
});
test('logout clears saved financial data and a late read cannot restore it', async () => {
  const f = fixture(); let release, delayed = false;
  const api = createSavedPortfolioApi({ cache: f.cache(), api: {
    read: async () => { if (delayed) await new Promise(resolve => { release = resolve; }); return { status: 'success', result: { values: rows } }; },
    logout: async () => ({ status: 'success' }),
  } });
  await api.read('holdings'); delayed = true;
  const reading = api.read('holdings'); await Promise.resolve();
  await api.logout(); release();
  assert.equal((await reading).status, 'cancelled');
  assert.deepEqual((await f.cache().load()).sources, {});
});
test('an old tab cannot repopulate another tab\'s cleared snapshot', async () => {
  const f = fixture(), old = f.cache(), other = f.cache();
  await old.save('holdings', rows, now); await other.load();
  await other.clear(); assert.equal(await old.save('holdings', rows, now + 1), false);
  assert.deepEqual((await f.cache().load()).sources, {});
});
test('only fixed spreadsheet tables are stored and malformed snapshots are discarded', async () => {
  const f = fixture(), cache = f.cache();
  assert.equal(await cache.save('__proto__', rows, now), false);
  assert.equal(await cache.save('holdings', [[{ access_token: 'must-not-be-stored' }]], now), false);
  assert.equal(await cache.save('holdings', [[Infinity]], now), false);
  const store = f.store();
  await store.write(SPREADSHEET_ID, JSON.stringify({ version: 1, spreadsheetId: 'different-sheet', epoch: 'old', sources: { holdings: { rows, savedAt: now } } }));
  assert.deepEqual((await f.cache().load()).sources, {});
  const raw = await store.read(SPREADSHEET_ID);
  assert.ok(!raw.includes('access_token')); assert.ok(!raw.includes('different-sheet'));
});
test('unavailable device storage reports the limitation while keeping this tab usable', async () => {
  const store = { update: async () => { throw new Error('Storage blocked'); } };
  const cache = createPortfolioSnapshot({ store });
  assert.equal(await cache.save('holdings', rows, now), false);
  const saved = await cache.load();
  assert.equal(saved.persisted, false); assert.deepEqual(saved.sources.holdings.rows, rows);
});
test('logout does not claim device data was deleted when persistent storage stops responding', async () => {
  const f = fixture(), actual = f.store(); let blocked = false, signedOut = false;
  const cache = createPortfolioSnapshot({ store: { update(...args) { if (blocked) throw new Error('Storage blocked'); return actual.update(...args); } } });
  const api = createSavedPortfolioApi({ cache, api: { read: async () => ({ status: 'success', result: { values: rows } }), logout: async () => { signedOut = true; return { status: 'success' }; } } });
  await api.read('holdings'); blocked = true;
  assert.equal((await api.logout()).status, 'storage_error'); assert.equal(signedOut, true);
});

const quote = { source: '證交所', name: '測試名稱', close: 24, opening: 25, cash: 0 };
const market = {
  start: '2025-12-18', end: '2026-12-18',
  quotes: {
    '0050': quote,
    '6488': { source: 'FinMind', close: 120, opening: 80, cash: 1.25 },
    '00400A': { source: '證交所', close: 12, opening: null, cash: null, issue: '缺少一年前收盤價' },
  },
};

test('market results restore offline, preserving real zero dividends, unavailable rates and separate source dates', async () => {
  const f = fixture(), cache = f.cache();
  await cache.save('holdings', rows, now);
  const first = createSavedPortfolioApi({ cache, api: {}, now: () => now + 1 });
  const input = structuredClone(market);
  assert.equal(await first.marketCache.save(input), true);
  input.quotes['0050'].cash = 88;
  const reopened = createSavedPortfolioApi({ cache: f.cache(), api: {} });
  const saved = await reopened.marketCache.load();
  assert.deepEqual(saved, { history: market, savedAt: now + 1 });
  saved.history.quotes['0050'].cash = 99;
  assert.deepEqual((await reopened.marketCache.load()).history, market);
  assert.deepEqual((await reopened.saved()).sources, { holdings: { rows, savedAt: now } });
});

test('quote refreshes leave unsaved ledger rows intact and logout reports a blocked device clear', async () => {
  const f = fixture(), actual = f.store();
  let blocked = false;
  const cache = createPortfolioSnapshot({ store: { update(...args) {
    if (blocked) throw new Error('Storage blocked');
    return actual.update(...args);
  } } });
  await cache.save('holdings', rows, now);
  blocked = true;
  assert.equal(await cache.save('holdings', [['recent']], now + 1), false);
  blocked = false;
  assert.equal(await cache.saveMarket(market, now + 2), true);
  const saved = await cache.load();
  assert.deepEqual(saved.sources.holdings.rows, [['recent']]);
  assert.equal(saved.persisted, false);
  assert.deepEqual((await f.cache().loadMarket()).history, market);
  blocked = true;
  assert.equal(await cache.clear(), false);
  assert.equal(await cache.loadMarket(), undefined);
});

test('invalid quote data, extra personal fields and empty results cannot replace a valid snapshot', async () => {
  const f = fixture(), cache = f.cache();
  await cache.saveMarket(market, now);
  for (const invalid of [
    { ...market, start: '2025-02-30' }, { ...market, start: market.end },
    { ...market, quotes: {} }, { ...market, quotes: { invalid: quote } },
    { ...market, budget: 50000 }, { ...market, quotes: { '0050': { ...quote, access_token: 'secret' } } },
    ...[{ close: 0 }, { opening: NaN }, { cash: -1 }, { cash: undefined }, { source: 'unknown' }, { name: {} }, { name: ' ' }]
      .map(fields => ({ ...market, quotes: { '0050': { ...quote, ...fields } } })),
  ]) assert.equal(await cache.saveMarket(invalid, now + 1), false);
  assert.deepEqual(await f.cache().loadMarket(), { history: market, savedAt: now });
});

test('a corrupted market field neither discards the ledger nor prevents a later refresh', async () => {
  const f = fixture(), store = f.store();
  await f.cache().save('holdings', rows, now);
  const saved = JSON.parse(await store.read(SPREADSHEET_ID));
  saved.market = { history: { ...market, quotes: {} }, savedAt: now + 1000 };
  await store.write(SPREADSHEET_ID, JSON.stringify(saved));
  const cache = f.cache();
  assert.equal(await cache.loadMarket(), undefined);
  assert.deepEqual((await cache.load()).sources.holdings.rows, rows);
  assert.equal(await cache.saveMarket(market, now), true);
  assert.deepEqual((await f.cache().loadMarket()).history, market);
});

test('concurrent tabs retain both market and ledger changes and reject regressions in closing date or read time', async () => {
  const f = fixture(), slow = f.cache(), fast = f.cache();
  await Promise.all([slow.load(), fast.load()]);
  await Promise.all([slow.save('holdings', rows, now), fast.saveMarket(market, now + 1)]);
  assert.equal(await slow.saveMarket({ ...market, end: '2026-12-17' }, now + 2), false);
  assert.equal(await slow.saveMarket(market, now), false);
  const reopened = f.cache();
  assert.deepEqual(await reopened.loadMarket(), { history: market, savedAt: now + 1 });
  assert.deepEqual((await reopened.load()).sources.holdings.rows, rows);
});

test('logout clears quotes and an old request or another tab cannot put them back', async () => {
  const f = fixture(), other = f.cache();
  const api = createSavedPortfolioApi({ cache: f.cache(), api: { logout: async () => ({ status: 'success' }) } });
  const old = api.marketCache;
  await old.save(market);
  await other.reload();
  assert.deepEqual((await other.loadMarket()).history, market);
  await api.logout();
  assert.equal(await old.save(market), false);
  assert.equal(await other.saveMarket(market, Date.now() + 1), false);
  assert.equal(await other.loadMarket(), undefined);
  assert.equal(await f.cache().loadMarket(), undefined);
  assert.equal(await api.marketCache.save(market), true);
  assert.equal(await old.load(), undefined);
});

test('storage events invalidate a pending tab market request, including one completed after reload', async () => {
  const f = fixture(), events = new EventTarget();
  const api = createSavedPortfolioApi({ cache: f.cache(), api: {}, events });
  const unsubscribe = api.subscribe(() => {});
  const before = api.marketCache;
  await before.save(market);
  await f.cache().clear();
  events.dispatchEvent(Object.assign(new Event('storage'), { key: 'stockfolio.portfolio-cleared.v1:' + SPREADSHEET_ID }));
  assert.equal(await api.marketCache.load(), undefined);
  assert.equal(await before.save(market), false);
  assert.equal(await f.cache().loadMarket(), undefined);
  unsubscribe();
});

test('local budget settings survive reopen and are cleared on logout including stale handles', async () => {
  const f = fixture(), values = new Map();
  const getStorage = () => ({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  });
  const open = () => createSavedPortfolioApi({ api: { logout: async () => ({ status: 'success' }) }, getStorage, cache: f.cache() });
  const first = open(), handle = first.plannerStore;
  handle.write('saved');
  assert.equal(open().plannerStore.read(), 'saved');
  await first.logout();
  handle.write('late');
  assert.equal(open().plannerStore.read(), null);
});
