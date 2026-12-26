import { useEffect, useRef, useState } from 'react';
import { Check, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { readDirectory, type Security } from '../lib/dividend-market';
import type { BudgetPlan } from './use-budget-plan';
import Dialog from './dialog';

const normalize = (text: string) => text.normalize('NFKC').toUpperCase().replaceAll('臺', '台').replace(/\s/g, '');
let directory: Security[] | undefined;

export function SecurityPicker({ inventory, plan, close }: {
  inventory?: Security[]; plan: BudgetPlan; close: () => void;
}) {
  const [data, setData] = useState(inventory ?? directory);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(plan.items);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('全部');
  const [limit, setLimit] = useState(40);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (data) return;
    const controller = new AbortController();
    readDirectory(controller.signal).then(items => {
      if (controller.signal.aborted) return;
      directory = items;
      setData(items);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [data, retry]);
  const inventoryCodes = new Set(inventory?.map(item => item.code));
  const keep = inventory ? pending.filter(item => !inventoryCodes.has(item.code)) : [];
  const selected = new Set(pending.map(item => item.code));
  const original = new Set(plan.items.map(item => item.code));
  const added = pending.filter(item => !original.has(item.code)).length;
  const removed = plan.items.length + added - pending.length;
  const query = normalize(search);
  const rows = (data ?? []).filter(item => (filter === '全部' || item.market === filter || (filter === 'ETF' && item.etf)) &&
    normalize(item.code + ' ' + item.name).includes(query));
  function reset() {
    setLimit(40);
    if (results.current) results.current.scrollTop = 0;
  }
  const title = inventory ? '從庫存選取' : '新增比較標的';
  return <Dialog followKeyboard title={title} close={close}>
    <h2>{title}</h2>
    <div className="pick-body">
      <label className="search-field"><Search size={18}/>
        <input aria-label="搜尋比較標的" placeholder="輸入股票代號或名稱" value={search}
          onChange={event => { setSearch(event.target.value); reset(); }}/>
        {search && <button aria-label="清除搜尋" onClick={() => { setSearch(''); reset(); }}><X size={17}/></button>}
      </label>
      <div className="pick-tabs">{['全部', 'ETF', '上市', '上櫃'].map(name =>
        <button key={name} aria-pressed={filter === name} onClick={() => { setFilter(name); reset(); }}>{name}</button>)}</div>
      <div className="pick-count">
        <span role="status">已選 {pending.length} 檔</span>
        <button disabled={pending.length === keep.length} onClick={() => setPending(keep)}>{inventory ? '清除庫存勾選' : '清空勾選'}</button>
      </div>
      <div className="pick-results" ref={results}>
        {failed ? <p role="alert">無法載入股票名錄。<button onClick={() => { setFailed(false); setRetry(retry + 1); }}>重新讀取</button></p>
          : !data ? <p role="status">正在讀取台股名錄…</p>
          : !rows.length && <p role="status">{inventory && !inventory.length ? '目前沒有台股庫存，可用「新增」搜尋。' : '找不到標的，試試其他代號或名稱。'}</p>}
        {rows.slice(0, limit).map(item => {
          const checked = selected.has(item.code);
          return <button key={item.code} className="pick-row" aria-pressed={checked}
            onClick={() => setPending(checked ? pending.filter(x => x.code !== item.code) : [...pending, item])}>
            <span>{item.code}</span><strong>{item.name}</strong><small>{item.market}</small>
            {checked ? <Check size={19}/> : <Plus size={18}/>}
          </button>;
        })}
        {limit < rows.length && <button className="plan-link" onClick={() => setLimit(limit + 40)}>顯示更多</button>}
      </div>
      <div className="pick-status">{!plan.list && '確認後另存為自選清單。'}{plan.custom ? '保留原有比例，新增標的預設 0%。' : plan.split && '變更後將平均分配。'}</div>
      <button className="plan-primary" disabled={!added && !removed}
        onClick={() => { plan.select(pending); close(); }}>{removed ? '確認變更' : added ? '確認加入 ' + added + ' 檔' : '請勾選標的'}</button>
    </div>
  </Dialog>;
}

export function ListManager({ plan, close }: { plan: BudgetPlan; close: () => void }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [name, setName] = useState('');
  const duplicate = plan.lists.some((list, i) => i !== editing && normalize(list.name) === normalize(name)) || name.trim() === '我的庫存';
  const lists = [{ name: '我的庫存' }, ...plan.lists];
  function save() {
    if (editing === null || !name.trim() || duplicate) return;
    const next = [...plan.lists];
    next[editing] = { ...(next[editing] ?? { items: [], weights: [] }), name: name.trim() };
    plan.update({ lists: next, active: editing });
    close();
  }
  return <Dialog followKeyboard title="管理自選清單" close={close}>
    <h2>管理自選清單</h2>
    <div className="list-manager">
      {editing !== null ? <form onSubmit={event => { event.preventDefault(); save(); }}>
        <label>清單名稱<input autoFocus maxLength={24} placeholder="例如 高股息" value={name} onChange={event => setName(event.target.value)}/></label>
        {duplicate && <p role="alert">這個清單名稱已使用。</p>}
        <button className="plan-primary" disabled={!name.trim() || duplicate}>{editing === plan.lists.length ? '建立清單' : '儲存名稱'}</button>
      </form> : deleting !== null ? <>
        <p>刪除「{plan.lists[deleting].name}」和這份清單的分配比例？</p>
        <button className="plan-primary danger" onClick={() => {
          const active = plan.active === deleting ? -1 : plan.active - Number(plan.active > deleting);
          plan.update({ lists: plan.lists.filter((_, i) => i !== deleting), active });
          close();
        }}>確認刪除</button>
      </> : <>
        {lists.map(({ name }, index) => {
          const id = index - 1;
          return <div key={id}>
            <button aria-pressed={plan.active === id} onClick={() => { plan.update({ active: id }); close(); }}>
              {name}{plan.active === id && <Check size={18}/>}</button>
            {id >= 0 && <>
              <button aria-label={'重新命名' + name} onClick={() => { setName(name); setEditing(id); }}><Pencil size={16}/></button>
              <button aria-label={'刪除' + name} onClick={() => setDeleting(id)}><Trash2 size={17}/></button>
            </>}
          </div>;
        })}
        <button className="plan-primary" onClick={() => setEditing(plan.lists.length)}><Plus size={18}/>建立新清單</button>
      </>}
    </div>
  </Dialog>;
}
