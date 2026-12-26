/** Public prices and corporate actions only. Never pass portfolio rows or Google headers here. */
export type MarketQuote = {
  name?: string;
  close: number;
  opening: number | null;
  cash: number | null;
  source: '證交所' | 'FinMind';
  issue?: string;
};
export type MarketHistory = { start: string; end: string; quotes: Record<string, MarketQuote> };
type Action = { date: string; cash: number; factor: number };
type Table = { fields: string[]; data: string[][] };
type Report = Table & {
  stat: string; date?: string; tables?: Table[];
  startDate?: string; strDate?: string; endDate?: string;
  params?: { startDate: string; endDate: string };
};
type GetReport = (path: string, query: Record<string, string>) => Promise<Report>;
type FinMindRow = {
  date: string; stock_id: string; close?: number;
  stock_or_cache_dividend?: string; stock_and_cache_dividend?: number;
};

const compact = (date: string) => date.replaceAll('-', '');
function isoDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10);
}
function parseDate(value: string) {
  const match = /^(?:(\d{4})(\d{2})(\d{2})|(\d{3})[年/](\d{1,2})[月/](\d{1,2})日?)$/.exec(value);
  if (!match) throw new Error('Invalid market date');
  const year = match[1] ? Number(match[1]) : Number(match[4]) + 1911;
  const month = Number(match[2] ?? match[5]), day = Number(match[3] ?? match[6]);
  const date = isoDate(year, month, day);
  if (Number(compact(date)) !== year * 10000 + month * 100 + day) throw new Error('Invalid market date');
  return date;
}
function shift(date: string, offset: number) {
  return new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10);
}
function decimal(value: unknown) {
  if (typeof value === 'number') return value;
  const text = String(value).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return NaN;
  return Number(text.replaceAll(',', ''));
}
function price(value: unknown) {
  const n = decimal(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function closingPrices(get: GetReport, day?: string) {
  const report = await get('afterTrading/MI_INDEX', { type: 'ALLBUT0999', ...(day && { date: compact(day) }) });
  if (day && report.stat?.includes('沒有符合條件的資料')) return null;
  const table = report.tables?.find(t => t.fields?.[0] === '證券代號' && t.fields.includes('收盤價'));
  if (report.stat !== 'OK' || !table?.data?.length || !report.date) throw new Error('Missing closing prices');
  const date = parseDate(report.date);
  if (day && date !== day) throw new Error('Unexpected closing date');
  const index = table.fields.indexOf('收盤價'), nameIndex = table.fields.indexOf('證券名稱');
  const prices = new Map<string, number | null>(), names = new Map<string, string>();
  for (const row of table.data) {
    const code = row[0].trim();
    prices.set(code, price(row[index]));
    const name = row[nameIndex];
    if (!day && typeof name === 'string' && name.trim()) names.set(code, name.trim());
  }
  return { date, prices, names };
}

async function openingPrices(get: GetReport, end: string) {
  const [year, month, day] = end.split('-').map(Number);
  // An anniversary on a weekend or holiday uses the last preceding trading day.
  const anniversary = isoDate(year - 1, month, month === 2 && day === 29 ? 28 : day);
  for (let offset = 0; offset < 16; offset++) {
    const date = shift(anniversary, -offset);
    if ([0, 6].includes(new Date(date).getUTCDay())) continue;
    const result = await closingPrices(get, date);
    if (result) return result;
  }
  throw new Error('No trading day found');
}

async function actionsReport(get: GetReport, path: string, start: string, end: string, field: string) {
  const range = { startDate: compact(shift(start, 1)), endDate: compact(end) };
  const report = await get(path, range);
  if (report.stat !== 'OK' || !report.fields?.includes(field) || !Array.isArray(report.data) ||
      (report.strDate ?? report.startDate ?? report.params?.startDate) !== range.startDate ||
      (report.endDate ?? report.params?.endDate) !== range.endDate) throw new Error('Incomplete action report');
  return report.data;
}

// A combined rights/dividend value also contains non-cash amounts. Only the
// detailed announcement separates paid subscriptions from free bonus shares.
async function distribution(get: GetReport, row: string[]): Promise<Action> {
  const date = parseDate(row[0]);
  if (row[6] === '息') {
    const cash = price(row[5]);
    if (!cash) throw new Error('Missing distribution amount');
    return { date, cash, factor: 1 };
  }
  if (!['權', '權息'].includes(row[6])) throw new Error('Unrecognized distribution');
  const detail = await get('exRight/TWT49UDetail', { STK_NO: row[1].trim(), T1: compact(date) });
  const data = detail.data?.[0];
  if (detail.stat?.toLowerCase() !== 'ok' || data?.[0]?.trim() !== row[1].trim() ||
      !detail.fields[2]?.includes('現金股利') || !detail.fields[4]?.includes('無償配股')) throw new Error('Invalid rights detail');
  const cash = decimal(data[2].replace(/元[／/]股\s*$/, ''));
  const bonus = decimal(data[4].replace(/股\s*$/, ''));
  if (!Number.isFinite(cash) || !Number.isFinite(bonus) || cash < 0 || bonus < 0) throw new Error('Missing rights detail');
  return { date, cash, factor: 1 + bonus / 1000 };
}

function split(row: string[], beforeIndex: number): Action {
  const before = price(row[beforeIndex]), after = price(row[beforeIndex + 1]);
  if (!before || !after) throw new Error('Missing split price');
  // Only accept whole multiples (or reciprocals) consistent with the
  // exchange's two-decimal reference price. Do not guess unusual ratios.
  const factor = before > after ? Math.round(before / after) : 1 / Math.round(after / before);
  if (factor === 1 || Math.abs(before / factor - after) > 0.00501) throw new Error('Unverified split');
  return { date: parseDate(row[0]), factor, cash: 0 };
}

function adjustedQuote(source: MarketQuote['source'], close: number, opening: number | null, actions: Action[]): MarketQuote {
  if (!opening) return { source, close, opening: null, cash: null, issue: '缺少一年前收盤價' };
  // These reports have one combined adjustment per security and ex-date.
  // A repeated record could double a distribution or apply the split twice.
  if (new Set(actions.map(action => action.date)).size !== actions.length) {
    return { source, close, opening, cash: null, issue: '除權息資料待確認' };
  }
  let units = 1, cash = 0;
  // Cash dividends are paid on pre-event units. Express the starting price
  // and all past payments in today's units, without dividend reinvestment.
  for (const action of actions.sort((a, b) => a.date.localeCompare(b.date))) {
    cash += action.cash * units;
    units *= action.factor;
  }
  return { source, close, opening: opening / units, cash: cash / units };
}

async function request<T>(url: string, fetcher: typeof fetch, signal: AbortSignal, retry = false, timeout = 8000): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetcher(url, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status < 500) retry = false;
      throw new Error('Market data unavailable');
    }
    return await response.json() as T;
  } catch (error) {
    if (!retry || signal.aborted || globalThis.navigator?.onLine === false) throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    clearTimeout(timer);
  }
  // Only repeat an idempotent public report read, once. Never retry 4xx.
  return request<T>(url, fetcher, signal);
}

/** TPEx's historical reports do not support cross-origin browser reads.
 * Query FinMind only for Taiwan symbols absent from the listed price table. */
async function otcQuote(code: string, start: string, end: string, fetcher: typeof fetch, signal: AbortSignal) {
  async function rows(dataset: string): Promise<FinMindRow[]> {
    const query = new URLSearchParams({ dataset, data_id: code, start_date: start, end_date: end });
    const result = await request<{ status: number; data: FinMindRow[] }>('https://api.finmindtrade.com/api/v4/data?' + query, fetcher, signal);
    if (result.status !== 200 || !Array.isArray(result.data)) throw new Error('Incomplete OTC data');
    if (result.data.length && !result.data.some(row => row.stock_id === code)) throw new Error('Unexpected OTC symbol');
    return result.data.filter(row => {
      if (row.stock_id !== code) return false;
      if (parseDate(compact(row.date)) !== row.date) throw new Error('Invalid OTC date');
      return row.date >= start && row.date <= end;
    });
  }
  const prices = await rows('TaiwanStockPrice');
  const close = price(prices.find(row => row.date === end)?.close);
  if (!close) return;
  const opening = price(prices.find(row => row.date === start)?.close);
  if (!opening) return adjustedQuote('FinMind', close, null, []);
  const [events, splits, reductions] = await Promise.all([
    rows('TaiwanStockDividendResult'), rows('TaiwanStockSplitPrice'), rows('TaiwanStockCapitalReductionReferencePrice'),
  ]);
  const distributions = events.filter(row => row.date > start);
  if ([...splits, ...reductions].some(row => row.date > start) ||
      distributions.some(row => !/^(?:除)?息$/.test(row.stock_or_cache_dividend ?? '') || !price(row.stock_and_cache_dividend))) {
    return { source: 'FinMind' as const, close, opening, cash: null, issue: '股本變動待確認' };
  }
  return adjustedQuote('FinMind', close, opening, distributions.map(row => ({ date: row.date, cash: decimal(row.stock_and_cache_dividend), factor: 1 })));
}

export type DistributionCache = { start: string; end: string; fetched: number; data: string[][] };

async function distributions(get: GetReport, start: string, end: string, signal: AbortSignal) {
  const load = (from: string, to: string) => actionsReport(get, 'exRight/TWT49U', from, to, '權值+息值');
  try {
    return await load(start, end);
  } catch (error) {
    // A slow annual report can exceed the timeout, especially in dividend season.
    if (signal.aborted || !(error instanceof Error) || error.name !== 'AbortError') throw error;
    const days = (Date.parse(end) - Date.parse(start)) / 86400000;
    const cuts = [0, 1, 2, 3, 4].map(i => shift(start, Math.floor(days * i / 4)));
    const chunks = await Promise.all(cuts.slice(1).map((date, i) => load(cuts[i], date)));
    if (chunks.some(chunk => !chunk.length)) throw new Error('Missing distributions');
    return chunks.flat();
  }
}

export async function readDividendMarket(codes: string[], signal: AbortSignal,
  fetcher: typeof fetch = window.fetch.bind(window), cache?: { current?: DistributionCache }): Promise<MarketHistory> {
  const get: GetReport = (path, params) => {
    const url = 'https://www.twse.com.tw/rwd/zh/' + path + '?' + new URLSearchParams({ ...params, response: 'json' });
    if (path === 'exRight/TWT49U') {
      const days = (Date.parse(parseDate(params.endDate)) - Date.parse(parseDate(params.startDate))) / 86400000;
      return request<Report>(url, fetcher, signal, false, days < 100 ? 30000 : 8000);
    }
    return request<Report>(url, fetcher, signal, true);
  };
  const latest = await closingPrices(get);
  if (!latest) throw new Error('No closing data');
  const { date: end, prices, names } = latest;
  const beginning = await openingPrices(get, end);
  const start = beginning.date;
  const previous = cache?.current;
  const fresh = previous && previous.start === start && previous.end === end && Date.now() - previous.fetched < 900000;
  const [events, splits, changes, reductions] = await Promise.all([
    fresh ? previous.data : distributions(get, start, end, signal),
    actionsReport(get, 'split/TWTCAU', start, end, 'ETF代號'),
    actionsReport(get, 'change/TWTB8U', start, end, '股票代號'),
    // The exchange's own API spells the path "reducation".
    actionsReport(get, 'reducation/TWTAUU', start, end, '減資原因'),
  ]);
  if (!events.length) throw new Error('Missing distributions');
  if (cache && !fresh && !signal.aborted) cache.current = { start, end, fetched: Date.now(), data: events };
  const quotes: Record<string, MarketQuote> = {};
  const queue = [...new Set(codes.filter(code => /^\d{4,6}[A-Z]?$/.test(code)))];
  async function next() {
    while (queue.length) {
      signal.throwIfAborted();
      const code = queue.shift()!;
      if (!prices.has(code)) {
        const quote = await otcQuote(code, start, end, fetcher, signal).catch(() => null);
        if (quote) quotes[code] = quote;
        continue;
      }
      const close = prices.get(code);
      if (!close) continue;
      const opening = beginning.prices.get(code) ?? null;
      const matches = (row: string[]) => row[1].trim() === code && parseDate(row[0]) > start && parseDate(row[0]) <= end;
      try {
        if (reductions.some(matches)) {
          quotes[code] = { source: '證交所', close, opening, cash: null, issue: '期間減資，暫不比較' };
          continue;
        }
        const actions: Action[] = [];
        for (const row of events.filter(matches)) actions.push(await distribution(get, row));
        for (const row of splits.filter(matches)) actions.push(split(row, 4));
        for (const row of changes.filter(matches)) actions.push(split(row, 3));
        quotes[code] = adjustedQuote('證交所', close, opening, actions);
      } catch {
        quotes[code] = { source: '證交所', close, opening, cash: null, issue: '除權息資料待確認' };
      }
    }
  }
  await Promise.all([next(), next()]);
  signal.throwIfAborted();
  for (const [code, quote] of Object.entries(quotes)) {
    const name = names.get(code);
    if (name) quote.name = name;
  }
  return { start, end, quotes };
}

export type Security = { code: string; name: string; market: '上市' | '上櫃'; etf: boolean };
type Listing = { type: string; stock_id: string; stock_name: string; industry_category: string; date: string };

export async function readDirectory(signal: AbortSignal, fetcher: typeof fetch = window.fetch.bind(window)) {
  const response = await request<{ status: number; data: Listing[] }>(
    'https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInfo', fetcher, signal,
  );
  if (response.status !== 200 || !Array.isArray(response.data)) throw new Error('Missing security directory');
  const securities = new Map<string, Security>();
  // The directory includes historical names and delisted securities.
  for (const type of ['twse', 'tpex']) {
    const rows = response.data.filter(row => row.type === type && /^\d{4}-\d\d-\d\d$/.test(row.date));
    const latest = rows.reduce((date, row) => row.date > date ? row.date : date, '');
    for (const row of rows) {
      const code = row.stock_id;
      if (row.date !== latest || !/^\d{4,6}[A-Z]?$/.test(code) || !row.stock_name?.trim()) continue;
      securities.set(code, { code, name: row.stock_name.trim(), market: type === 'twse' ? '上市' : '上櫃',
        etf: /ETF/i.test(row.industry_category) || code.startsWith('00') });
    }
  }
  if (!securities.size) throw new Error('Empty security directory');
  return [...securities.values()].sort((a, b) => a.code.localeCompare(b.code));
}
