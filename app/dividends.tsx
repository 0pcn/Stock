'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ChevronDown, ChevronRight, Flower2, LoaderCircle, X } from 'lucide-react';
import { dividendCode, dividendEntries, dividendMonths, dividendStocks, dividendTotal, type DividendEntry } from '../lib/dividend-metrics.mjs';
import { compareStocks, isTaiwanStock, parseBudget, type Ranking } from '../lib/dividend-returns';
import BudgetPlanner from './budget-planner';
import { useBudgetPlan } from './use-budget-plan';
import type { Security } from '../lib/dividend-market';
import type { MarketCache, PortfolioApi } from '../lib/portfolio-api';
import { DividendComparison, dividendDisplay, DividendPerformance, useDividendMarket } from './dividend-comparison';

type Rows = (string | number | null)[][];
type Props = {
  planner: boolean; openPlanner: () => void; store?: PortfolioApi['plannerStore'];
  rows: Rows; holdings?: Rows; trades: Rows; holdingsAt?: number; marketCache?: MarketCache;
  hidden: boolean; loading?: boolean; at?: string; exportCSV: () => void;
};
export default function Dividends({ planner, openPlanner, store, rows, holdings, trades, holdingsAt, marketCache, hidden, loading, at, exportCSV }: Props) {
  const entries = useMemo(() => dividendEntries(rows), [rows]);
  const years = [...new Set(entries.map(entry => entry.year))].sort().reverse();
  const [chosenYear, setChosenYear] = useState('');
  const year = chosenYear === 'all' || years.includes(chosenYear) ? chosenYear : years[0] || 'all';
  const [mode, setMode] = useState<'months' | 'stocks'>(planner ? 'stocks' : 'months');
  const [month, setMonth] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [ranking, setRanking] = useState<Ranking>('cashYield');
  const [simulation, setSimulation] = useState<Ranking>('annualCash');
  const returnView = useRef<{ scroll: number; id: string } | null>(null);
  const planOrigin = useRef<number | null>(null);
  const inventory = useMemo<Security[]>(() => (holdings ?? []).filter(isTaiwanStock).map(row => {
    const code = dividendCode(row[0]);
    return { code, name: String(row[1] || code), market: row[2] === '上市' ? '上市' : '上櫃', etf: code.startsWith('00') };
  }), [holdings]);
  const plan = useBudgetPlan(inventory, store);
  const budget = plan.budget;
  const setBudget = (budget: string) => plan.update({ budget });
  useLayoutEffect(() => {
    if (planner) {
      planOrigin.current = window.scrollY;
      window.scrollTo({ top: 0, behavior: 'auto' });
      document.getElementById('budget-title')?.focus({ preventScroll: true });
    } else if (planOrigin.current !== null) {
      setCode(null);
      setMode('stocks');
      returnView.current = null;
      document.getElementById('open-budget')?.focus({ preventScroll: true });
      window.scrollTo({ top: planOrigin.current, behavior: 'auto' });
      planOrigin.current = null;
    }
  }, [planner]);
  const scoped = entries.filter(entry => year === 'all' || entry.year === year);
  const months = dividendMonths(scoped);
  const stocks = dividendStocks(scoped);
  const comparing = planner || mode === 'stocks' || !!code;
  const symbols = inventory.map(item => item.code);
  if (planner) symbols.push(...plan.items.map(item => item.code));
  const market = useDividendMarket(symbols, comparing, holdingsAt, marketCache);
  const comparisons = comparing ? compareStocks({
    holdings, trades, targets: planner ? plan.items : undefined, goal: plan.goal, entries: at ? entries : undefined, year, market: market.history, budget: parseBudget(budget),
  }) : [];
  const history = entries.filter(entry => entry.code === code);
  const stock = comparisons.find(item => item.code === code);
  const stockYears = [...new Set(history.map(entry => entry.year))].sort().reverse();
  const maximumYear = Math.max(1, ...stockYears.map(item => dividendTotal(history.filter(entry => entry.year === item))));
  const maximumMonth = Math.max(1, ...months.map(item => item.amount));
  const chartStep = 10 ** Math.floor(Math.log10(maximumMonth));
  const chartMaximum = Math.ceil(maximumMonth / chartStep) * chartStep;
  const monthlyEntries = scoped.filter(entry => month === null || entry.month === month);
  const { amount } = dividendDisplay(hidden);
  const fmt = (value: number, decimals = 0) => amount(value, decimals, true);
  const scopeLabel = year === 'all' ? '歷年' : `${year} 年`;
  const axisLabel = (value: number) => hidden ? '••••' : value >= 10000 ? `${(value / 10000).toLocaleString('en-US', { maximumFractionDigits: 1 })}萬` : fmt(value);

  useLayoutEffect(() => {
    if (code) { window.scrollTo({ top: 0, behavior: 'auto' }); document.getElementById('dividend-stock-title')?.focus({ preventScroll: true }); }
    else if (returnView.current) {
      const view = returnView.current; returnView.current = null;
      document.getElementById(view.id)?.focus({ preventScroll: true }); window.scrollTo({ top: view.scroll, behavior: 'auto' });
    }
  }, [code]);
  function openStock(entry: { code: string }, id: string) { returnView.current = { scroll: window.scrollY, id }; setCode(entry.code); }
  const empty = (title: string, text: string) => <div className="empty-state">{loading ? <LoaderCircle size={26} className="spin"/> : <Flower2 size={27}/>}<strong>{loading ? '正在整理股利' : title}</strong><p>{text}</p></div>;
  const record = (entry: DividendEntry, clickable = true) => {
    const content = <><span className="holding-identity"><strong>{entry.name}</strong><span>{entry.code}<i/><time dateTime={entry.date}>{entry.date}</time> 除息</span><small>每股 {fmt(entry.perShare, 4)} · 持有 {fmt(entry.shares)} 股</small></span><span className="holding-numbers"><strong>{fmt(entry.amount)}</strong><small>實際領到{clickable && <ChevronRight size={12}/>}</small></span></>;
    return clickable ? <button key={entry.id} id={`dividend-record-${entry.id}`} className="holding-row dividend-record" aria-label={`查看${entry.name} ${entry.code}歷年股利`} onClick={() => openStock(entry, `dividend-record-${entry.id}`)}>{content}</button> : <div key={entry.id} className="holding-row dividend-record">{content}</div>;
  };

  return <div className="dividends-view">
    {code ? <>
      <button className="text-button dividend-back" onClick={() => setCode(null)}><ArrowLeft size={17}/>{planner ? '返回試算結果' : '返回股利總覽'}</button>
      <div className="dividend-stock-heading"><span className="dividend-icon"><Flower2 size={23}/></span><div><h2 id="dividend-stock-title" tabIndex={-1}>{stock?.name || code}</h2><p>{code} · {planner ? '試算明細' : '歷年股利'}</p></div></div>
      {(!planner || stock?.held || history.length > 0) && <section className="dividend-summary" aria-label="單股歷年股利摘要"><span>歷年累計股利</span><strong><small>NT$</small>{at ? fmt(dividendTotal(history)) : '—'}</strong><p>{stockYears.length} 個年度 · {history.length} 筆配息{stock?.sold && ' · 已出清'}</p></section>}
      {stock && <DividendPerformance stock={stock} hidden={hidden} status={market} budget={budget} onBudget={setBudget} expanded={planner} goal={plan.goal}/>}
      {(!planner || stock?.held || history.length > 0) && <>
      <div className="section-heading outside"><h2>每年領到多少</h2><span>新台幣</span></div>
      <p className="dividend-date-note">依除息年度加總，展開查看每筆明細。</p>
      <section className="dividend-year-history" aria-label="單股歷年股利">
        {stockYears.map((item, index) => {
          const records = history.filter(entry => entry.year === item), amount = dividendTotal(records);
          return <details key={`${code}-${item}`} className="dividend-year-card" open={index === 0 ? true : undefined}>
            <summary><span className="dividend-year-label"><strong>{item} 年</strong><small>{records.length} 筆配息</small></span><span className="dividend-year-amount"><strong>{fmt(amount)}</strong><span className="dividend-year-track" aria-hidden="true"><i style={{ width: hidden ? '0%' : `${Math.max(0, amount) / maximumYear * 100}%` }}/></span></span><ChevronDown size={17}/></summary>
            <div className="dividend-year-records">{records.map(entry => record(entry, false))}</div>
          </details>;
        })}
        {!history.length && empty(at ? '這檔股票尚無實領紀錄' : '股利資料尚未讀取', '同步後即可查看個人股利紀錄。')}
      </section></>}
    </> : planner ? <BudgetPlanner plan={plan} inventory={inventory.map(item => {
      const name = market.history?.quotes[item.code]?.name;
      return name && /^\d+$/.test(item.name) ? { ...item, name } : item;
    })} stocks={comparisons} status={market}
      hidden={hidden} sort={simulation} onSort={setSimulation} open={item => openStock(item, 'dividend-stock-' + item.code)}/> : <>
      <div className="segmented-control" aria-label="股利檢視">
        <button className={mode === 'months' ? 'selected' : ''} aria-pressed={mode === 'months'} onClick={() => setMode('months')}>每月總覽</button>
        <button className={mode === 'stocks' ? 'selected' : ''} aria-pressed={mode === 'stocks'} onClick={() => setMode('stocks')}>依股票看</button>
      </div>
      <div className="dividend-toolbar"><label><span className="sr-only">股利年度</span><select aria-label="股利年度" value={year} onChange={event => { setChosenYear(event.target.value); setMonth(null); }}><option value="all">全部年度</option>{years.map(item => <option value={item} key={item}>{item} 年</option>)}</select></label>
        {mode === 'stocks' && <span className="return-received">實領股利 <strong>{at ? fmt(dividendTotal(scoped)) : '—'}</strong> 元</span>}
        <button className="icon-button" aria-label="匯出股利記錄" onClick={exportCSV}><ArrowDownToLine size={18}/></button>
      </div>
      {mode === 'months' && <section className="dividend-summary" aria-label="股利摘要"><span><Flower2 size={17}/>{scopeLabel}累計股利</span><strong><small>NT$</small>{at ? fmt(dividendTotal(scoped)) : '—'}</strong><p>{stocks.length} 檔股票 · {scoped.length} 筆配息</p></section>}
      {mode === 'months' ? <>
        <div className="section-heading outside"><h2>{year === 'all' ? '歷年同月份合計' : '1–12 月股利'}</h2><span>全部股票加總</span></div>
        <p className="dividend-date-note">依除息月份統計，非實際入帳月份。</p>
        <section className="dividend-month-chart" aria-label="每月股利總額">
          <div className="dividend-chart-scale" aria-hidden="true">{[chartMaximum, chartMaximum / 2, 0].map(value => <span key={value}>{at ? axisLabel(value) : '—'}</span>)}</div>
          <div className="dividend-chart-plot"><div className="dividend-chart-grid" aria-hidden="true"><i/><i/><i/></div><div className="dividend-chart-columns">{months.map(item => <button key={item.month} className={`dividend-month${month === item.month ? ' selected' : ''}`} aria-label={`${item.month}月股利`} aria-describedby={`dividend-month-value-${item.month}`} aria-pressed={month === item.month} disabled={!at} title={`${item.month} 月：${at ? fmt(item.amount) : '—'}`} onClick={() => setMonth(month === item.month ? null : item.month)}><span className="dividend-bar-track" aria-hidden="true"><i style={{ height: hidden ? '0%' : `${Math.max(0, item.amount) / chartMaximum * 100}%` }}/></span><span className="dividend-month-label">{item.month}</span><strong className="sr-only" id={`dividend-month-value-${item.month}`}>{at ? fmt(item.amount) : '—'}</strong></button>)}</div></div>
          <p className="dividend-chart-hint">點選月份查看明細<span>月份</span></p>
        </section>
        <div className="section-heading outside dividend-record-heading"><h2>{month === null ? `${scopeLabel}配息明細` : `${month} 月配息明細`} <small>{monthlyEntries.length} 筆</small></h2>{month !== null && <button className="text-button" onClick={() => setMonth(null)}>清除月份<X size={13}/></button>}</div>
        {month !== null && <p className="dividend-month-total">{scopeLabel} {month} 月合計 <strong>{fmt(dividendTotal(monthlyEntries))}</strong></p>}
        <section className="stock-list" aria-label="股利配息明細">{monthlyEntries.map(entry => record(entry))}{!monthlyEntries.length && empty(!at ? '股利資料尚未讀取' : month ? `${month} 月沒有股利紀錄` : '目前沒有股利紀錄', '這裡顯示試算表既有紀錄，不預估未來配息。')}</section>
      </> : <DividendComparison stocks={comparisons} sort={ranking} onSort={setRanking}
        toggleSimulation={openPlanner} status={market}
        hidden={hidden} query={query} onQuery={setQuery}
        open={item => openStock(item, 'dividend-stock-' + item.code)}
        empty={empty(query ? '沒有符合條件的股票' : '目前沒有可比較的股票', query ? '試試其他股票名稱或代號。' : '同步後，就能查看各股的股利紀錄。')}/>}
    </>}
    {!planner && <p className="data-caption dividend-source-note">實領股利依試算表「實際領到股利」加總，日期採除息日。<br/>{mode === 'stocks' || code ? '市場比較採最近一年資料，歷史配息不保證未來收益。' : '與庫存表可能有四捨五入差異。'}{at && <><br/>股利最後讀取 {at}</>}</p>}
  </div>;
}
