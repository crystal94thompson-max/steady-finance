import type { BillFilter, BillGroupBy } from '../db/settings';
import { addDays, type ISODate } from '../lib/dates';
import { OCCURRENCE_STATUS_LABEL, OPEN_STATUSES, type OccurrenceStatus } from './billSchedule';
import type { FinanceData } from './data';
import { billItems, isOpen, type RecurringItem } from './recurring';

/** What the Bills page lists: everything from earlier that is still open, plus this window. */
export function billsInView(data: FinanceData, today: ISODate, from: ISODate = addDays(today, -31), to: ISODate = addDays(today, 45)): RecurringItem[] {
  const items = billItems(data, addDays(today, -400), to, today);
  return items.filter((i) => (i.date >= from || isOpen(i))).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

export const FILTER_LABELS: Record<BillFilter, string> = {
  all: 'All',
  unpaid: 'Unpaid',
  upcoming: 'Upcoming',
  overdue: 'Overdue',
  completed: 'Done',
};

export function applyBillFilter(items: RecurringItem[], filter: BillFilter, today: ISODate): RecurringItem[] {
  switch (filter) {
    case 'unpaid': return items.filter(isOpen);
    case 'upcoming': return items.filter((i) => isOpen(i) && i.date >= today);
    case 'overdue': return items.filter((i) => i.status === 'overdue' || (i.status === 'partial' && i.date < today));
    case 'completed': return items.filter((i) => i.status === 'paid' || i.status === 'skipped');
    default: return items;
  }
}

export const GROUP_LABELS: Record<BillGroupBy, string> = {
  dueDate: 'Due date',
  category: 'Category',
  account: 'Account',
  paycheck: 'Paycheck',
  status: 'Status',
  autopay: 'Autopay',
};

export interface BillGroup { key: string; label: string; items: RecurringItem[] }

const STATUS_ORDER: OccurrenceStatus[] = ['overdue', 'due-today', 'partial', 'upcoming', 'scheduled', 'paid', 'skipped'];

export function groupBills(items: RecurringItem[], by: BillGroupBy, data: FinanceData, today: ISODate): BillGroup[] {
  const name = (rows: Array<{ id: string; name: string }>, id: string | null, none: string) => (id ? rows.find((r) => r.id === id)?.name ?? none : none);
  const keyOf = (i: RecurringItem): [string, string] => {
    switch (by) {
      case 'category': return [i.categoryId ?? '~', name(data.categories, i.categoryId, 'No category')];
      case 'account': return [i.accountId ?? '~', name(data.accounts, i.accountId, 'No account chosen')];
      case 'paycheck': return [i.incomeSourceId ?? '~', i.incomeSourceId ? `From ${name(data.incomeSources, i.incomeSourceId, 'a paycheck')}` : 'Not assigned to a paycheck'];
      case 'status': return [String(STATUS_ORDER.indexOf(i.status)), OCCURRENCE_STATUS_LABEL[i.status]];
      case 'autopay': return [i.autopay ? 'a' : 'b', i.autopay ? 'Autopay (confirm each one)' : 'Paid by hand'];
      default: {
        if (OPEN_STATUSES.includes(i.status) && i.date < today) return ['0', 'Earlier, still open'];
        if (i.date < today) return ['1', 'Earlier'];
        if (i.date === today) return ['2', 'Today'];
        if (i.date <= addDays(today, 7)) return ['3', 'Next 7 days'];
        if (i.date.slice(0, 7) === today.slice(0, 7)) return ['4', 'Later this month'];
        return [`5-${i.date.slice(0, 7)}`, 'Later'];
      }
    }
  };
  const map = new Map<string, BillGroup>();
  for (const item of items) {
    const [key, label] = keyOf(item);
    const group = map.get(key) ?? { key, label, items: [] };
    group.items.push(item);
    map.set(key, group);
  }
  return [...map.values()].sort((a, b) => (a.key === '~' ? 1 : b.key === '~' ? -1 : a.key.localeCompare(b.key, undefined, { numeric: true })));
}

/** The single next thing to pay, for focus mode: the earliest open bill that needs a person. */
export function nextUnpaid(items: RecurringItem[]): RecurringItem | null {
  const open = items.filter(isOpen).sort((a, b) => a.date.localeCompare(b.date));
  return open.find((i) => !(i.status === 'scheduled' && i.autopay)) ?? open[0] ?? null;
}

export interface ChecklistView {
  month: string;
  items: RecurringItem[];
  done: number;
  total: number;
  carriedIn: number;
  carriedOut: number;
}

/** One month's checklist: its stored items (rolled-over ones included), paid ones counted as done. */
export function checklistView(data: FinanceData, month: string, today: ISODate): ChecklistView {
  const list = data.billChecklists.find((c) => c.month === month && !c.archived);
  const ids = new Set(list?.occurrenceIds ?? []);
  const all = billItems(data, addDays(today, -800), addDays(today, 400), today).filter((i) => i.occurrence);
  const inMonth = all.filter((i) => (ids.has(i.occurrence!.id) || (i.occurrence!.carriedToMonth ?? i.date.slice(0, 7)) === month));
  // Items rolled out to a later month stay on this list, marked as moved.
  const items = inMonth.sort((a, b) => a.date.localeCompare(b.date));
  const current = items.filter((i) => !(i.occurrence!.carriedToMonth && i.occurrence!.carriedToMonth !== month));
  return {
    month, items,
    done: current.filter((i) => !isOpen(i)).length,
    total: current.length,
    carriedIn: items.filter((i) => i.occurrence!.carriedToMonth === month).length,
    carriedOut: items.length - current.length,
  };
}
