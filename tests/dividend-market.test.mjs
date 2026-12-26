import test from 'node:test';
import assert from 'node:assert/strict';
import { readDirectory, readDividendMarket } from '../lib/dividend-market.ts';

// Synthetic exchange reports. Do not need credentials, network or a real portfolio.
const event = (code, day, value, kind = '息') => [day, code, '測試', '99', '98', value, kind];
const close = (date, data) => ({
  stat: 'OK', date, tables: [{ fields: ['指數'], data: [] }, { fields: ['證券代號', '證券名稱', '收盤價'], data }],
});
const range = { startDate: '20231201', endDate: '20241202' };
function fixture() {
  const calls = [];
  const reports = {
    latest: close('20241202', [['9101', '甲', '1,050.00'], ['9102', '乙', '210'], ['9103', '丙', '118'], ['9104', '丁', '--']]),
    '20231201': { stat: '很抱歉，沒有符合條件的資料!' },
    '20231130': close('20231130', [['9101', '甲', '1,000.00'], ['9102', '乙', '190.00']]),
    TWT49U: { stat: 'OK', strDate: range.startDate, endDate: range.endDate, fields: ['資料日期', '股票代號', '股票名稱', '除權息前收盤價', '除權息參考價', '權值+息值', '權/息'],
      data: [event('9101', '112年11月30日', '50'), event('9101', '113年12月02日', '12.50'),
        event('9101', '113年3月1日', '5.00'), event('9101', '113年12月03日', '50')] },
    TWTCAU: { stat: 'OK', ...range, fields: ['恢復買賣日期', 'ETF代號', '名稱', '分割(反分割)', '停止買賣前收盤價格', '恢復買賣參考價'], data: [] },
    TWTB8U: { stat: 'OK', params: range, fields: ['恢復買賣日期', '股票代號', '名稱', '停止買賣前收盤價格', '恢復買賣參考價'], data: [] },
    TWTAUU: { stat: 'OK', ...range, fields: ['恢復買賣日期', '股票代號', '減資原因'], data: [] },
  };
  const fetcher = async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url);
    const query = Object.fromEntries(searchParams);
    const key = query.dataset ?? (pathname.endsWith('/MI_INDEX') ? query.date ?? 'latest' : pathname.split('/').at(-1));
    calls.push({ origin, key, query, options });
    const report = typeof reports[key] === 'function' ? reports[key](query) : reports[key];
    return typeof report === 'number' ? new Response('', { status: report }) : Response.json(report);
  };
  const read = (codes = ['9101'], signal = new AbortController().signal) => readDividendMarket(codes, signal, fetcher);
  return { read, calls, reports };
}

test('the anniversary falls on a Saturday after a holiday; prices, ex-dates and permissions use the same window', async () => {
  const { read, calls } = fixture();
  const result = await read(['9101', '9102', '9103', '9104', '9101', 'ABC', '9101&data_id=9999']);
  assert.equal(result.start, '2023-11-30');
  assert.equal(result.end, '2024-12-02');
  assert.deepEqual(result.quotes, {
    '9101': { name: '甲', opening: 1000, close: 1050, cash: 17.5, source: '證交所' },
    '9102': { name: '乙', opening: 190, close: 210, cash: 0, source: '證交所' },
    '9103': { name: '丙', opening: null, close: 118, cash: null, source: '證交所', issue: '缺少一年前收盤價' },
  });
  assert.deepEqual(calls.slice(0, 3).map(call => call.key), ['latest', '20231201', '20231130']);
  assert.equal(calls.length, 7);
  for (const { query } of calls.slice(3)) assert.deepEqual(query, { ...range, response: 'json' });
  for (const { origin, options } of calls) {
    assert.equal(origin, 'https://www.twse.com.tw');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
  }
});

test('names come from the current exchange column only, without further requests or historical fallbacks', async () => {
  const { read, reports, calls } = fixture();
  const table = reports.latest.tables[1];
  table.fields = ['證券代號', '收盤價', '證券名稱'];
  table.data = [['9101', '1050', ' 新甲  '], ['9102', '210', '   ']];
  const { quotes } = await read(['9101', '9102']);
  assert.equal(quotes['9101'].name, '新甲');
  assert.equal(quotes['9102'].name, undefined);
  assert.equal(calls.length, 7);
  table.fields.pop();
  assert.equal((await read()).quotes['9101'].name, undefined);
});

test('leap-day anniversary uses February 28, not March 1', async () => {
  const { read, reports, calls } = fixture();
  reports.latest.date = '20240229';
  reports['20230228'] = close('20230228', [['9101', '甲', '900']]);
  for (const key of ['TWT49U', 'TWTCAU', 'TWTB8U', 'TWTAUU']) {
    Object.assign(reports[key], { strDate: '20230301', endDate: '20240229' });
  }
  const result = await read();
  assert.equal(calls[1].key, '20230228');
  assert.equal(result.quotes['9101'].opening, 900);
});

test('combined rights use cash and free shares from the detail, excluding the value of paid subscription rights', async () => {
  const { read, reports, calls } = fixture();
  reports.TWT49U.data = [event('9101', '113年03月01日', '500', '權息'), event('9101', '113年06月01日', '3.5')];
  reports.TWT49UDetail = {
    stat: 'ok', fields: ['股票代號', '股票名稱', '(每股配發現金股利)除息', '除權', '每千股無償配股', '現金增資'],
    data: [['9101   ', '甲', '2 元／股', '', '1,000 股', '200 股']],
  };
  const quote = (await read()).quotes['9101'];
  assert.deepEqual(quote, { name: '甲', source: '證交所', close: 1050, opening: 500, cash: 4.5 });
  assert.deepEqual(calls.at(-1).query, { STK_NO: '9101', T1: '20240301', response: 'json' });
  reports.TWT49UDetail.data[0][4] = '10? 股';
  assert.equal((await read()).quotes['9101'].cash, null);
  reports.TWT49UDetail = 404;
  assert.equal((await read()).quotes['9101'].issue, '除權息資料待確認');
});

test('split, reverse split and denomination change restate only payments from before each action', async () => {
  const { read, reports } = fixture();
  reports.TWTCAU.data = [['113/04/22', '9101', '甲', '分割', '200.00', '50.00'], ['113/07/02', '9102', '乙', '反分割', '20', '100']];
  reports.TWTB8U.data.push(['113/07/10', '9101', '甲', '100', '50']);
  reports.TWT49U.data.push(event('9102', '113年01月01日', '2.00'));
  const { quotes } = await read(['9101', '9102']);
  assert.equal(quotes['9101'].opening, 125);
  assert.equal(quotes['9101'].cash, 12.5 + 5 / 8);
  assert.equal(quotes['9102'].opening, 950);
  assert.equal(quotes['9102'].cash, 10);
});

test('isolates duplicate, ambiguous, malformed, or capital reduction data rather than making up a return', async () => {
  const { read, reports } = fixture();
  reports.TWTAUU.data.push(['113/04/17', '9102', '退還股款']);
  reports.TWT49U.data.push(event('9101', '113年03月01日', '5'));
  const { quotes } = await read(['9101', '9102']);
  assert.equal(quotes['9102'].issue, '期間減資，暫不比較');
  assert.equal(quotes['9102'].name, '乙');
  assert.equal(quotes['9101'].name, '甲');
  assert.equal(quotes['9102'].cash, null);
  assert.equal(quotes['9101'].cash, null);
  reports.TWT49U.data = [event('9101', '113年02月30日', '1')];
  assert.equal((await read()).quotes['9101'].cash, null);
  reports.TWT49U.data = [event('9101', '113年04月02日', '1,2')];
  assert.equal((await read()).quotes['9101'].cash, null);
  reports.TWT49U.data = [event('9101', '113年04月02日', '2')];
  reports.TWTCAU.data = [['113/04/22', '9101', '甲', '分割', '100.00', '62.17']];
  assert.equal((await read()).quotes['9101'].cash, null);
});

test('OTC only requests the absent symbol, preserves a leading zero, and never treats combined rights as cash', async () => {
  const { read, reports, calls } = fixture();
  const code = '00991B';
  const rows = data => ({ status: 200, data: data.map(row => ({ stock_id: code, ...row })) });
  reports.TaiwanStockPrice = rows([{ date: '2023-11-30', close: 14.75 }, { date: '2024-12-02', close: 16 }]);
  reports.TaiwanStockSplitPrice = rows([]);
  reports.TaiwanStockCapitalReductionReferencePrice = rows([]);
  reports.TaiwanStockDividendResult = rows([
    { date: '2023-11-30', stock_or_cache_dividend: '除息', stock_and_cache_dividend: 20 },
    { date: '2024-02-13', stock_or_cache_dividend: '除息', stock_and_cache_dividend: .5 },
    { date: '2024-12-02', stock_or_cache_dividend: '息', stock_and_cache_dividend: .125 },
    { date: '2024-12-02', stock_id: '9999', stock_or_cache_dividend: '息', stock_and_cache_dividend: 25 },
  ]);
  assert.deepEqual((await read([code, code, '9101'])).quotes[code], { source: 'FinMind', close: 16, opening: 14.75, cash: .625 });
  const otc = calls.filter(call => call.origin === 'https://api.finmindtrade.com');
  assert.equal(otc.length, 4);
  for (const { key, query, options } of otc) {
    assert.deepEqual(query, { dataset: key, data_id: code, start_date: '2023-11-30', end_date: '2024-12-02' });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
  }
  reports.TaiwanStockDividendResult.data[1].stock_or_cache_dividend = '除權息';
  assert.equal((await read([code])).quotes[code].cash, null);
  reports.TaiwanStockDividendResult = rows([{ date: '2024-02-30', stock_or_cache_dividend: '除息', stock_and_cache_dividend: 1 }]);
  const partial = await read(['9101', code]);
  assert.equal(partial.quotes[code], undefined);
  assert.equal(partial.quotes['9101'].cash, 17.5);
  reports.TaiwanStockDividendResult = rows([{ date: '2024-12-02', stock_id: '9999', stock_or_cache_dividend: '息', stock_and_cache_dividend: 25 }]);
  assert.equal((await read([code])).quotes[code], undefined);
  reports.TaiwanStockDividendResult = rows([]);
  assert.equal((await read([code])).quotes[code].cash, 0);
});

test('rejects wrong closing dates, incomplete annual reports and missing distributions', async () => {
  const { read, reports } = fixture();
  reports['20231130'].date = '20231129';
  await assert.rejects(read(), /Unexpected closing date/);
  reports['20231130'].date = '20231130';
  reports.TWT49U.strDate = '20240101';
  await assert.rejects(read(), /Incomplete action report/);
  reports.TWT49U.strDate = range.startDate;
  reports.TWT49U.data = [];
  await assert.rejects(read(), /Missing distributions/);
});

test('retries a temporary exchange error only once, never rate limits or cancelled requests', async () => {
  const { read, reports, calls } = fixture();
  const latest = reports.latest;
  reports.latest = () => calls.length === 1 ? 502 : latest;
  assert.equal((await read()).quotes['9101'].cash, 17.5);
  assert.equal(calls.filter(c => c.key === 'latest').length, 2);
  calls.length = 0;
  reports.latest = 503;
  await assert.rejects(read(), /unavailable/);
  assert.equal(calls.length, 2);
  calls.length = 0;
  reports.latest = 429;
  await assert.rejects(read(), /unavailable/);
  assert.equal(calls.length, 1);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(read(['9101'], controller.signal), { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

test('directory keeps current listed and OTC names, ETFs and leading zeroes', async () => {
  const listing = (stock_id, stock_name, type, date) => ({ stock_id, stock_name, type, date });
  const rows = [listing('0050', '舊名', 'twse', '2024-01-01'), listing('0050', '新版', 'twse', '2026-01-01'),
    listing('00400A', '主動', 'twse', '2026-01-01'), listing('1234', '甲', 'tpex', '2025-12-31'),
    listing('5678', '已下市', 'twse', '2024-01-01'), listing('9999', '其他', 'other', '2026-01-01')];
  const result = await readDirectory(new AbortController().signal, async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(new URL(url).search, '?dataset=TaiwanStockInfo');
    return Response.json({ status: 200, data: rows });
  });
  assert.deepEqual(result.map(s => [s.code, s.name, s.market, s.etf]), [
    ['00400A', '主動', '上市', true], ['0050', '新版', '上市', true], ['1234', '甲', '上櫃', false],
  ]);
});

test('a timed-out annual report falls back to four contiguous periods', async () => {
  const { read, reports } = fixture();
  const original = reports.TWT49U;
  const periods = [];
  reports.TWT49U = ({ startDate, endDate }) => {
    if (startDate === range.startDate && endDate === range.endDate) throw new DOMException('timeout', 'AbortError');
    periods.push([startDate, endDate]);
    return { ...original, strDate: startDate, endDate, data: [event('9101', endDate, '1.25')] };
  };
  const result = await read();
  assert.equal(periods.length, 4);
  assert.equal(periods[0][0], range.startDate);
  assert.equal(periods[3][1], range.endDate);
  const time = date => Date.parse(date.replace(/^(....)(..)(..)$/, '$1-$2-$3'));
  for (let i = 1; i < periods.length; i++) {
    assert.equal(time(periods[i][0]) - time(periods[i-1][1]), 86400000);
  }
  assert.equal(result.quotes['9101'].cash, 5);
});
