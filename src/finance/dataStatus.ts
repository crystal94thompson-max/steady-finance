import type { BaseRecord, DataStatus, DataStatusMap, RecordTableName } from '../db/types';
import { addDays, type ISODate } from '../lib/dates';
import type { FinanceData } from './data';

/**
 * How sure the app is about each value: confirmed, an estimate, missing or outdated.
 * Records made by personal setup carry a `dataStatus` map; anything you type yourself is
 * confirmed by default. Nothing here writes to the database.
 */

export const DATA_STATUS_LABEL: Record<DataStatus, string> = {
  confirmed: 'Confirmed',
  estimate: 'Estimate',
  missing: 'Needs details',
  outdated: 'Out of date',
};

/** A confirmed balance older than this is shown as out of date. */
export const OUTDATED_AFTER_DAYS = 45;

/** Friendly names for the fields setup marks. */
export const FIELD_LABEL: Record<string, string> = {
  amountCents: 'amount',
  dueDate: 'due date',
  nextDueDate: 'due date',
  nextRenewalDate: 'renewal date',
  balanceCents: 'balance',
  openingBalanceCents: 'balance',
  aprBps: 'interest rate',
  minimumPaymentCents: 'minimum payment',
  targetCents: 'target',
  savedCents: 'current balance',
  nextPayDate: 'payday',
  budgetCents: 'budget',
  repaymentStatus: 'repayment status',
  repaymentStartDate: 'repayment start date',
  budgetCapCents: 'monthly limit',
};

export const fieldLabel = (field: string) => FIELD_LABEL[field] ?? field.replace(/Cents$|Bps$/, '').replace(/([A-Z])/g, ' $1').toLowerCase();

type WithStatus = Pick<BaseRecord, 'dataStatus'>;

/** The status of one field ("confirmed" when the record does not say). */
export function fieldStatus(record: WithStatus | null | undefined, field: string): DataStatus {
  return record?.dataStatus?.[field] ?? 'confirmed';
}

export const isMissing = (record: WithStatus | null | undefined, field: string) => fieldStatus(record, field) === 'missing';

/** Fields that are not confirmed, in the order they were marked. */
export function openFields(record: WithStatus | null | undefined): Array<{ field: string; status: Exclude<DataStatus, 'confirmed'> }> {
  return Object.entries(record?.dataStatus ?? {})
    .filter((e): e is [string, Exclude<DataStatus, 'confirmed'>] => Boolean(e[1]) && e[1] !== 'confirmed')
    .map(([field, status]) => ({ field, status }));
}

/** The least sure status a record has (missing, then outdated, then estimate, then confirmed). */
export function overallStatus(record: WithStatus | null | undefined): DataStatus {
  const statuses = openFields(record).map((f) => f.status);
  for (const s of ['missing', 'outdated', 'estimate'] as const) if (statuses.includes(s)) return s;
  return 'confirmed';
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The data status after an edit: every field given a new value counts as confirmed (you typed it),
 * fields not changed keep their status. An explicit `dataStatus` in the edit wins.
 */
export function statusAfterEdit(existing: Record<string, unknown> & WithStatus, changes: Record<string, unknown>): DataStatusMap | null | undefined {
  if ('dataStatus' in changes) return changes.dataStatus as DataStatusMap | null;
  const current = existing.dataStatus;
  if (!current) return current;
  let next: DataStatusMap | null = null;
  for (const field of Object.keys(current)) {
    if (current[field] === 'confirmed' || !(field in changes) || same(existing[field], changes[field])) continue;
    // A missing value cleared again is still missing.
    if (changes[field] === null || changes[field] === '' || changes[field] === undefined) continue;
    next = { ...(next ?? current), [field]: 'confirmed' };
  }
  return next ?? current;
}

/** The status map with these fields marked confirmed (the "This is right" button). */
export function confirmFields(record: WithStatus, fields?: string[]): DataStatusMap {
  const out: DataStatusMap = { ...(record.dataStatus ?? {}) };
  for (const f of fields ?? Object.keys(out)) out[f] = 'confirmed';
  return out;
}

export interface ConfirmationItem {
  table: RecordTableName;
  id: string;
  name: string;
  fields: Array<{ field: string; label: string; status: Exclude<DataStatus, 'confirmed'> }>;
  status: Exclude<DataStatus, 'confirmed'>;
  /** Where to fix it in the app. */
  path: string;
}

const TABLE_PATHS: Partial<Record<RecordTableName, string>> = {
  accounts: '/accounts', bills: '/bills', subscriptions: '/subscriptions', debts: '/debt', goals: '/savings',
  incomeSources: '/paycheck', categories: '/spending', savingsChallenges: '/savings',
};

/**
 * Balances confirmed a while ago are out of date: debts and accounts with a balance date
 * older than OUTDATED_AFTER_DAYS (only for records setup created or marked).
 */
function derivedOutdated(record: BaseRecord & { balanceAsOf?: ISODate | null }, field: string, today: ISODate): boolean {
  if (!record.dataStatus || record.dataStatus[field] !== 'confirmed') return false;
  return Boolean(record.balanceAsOf && record.balanceAsOf < addDays(today, -OUTDATED_AFTER_DAYS));
}

/** Everything still to confirm, fill in or update, most urgent first. */
export function confirmationQueue(data: Pick<FinanceData, 'accounts' | 'bills' | 'subscriptions' | 'debts' | 'goals' | 'incomeSources' | 'categories'>, today: ISODate): ConfirmationItem[] {
  const items: ConfirmationItem[] = [];
  const tables: Array<[RecordTableName, Array<BaseRecord & { name: string; balanceAsOf?: ISODate | null }>, string | null]> = [
    ['incomeSources', data.incomeSources, null],
    ['bills', data.bills, null],
    ['debts', data.debts, 'balanceCents'],
    ['accounts', data.accounts, 'openingBalanceCents'],
    ['subscriptions', data.subscriptions, null],
    ['goals', data.goals, null],
    ['categories', data.categories, null],
  ];
  for (const [table, records, balanceField] of tables) {
    for (const r of records) {
      if (r.archived || r.isDemo) continue;
      const fields = openFields(r).map((f) => ({ ...f, label: fieldLabel(f.field) }));
      if (balanceField && derivedOutdated(r, balanceField, today)) fields.push({ field: balanceField, status: 'outdated', label: fieldLabel(balanceField) });
      if (!fields.length) continue;
      const status = fields.some((f) => f.status === 'missing') ? 'missing' : fields.some((f) => f.status === 'outdated') ? 'outdated' : 'estimate';
      items.push({ table, id: r.id, name: r.name, fields, status, path: TABLE_PATHS[table] ?? '/' });
    }
  }
  const rank = { missing: 0, outdated: 1, estimate: 2 } as const;
  return items.sort((a, b) => rank[a.status] - rank[b.status]);
}
