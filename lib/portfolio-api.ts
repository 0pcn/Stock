import type { MarketHistory } from './dividend-market';

export type MarketCache = {
  load(): Promise<{ savedAt: number; history: MarketHistory } | undefined>;
  save(history: MarketHistory): Promise<boolean>;
};

export type Connection = { mode: 'local' | 'hosted' | 'pages'; configured?: boolean; connected?: boolean; configurationError?: string; signInPath?: string; signOutPath?: string; priceRefreshConfigured?: boolean; loginRemembered?: boolean; loginExpiresAt?: number };
export type PortfolioApi = {
  status(): Promise<Connection>;
  read(source: string): Promise<any>;
  refresh(requestId: string): Promise<any>;
  addTransaction?(requestId: string, transaction: TransactionInput): Promise<any>;
  logout(): Promise<any>;
  login?(options?: { selectAccount?: boolean }): Promise<any>;
  initialize?(): Promise<void>;
  subscribe?(listener: (reason?: 'cleared') => void): () => void;
  canRefresh?(): boolean;
  saved?(): Promise<SavedPortfolio>;
  marketCache?: MarketCache;
  plannerStore?: { read(): string | null; write(value: string): void };
  clearSaved?(): Promise<void>;
};
export type TransactionInput = { date: string; code: string; name: string; market: '上市' | '上櫃' | '美股'; action: '買入' | '賣出'; shares: number; price: number; fee: number | null; tax: number | null; note: string };
export type SavedPortfolio = { persisted: boolean; sources: Record<string, { rows: (string | number | null)[][]; savedAt: number }> };
async function post(path: string, body?: unknown) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), cache: 'no-store' });
  return response.json();
}
export const serverApi: PortfolioApi = {
  async status() { const response = await fetch('/api/auth/google/status', { cache: 'no-store' }); if (!response.ok) throw new Error(); return response.json(); },
  read: source => post('/api/portfolio', { source }),
  refresh: requestId => post('/api/portfolio/refresh-prices', { requestId }),
  logout: () => post('/api/auth/google/logout'),
};
