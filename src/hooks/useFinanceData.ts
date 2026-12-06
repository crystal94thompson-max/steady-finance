import { useLiveQuery } from 'dexie-react-hooks';
import { loadFinanceData, type FinanceData } from '../finance/data';

/**
 * Loads every table the dashboard reads in one live query. Any change to any of these
 * records re-runs it, so every total on screen recalculates automatically.
 */
export function useFinanceData(): FinanceData | undefined {
  return useLiveQuery(loadFinanceData, []);
}
