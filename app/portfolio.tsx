'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { serverApi, type PortfolioApi, type Connection } from '../lib/portfolio-api';
import { createHoldingNavigation, type HoldingNavigation, type HoldingReturnContext } from '../lib/holding-navigation.mjs';
import { unrealizedPosition } from '../lib/holding-metrics.mjs';
import Dialog from './dialog';
import TransactionDialog from './transaction-dialog';
import Dividends from './dividends';
import { rowsFrom } from '../lib/portfolio-snapshot.mjs';
import { ArrowLeft, ArrowDownToLine, ArrowLeftRight, ArrowUpRight, ChartNoAxesCombined, Check, ChevronRight, Eye, EyeOff, Flower2, Info, Leaf, LoaderCircle, LogOut, Plus, RefreshCw, Search, Settings, ShieldCheck, Smartphone, Wallet, X } from 'lucide-react';

type Row = (string | number | null)[];
type Source = { rows: Row[]; loading: boolean; error: string; status?: string; at?: string; savedAt?: number; savedLocally?: boolean; retryAt?: number };
type Tab = 'holdings' | 'overview' | 'transactions' | 'dividends' | 'settings';
const sourceNames: Record<string, string> = { holdings: '庫存總覽', realized: '已實現損益', transactions: '交易記錄', dividends: '股利記錄', settings: '設定' };
const sheetURL = 'https://docs.google.com/spreadsheets/d/1RH2r6Hx_y6-AuzZ_XXRw5dmVSnUqoUK2IfmtJF15w70/edit';
const navigation = [
  { id: 'holdings', label: '庫存', title: '我的庫存', icon: Wallet },
  { id: 'overview', label: '分析', title: '資產分析', icon: ChartNoAxesCombined },
  { id: 'transactions', label: '交易', title: '交易記錄', icon: ArrowLeftRight },
  { id: 'dividends', label: '股利', title: '股利與報酬', icon: Flower2 },
  { id: 'settings', label: '我的', title: '我的帳戶', icon: Settings },
] as const;
const palette = ['#426d58', '#99b38f', '#ccbc8b', '#899fac', '#b49eb2', '#ccd0c1'];
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : 0;
const money = (value: number, decimals = 0) => value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${money(Math.abs(value))}`;
const percent = (value: number) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
const normalizeCode = (value: unknown) => ({ '50': '0050', '56': '0056', '713': '00713', '919': '00919', '935': '00935', '9816': '009816' } as Record<string, string>)[String(value)] || String(value ?? '');
const stockName = (value: unknown) => typeof value === 'number' ? normalizeCode(value) : String(value ?? '');
const records = (rows: Row[]) => rows.slice(1).filter(row => row.some(value => value !== null && value !== '') && !String(row[0]).includes('合計'));
function sheetDate(value: unknown, time = false) { return typeof value === 'number' ? new Date(Math.round((value - 25569) * 86400000)).toISOString().slice(0, time ? 16 : 10).replace('T', ' ') : value ? String(value) : '—'; }
function transactionDay(value: unknown) {
  const date = sheetDate(value);
  const match = date.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : date;
}
const readTime = (time: number) => new Date(time).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function GoogleMark() { return <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-1.99 3.02v2.51h3.23c1.89-1.74 2.98-4.3 2.98-7.36Z"/><path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.42l-3.23-2.51c-.9.6-2.04.97-3.39.97-2.6 0-4.81-1.76-5.6-4.12H3.06v2.59A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.4 13.92a6 6 0 0 1 0-3.84V7.49H3.06a10 10 0 0 0 0 9.02l3.34-2.59Z"/><path fill="#EA4335" d="M12 5.96c1.47 0 2.79.51 3.83 1.51l2.88-2.87A9.62 9.62 0 0 0 12 2a10 10 0 0 0-8.94 5.49l3.34 2.59A5.99 5.99 0 0 1 12 5.96Z"/></svg>; }
function Empty({ loading, title, text }: { loading?: boolean; title: string; text?: string }) { return <div className="empty-state">{loading ? <LoaderCircle className="spin" size={26}/> : <Wallet size={28}/>}<strong>{title}</strong>{text && <p>{text}</p>}</div>; }


export default function Portfolio({ api = serverApi, baseUrl = '/' }: { api?: PortfolioApi; baseUrl?: string }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [planner, setPlanner] = useState(false);
  const [tab, setTab] = useState<Tab>('holdings');
  const [data, setData] = useState<Record<string, Source>>({});
  const [query, setQuery] = useState('');
  const [market, setMarket] = useState('全部');
  const [sort, setSort] = useState('value');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState(false);
  const [includeDiv, setIncludeDiv] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [analysisTab, setAnalysisTab] = useState('allocation');
  const [holdingCode, setHoldingCode] = useState<string | null>(null);
  const holdingNavigation = useRef<HoldingNavigation | null>(null);
  const returnPosition = useRef<HoldingReturnContext | null>(null);
  const [tradeDetail, setTradeDetail] = useState<Row | null>(null);
  const [transactionOpen, setTransactionOpen] = useState(false);
  const [install, setInstall] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [toast, setToast] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [renewalDialog, setRenewalDialog] = useState(false);
  const [syncPhase, setSyncPhase] = useState<'prices' | 'data' | null>(null);
  const [syncError, setSyncError] = useState('');
  const syncLock = useRef(false);
  const generation = useRef(0);
  const savedGeneration = useRef(0);
  const renewalOffered = useRef(false);
  const updatesPrices = Boolean(connection?.priceRefreshConfigured);

  async function checkSession(loadSaved = false) {
    const version = generation.current;
    const savedVersion = savedGeneration.current;
    setChecking(true); setAuthError('');
    try {
      const [result, saved] = await Promise.all([api.status(), loadSaved ? api.saved?.() : undefined]);
      if (!['local', 'hosted', 'pages'].includes(result.mode) || typeof result.connected !== 'boolean') throw new Error();
      if (version === generation.current || (loadSaved && savedVersion === savedGeneration.current)) {
        const session = version === generation.current ? result : { ...result, connected: false };
        setConnection(session);
        if (saved) {
          setData(Object.fromEntries(Object.entries(saved.sources).map(([source, entry]) => [source, { rows: entry.rows, savedAt: entry.savedAt, at: readTime(entry.savedAt), loading: false, error: '', savedLocally: saved.persisted }])));
          const setting = saved.sources.settings?.rows.find(row => row[0] === '含股利模式');
          if (setting) setIncludeDiv(setting[1] === '是');
        }
        return session;
      }
    } catch { if (version === generation.current) setAuthError('目前無法確認登入狀態，請確認網路後再試一次。'); }
    finally { if (version === generation.current || (loadSaved && savedVersion === savedGeneration.current)) setChecking(false); }
  }
  function clearSession(signInPath?: string, keepSaved = Boolean(api.saved)) {
    generation.current++;
    setData(previous => keepSaved ? Object.fromEntries(Object.entries(previous).map(([key, source]) => [key, { ...source, loading: false }])) : {});
    if (!keepSaved) { setPlanner(false); savedGeneration.current++; setRenewalDialog(false); holdingNavigation.current?.reset(); setHoldingCode(null); setTradeDetail(null); setTransactionOpen(false); setFiltersOpen(false); setConnectionInfo(false); setInstall(false); setTab('holdings'); setQuery(''); setMarket('全部'); }
    setConnection(previous => previous ? { ...previous, connected: false, ...(signInPath ? { signInPath } : {}) } : null);
    setChecking(false); setSyncError(''); setSyncPhase(null);
  }
  async function readSource(key: string) {
    const version = generation.current;
    setData(previous => ({ ...previous, [key]: { ...previous[key], rows: previous[key]?.rows || [], loading: true, error: '' } }));
    try {
      const result: any = await api.read(key);
      if (version !== generation.current) return false;
      if (result.status === 'reauthentication_required') { setAuthNotice('Google 授權已到期，仍可查看上次庫存；更新時再授權即可。'); clearSession(result.signInPath); return false; }
      if (result.status !== 'success') {
        setData(previous => ({ ...previous, [key]: { ...previous[key], loading: false, error: result.message || '同步未完成，請稍後重試。', status: result.status, retryAt: result.retryAfterMs ? Date.now() + result.retryAfterMs : undefined } })); return false;
      }
      const rows = rowsFrom(result.result);
      const savedAt = result.savedAt || Date.now();
      setData(previous => ({ ...previous, [key]: { rows, loading: false, error: '', savedAt, at: readTime(savedAt), savedLocally: result.savedLocally } }));
      if (key === 'settings') { const setting = rows.find(row => row[0] === '含股利模式'); if (setting) setIncludeDiv(setting[1] === '是'); }
      return true;
    } catch {
      if (version === generation.current) setData(previous => ({ ...previous, [key]: { ...previous[key], rows: previous[key]?.rows || [], loading: false, error: navigator.onLine ? '暫時無法同步，請再試一次。' : '目前離線，恢復網路後即可查看最新資料。' } }));
      return false;
    }
  }
  async function refreshAuthorized(session = connection) {
    if (!session?.connected || syncLock.current || Object.values(data).some(source => source.loading)) return;
    const prices = Boolean(session.priceRefreshConfigured);
    syncLock.current = true; setSyncPhase(prices ? 'prices' : 'data'); setSyncError(''); setAuthNotice('');
    const version = generation.current;
    try {
      if (!prices) {
        const reads = await Promise.all(Object.keys(sourceNames).map(key => readSource(key)));
        if (version !== generation.current) return;
        if (reads.every(Boolean)) setToast('已重新讀取試算表資料');
        return;
      }
      const outcome: any = await api.refresh(crypto.randomUUID());
      if (version !== generation.current) return;
      if (outcome.status === 'reauthentication_required') {
        setAuthNotice('Google 授權已到期，仍可查看上次庫存；請再按更新完成授權。');
        clearSession(outcome.signInPath); return;
      }
      if (outcome.status !== 'success') { setSyncError(outcome.message || '尚未確認現價更新結果，請先查看試算表。'); return; }
      setSyncPhase('data');
      const reads = await Promise.all(Object.keys(sourceNames).map(key => readSource(key)));
      if (version !== generation.current) return;
      const result = outcome.result;
      if (result.failed.length) setSyncError(`已更新 ${result.updated} 檔；${result.failed.join('、')} 抓價失敗，保留上次現價。`);
      if (!reads.every(Boolean)) setSyncError(previous => (previous ? previous + ' ' : '') + '股價更新已完成，但部分畫面資料讀取失敗，請使用資料旁的重試按鈕。');
      setToast(result.failed.length ? `現價更新完成：成功 ${result.updated} 檔、失敗 ${result.failed.length} 檔` : `已更新 ${result.updated} 檔現價與損益`);
    } catch { if (version === generation.current) setSyncError('連線中斷，尚未確認現價是否更新完成。請先查看試算表，再決定是否重試。'); }
    finally { syncLock.current = false; setSyncPhase(null); }
  }
  async function refresh() {
    if (syncLock.current || signingIn || signingOut || Object.values(data).some(source => source.loading)) return;
    if (!navigator.onLine) { setSyncError('目前離線，顯示上次庫存；連線後即可授權更新。'); return; }
    // Keep the popup inside the original click, including nearly expired grants.
    if (api.login && (api.canRefresh ? !api.canRefresh() : !connection?.connected)) { await signIn(true); return; }
    await refreshAuthorized();
  }
  async function signIn(updateAfter = false, switchAccount = false) {
    if (!api.login || signingIn) return;
    setSigningIn(true); setAuthNotice('');
    try {
      const login = api.login({ selectAccount: switchAccount });
      if (switchAccount) await api.clearSaved?.();
      const result = await login;
      if (result.status === 'success') {
        const session = await checkSession();
        if (session?.connected) {
          if (updateAfter) await refreshAuthorized(session);
          else await Promise.all(Object.keys(sourceNames).map(key => readSource(key)));
        }
      }
      else setAuthNotice(result.message || 'Google 登入尚未完成。');
    } catch { setAuthNotice('Google 登入暫時無法使用，請稍後重試。'); }
    finally { setSigningIn(false); }
  }
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const result: any = await api.logout();
      if (result.status !== 'success') { setAuthNotice(result.message || '登出未完成，請稍後再試。'); setToast(result.message || '登出未完成，請稍後再試。'); return; }
      clearSession(undefined, false); setAuthNotice('已登出並清除此裝置保存的庫存。');
    } catch { setToast('登出未完成，請稍後再試。'); }
    finally { setSigningOut(false); }
  }
  useEffect(() => {
    const notices: Record<string, string> = { denied: 'Google 授權已取消，你可以隨時重新登入。', expired: '登入驗證已過期，請重新登入。', configuration: '連線設定尚未完成，請確認 Google OAuth 設定。', scope: '請允許股票工具所需的三個 Google 權限，再重新登入。', failed: 'Google 登入未完成，請確認 OAuth 設定後再試一次。' };
    const result = new URLSearchParams(window.location.search).get('google_auth');
    if (result) { setAuthNotice(notices[result] || ''); window.history.replaceState(window.history.state, '', window.location.pathname + window.location.hash); }
    void api.initialize?.().catch(() => setAuthNotice('無法載入 Google 登入，請確認網路後再試一次。'));
    const unsubscribe = api.subscribe?.(reason => {
      setAuthNotice(reason === 'cleared' ? '此裝置保存的資料已清除。' : 'Google 授權已到期，仍可查看上次庫存；更新時再授權即可。');
      clearSession(undefined, reason !== 'cleared' && Boolean(api.saved));
    });
    void checkSession(true).then(session => { if (session?.connected) Object.keys(sourceNames).forEach(key => void readSource(key)); });
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register(baseUrl + 'sw.js', { scope: baseUrl }).catch(() => {});
    const prompt = (event: Event) => { event.preventDefault(); setInstallPrompt(event); };
    window.addEventListener('beforeinstallprompt', prompt);
    return () => { unsubscribe?.(); window.removeEventListener('beforeinstallprompt', prompt); generation.current++; };
  }, []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 3200); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (connection?.connected) { renewalOffered.current = false; setRenewalDialog(false); return; }
    if (!api.login || !api.saved || !data.holdings?.savedAt || checking || signingIn || signingOut || holdingCode || tradeDetail || transactionOpen || connectionInfo || install || !navigator.onLine) return;
    if (!renewalOffered.current) { renewalOffered.current = true; setRenewalDialog(true); }
  }, [connection?.connected, data.holdings?.savedAt, checking, signingIn, signingOut, holdingCode, tradeDetail, transactionOpen, connectionInfo, install]);

  useLayoutEffect(() => {
    const navigation = createHoldingNavigation({ onChange: ({ code, context, restore }) => {
      setHoldingCode(code);
      if (restore && context) {
        returnPosition.current = context;
        setTab(context.tab); setQuery(context.query); setMarket(context.market); setSort(context.sort); setFiltersOpen(context.filtersOpen);
      } else returnPosition.current = null;
    } });
    holdingNavigation.current = navigation;
    return () => { navigation.dispose(); holdingNavigation.current = null; };
  }, []);
  useLayoutEffect(() => {
    function route() {
      const active = window.location.hash === '#budget';
      setPlanner(active);
      if (active) setTab('dividends');
    }
    route();
    window.addEventListener('popstate', route);
    window.addEventListener('hashchange', route);
    return () => {
      window.removeEventListener('popstate', route);
      window.removeEventListener('hashchange', route);
    };
  }, []);
  function openPlanner() {
    window.history.pushState({ budgetFromDividends: true }, '', '#budget');
    setPlanner(true);
  }
  function closePlanner() {
    if (window.history.state?.budgetFromDividends) window.history.back();
    else window.history.replaceState({}, '', window.location.pathname + window.location.search);
    setPlanner(false);
  }
  const detail = holdingCode ? records(data.holdings?.rows || []).find(row => normalizeCode(row[0]).toUpperCase() === holdingCode) || null : null;
  useLayoutEffect(() => {
    if (holdingCode) {
      const heading = document.getElementById('holding-page-title');
      if (heading) { window.scrollTo({ top: 0, behavior: 'auto' }); heading.focus({ preventScroll: true }); }
    } else if (returnPosition.current && data.holdings?.savedAt) {
      const context = returnPosition.current;
      returnPosition.current = null;
      const target = [...document.querySelectorAll<HTMLElement>('[data-holding-code]')].find(el => el.dataset.holdingCode === context.focusCode);
      target?.focus({ preventScroll: true });
      window.scrollTo({ top: context.scrollY, behavior: 'auto' });
    }
  }, [holdingCode, Boolean(detail), Boolean(data.holdings?.savedAt)]);
  function openHolding(row: Row) {
    if (tab !== 'holdings' && tab !== 'overview') return;
    holdingNavigation.current?.open(normalizeCode(row[0]), { tab, query, market, sort, filtersOpen });
  }

  const holds = useMemo(() => records(data.holdings?.rows || []).filter(row => number(row[3]) > 0), [data.holdings?.rows]);
  const trades = useMemo(() => records(data.transactions?.rows || []).sort((a, b) => transactionDay(b[0]).localeCompare(transactionDay(a[0]))), [data.transactions?.rows]);
  const realized = records(data.realized?.rows || []);
  const total = (index: number) => holds.reduce((sum, row) => sum + number(row[index]), 0);
  const value = total(7), cost = total(6), unrealized = total(9), dividend = total(11);
  const loaded = Boolean(data.holdings?.at), busy = syncPhase !== null || Object.values(data).some(source => source.loading);
  const fmt = (value: number, decimals = 0) => hidden ? '••••' : money(value, decimals);
  const sgn = (value: number) => hidden ? '••••' : signed(value);
  const rate = (value: number) => hidden ? '••%' : percent(value);
  const tone = (value: number) => value >= 0 ? 'gain' : 'loss';
  const visible = holds.filter(row => (market === '全部' || (market === 'ETF' ? normalizeCode(row[0]).startsWith('00') : row[2] === market)) && `${normalizeCode(row[0])} ${row[1]}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => sort === 'value' ? number(b[7]) - number(a[7]) : sort === 'return' ? unrealizedPosition(b).returnRate - unrealizedPosition(a).returnRate : normalizeCode(a[0]).localeCompare(normalizeCode(b[0])));
  const filteredTrades = trades.filter(row => `${normalizeCode(row[1])} ${row[2]}`.toLowerCase().includes(query.toLowerCase()) && (market === '全部' || row[4] === market));
  const tradeGroups = Array.from(filteredTrades.reduce((groups, row) => {
    const day = transactionDay(row[0]);
    const group = groups.get(day) || [];
    group.push(row); groups.set(day, group); return groups;
  }, new Map<string, Row[]>()));
  const allocation = [...holds].sort((a, b) => number(b[7]) - number(a[7]));
  const pie = allocation.length > 5 ? [...allocation.slice(0, 5).map(row => ({ name: stockName(row[1]), value: number(row[7]) })), { name: '其他持股', value: allocation.slice(5).reduce((sum, row) => sum + number(row[7]), 0) }] : allocation.map(row => ({ name: stockName(row[1]), value: number(row[7]) }));
  function changeTab(next: Tab) { setTab(next); setQuery(''); setMarket('全部'); setFiltersOpen(false); window.scrollTo({ top: 0, behavior: 'auto' }); }
  function exportCSV(source: string) {
    const rows = data[source]?.rows || [];
    if (!rows.length) { setToast('資料讀取完成後就能匯出。'); return; }
    const csv = '\uFEFF' + rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = `藏股-${sourceNames[source]}-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url); setToast('已匯出 CSV。');
  }
  function errorPanel(key: string) {
    const source = data[key]; if (!source?.error) return null;
    return <div className="inline-error" role="alert"><Info size={17}/><div><strong>{source.rows.length ? '更新未完成，顯示上次資料' : `${sourceNames[key]}暫時無法讀取`}</strong><p>{source.error}</p></div><button aria-label={`重新讀取${sourceNames[key]}`} className="icon-button" disabled={source.loading} onClick={() => { if (source.retryAt && Date.now() < source.retryAt) setToast('請稍候再試。'); else if (api.login && !connection?.connected) void signIn(); else void readSource(key); }}><RefreshCw size={17}/></button></div>;
  }
  function search(label: string) { return <label className="search-field"><Search size={18}/><input aria-label={label} placeholder="搜尋股票名稱或代號" value={query} onChange={event => setQuery(event.target.value)}/>{query && <button aria-label="清除搜尋" onClick={() => setQuery('')}><X size={16}/></button>}</label>; }
  const includeToggle = <label className="switch-label"><span>含股利</span><input type="checkbox" aria-label="含股利" checked={includeDiv} onChange={event => setIncludeDiv(event.target.checked)}/><span className="switch"/></label>;
  const installSheet = install && <Dialog title="加入主畫面" close={() => setInstall(false)}><div className="sheet-icon"><Smartphone size={26}/></div><h2>把藏股，放進口袋。</h2><p className="sheet-intro">下次輕點主畫面圖示，就能打開你的庫存。</p>{installPrompt && <button className="primary-button full-width" onClick={async () => { await installPrompt.prompt(); await installPrompt.userChoice; setInstallPrompt(null); }}>安裝藏股<ArrowDownToLine size={18}/></button>}<div className="help-step"><strong>iPhone / iPad</strong><p>使用 Safari 開啟網站，點「分享」→「加入主畫面」→「新增」。若出現「以網頁 App 開啟」，請開啟。</p></div><div className="help-step"><strong>Android / 電腦</strong><p>在 Chrome 或 Edge 的選單中選擇「安裝應用程式」或「加入主畫面」。</p></div><p className="fine-print">首次同步需要 Google 授權；之後可查看此裝置保存的庫存，更新資料時才需連線與授權。</p></Dialog>;

  const holdingContent = detail && <>
      <section className="detail-unrealized" aria-label="目前持股的未實現損益"><div className="detail-unrealized-heading"><h2>未實現損益</h2></div><strong className={tone(unrealizedPosition(detail).profitLoss)}>NT$ {sgn(unrealizedPosition(detail).profitLoss)}</strong><div className="detail-unrealized-rate"><span>未實現報酬率</span><b className={tone(unrealizedPosition(detail).returnRate)}>{rate(unrealizedPosition(detail).returnRate)}</b></div><p>目前持有部位，未含已賣出損益與股利。</p></section>
      <section className="detail-position" aria-label="目前持有"><h2>目前持有</h2>
        <div className="detail-price-comparison" aria-label="現價與平均成本比較">
          <div><span>現價<small>每股</small></span><strong>{fmt(number(detail[5]), 2)}</strong></div>
          <div><span>平均成本<small>每股</small></span><strong>{fmt(number(detail[4]), 2)}</strong></div>
        </div>
        <div className="detail-grid">{[['持有股數', 3], ['持有成本', 6], ['持有市值', 7]].map(([label, index]) => <div key={label}><span>{label}</span><strong>{fmt(number(detail[Number(index)]))}{Number(index) === 3 ? ' 股' : ''}</strong></div>)}</div>
      </section>
      <section className="detail-history" aria-label="已賣出與股利"><h2>已賣出與股利</h2><div><span>已實現損益（已賣出）</span><strong className={tone(number(detail[8]))}>{sgn(number(detail[8]))}</strong></div><div><span>累計股利</span><strong>{fmt(number(detail[11]))}</strong></div></section>
      <div className="detail-source"><Info size={15}/><p>試算表更新：{sheetDate(detail[16], true)}<br/>成本與損益沿用試算表，可能包含分攤或預估費用。</p></div><a className="secondary-button full-width" href={sheetURL + '#gid=985999386'} target="_blank" rel="noreferrer">查看原始試算表<ArrowUpRight size={16}/></a>
  </>;

  if (!connection || ((checking || !connection.connected) && !data.holdings?.savedAt)) return <main className="login-screen">
    <header className="login-brand"><img src={baseUrl + 'icon.svg'} alt=""/><span>藏股<small>STOCKFOLIO</small></span></header>
    <div className="login-content"><div className="login-art" aria-hidden="true"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-leaf"><Leaf size={27}/></div><div className="art-card art-card-back"/><div className="art-card"><span className="art-card-heading"><Wallet size={19}/>MY PORTFOLIO<ShieldCheck size={16}/></span><div className="art-bars"><i/><i/><i/><i/><i/></div><div className="art-card-footer"><span/><span/></div></div><span className="art-check"><Check size={20}/></span></div>
      <p className="eyebrow">YOUR INVESTMENT, AT A GLANCE</p><h1>主力在洗盤，<br/>我在洗便當盒。</h1><p className="login-description">每天巡一下庫存，<br/>看是準備換房，還是繼續住套房。</p>
      {checking ? <div className="login-loading" role="status"><LoaderCircle className="spin" size={20}/>正在確認登入狀態</div> : <div className="login-actions">
        {authError ? <><p className="login-message" role="alert">{authError}</p><button className="primary-button full-width" onClick={() => void checkSession()}><RefreshCw size={18}/>重新連線</button></> : connection?.configured ? (api.login ? <button className="google-signin full-width" onClick={() => void signIn()} disabled={signingIn}><GoogleMark/><span>{signingIn ? '正在登入 Google' : '使用 Google 帳號登入'}</span><ArrowUpRight size={17}/></button> : <a className="google-signin" href={connection.signInPath || '/api/auth/google/start'} target="_top"><GoogleMark/><span>使用 Google 帳號登入</span><ArrowUpRight size={17}/></a>) : <div className="login-message" role="alert"><Info size={19}/><p>連線設定尚未完成。<br/>{connection?.configurationError || '請確認 Google OAuth 設定後再試一次。'}</p><button className="text-button" onClick={() => void checkSession()}>重新檢查<RefreshCw size={14}/></button></div>}
        {authNotice && <p className="auth-notice" role="status">{authNotice}</p>}<p className="login-caption">使用有這份試算表權限的帳號；更新現價需要編輯權限</p><a className="text-button" href={baseUrl + (connection?.mode === 'pages' ? 'privacy.html' : 'privacy')}>隱私權說明</a>
      </div>}
    </div><footer className="login-footer"><ShieldCheck size={15}/><span>Google 授權・固定試算表</span><button onClick={() => setInstall(true)} aria-label="查看加入主畫面說明"><Smartphone size={17}/></button></footer>{installSheet}
  </main>;

  if (holdingCode) return <div className="app-shell clean-cards holding-page">
    <header className="app-header holding-page-header"><button className="icon-button holding-back" aria-label="返回上一頁" onClick={() => holdingNavigation.current?.back()}><ArrowLeft size={23}/></button><div className="holding-page-title"><h1 id="holding-page-title" tabIndex={-1}>{detail ? stockName(detail[1]) : '持股明細'}</h1><p>{holdingCode}{detail ? ` · ${detail[2]}` : ''}</p></div><div className="header-actions"><button className="icon-button" aria-label={hidden ? '顯示金額' : '隱藏金額'} onClick={() => setHidden(!hidden)}>{hidden ? <EyeOff size={20}/> : <Eye size={20}/>}</button><button className="icon-button sync-button" aria-label="更新現價並同步" onClick={refresh} disabled={busy || signingIn || signingOut}><RefreshCw size={19} className={busy ? 'spin' : ''}/></button></div></header>
    <main className="holding-page-content" aria-labelledby="holding-page-title">
      {authNotice && <p className="holdings-notice" role="status">{authNotice}</p>}
      {syncError && <div className="inline-error" role="alert"><Info size={17}/><div><strong>同步結果</strong><p>{syncError}</p></div><button className="icon-button" aria-label="關閉同步訊息" onClick={() => setSyncError('')}><X size={16}/></button></div>}
      {errorPanel('holdings')}
      {holdingContent || <Empty loading={!data.holdings?.at || data.holdings?.loading} title={!data.holdings?.at || data.holdings?.loading ? '正在讀取持股資料' : '目前沒有這檔持股'} text="按左上角返回，即可查看庫存列表。"/>}
    </main>
    {toast && <div className="toast" role="status"><Check size={17}/>{toast}</div>}
  </div>;

  return <div className="app-shell clean-cards"><header className={planner ? 'app-header plan-header' : 'app-header'}>
    {planner ? <>
      <button className="plan-link" onClick={closePlanner}><ArrowLeft size={18}/>回到排行</button>
      <h1 id="budget-title" tabIndex={-1}>預算試算</h1>
    </> : <div><span className="app-wordmark">藏股 <span>STOCKFOLIO</span></span><h1>{navigation.find(item => item.id === tab)?.title}</h1></div>}<div className="header-actions"><button className="icon-button" aria-label={hidden ? '顯示金額' : '隱藏金額'} onClick={() => setHidden(!hidden)}>{hidden ? <EyeOff size={20}/> : <Eye size={20}/>}</button>{!planner && <button className="icon-button sync-button" aria-label={updatesPrices ? '更新現價並同步' : '同步資料'} onClick={refresh} disabled={busy || signingIn || signingOut}><RefreshCw size={19} className={busy ? 'spin' : ''}/></button>}</div></header>
    <main className="app-content">
      {tab !== 'holdings' && tab !== 'dividends' && api.saved && data.holdings?.savedAt && <section className="saved-data-note" aria-label="庫存資料時間"><div><ShieldCheck size={15}/><span>庫存最後讀取</span><time dateTime={new Date(data.holdings.savedAt).toISOString()}>{data.holdings.at}</time></div>{!connection.connected && <p>{authNotice || '顯示此裝置保存的資料，按更新時再連接 Google。'}</p>}{Object.values(data).some(source => source.savedLocally === false) && <p role="alert">部分資料尚未保存到此裝置，關閉後可能需要重新讀取。</p>}</section>}

      {syncError && <div className="inline-error" role="alert"><Info size={17}/><div><strong>同步結果</strong><p>{syncError}</p></div><button className="icon-button" aria-label="關閉同步訊息" onClick={() => setSyncError('')}><X size={16}/></button></div>}
      {tab === 'holdings' && <>
        <section className="portfolio-hero" aria-label="庫存摘要">
          <div className="hero-caption"><span>未實現損益</span><span className="currency-label">TWD</span></div>
          <div className="hero-primary"><div className={`hero-amount hero-unrealized ${tone(unrealized)}`}><small>NT$</small>{loaded ? sgn(unrealized) : '—'}</div>{loaded && cost > 0 && <span className={`hero-return ${tone(unrealized)}`}>{rate(unrealized / cost)}</span>}</div>
          <div className="hero-metrics"><div><span>持股總市值</span><strong>{loaded ? fmt(value) : '—'}</strong></div><button className="hero-analysis" onClick={() => changeTab('overview')} aria-label="查看資產分析"><ChartNoAxesCombined size={18}/><ChevronRight size={14}/></button></div>
        </section>
        <section className="holdings-status" aria-label="庫存資料時間"><div><span className={`status-dot ${!connection.connected || data.holdings?.error ? 'warning' : ''}`}/>{syncPhase === 'prices' ? '正在更新現價' : syncPhase === 'data' || busy ? '正在讀取庫存' : data.holdings?.savedAt ? <><span>{connection.connected ? '庫存讀取' : '保存的庫存'}</span><time dateTime={new Date(data.holdings.savedAt).toISOString()}>{data.holdings.at}</time></> : '正在讀取庫存'}</div><button className="text-button" onClick={() => setConnectionInfo(true)}>查看狀態<ChevronRight size={13}/></button></section>
        {authNotice && <p className="holdings-notice" role="status">{authNotice}</p>}
        {Object.values(data).some(source => source.savedLocally === false) && <p className="storage-warning" role="alert">部分資料尚未保存，關閉後可能需要重新讀取。</p>}
        {errorPanel('holdings')}
        <div className="list-heading"><h2>我的持股 <small>{query || market !== '全部' ? `符合 ${visible.length} 檔` : `${holds.length} 檔`}</small></h2><div className="holdings-list-tools"><button className={`icon-button ${filtersOpen ? 'selected' : ''}`} aria-label={filtersOpen ? '收起搜尋與篩選' : '搜尋與篩選持股'} aria-expanded={filtersOpen} aria-controls="holdings-filters" onClick={() => { setFiltersOpen(!filtersOpen); if (filtersOpen) { setQuery(''); setMarket('全部'); } }}><Search size={18}/></button><label className="sort-control"><span className="sr-only">庫存排序</span><select aria-label="庫存排序" value={sort} onChange={event => setSort(event.target.value)}><option value="value">市值排序</option><option value="return">報酬率排序</option><option value="code">代號排序</option></select></label></div></div>
        {filtersOpen && <section className="holdings-filters" id="holdings-filters" aria-label="搜尋與篩選持股">{search('搜尋庫存')}<div className="chips" aria-label="市場篩選">{['全部', '上市', '上櫃', 'ETF'].map(item => <button key={item} className={market === item ? 'selected' : ''} aria-pressed={market === item} onClick={() => setMarket(item)}>{item}</button>)}</div></section>}
        <div className="holdings-column-labels"><span>股票 / 持有股數</span><span>未實現損益 / 報酬率</span></div>
        <section className="stock-list" aria-label="我的持股清單">{visible.map(row => <button className="holding-row" key={normalizeCode(row[0])} aria-label={`查看${stockName(row[1])} ${normalizeCode(row[0])}持股明細`} data-holding-code={normalizeCode(row[0]).toUpperCase()} onClick={() => openHolding(row)}><span className="holding-identity"><strong>{stockName(row[1])}</strong><span>{normalizeCode(row[0])}<i/>持有 {fmt(number(row[3]))} 股</span><small>現價 {fmt(number(row[5]), 2)}</small></span><span className="holding-numbers"><strong className={tone(unrealizedPosition(row).profitLoss)} title="未實現損益">{sgn(unrealizedPosition(row).profitLoss)}</strong><small className={tone(unrealizedPosition(row).returnRate)}>{rate(unrealizedPosition(row).returnRate)}<ChevronRight size={12}/></small></span></button>)}{!visible.length && <Empty loading={!loaded && !data.holdings?.error} title={!loaded ? data.holdings?.error ? '資料還沒準備好' : '正在整理你的庫存' : query || market !== '全部' ? '沒有符合條件的持股' : '目前沒有持股'} text={query ? '試試其他股票名稱或代號。' : '同步後就能在這裡查看持股。'}/>}</section>
        <p className="data-caption">金額為新台幣・點選持股查看成本、已實現損益與股利</p>
      </>}
      {tab === 'overview' && <>
        <div className="segmented-control"><button className={analysisTab === 'allocation' ? 'selected' : ''} onClick={() => setAnalysisTab('allocation')}>資產配置</button><button className={analysisTab === 'realized' ? 'selected' : ''} onClick={() => setAnalysisTab('realized')}>已實現損益</button></div>
        {analysisTab === 'allocation' ? <>{errorPanel('holdings')}<div className="metric-grid"><div><span>持有成本</span><strong>{loaded ? fmt(cost) : '—'}</strong></div><div><span>未實現損益</span><strong className={tone(unrealized)}>{loaded ? sgn(unrealized) : '—'}</strong></div><div><span>持股累計股利</span><strong>{loaded ? fmt(dividend) : '—'}</strong></div><div><span>含股利報酬率</span><strong className={tone(total(12))}>{loaded && cost ? rate(total(12) / cost) : '—'}</strong></div></div>
        <section className="content-card allocation-card"><div className="section-heading"><h2>每一份持有的比例</h2><span>依市值</span></div><div className="donut"><svg viewBox="0 0 220 220" role="img" aria-label="持股市值配置圖"><circle cx="110" cy="110" r="82" fill="none" stroke="#edf0e8" strokeWidth="22"/>{pie.map((item, index) => { const offset = pie.slice(0, index).reduce((sum, prior) => sum + (value ? prior.value / value * 515.22 : 0), 0); const length = value ? item.value / value * 515.22 : 0; return <circle key={item.name} cx="110" cy="110" r="82" fill="none" stroke={palette[index]} strokeWidth="22" strokeDasharray={`${Math.max(0, length - 3)} ${515.22 - Math.max(0, length - 3)}`} strokeDashoffset={-offset} transform="rotate(-90 110 110)"><title>{item.name}：{value ? (item.value / value * 100).toFixed(1) : 0}%</title></circle>; })}</svg><div><span>持股檔數</span><strong>{loaded ? holds.length : '—'}</strong><small>股票 / ETF</small></div></div><div className="allocation-legend">{pie.map((item, index) => <div key={item.name}><i style={{ background: palette[index] }}/><span>{item.name}</span><strong>{hidden ? '••%' : value ? (item.value / value * 100).toFixed(1) + '%' : '—'}</strong></div>)}</div></section>
        <section className="content-card"><div className="section-heading"><h2>持股表現</h2>{includeToggle}</div>{[...holds].sort((a, b) => number(b[includeDiv ? 14 : 13]) - number(a[includeDiv ? 14 : 13])).slice(0, 5).map((row, index) => <button className="performance-row" key={normalizeCode(row[0])} data-holding-code={normalizeCode(row[0]).toUpperCase()} onClick={() => openHolding(row)}><span className="rank-number">0{index + 1}</span><span>{stockName(row[1])}<small>{normalizeCode(row[0])}</small></span><strong className={tone(number(row[includeDiv ? 14 : 13]))}>{rate(number(row[includeDiv ? 14 : 13]))}</strong><ChevronRight size={15}/></button>)}</section></> : <>{errorPanel('realized')}{errorPanel('holdings')}<section className="soft-summary"><span>全部股票已實現價差</span><strong className={tone(total(8) + realized.reduce((sum, row) => sum + number(row[3]), 0))}>{sgn(total(8) + realized.reduce((sum, row) => sum + number(row[3]), 0))}</strong><p>包含目前持股與已出清股票</p></section><div className="section-heading outside"><h2>已出清股票</h2><button className="text-button" onClick={() => exportCSV('realized')}><ArrowDownToLine size={15}/>匯出</button></div><section className="record-list">{realized.map(row => <article className="record-card" key={normalizeCode(row[0])}><div className="record-top"><div><h3>{stockName(row[1])}</h3><p>{normalizeCode(row[0])} · {row[2]}</p></div><div className="record-number"><strong className={tone(number(row[5]))}>{sgn(number(row[5]))}</strong><small>含股利總損益</small></div></div><div className="record-meta"><span>價差 {sgn(number(row[3]))}</span><span>股利 {fmt(number(row[4]))}</span></div></article>)}{!realized.length && <Empty loading={data.realized?.loading} title="目前沒有已出清股票"/>}</section></>}
      </>}
      {tab === 'transactions' && <>
        {errorPanel('transactions')}
        <div className="section-toolbar transactions-heading"><h2>全部交易 <small>{filteredTrades.length} 筆</small></h2><button className="compact-action" onClick={() => setTransactionOpen(true)} disabled={!api.addTransaction || busy}><Plus size={16}/>新增交易</button></div>
        <div className="transaction-list-toolbar"><div className="chips" aria-label="交易類型">{['全部', '買入', '賣出'].map(item => <button key={item} className={market === item ? 'selected' : ''} aria-pressed={market === item} onClick={() => setMarket(item)}>{item}</button>)}</div><div className="holdings-list-tools"><button className={`icon-button ${filtersOpen ? 'selected' : ''}`} aria-label={filtersOpen ? '收起交易搜尋' : '搜尋交易記錄'} aria-expanded={filtersOpen} aria-controls="transactions-search" onClick={() => { setFiltersOpen(!filtersOpen); if (filtersOpen) setQuery(''); }}><Search size={18}/></button><button className="icon-button" aria-label="匯出交易記錄" onClick={() => exportCSV('transactions')}><ArrowDownToLine size={18}/></button></div></div>
        {filtersOpen && <div className="transaction-search" id="transactions-search">{search('搜尋交易')}</div>}
        <section className="transaction-groups" aria-label="交易清單">{tradeGroups.map(([day, rows]) => <section className="transaction-date-group" key={day} aria-label={`${day}交易`}><div className="transaction-date-heading"><time>{day}</time><span>{rows.length} 筆</span></div><div className="stock-list">{rows.map((row, index) => <button className="holding-row transaction-row" key={index} aria-label={`查看${stockName(row[2])} ${normalizeCode(row[1])} ${row[4]} ${day} 第${index + 1}筆交易明細`} onClick={() => setTradeDetail(row)}><span className="holding-identity"><strong>{stockName(row[2])}</strong><span>{normalizeCode(row[1])}<i/><span className={`transaction-side ${row[4] === '買入' ? 'buy' : 'sell'}`}>{row[4]}</span></span><small>{fmt(number(row[5]))} 股 · 成交價 {fmt(number(row[6]), 2)}</small></span><span className="holding-numbers"><strong>{fmt(number(row[9]))}</strong><small>{row[4] === '買入' ? '實際成本' : '實際收入'}<ChevronRight size={12}/></small></span></button>)}</div></section>)}{!filteredTrades.length && <div className="stock-list"><Empty loading={data.transactions?.loading} title={data.transactions?.at ? '沒有符合條件的交易' : '交易資料尚未讀取'} text={query || market !== '全部' ? '試試其他股票名稱、代號或買賣類型。' : '新增或同步後，就能在這裡查看交易。'}/></div>}</section>
        <p className="data-caption">點選交易查看完整費用、交易稅與備註</p>
      </>}

      {tab === 'dividends' && <>
        {errorPanel('dividends')}{errorPanel('holdings')}{errorPanel('transactions')}
        <Dividends planner={planner} openPlanner={openPlanner} store={api.plannerStore} rows={data.dividends?.rows || []} holdings={loaded ? holds : undefined} holdingsAt={data.holdings?.savedAt} marketCache={api.marketCache}
          trades={trades} hidden={hidden} loading={data.dividends?.loading} at={data.dividends?.at} exportCSV={() => exportCSV('dividends')}/>
      </>}
      {tab === 'settings' && <><section className="account-card"><span className="account-avatar"><Leaf size={25}/></span><div><h2>我的投資帳戶</h2><p><span className="status-dot"/>{connection.connected ? 'Google 更新授權有效' : '本機庫存，免登入查看'}</p></div><ShieldCheck size={23}/></section><h2 className="group-title">顯示偏好</h2><section className="settings-group"><div className="settings-row"><span className="settings-icon"><ChartNoAxesCombined size={19}/></span><div><strong>分析報酬率包含股利</strong><p>套用於分析頁，首頁固定顯示未實現損益</p></div>{includeToggle}</div><div className="settings-row"><span className="settings-icon"><EyeOff size={19}/></span><div><strong>隱藏財務數字</strong><p>隱藏金額、報酬率與持有股數</p></div><label className="switch-label"><input type="checkbox" aria-label="隱藏財務數字" checked={hidden} onChange={event => setHidden(event.target.checked)}/><span className="switch"/></label></div></section><h2 className="group-title">資料與連線</h2><section className="settings-group">{api.saved && <div className="settings-row"><span className="settings-icon"><Wallet size={19}/></span><div><strong>此裝置的庫存</strong><p>{data.holdings?.savedLocally === false ? '庫存尚未保存，關閉後可能需要重新讀取' : data.holdings?.at ? `已保存 · ${data.holdings.at}` : '同步成功後會保存在此裝置'}</p></div></div>}{connection.mode === 'pages' && <div className="settings-row"><span className="settings-icon"><ShieldCheck size={19}/></span><div><strong>Google 更新授權</strong><p>{!connection.connected ? '仍可查看庫存，按更新時再授權' : connection.loginRemembered ? `本次授權有效至 ${new Date(connection.loginExpiresAt!).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}` : '本次授權未保存，更新時可能需要重新授權'}</p></div></div>}<a className="settings-row" href={sheetURL} target="_blank" rel="noreferrer"><span className="settings-icon"><Wallet size={19}/></span><div><strong>股票V2 試算表</strong><p>查看或編輯原始資料</p></div><ArrowUpRight size={18}/></a><button className="settings-row" onClick={refresh} disabled={busy}><span className="settings-icon"><RefreshCw size={19} className={busy ? 'spin' : ''}/></span><div><strong>{updatesPrices ? '更新現價並同步' : '同步試算表資料'}</strong><p>{data.holdings?.at ? `最近讀取 ${data.holdings.at}` : updatesPrices ? '先更新現價，再讀取最新庫存' : '讀取庫存、交易與股利'}</p></div><ChevronRight size={18}/></button>{api.login ? <button className="settings-row" onClick={() => void signIn(false, true)} disabled={signingIn}><span className="settings-icon"><GoogleMark/></span><div><strong>重新連接 Google</strong><p>切換帳號或更新授權</p></div><ArrowUpRight size={18}/></button> : <a className="settings-row" href={connection.signInPath || '/api/auth/google/start'} target="_top"><span className="settings-icon"><GoogleMark/></span><div><strong>重新連接 Google</strong><p>切換帳號或更新授權</p></div><ArrowUpRight size={18}/></a>}</section>{Object.keys(sourceNames).map(key => <div key={key}>{errorPanel(key)}</div>)}<h2 className="group-title">匯出資料</h2><section className="settings-group">{['holdings', 'transactions', 'dividends', 'realized'].map(source => <button className="settings-row" key={source} onClick={() => exportCSV(source)}><span className="settings-icon"><ArrowDownToLine size={18}/></span><div><strong>{sourceNames[source]}</strong></div><span className="row-suffix">CSV<ChevronRight size={16}/></span></button>)}</section><h2 className="group-title">讓藏股更順手</h2><section className="settings-group"><button className="settings-row" onClick={() => setInstall(true)}><span className="settings-icon"><Smartphone size={20}/></span><div><strong>加入主畫面</strong><p>輕點圖示，直接查看庫存</p></div><ChevronRight size={18}/></button></section><p className="privacy-caption"><ShieldCheck size={16}/>資料不會公開分享。{connection.mode === 'pages' ? '庫存與交易資料保存在此裝置，授權到期仍可查看；登出會清除保存的資料與授權。' : connection.mode === 'local' ? '授權資訊僅保存在本機伺服器。' : '授權資訊加密保存在伺服器。'}</p>{<button className="signout-button" onClick={() => void signOut()} disabled={signingOut}><LogOut size={18}/>{signingOut ? '正在登出' : (api.saved ? '登出並清除此裝置資料' : '登出帳戶')}</button>}<p className="app-signature">藏股 STOCKFOLIO<Leaf size={12}/></p></>}
    </main>
    {!planner && <nav className="bottom-navigation" aria-label="底部分頁導覽">{navigation.map(item => <button key={item.id} aria-current={tab === item.id ? 'page' : undefined} className={tab === item.id ? 'active' : ''} onClick={() => changeTab(item.id)}><span><item.icon size={22} strokeWidth={tab === item.id ? 2.2 : 1.7}/></span><span>{item.label}</span></button>)}</nav>}
    {transactionOpen && <TransactionDialog api={api} suggestions={[...holds.map(row => [normalizeCode(row[0]), row[1], row[2]]), ...trades.map(row => [normalizeCode(row[1]), row[2], row[3]])]} close={() => setTransactionOpen(false)} connected={Boolean(connection.connected)} onAuthorized={() => checkSession()} onSaved={async inventoryUpdated => {
      const reads = await Promise.all(Object.keys(sourceNames).map(key => readSource(key)));
      setToast(inventoryUpdated ? '交易已儲存，庫存已重算' : '交易已儲存，庫存尚待更新');
      if (!reads.every(Boolean)) setSyncError('交易已儲存，但部分畫面資料讀取失敗。請重新讀取資料，勿重複新增。');
    }}/>}

    {tradeDetail && <Dialog title={`${stockName(tradeDetail[2])}交易明細`} close={() => setTradeDetail(null)}>
      <div className="detail-heading"><div><h2>{stockName(tradeDetail[2])}</h2><p>{normalizeCode(tradeDetail[1])} · {tradeDetail[3]}</p></div></div>
      <div className="transaction-detail-meta"><span className={`transaction-side ${tradeDetail[4] === '買入' ? 'buy' : 'sell'}`}>{tradeDetail[4]}</span><time>{transactionDay(tradeDetail[0])}</time></div>
      <section className="transaction-net" aria-label={tradeDetail[4] === '買入' ? '實際成本' : '實際收入'}><span>{tradeDetail[4] === '買入' ? '實際成本' : '實際收入'}</span><strong>{fmt(number(tradeDetail[9]))}</strong><p>{tradeDetail[4] === '買入' ? '已含手續費' : '已扣除手續費與交易稅'}</p></section>
      <div className="detail-grid">{[['交易股數', 5], ['成交價', 6], ['手續費', 7], ['交易稅', 8]].map(([label, index]) => <div key={label}><span>{label}</span><strong>{fmt(number(tradeDetail[Number(index)]), Number(index) === 6 ? 2 : 0)}{Number(index) === 5 ? ' 股' : ''}</strong></div>)}</div>
      <section className="transaction-detail-note"><h3>備註</h3><p>{tradeDetail[10] ? String(tradeDetail[10]) : '無備註'}</p></section>
      <div className="detail-source"><Info size={15}/><p>金額、費用與幣別沿用原試算表。{data.transactions?.at && <><br/>資料讀取：{data.transactions.at}</>}</p></div>
    </Dialog>}
    {connectionInfo && <Dialog title="資料與更新狀態" close={() => setConnectionInfo(false)}><h2>資料與更新狀態</h2><p className="sheet-intro">庫存讀取時間代表網站取得這份資料的時間。</p><section className="connection-info"><div><span>庫存最後讀取</span>{data.holdings?.savedAt ? <time dateTime={new Date(data.holdings.savedAt).toISOString()}>{data.holdings.at}</time> : <span>尚未讀取</span>}</div><div><span>Google 更新授權</span><strong>{connection.connected ? '有效' : '更新時需要授權'}</strong></div><div><span>此裝置保存</span><strong>{!api.saved ? '僅在目前頁面顯示' : data.holdings?.savedLocally === false ? '尚未成功保存' : data.holdings?.savedAt ? '可查看上次庫存' : '尚無保存資料'}</strong></div></section><p className="fine-print">{connection.connected ? '開啟時會讀取試算表，按右上角更新才會重新抓取現價。' : '目前可查看保存的庫存，按右上角更新時再連接 Google。'}<br/>每檔股票的試算表更新時間可在持股明細底部查看。</p></Dialog>}

    {renewalDialog && <Dialog title="要同步最新庫存嗎？" close={() => setRenewalDialog(false)}><div className="sheet-icon"><RefreshCw size={26}/></div><h2>要同步最新庫存嗎？</h2><p className="sheet-intro">Google 的更新授權已到期，目前顯示上次保存的資料。<br/>完成授權後，會接著同步最新庫存。</p>{data.holdings?.at && <p className="fine-print">庫存最後讀取：{data.holdings.at}</p>}<div className="renewal-actions"><button className="primary-button full-width" onClick={() => { setRenewalDialog(false); void signIn(true); }} disabled={signingIn}>授權並同步<ArrowUpRight size={18}/></button><button className="secondary-button full-width" onClick={() => setRenewalDialog(false)}>稍後再說</button></div><p className="fine-print">選擇稍後仍可查看庫存，想更新時再按右上角同步即可。</p></Dialog>}
    {installSheet}{toast && <div className="toast" role="status"><Check size={17}/>{toast}</div>}
  </div>;
}
