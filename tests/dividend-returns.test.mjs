import test from 'node:test';
import assert from 'node:assert/strict';
import { dividendEntries } from '../lib/dividend-metrics.mjs';
import { allocate, evenWeights, compareStocks, parseBudget, rankStocks, simulateIncome } from '../lib/dividend-returns.ts';

const position = (code, price, cost, count = 1000) => [
  code, '標的' + code, '上市', count, cost, price, count * cost, count * price,
  0, 0, 0, 0, 0, 0, 0,
];
const transaction = (code, side, shares, amount) => ['2026/1/5', code, '股票', '上市', side, shares, 20, 20, 0, amount];
const fixture = {
  holdings: [position('0050', 105, 80), position('2330', 65, 25), position('00919', 40, 0)],
  trades: [],
  entries: dividendEntries([['代號'], [50, 'ETF', '2026/6/20', 2, 100, 200],
    ['0050', 'ETF', '2025/3/15', 1, 500, 500], ['2317', '已賣出', '2026/1/2', 5, 80, 400]]),
  year: '2026', budget: 10_000,
  market: { start: '2025-12-18', end: '2026-12-18', quotes: {
    '0050': { close: 100, opening: 125, cash: 8, source: '證交所' },
    '2330': { close: 60, opening: 50, cash: 3, source: '證交所' },
    '00919': { close: 40, opening: 32, cash: 0, source: '證交所' },
  } },
};

test('same-period cash and total returns use market distributions, even for a midyear purchase or an absent personal receipt', () => {
  const [etf, stock, zero, sold] = compareStocks(fixture);
  assert.equal(etf.received, 200);
  assert.equal(etf.lifetime, 700);
  assert.equal(etf.price, 100);
  assert.equal(etf.cashYield, .08);
  assert.equal(etf.costYield, .1);
  assert.equal(etf.totalReturn, -17 / 125);
  assert.equal(etf.perTenThousand, 800);
  assert.equal(stock.received, 0);
  assert.equal(stock.cashYield, .05);
  assert.equal(stock.costYield, .12);
  assert.equal(stock.totalReturn, .26);
  assert.equal(zero.cashYield, 0);
  assert.equal(zero.costYield, null);
  assert.equal(zero.totalReturn, .25);
  assert.equal(zero.requiredCapital, null);
  assert.equal(sold.sold, true);
  assert.equal(sold.received, 400);
  assert.equal(sold.totalReturn, null);
  assert.equal(sold.annualCash, null);
  const all = compareStocks({ ...fixture, year: 'all' })[0];
  assert.equal(all.received, 700);
  assert.equal(all.cashYield, etf.cashYield);
  assert.equal(all.totalReturn, etf.totalReturn);
});

test('rankings separate yield, personal cost, price appreciation, receipts, budget and a minimum principal goal', () => {
  const stocks = compareStocks(fixture);
  const order = sort => rankStocks(stocks, sort, false).map(r => [r.stock.code, r.rank]);
  assert.deepEqual(order('cashYield'), [['0050', 1], ['2330', 2], ['00919', 3], ['2317', null]]);
  assert.deepEqual(order('costYield'), [['2330', 1], ['0050', 2], ['00919', null], ['2317', null]]);
  assert.deepEqual(order('totalReturn'), [['2330', 1], ['00919', 2], ['0050', 3], ['2317', null]]);
  assert.deepEqual(order('received'), [['2317', 1], ['0050', 2], ['00919', 3], ['2330', 3]]);
  assert.deepEqual(order('annualCash').slice(0, 2), [['0050', 1], ['2330', 2]]);
  assert.deepEqual(order('requiredCapital').slice(0, 2), [['0050', 1], ['2330', 2]]);
  const reduced = compareStocks({ ...fixture, budget: 75 });
  assert.equal(rankStocks(reduced, 'annualCash', false)[0].stock.code, '2330');
  const hidden = rankStocks(stocks, 'received', true);
  assert.ok(hidden.every(row => row.rank === null));
  assert.deepEqual(hidden.map(r => r.stock.code), ['0050', '00919', '2330', '2317']);
});

test('a prior sale cannot inflate the cumulative rate or count the dividends twice', () => {
  const [holding] = fixture.holdings;
  const partial = [...holding];
  partial[3] = 100;
  partial[6] = 8000;
  partial[12] = 4000;
  partial[14] = .5;
  const trades = [transaction(50, '買入', 400, 32000), transaction('0050', '買入', 600, 48000),
    transaction(50, '賣出', 900, 75000), transaction('2317', '買入', 80, 4000), transaction('2317', '賣出', 80, 3200)];
  const [current, sold] = compareStocks({ ...fixture, holdings: [partial], trades });
  assert.deepEqual(current.performance, { paid: 80000, profit: 4000, rate: .05 });
  assert.equal(current.sheetReturn, .5);
  assert.deepEqual(sold.performance, { paid: 4000, profit: -400, rate: -.1 });
  assert.equal(compareStocks({ ...fixture, holdings: [partial], trades: trades.slice(1) })[0].performance, null);
  assert.equal(compareStocks({ ...fixture, holdings: undefined, trades })[0].sold, false);
});

test('missing market history never turns personal dividend records into a full-year estimate', () => {
  const missing = compareStocks({ ...fixture, market: undefined })[0];
  assert.equal(missing.received, 200);
  assert.equal(missing.shares, 95);
  for (const name of ['totalReturn', 'cashYield', 'costYield', 'annualCash', 'monthlyCash', 'requiredCapital']) {
    assert.equal(missing[name], null);
  }
  const notLoaded = compareStocks({ ...fixture, entries: undefined });
  assert.ok(notLoaded.every(stock => stock.received === null));
  const usa = position('USD', 15, 4); usa[2] = '美股';
  const [foreign] = compareStocks({ ...fixture, holdings: [usa] });
  assert.equal(foreign.shares, null);
  assert.equal(foreign.cashYield, null);
  assert.equal(foreign.reason, '僅支援台股');
});

test('budget rounds to purchasable shares, and target income rounds upwards even for fractional prices', () => {
  assert.deepEqual(simulateIncome(60, 3, 10_000), {
    shares: 166, spent: 9960, annualCash: 498, monthlyCash: 41.5, requiredShares: 3334, requiredCapital: 200040,
  });
  assert.equal(simulateIncome(25.64, 4.13, 100000).requiredCapital, 62100.08);
  assert.equal(simulateIncome(1000, 1, 50).annualCash, 0);
  assert.equal(simulateIncome(1000, 1, null).annualCash, null);
  assert.equal(simulateIncome(.07, 2, 7).shares, 100);
  assert.equal(simulateIncome(null, 5, 120).requiredCapital, null);
  assert.equal(simulateIncome(70, 0, 120).annualCash, 0);
  assert.equal(simulateIncome(70, 0, 120).requiredShares, null);
});
test('budget permits grouped and full-width NT dollar amounts, rejects bad or unsafe numbers', () => {
  assert.equal(parseBudget('100,000'), 100000);
  assert.equal(parseBudget(' ３５，０００ '), 35000);
  assert.equal(parseBudget('1,000,000,000,000'), 1e12);
  for (const text of ['', '-', '0', '1234,56', '-100', '1.5', '500a', '1e5', '9999999999999999999']) {
    assert.equal(parseBudget(text), null);
  }
});

test('floating-point ties share a rank and budgets below the cheapest share have no income winner', () => {
  const market = { ...fixture.market, quotes: {
    '0050': { close: 10, opening: 10, cash: .1, source: '證交所' },
    '2330': { close: 30, opening: 30, cash: .3, source: '證交所' },
    '00919': { close: 20, opening: 20, cash: -2, source: '證交所' },
  } };
  const tied = compareStocks({ ...fixture, budget: 30, market });
  assert.deepEqual(rankStocks(tied, 'annualCash', false).map(row => row.rank), [1, 1, null, null]);
  assert.equal(tied[2].cashYield, null);
  assert.equal(tied[2].totalReturn, null);
  const insufficient = compareStocks({ ...fixture, budget: 9, market });
  assert.ok(rankStocks(insufficient, 'annualCash', false).every(row => row.rank === null));
  assert.equal(rankStocks(insufficient, 'requiredCapital', false)[0].rank, 1);
});

test('a watchlist can mix held and never-owned symbols without inventing a cost basis', () => {
  const targets = [{ code: '0050', name: 'ETF' }, { code: '8888', name: '自選上櫃' }];
  const market = { ...fixture.market, quotes: { ...fixture.market.quotes,
    '8888': { close: 25, opening: 20, cash: 2, source: 'FinMind' } } };
  const stocks = compareStocks({ ...fixture, targets, market, goal: 60000 });
  assert.equal(stocks.length, 2);
  const extra = stocks[1];
  assert.equal(extra.name, '自選上櫃');
  assert.equal(extra.held, false);
  assert.equal(extra.sold, false);
  assert.equal(extra.costYield, null);
  assert.equal(extra.annualCash, 800);
  assert.equal(extra.requiredCapital, 750000);
  assert.equal(extra.requiredShares, 30000);
  assert.equal(rankStocks(stocks, 'totalReturn', false)[0].stock.code, '8888');
  assert.equal(simulateIncome(25, 2, 10000, null).requiredCapital, null);
});

test('portfolio weights reconcile whole-share spending and reject incomplete or invalid allocations', () => {
  const stocks = compareStocks(fixture).slice(0, 3);
  assert.deepEqual(evenWeights(3), ['33.34', '33.33', '33.33']);
  const plan = allocate(stocks, ['40', '30', '30'], 10001);
  assert.equal(plan.balanced, true);
  assert.deepEqual(plan.rows.map(row => row.shares), [40, 50, 75]);
  assert.equal(plan.spent, 10000);
  assert.equal(plan.remainder, 1);
  assert.equal(plan.income, 470);
  assert.equal(plan.yieldRate, .047);
  for (const bad of ['31', '29', '-1', '30.001', '', 'x']) {
    assert.equal(allocate(stocks, ['40','30', bad], 10001).income, null);
  }
  const missing = { ...stocks[2], cash: null, price: null };
  const group = [stocks[0], missing];
  assert.equal(allocate(group, ['50','50'], 10000).income, null);
  assert.equal(allocate(group, ['100','0'], 10000).income, 800);
  assert.equal(allocate(stocks, evenWeights(3), null).spent, null);
});
