import { useState } from 'react';
import type { PortfolioApi } from '../lib/portfolio-api';
import type { Security } from '../lib/dividend-market';
import { evenWeights, parseBudget } from '../lib/dividend-returns';

type Watchlist = { name: string; items: Security[]; weights: string[] };
type Plan = {
  budget: string; target: string; monthly: boolean; lists: Watchlist[];
  active: number; inventoryWeights?: { codes: string; values: string[] };
};
type Store = PortfolioApi['plannerStore'];
const defaults: Plan = { budget: '100,000', target: '10,000', monthly: false, lists: [], active: -1 };

function restore(store: Store): Plan {
  const plan: Plan = JSON.parse(store?.read() || 'null');
  if (!plan || !Array.isArray(plan.lists) || !Number.isInteger(plan.active) ||
      plan.active < -1 || plan.active >= plan.lists.length || typeof plan.monthly !== 'boolean' ||
      typeof plan.budget !== 'string' || typeof plan.target !== 'string') return defaults;
  for (const list of plan.lists) {
    if (typeof list.name !== 'string' || !Array.isArray(list.items) || !Array.isArray(list.weights) ||
        list.items.length !== list.weights.length || !list.weights.every(w => typeof w === 'string') ||
        !list.items.every(item => /^\d{4,6}[A-Z]?$/.test(item.code) && typeof item.name === 'string' &&
        ['上市', '上櫃'].includes(item.market))) return defaults;
  }
  return plan;
}

export function useBudgetPlan(inventory: Security[], store: Store) {
  const [plan, setPlan] = useState(() => {
    try { return restore(store); } catch { return defaults; }
  });
  const [failed, setFailed] = useState(false);
  const [split, setSplit] = useState(false);
  const list = plan.lists[plan.active];
  const items = list?.items ?? inventory;
  const codes = inventory.map(item => item.code).join(',');
  const saved = plan.inventoryWeights;
  const matched = saved && saved.codes === codes && Array.isArray(saved.values) &&
    saved.values.length === inventory.length && saved.values.every(w => typeof w === 'string');
  const weights = list?.weights ?? (matched ? saved.values : evenWeights(inventory.length));
  const goal = parseBudget(plan.target);
  function update(change: Partial<Plan>) {
    const next = { ...plan, ...change };
    setPlan(next);
    try {
      store?.write(JSON.stringify(next));
      setFailed(false);
    } catch { setFailed(true); }
  }
  const automatic = evenWeights(items.length);
  const custom = weights.some((weight, i) => weight !== automatic[i]);
  function replace(next: Watchlist) {
    if (list) update({ lists: plan.lists.map(l => l === list ? next : l) });
    else update({ lists: [...plan.lists, next], active: plan.lists.length });
  }
  function select(items: Security[]) {
    let name = list?.name ?? '我的自選';
    if (!list) {
      let n = 2;
      while (plan.lists.some(l => l.name === name)) name = '我的自選 ' + n++;
    }
    const previous = new Map((list?.items ?? inventory).map((item, i) => [item.code, weights[i]]));
    const next = custom ? items.map(item => previous.get(item.code) ?? '0') : evenWeights(items.length);
    replace({ name, items, weights: next });
  }
  function distribute(values: string[]) {
    if (list) replace({ ...list, weights: values });
    else update({ inventoryWeights: { codes, values } });
  }
  return {
    ...plan, list, items, weights, custom, failed, split, setSplit, update, select, distribute,
    goal: goal ? goal * (plan.monthly ? 12 : 1) : null,
  };
}
export type BudgetPlan = ReturnType<typeof useBudgetPlan>;
