'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDownWideNarrow, Calculator, ChevronDown, ChevronRight, CircleHelp, LoaderCircle, RefreshCw, Search, X } from 'lucide-react';
import { readDividendMarket, type DistributionCache, type MarketHistory } from '../lib/dividend-market';
import { parseBudget, rankStocks, type ComparedStock, type Ranking } from '../lib/dividend-returns';
import type { MarketCache } from '../lib/portfolio-api';
import Dialog from './dialog';

type FetchState = { key: string; history?: MarketHistory; failed: boolean; partial?: boolean };
function hasMissingQuotes(codes: string[], history: MarketHistory) {
  return codes.some(code => !history.quotes[code] || history.quotes[code].issue === '除權息資料待確認');
}
export function useDividendMarket(codes: string[], enabled: boolean, savedAt?: number, cache?: MarketCache) {
  const [state, setState] = useState<FetchState>();
  const reports = useRef<DistributionCache>(undefined);
  const [attempt, setAttempt] = useState(0);
  const symbols = [...new Set(codes)].sort().join(',');
  const key = [symbols, savedAt, attempt].join('/');
  const pending = enabled && !!symbols && state?.key !== key;

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    async function refresh() {
      const requested = symbols.split(',');
      const saved = await cache?.load().catch(() => undefined);
      if (controller.signal.aborted) return;
      const age = saved ? Date.now() - saved.savedAt : Infinity;
      const fresh = !attempt && age >= 0 && age < 15 * 60_000;
      const missing = fresh && saved ? requested.filter(code => hasMissingQuotes([code], saved.history)) : requested;
      if (saved) {
        if (!missing.length || !navigator.onLine) {
          setState({ key, history: saved.history, failed: !navigator.onLine });
          return;
        }
        setState({ key: '', history: saved.history, failed: false });
      }
      if (!navigator.onLine) throw new Error('Offline');
      let history = await readDividendMarket(missing, controller.signal, undefined, reports);
      if (controller.signal.aborted) return;
      if (saved && missing.length < requested.length) {
        if (history.start === saved.history.start && history.end === saved.history.end) {
          history.quotes = { ...saved.history.quotes, ...history.quotes };
        } else if (history.end >= saved.history.end) {
          history = await readDividendMarket(requested, controller.signal, undefined, reports);
        }
      }
      if (controller.signal.aborted) return;
      if (!Object.keys(history.quotes).length || (saved && history.end < saved.history.end)) throw new Error('Market history unavailable');
      const partial = hasMissingQuotes(requested, history);
      setState({ key, history, failed: false, partial });
      if (!partial) void cache?.save(history).catch(() => false);
    }
    void refresh().catch(() => {
      if (!controller.signal.aborted) setState(previous => ({ key, history: previous?.history, failed: true }));
    });
    return () => controller.abort();
  }, [pending, symbols, key, attempt, cache]);

  return {
    history: state?.history, loading: pending, failed: !pending && !!state?.failed, partial: !pending && !!state?.partial,
    refresh: () => { reports.current = undefined; setAttempt(n => n + 1); },
  };
}

export type MarketState = ReturnType<typeof useDividendMarket>;
type BudgetProps = { budget: string; onBudget: (budget: string) => void; hidden: boolean };
type StockProps = { stock: ComparedStock; hidden: boolean };
const sortNames: Record<Ranking, string> = {
  cashYield: '現金殖利率', totalReturn: '含息報酬率', costYield: '成本殖利率',
  received: '實領股利', annualCash: '年股息最高', requiredCapital: '所需本金最低',
};
const rankings: Ranking[] = ['cashYield', 'totalReturn', 'costYield', 'received'];
const simulations: Ranking[] = ['annualCash', 'requiredCapital', 'cashYield', 'totalReturn'];

export function dividendDisplay(hidden: boolean) {
  function amount(value: number | null, digits = 0, fixed = false) {
    if (hidden) return '••••';
    if (value === null) return '—';
    const small = value !== 0 && Math.abs(value) < 1;
    const precision = small ? Math.max(digits, 2, 1 - Math.floor(Math.log10(Math.abs(value)))) : digits;
    return value.toLocaleString('en-US', { minimumFractionDigits: fixed ? digits : 0, maximumFractionDigits: Math.min(20, precision) });
  }
  function rate(value: number | null, signed = false) {
    if (hidden) return '••••';
    if (value === null) return '—';
    return (signed && value > 0 ? '+' : '') + (value * 100).toFixed(2) + '%';
  }
  function tone(value: number | null) {
    return hidden || !value ? '' : value > 0 ? 'gain' : 'loss';
  }
  return { amount, rate, tone };
}

export function Budget({ budget, onBudget, hidden }: BudgetProps) {
  const value = parseBudget(budget);
  return <div className="income-budget">
    <label>
      <span>投入預算 <small>NT$</small></span>
      <input aria-label="投入預算" inputMode="numeric" autoComplete="off" maxLength={17}
        value={hidden ? '••••' : budget} disabled={hidden} aria-invalid={!hidden && value === null}
        onFocus={event => event.target.select()} onChange={event => onBudget(event.target.value)}
        onBlur={() => { if (value) onBudget(value.toLocaleString('en-US')); }}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/>
    </label>
    {!hidden && <div className="budget-choices">
      {[1, 5, 10, 50].map(n => <button key={n} aria-pressed={value === n * 10000}
        onClick={() => onBudget((n * 10000).toLocaleString('en-US'))}>{n} 萬</button>)}
    </div>}
    {hidden ? <p>顯示金額後即可調整預算。</p> : !value
      ? <p role="alert">請輸入 1 至 1 兆元的整數金額。</p>
      : <p>以 1 股為單位，按近一年配息換算，未扣稅費。</p>}
  </div>;
}

export function MarketPeriod({ status }: { status: MarketState }) {
  const { history, loading, failed, partial, refresh } = status;
  return <div className="market-period">
    <div role="status">
      {history && <span>近一年　{history.start.replaceAll('-', '/')} – {history.end.replaceAll('-', '/')}</span>}
      {loading && <span>正在讀取市場行情…</span>}
      {partial && <span className="market-notice">部分行情無法核對，可重新讀取。</span>}
      {failed && <span className="market-notice">{history ? '更新未完成，顯示上次行情。' : '市場行情暫時無法讀取，可重試或查看實領股利。'}</span>}
    </div>
    <button className="icon-button" aria-label="重新讀取市場行情" disabled={loading} onClick={refresh}>
      {loading ? <LoaderCircle size={16} className="spin"/> : <RefreshCw size={16}/>}
    </button>
  </div>;
}

function Method({ close }: { close: () => void }) {
  return <Dialog title="報酬率怎麼算" close={close}>
    <h2>報酬率怎麼算</h2>
    <dl className="return-formulas">
      <dt>現金殖利率</dt><dd>近一年每股現金股利 ÷ 最新收盤價。每萬元股息以此比例換算，方便比較相同本金的領息能力。</dd>
      <dt>成本殖利率</dt><dd>相同的每股股利 ÷ 你的每股平均成本。即使中途才買進，也會用整年的市場配息比較。</dd>
      <dt>近一年含息報酬率</dt><dd>（期末收盤價 − 期初收盤價 ＋ 每股現金股利）÷ 期初收盤價。期初遇休市取前一交易日，計入期間分割與無償配股，不含配息再投入、認購增資或稅費。</dd>
      <dt>實領股利與個人報酬</dt><dd>年度選單只篩選依除息日加總的個人實領股利。個人累計報酬率用含股利總損益除以歷次買入實付總額，包含已賣出部位，未年化。</dd>
      <dt>預算試算</dt><dd>依收盤價計算可買的完整股數，年股息除以 12 是月均值。依目標股息推算的股數向上取整。歷史配息與報酬不保證未來表現。</dd>
      <dt>資料來源</dt><dd>上市行情與除權息採證交所資料，其他台股透過 FinMind 查詢。期間缺價、減資或資料無法核對時不排名。已出清股票可查看實領股利。</dd>
    </dl>
  </Dialog>;
}

export function Metric({ label, value, tone = '' }: { label: string; value: string; tone?: string }) {
  return <span className="return-metric"><span>{label}</span><strong className={tone}>{value}</strong></span>;
}

export function StockRow({ stock, hidden, sort, rank, open, loading }: StockProps & {
  sort: Ranking; rank: number | null; open: () => void; loading: boolean;
}) {
  const { amount, rate, tone } = dividendDisplay(hidden);
  const simulate = stock.simulated;
  const receipts = !simulate && (!stock.held || sort === 'received');
  let primary = sortNames[sort];
  let main = rate(stock[sort], sort === 'totalReturn');
  if (receipts) {
    primary = '實領股利';
    main = amount(stock.received);
  } else if (sort === 'annualCash') {
    primary = '年股息';
    main = amount(stock.annualCash);
  } else if (sort === 'requiredCapital') {
    primary = '達標本金';
    main = amount(stock.requiredCapital, 2);
  }
  const reason = loading && (stock.held || simulate) && !stock.quote ? '' : stock.reason;
  return <button className="dividend-stock-row return-row" id={'dividend-stock-' + stock.code}
    aria-label={'查看' + stock.name + ' ' + stock.code + (simulate ? '試算明細' : '歷年股利')} aria-describedby={'metrics-' + stock.code} onClick={open}>
    <span className="return-row-top">
      {!hidden && <span className="return-rank">{rank ?? '–'}</span>}
      <span className="return-name"><strong>{stock.name}</strong>
        <span>{stock.code}{stock.sold ? ' · 已出清' : simulate
          ? ' · ' + (stock.quote ? '收盤 ' : '庫存現價 ') + amount(stock.price, 2)
          : !stock.held ? '' : sort === 'received' ? ' · ' + stock.count + ' 筆' : ' · 實領 ' + amount(stock.received)}</span>
      </span>
      <span className="return-primary"><span>{primary}</span>
        <strong className={sort === 'totalReturn' ? tone(stock.totalReturn) : ''}>{main}</strong>
      </span>
      <ChevronRight size={15} aria-hidden="true"/>
    </span>
    <span id={'metrics-' + stock.code}>
      <span className="sr-only">{primary} {main}</span>
      {(stock.held || simulate) && (simulate ? <span className="return-row-grid">
        <Metric label="可買股數" value={amount(stock.shares)}/>
        {sort !== 'annualCash' && <Metric label="年股息" value={amount(stock.annualCash)}/>}
        {sort === 'annualCash' && <Metric label="月均股息" value={amount(stock.monthlyCash)}/>}
        {sort === 'requiredCapital' ? <Metric label="所需股數" value={amount(stock.requiredShares)}/>
          : <Metric label="達標本金" value={amount(stock.requiredCapital, 2)}/>}
      </span> : stock.cash !== null && <span className="return-row-grid">
        {sort !== 'received' && <Metric label="每萬元股息" value={amount(stock.perTenThousand)}/>}
        {sort !== 'cashYield' && <Metric label="現金殖利率" value={rate(stock.cashYield)}/>}
        {sort !== 'costYield' && <Metric label="成本殖利率" value={rate(stock.costYield)}/>}
        {sort !== 'totalReturn' && <Metric label="含息報酬率" value={rate(stock.totalReturn, true)} tone={tone(stock.totalReturn)}/>}
      </span>)}
      {reason && !stock.sold && <span className="return-reason">{reason}</span>}
      {!hidden && simulate && stock.shares === 0 && <span className="return-reason">預算不足以買進 1 股</span>}
    </span>
  </button>;
}

export function ReturnSort({ sort, onSort, planner = false }: {
  sort: Ranking; onSort: (sort: Ranking) => void; planner?: boolean;
}) {
  return (
      <label className="return-sort">
        <ArrowDownWideNarrow size={16} aria-hidden="true"/>
        <span aria-hidden="true">{sortNames[sort]}</span>
        <ChevronDown size={16} aria-hidden="true"/>
        <select aria-label="股利排行排序" value={sort} onChange={event => onSort(event.target.value as Ranking)}>
          {(planner ? simulations : rankings).map(id => <option value={id} key={id}>{sortNames[id]}</option>)}
        </select>
      </label>
  );
}

export function DividendComparison({ stocks, sort, onSort, toggleSimulation, status, hidden, query, onQuery, open, empty }: {
  hidden: boolean;
  stocks: ComparedStock[]; sort: Ranking; onSort: (sort: Ranking) => void; status: MarketState;
  toggleSimulation: () => void;
  query: string; onQuery: (query: string) => void; open: (stock: ComparedStock) => void; empty: React.ReactNode;
}) {
  const [help, setHelp] = useState(false);
  const rows = rankStocks(stocks, sort, hidden).filter(({ stock }) =>
    (stock.code + ' ' + stock.name).toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="return-comparison" aria-label="股票報酬比較">
    <div className="return-toolbar">
      <h2>報酬排行</h2>
      <button className="icon-button" aria-label="報酬率怎麼算" onClick={() => setHelp(true)}><CircleHelp size={17}/></button>
      <button className="return-mode" id="open-budget" onClick={toggleSimulation}>
        <Calculator size={16}/>預算試算
      </button>
    </div>
    {stocks.some(s => s.held) && <MarketPeriod status={status}/>}
    <div className="return-filters">
      <label className="search-field"><Search size={17}/><input aria-label="搜尋股利股票" placeholder="名稱或代號" value={query} onChange={event => onQuery(event.target.value)}/>
        {query && <button aria-label="清除股利搜尋" onClick={() => onQuery('')}><X size={15}/></button>}
      </label>
      <ReturnSort sort={sort} onSort={onSort}/>
    </div>
    {hidden && <p className="dividend-date-note">已隱藏金額與排名，依股票代號排列。</p>}
    <section className="stock-list" aria-label="各股股利清單">
      {rows.map(({ stock, rank }) => <StockRow key={stock.code} stock={stock} hidden={hidden} sort={sort} rank={rank} loading={status.loading} open={() => open(stock)}/>)}
      {!rows.length && empty}
    </section>
    {help && <Method close={() => setHelp(false)}/>}
  </section>;
}

export function DividendPerformance({ stock, hidden, budget, onBudget, status, expanded, goal }: StockProps & BudgetProps & {
  status: MarketState; expanded: boolean; goal: number | null;
}) {
  const { amount, rate, tone } = dividendDisplay(hidden);
  return <div className="return-detail">
    {(stock.held || stock.simulated) && <>
      <section className="return-block" aria-label="近一年市場表現">
        <h2>近一年市場表現</h2>
        <MarketPeriod status={status}/>
        <div className="return-detail-grid">
          <Metric label="現金殖利率" value={rate(stock.cashYield)}/>
          {stock.held && <Metric label="成本殖利率" value={rate(stock.costYield)}/>}
          <Metric label="含息報酬率" value={rate(stock.totalReturn, true)} tone={tone(stock.totalReturn)}/>
          <Metric label={stock.quote ? '期末收盤價' : '庫存現價'} value={amount(stock.price, 2)}/>
          {stock.held && <Metric label="平均成本" value={amount(stock.cost, 2)}/>}
          <Metric label="每萬元股息" value={amount(stock.perTenThousand)}/>
        </div>
        {stock.reason && !status.loading && <p className="return-reason">{stock.reason}，暫不列入市場排名。</p>}
        {stock.quote && stock.cash !== null && <p className="return-caption">{stock.quote.source}　期初每股 {amount(stock.quote.opening, 4)} 元，期間每股配息 {amount(stock.cash, 4)} 元，已按期末股數換算。</p>}
      </section>
      <details className="return-block budget-detail" open={expanded || undefined}>
        <summary>預算試算</summary>
        <Budget budget={budget} onBudget={onBudget} hidden={hidden}/>
        <div className="return-detail-grid budget-result" aria-live="polite">
          <Metric label="可買股數" value={amount(stock.shares)}/>
          <Metric label="買入金額" value={amount(stock.spent, 2)}/>
          <Metric label="參考年股息" value={amount(stock.annualCash)}/>
          <Metric label="月均股息" value={amount(stock.monthlyCash)}/>
          <Metric label="達標所需股數" value={amount(stock.requiredShares)}/>
          <Metric label="達標所需本金" value={amount(stock.requiredCapital, 2)}/>
        </div>
        {!hidden && stock.shares === 0 && <p className="return-reason">預算不足以買進 1 股</p>}
        <p className="return-caption">年股息目標 {amount(goal)} 元。{!hidden && stock.cash === 0 && '近一年無現金配息，無法推算所需本金。'}</p>
      </details>
    </>}
    {(!stock.simulated || stock.held) && <section className="return-block" aria-label="我的累計投資報酬">
      <div className="personal-return">
        <h2>我的累計含息報酬率</h2>
        <strong className={tone(stock.performance?.rate ?? null)}>{rate(stock.performance?.rate ?? null, true)}</strong>
      </div>
      {stock.performance ? <>
        <div className="return-detail-grid budget-result">
          <Metric label="累計買入實付" value={amount(stock.performance.paid)}/>
          <Metric label="含息總損益" value={amount(stock.performance.profit)} tone={tone(stock.performance.profit)}/>
        </div>
        <p className="return-caption">含已賣出部位與歷年股利，以累計買入實付計算，未年化。</p>
      </> : <p className="return-caption">交易與庫存資料尚未核對完整，請同步後再查看。</p>}
      {stock.sheetReturn !== null && <p className="return-caption">庫存表以剩餘持有成本計算的含息報酬率為 {rate(stock.sheetReturn, true)}。</p>}
    </section>}
  </div>;
}
