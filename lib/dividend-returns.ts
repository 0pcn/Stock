import { dividendCode, dividendStocks, type DividendEntry } from './dividend-metrics.mjs';
import type { MarketHistory } from './dividend-market';

type Row = (string | number | null)[];
export type Ranking = 'cashYield' | 'totalReturn' | 'costYield' | 'received' | 'annualCash' | 'requiredCapital';
export const incomeGoal = 10_000;

function numeric(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value: unknown) {
  const n = numeric(value);
  return n !== null && n > 0 ? n : null;
}

export function parseBudget(text: string) {
  const raw = text.trim().normalize('NFKC');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) return null;
  const n = Number(raw.replaceAll(',', ''));
  return Number.isSafeInteger(n) && n > 0 && n <= 1_000_000_000_000 ? n : null;
}

// Correct tiny floating-point errors at exact whole-share boundaries.
function quotient(amount: number, unit: number) {
  const count = amount / unit;
  const nearest = Math.round(count);
  return Math.abs(count - nearest) <= Number.EPSILON * count * 2 ? nearest : count;
}

export function simulateIncome(price: number | null, cash: number | null, budget: number | null) {
  const unit = positive(price);
  const dividend = cash !== null && Number.isFinite(cash) && cash >= 0 ? cash : null;
  const shares = unit && budget && Number.isSafeInteger(budget) && budget > 0 ? Math.floor(quotient(budget, unit)) : null;
  const spent = shares !== null && unit ? Math.round(shares * unit * 100) / 100 : null;
  const annualCash = shares !== null && dividend !== null ? shares * dividend : null;
  const requiredShares = dividend ? Math.ceil(quotient(incomeGoal, dividend)) : null;
  return {
    shares, spent, annualCash, requiredShares,
    monthlyCash: annualCash !== null ? annualCash / 12 : null,
    requiredCapital: requiredShares && unit ? Math.round(requiredShares * unit * 100) / 100 : null,
  };
}

export function isTaiwanStock(row: Row) {
  return (row[2] === '上市' || row[2] === '上櫃') && /^\d{4,6}[A-Z]?$/.test(dividendCode(row[0]));
}

// The sheet's cumulative P&L already includes sales AND dividends. Divide it
// by paid-in purchases, not by remaining inventory after a partial sale.
function personalPerformance(rows: Row[], holding: Row | undefined, dividends: number | null) {
  let paid = 0, proceeds = 0, shares = 0;
  for (const trade of rows) {
    const quantity = positive(trade[5]), amount = numeric(trade[9]);
    if (!quantity || !Number.isSafeInteger(quantity) || amount === null) return null;
    if (trade[4] === '買入' && amount > 0) {
      paid += amount;
      shares += quantity;
    } else if (trade[4] === '賣出') {
      proceeds += amount;
      shares -= quantity;
    } else return null;
  }
  if (!paid || shares !== (holding ? numeric(holding[3]) : 0)) return null;
  const profit = holding ? numeric(holding[12]) : dividends === null ? null : proceeds + dividends - paid;
  return profit === null ? null : { paid, profit, rate: profit / paid };
}

export function compareStocks({
  holdings, trades, entries, year, market, budget,
}: {
  holdings: Row[] | undefined;
  trades: Row[];
  entries: DividendEntry[] | undefined;
  year: string;
  market?: MarketHistory;
  budget: number | null;
}) {
  const positions = new Map((holdings ?? []).map(row => [dividendCode(row[0]), row]));
  const receipts = dividendStocks(entries ?? []);
  const history = new Map(receipts.map(stock => [stock.code, stock]));
  const scoped = dividendStocks((entries ?? []).filter(entry => year === 'all' || entry.year === year));
  const selected = new Map(scoped.map(stock => [stock.code, stock]));
  const ledger = new Map<string, Row[]>();
  for (const trade of trades) {
    const code = dividendCode(trade[1]);
    if (!ledger.has(code)) ledger.set(code, []);
    ledger.get(code)!.push(trade);
  }
  // Include non-payers and new positions. Retain prior recipients for the
  // history drill-down, even when the selected year has no matching record.
  return [...new Set([...positions.keys(), ...history.keys()])].map(code => {
    const holding = positions.get(code), stock = history.get(code), period = selected.get(code);
    const taiwan = holding && isTaiwanStock(holding);
    const quote = taiwan ? market?.quotes[code] : undefined;
    const close = positive(quote?.close), opening = positive(quote?.opening);
    const price = close ?? (taiwan ? positive(holding?.[5]) : null);
    const cost = holding ? positive(holding[4]) : null;
    const distribution = numeric(quote?.cash);
    const cash = opening && close && !quote?.issue && distribution !== null && distribution >= 0 ? distribution : null;
    const cashYield = cash !== null && close ? cash / close : null;
    const costYield = cash !== null && cost ? cash / cost : null;
    const totalReturn = cash !== null && close && opening ? (close - opening + cash) / opening : null;
    const received = entries ? (period?.amount ?? 0) : null;
    const lifetime = entries ? (stock?.amount ?? 0) : null;
    const name = [holding?.[1], stock?.name, quote?.name].find(candidate =>
      typeof candidate === 'string' && candidate.trim() && dividendCode(candidate) !== code);
    return {
      code, name: typeof name === 'string' ? name.trim() : code,
      held: !!holding, sold: !!holdings && !holding, count: period?.count ?? 0, received, lifetime,
      price, cost, quote, cash, cashYield, costYield, totalReturn,
      perTenThousand: cashYield === null ? null : cashYield * 10_000,
      sheetReturn: holding ? numeric(holding[14]) : null,
      performance: holdings ? personalPerformance(ledger.get(code) ?? [], holding, lifetime) : null,
      reason: !holding ? (holdings ? '已出清' : '庫存未讀取') : !taiwan ? '僅支援台股' :
        !quote ? '缺少行情' : quote.issue || (cash === null ? '資料不完整' : ''),
      ...simulateIncome(price, cash, budget),
    };
  });
}

export type ComparedStock = ReturnType<typeof compareStocks>[number];

export function rankStocks(stocks: ComparedStock[], sort: Ranking, hidden: boolean) {
  const direction = sort === 'requiredCapital' ? 1 : -1;
  const score = (stock: ComparedStock) => {
    if (sort === 'annualCash' && stock.shares === 0) return null;
    // Equally sized cash flows can differ by a floating-point rounding bit.
    return stock[sort] === null ? null : Number(stock[sort].toPrecision(14));
  };
  const sorted = stocks.filter(stock => stock.held || stock.count > 0).sort((a, b) => {
    // While hidden, even row order must not reveal a relative return or balance.
    if (!hidden) {
      const x = score(a), y = score(b);
      if (x !== y) {
        if (x === null) return 1;
        if (y === null) return -1;
        return (x - y) * direction;
      }
    }
    return Number(b.held) - Number(a.held) || a.code.localeCompare(b.code);
  });
  let rank = 0;
  return sorted.map((stock, index) => {
    if (hidden || score(stock) === null) return { stock, rank: null };
    if (!index || score(sorted[index - 1]) !== score(stock)) rank = index + 1;
    return { stock, rank };
  });
}
