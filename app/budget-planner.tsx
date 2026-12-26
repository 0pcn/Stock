'use client';

import { useState } from 'react';
import { ChevronDown, Columns2, ListChecks, Plus, Scale, Wallet, X } from 'lucide-react';
import type { Security } from '../lib/dividend-market';
import { allocate, evenWeights, parseBudget, rankStocks, type ComparedStock, type Ranking } from '../lib/dividend-returns';
import { Budget, dividendDisplay, MarketPeriod, Metric, ReturnSort, StockRow, type MarketState } from './dividend-comparison';
import { ListManager, SecurityPicker } from './budget-picker';
import type { BudgetPlan } from './use-budget-plan';

type Props = {
  plan: BudgetPlan; inventory: Security[]; stocks: ComparedStock[]; status: MarketState; hidden: boolean;
  open: (stock: ComparedStock) => void; sort: Ranking; onSort: (sort: Ranking) => void;
};

function Target({ plan, hidden }: Pick<Props, 'plan' | 'hidden'>) {
  const target = parseBudget(plan.target);
  return <div className="plan-target">
    <label>股息目標
      <select aria-label="股息目標週期" disabled={hidden} value={plan.monthly ? 'month' : 'year'}
        onChange={event => plan.update({ monthly: event.target.value === 'month' })}>
        <option value="year">每年</option><option value="month">月均</option>
      </select>
    </label>
    <label>
      <input aria-label="目標股息" inputMode="numeric" maxLength={17} disabled={hidden} autoComplete="off"
        value={hidden ? '••••' : plan.target} aria-invalid={!hidden && !target}
        onChange={event => plan.update({ target: event.target.value })}
        onFocus={event => event.target.select()}
        onBlur={() => { if (target) plan.update({ target: target.toLocaleString('en-US') }); }}/>
      元
    </label>
    {!hidden && !target && <p role="alert">請輸入 1 至 1 兆元的整數股息。</p>}
  </div>;
}

function Targets({ plan, inventory }: Pick<Props, 'plan' | 'inventory'>) {
  const [dialog, setDialog] = useState<'lists' | 'inventory' | 'search'>();
  const [all, setAll] = useState(false);
  const close = () => setDialog(undefined);
  const listName = plan.list?.name ?? '我的庫存';
  const folded = !all && plan.items.length > 5;
  return <section className="plan-targets" aria-label="比較標的">
    <div className="plan-heading">
      <button className="plan-list" aria-label={'管理自選清單，' + listName} onClick={() => setDialog('lists')}>
        <ListChecks size={19}/><strong>{listName}</strong><span>{plan.items.length}</span><ChevronDown size={16}/>
      </button>
      <button className="plan-add" onClick={() => setDialog('search')} aria-label="新增比較標的"><Plus size={17}/>新增</button>
    </div>
    <div className="plan-chips">
      {(folded ? plan.items.slice(0, 4) : plan.items).map(item =>
        <button key={item.code} aria-label={'移除 ' + item.code + ' ' + item.name}
          onClick={() => plan.select(plan.items.filter(i => i.code !== item.code))}>
          {item.code}<X size={14}/>
        </button>)}
      {plan.items.length > 5 && <button onClick={() => setAll(!all)} aria-expanded={all}>
        {folded ? '另 ' + (plan.items.length - 4) + ' 檔' : '收合'}
      </button>}
    </div>
    <div className="plan-tools">
      <button onClick={() => setDialog('inventory')}><Wallet size={16}/>從庫存選取</button>
      <button onClick={() => setDialog('lists')}>管理清單</button>
    </div>
    {dialog === 'lists' && <ListManager plan={plan} close={close}/>}
    {(dialog === 'search' || dialog === 'inventory') &&
      <SecurityPicker inventory={dialog === 'inventory' ? inventory : undefined} plan={plan} close={close}/>}
  </section>;
}

function Allocation({ plan, stocks, hidden }: Pick<Props, 'plan' | 'stocks' | 'hidden'>) {
  const { amount, rate } = dividendDisplay(hidden);
  const budget = parseBudget(plan.budget);
  const result = allocate(stocks, plan.weights, budget);
  const { rows, total, balanced, valid, income } = result;
  const monthly = income === null ? null : income / 12;
  const gap = income !== null && plan.goal ? Math.max(0, plan.goal - income) : null;
  function adjust(index: number, value: string) {
    const next = [...plan.weights];
    next[index] = value;
    plan.distribute(next);
  }
  const summary = (
    <section className="plan-total" aria-label="投資組合試算" aria-live="polite">
      <h2>組合年股息</h2>
      <strong>NT$ {amount(income, 2)}</strong>
      {!hidden && gap !== null && <p>{gap ? '距年股息目標還差 ' + amount(gap, 2) + ' 元' : '已達年股息目標'}</p>}
      <div className="return-detail-grid budget-result">
        <Metric label="月均股息" value={amount(monthly, 2)}/>
        <Metric label="組合殖利率" value={rate(result.yieldRate)}/>
        <Metric label="買入金額" value={amount(result.spent, 2)}/>
        <Metric label="剩餘資金" value={amount(result.remainder, 2)}/>
      </div>
      {!hidden && !balanced && <p>比例合計 100% 後顯示組合結果。</p>}
      {!hidden && balanced && budget && income === null && <p>部分行情不完整，請重新讀取或調整標的。</p>}
    </section>
  );
  return <section className="allocation-editor" aria-label="資金分配試算">
    <div className="plan-heading">
      <h2>分配比例</h2>
      <button className="plan-link" disabled={hidden} onClick={() => plan.distribute(evenWeights(stocks.length))}>
        <Scale size={16}/>平均分配
      </button>
    </div>
    {!hidden && <div className="weight-status" role="status">
      {valid && <div className="weight-track" aria-hidden="true">{rows.map(({stock, weight}, i) =>
        <i key={stock.code} className={'segment-' + i % 6} style={{ width: (weight ?? 0) / Math.max(10000, total) * 100 + '%' }}/>)}</div>}
      {!valid ? '請輸入 0 到 100 的比例，最多兩位小數。' : balanced ? '已分配 100%' :
        total < 10000 ? '還可分配 ' + (10000 - total) / 100 + '%' : '超出 ' + (total - 10000) / 100 + '%，請調整至 100%'}
    </div>}
    {rows.length > 4 && summary}
    <div className="weight-lines">
      {rows.map(({ stock, weight, limit, shares, annualCash }, i) =>
        <div key={stock.code} className="weight-line">
          <label>
            <i className={'segment-' + i % 6}/>
            <span>{stock.name}<small>{stock.code} · 分配 {amount(limit)} 元</small></span>
            <input inputMode="decimal" aria-label={stock.code + ' 分配比例'} maxLength={6} autoComplete="off"
              disabled={hidden} value={hidden ? '••••' : plan.weights[i]} aria-invalid={!hidden && weight === null}
              onFocus={event => event.target.select()} onChange={event => adjust(i, event.target.value)}/>%
          </label>
          <p>可買 {amount(shares)} 股<span>年股息 {amount(annualCash)} 元</span></p>
          {stock.reason && <small>{stock.reason}</small>}
        </div>)}
    </div>
    {rows.length <= 4 && summary}
    <p className="plan-note">分配金額取整至元，各檔按整股數買入。組合殖利率以年股息除以實際買入金額計算。</p>
  </section>;
}

export default function BudgetPlanner({ plan, inventory, stocks, status, hidden, open, sort, onSort }: Props) {
  const rows = plan.split ? [] : rankStocks(stocks, sort, hidden);
  return <div className="budget-planner return-comparison">
    <div className="segmented-control" aria-label="試算模式">
      <button className={!plan.split ? 'selected' : ''} aria-pressed={!plan.split} onClick={() => plan.setSplit(false)}>
        <Columns2 size={16}/>同額比較
      </button>
      <button className={plan.split ? 'selected' : ''} aria-pressed={plan.split} onClick={() => plan.setSplit(true)}>
        <Scale size={17}/>資金分配
      </button>
    </div>
    <div className="plan-inputs">
      <Budget budget={plan.budget} onBudget={budget => plan.update({ budget })} hidden={hidden}/>
      <Target plan={plan} hidden={hidden}/>
    </div>
    {plan.failed && <p role="alert">此裝置無法保存試算，請在離開前確認瀏覽器儲存設定。</p>}
    <Targets plan={plan} inventory={inventory}/>
    {!stocks.length ? <p className="plan-empty">按「新增」搜尋台股或 ETF，也可以從庫存勾選。</p> : <>
      <MarketPeriod status={status}/>
      {plan.split ? <Allocation plan={plan} stocks={stocks} hidden={hidden}/> : <>
        <div className="plan-heading"><h2>試算結果</h2><ReturnSort sort={sort} onSort={onSort} planner/></div>
        <p className="plan-note">{hidden ? '已隱藏金額與排名。' : '每檔各投入相同預算。達標本金按目標股息換算。'}</p>
        <section className="stock-list" aria-label="同額比較結果">
          {rows.map(({stock, rank}) => <StockRow key={stock.code} stock={stock} hidden={hidden} sort={sort}
            rank={rank} loading={status.loading} open={() => open(stock)}/>)}
        </section>
      </>}
    </>}
    <p className="plan-note">月均股息為年股息除以 12。歷史配息與報酬不保證未來收益。</p>
  </div>;
}
