import { logActivity } from '../../db/activity';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { DEFAULT_SETTINGS, getSettings, updateSettings, type AppSettings } from '../../db/settings';
import type { RecordTableName } from '../../db/types';
import { createId } from '../../lib/ids';
import type { ISODate } from '../../lib/dates';
import { loadFinanceData } from '../data';
import { paycheckPrefsFrom, type FinancialPriority } from '../financialPriorities';
import { buildSetupPlan, type PlanItem } from './plan';
import type { SetupFile } from './profile';

/**
 * Apply personal setup: add only the items you left ticked on the review screen, and only if
 * they are still missing. The plan is worked out again inside one transaction, so nothing is
 * ever added twice, nothing you entered is changed, and either everything is added or nothing is.
 */

/** Records are added in this order, so the ones others point at exist first. */
const ORDER: Array<RecordTableName | 'settings'> = [
  'settings', 'categories', 'accounts', 'incomeSources', 'debts', 'bills', 'subscriptions', 'goals', 'savingsChallenges', 'allocationTemplates', 'financialRoutines',
];

/** Dashboard sections setup knows about (anything not listed open is folded away). */
export const DASHBOARD_SECTION_IDS = ['gettingStarted', 'priorities', 'safeToSpend', 'quickActions', 'obligations', 'paycheckLeft', 'routines', 'overview', 'allocation', 'budget', 'trend', 'debt', 'savings', 'subscriptions', 'netWorth'];

export interface ApplyResult {
  added: number;
  skipped: number;
  /** Titles of what was added, by section, for the summary. */
  addedTitles: string[];
}

function setPath(record: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.');
  let target: Record<string, unknown> | unknown[] = record;
  for (const [i, p] of parts.entries()) {
    const last = i === parts.length - 1;
    const key = Array.isArray(target) ? Number(p) : p;
    if (last) (target as Record<string | number, unknown>)[key] = value;
    else target = (target as Record<string | number, unknown>)[key] as Record<string, unknown>;
  }
}

/** The settings patch for one item, with only blanks filled (checked again against current settings). */
function settingsPatch(item: PlanItem, current: AppSettings): Record<string, unknown> {
  const s = item.settings ?? {};
  const out: Record<string, unknown> = {};
  if (s.profile) out.profile = s.profile;
  if (s.displayName && !current.displayName) out.displayName = s.displayName;
  if (s.financialPriorities) {
    const list = s.financialPriorities as FinancialPriority[];
    out.financialPriorities = list;
    out.paycheck = paycheckPrefsFrom(list);
  }
  if (s.priorities) out.priorities = s.priorities;
  const dash = s.dashboard as { open?: string[] } | undefined;
  if (dash?.open) out.dashboard = { collapsed: DASHBOARD_SECTION_IDS.filter((id) => !dash.open!.includes(id)) };
  const checkin = s.checkin as { add?: string[] } | undefined;
  if (checkin) {
    const added = (checkin.add ?? []).map((label) => ({ id: `setup-${createId().slice(0, 8)}`, label, required: true }));
    // The starting list is replaced (a short checklist); a list you changed only gets the missing steps.
    const untouched = JSON.stringify(current.checkin.items) === JSON.stringify(DEFAULT_SETTINGS.checkin.items);
    const items = untouched && added.length ? added : [...current.checkin.items, ...added];
    out.checkin = { enabled: true, items };
  }
  return out;
}

export async function applySetup(file: SetupFile, selectedIds: Iterable<string>, today: ISODate): Promise<ApplyResult> {
  const selected = new Set(selectedIds);
  return db.transaction('rw', db.tables, async () => {
    const [data, settings] = await Promise.all([loadFinanceData(), getSettings()]);
    const plan = buildSetupPlan(file, data, settings, today);
    const ids = new Map<string, string>();
    for (const item of plan.items) if (item.existingId) ids.set(item.id, item.existingId);
    const chosen = plan.items.filter((i) => i.action === 'add' && selected.has(i.id))
      .sort((a, b) => ORDER.indexOf(a.table) - ORDER.indexOf(b.table));
    const createdIncome = new Set<string>();
    const applied: string[] = [];
    const titles: string[] = [];

    for (const item of chosen) {
      if (item.table === 'settings') {
        const patch = settingsPatch(item, await getSettings());
        if (Object.keys(patch).length) await updateSettings(patch as never);
        applied.push(item.id);
        titles.push(item.title);
        continue;
      }
      const record: Record<string, unknown> = structuredClone(item.record ?? {});
      for (const ref of item.refs ?? []) {
        if (ref.field.startsWith('link:')) continue;
        setPath(record, ref.field, ids.get(`${ref.table}:${ref.key}`) ?? null);
      }
      // A bill standing for a debt that is not there is a plain bill.
      if (record.coversTable && !record.coversId) record.coversTable = null;
      const created = await repo(item.table).create({ ...record, setupKey: item.id } as never, { log: false });
      ids.set(item.id, created.id);
      if (item.table === 'incomeSources') createdIncome.add(item.id);
      // A template made here is linked to income made here (never to income you set up yourself).
      for (const ref of item.refs ?? []) {
        if (ref.field !== 'link:templateId') continue;
        const incomeId = `${ref.table}:${ref.key}`;
        const target = ids.get(incomeId);
        if (target && createdIncome.has(incomeId)) await db.incomeSources.update(target, { templateId: created.id });
      }
      applied.push(item.id);
      titles.push(item.title);
    }

    if (applied.length) {
      const current = await getSettings();
      await updateSettings({ setup: { appliedKeys: [...new Set([...current.setup.appliedKeys, ...applied])], lastAppliedAt: new Date().toISOString() } });
      // One plain entry: what kind of thing happened, never names or amounts.
      await logActivity({ action: 'import', table: 'settings', recordId: null, label: `Personal setup added ${applied.length} item${applied.length === 1 ? '' : 's'}` });
    }
    return { added: applied.length, skipped: plan.items.length - applied.length, addedTitles: titles };
  });
}
