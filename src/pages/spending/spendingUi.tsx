import type { SpendingPrefs } from '../../db/settings';
import type { Account, Category, Transaction } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { categoryTree } from '../../finance/spending';
import { useSettings } from '../../state/SettingsContext';

/** Spending preferences and a setter that sends only what changed. */
export function useSpendingPrefs(): [SpendingPrefs, (changes: Partial<SpendingPrefs>) => void] {
  const { settings, update } = useSettings();
  return [settings.spending, (changes) => void update({ spending: changes })];
}

/** The category's colour as a small dot. The name is always shown next to it, so colour is never the only cue. */
export function CategoryDot({ category }: { category: Pick<Category, 'color'> | undefined | null }) {
  return <span className={`cat-dot cat-${category?.color ?? 'none'}`} aria-hidden="true" />;
}

export function categoryName(id: string | null | undefined, categories: Category[]): string {
  if (!id) return 'No category';
  return categories.find((c) => c.id === id)?.name ?? 'No category';
}

/** Main spending categories for a drop-down (archived ones only when already chosen). */
export function mainCategoryOptions(categories: Category[], keepId?: string | null) {
  const tree = categoryTree(categories, { includeArchived: true });
  return tree
    .filter((n) => !n.category.archived || n.category.id === keepId)
    .map((n) => ({ value: n.category.id, label: n.category.archived ? `${n.category.name} (archived)` : n.category.name }));
}

export function subcategoryOptions(categories: Category[], parentId: string | null | undefined, keepId?: string | null) {
  if (!parentId) return [];
  return categories
    .filter((c) => c.parentId === parentId && (!c.archived || c.id === keepId))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    .map((c) => ({ value: c.id, label: c.name }));
}

export function accountOptions(accounts: Account[], keepId?: string | null) {
  return accounts.filter((a) => !a.archived || a.id === keepId).map((a) => ({ value: a.id, label: a.name }));
}

/** The account quick entry starts with: the preferred one, else the only spending account. */
export function defaultAccountId(data: FinanceData, preferred: string): string {
  const open = data.accounts.filter((a) => !a.archived);
  if (preferred && open.some((a) => a.id === preferred)) return preferred;
  const spending = open.filter((a) => a.type === 'checking' || a.type === 'cash' || a.type === 'credit_card');
  return spending.length === 1 ? spending[0].id : '';
}

export const KIND_LABELS: Record<Transaction['kind'], string> = {
  expense: 'Purchase', income: 'Money in', transfer: 'Transfer', refund: 'Refund', interest: 'Interest or fee', adjustment: 'Balance correction',
};

/** Signed amount for display: purchases negative, money in and refunds positive. */
export function displaySign(tx: Transaction): 1 | -1 | 0 {
  if (tx.kind === 'income' || tx.kind === 'refund') return 1;
  if (tx.kind === 'transfer') return 0;
  if (tx.kind === 'adjustment') return tx.amountCents >= 0 ? 1 : -1;
  return -1;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}
