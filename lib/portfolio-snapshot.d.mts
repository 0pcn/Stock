import type { MarketCache, PortfolioApi, SavedPortfolio } from './portfolio-api';
import type { MarketHistory } from './dividend-market';
export function rowsFrom(result: unknown): (string | number | null)[][];
export function createSavedPortfolioApi(options: { api: PortfolioApi }): PortfolioApi & { readonly marketCache: MarketCache };
export function createPortfolioSnapshot(): {
  load(): Promise<SavedPortfolio>;
  loadMarket: MarketCache['load'];
  reload(): Promise<void>;
  save(source: string, rows: (string | number | null)[][], savedAt: number): Promise<boolean>;
  saveMarket(history: MarketHistory, savedAt: number): Promise<boolean>;
  clear(): Promise<boolean>;
};
