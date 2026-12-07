import { createId, nowISO } from '../lib/ids';
import { statusAfterEdit } from '../finance/dataStatus';
import { logActivity } from './activity';
import { db, recordTable } from './database';
import { getEntity, referencesTo } from './entities';
import type { BaseRecord, NewRecord, RecordTableName, RecordTables } from './types';

export interface UnlinkedReference {
  table: RecordTableName;
  id: string;
  field: string;
}

/** Everything needed to undo a delete. */
export interface DeletedRecord<T> {
  record: T;
  unlinked: UnlinkedReference[];
}

export interface ReferenceSummary {
  table: RecordTableName;
  label: string;
  count: number;
}

/** Fill in system fields for a new record (used by the repository and by multi-step finance actions). */
export function buildRecord<T>(input: object, isDemo: 0 | 1 = 0): T {
  const now = nowISO();
  return { ...input, id: (input as { id?: string }).id ?? createId(), createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo } as T;
}

/**
 * Per-table rules applied to every new record and every edit, wherever it comes from
 * (forms, CSV import, quick actions), so the data stays consistent.
 */
const CREATE_RULES: Partial<Record<RecordTableName, (input: Record<string, unknown>, index: number, existingCount: number) => Record<string, unknown>>> = {
  bills: (input) => ({
    status: 'active', remindersEnabled: true, weekendRule: 'none', attachments: [], ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null && v !== '')),
  }),
  subscriptions: (input) => ({
    status: 'active', autoRenew: true, notes: '', ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null && v !== '')),
  }),
  debts: (input) => ({
    status: 'active', autopay: false, ...input,
    originalBalanceCents: input.originalBalanceCents ?? input.balanceCents ?? null,
    balanceAsOf: input.balanceAsOf || todayISO(),
  }),
  goals: (input, index, existingCount) => ({
    status: 'active', spentCents: 0, cycle: 1, cycles: [], ...input,
    startingCents: typeof input.startingCents === 'number' ? input.startingCents : (input.savedCents ?? 0),
    sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : existingCount + index,
  }),
  accounts: (input, index, existingCount) => {
    const known = input.openingBalanceCents !== null && input.openingBalanceCents !== undefined;
    return {
      ...input,
      openingBalanceCents: known ? input.openingBalanceCents : null,
      openingDate: input.openingDate || todayISO(),
      balanceAsOf: input.balanceAsOf ?? (known ? input.openingDate || todayISO() : null),
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : existingCount + index,
      draft: Boolean(input.draft) || !known,
    };
  },
};

const UPDATE_RULES: Partial<Record<RecordTableName, (existing: Record<string, unknown>, changes: Record<string, unknown>) => Record<string, unknown>>> = {
  accounts: (existing, changes) => {
    // Entering a balance that was missing finishes the setup and counts as confirming it.
    if (existing.openingBalanceCents == null && changes.openingBalanceCents != null) {
      return { ...changes, draft: false, balanceAsOf: changes.balanceAsOf ?? todayISO() };
    }
    return changes;
  },
};

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function titleOf(table: RecordTableName, record: object): string {
  const value = (record as Record<string, unknown>)[getEntity(table).titleField];
  return value ? String(value) : getEntity(table).singular;
}

/**
 * Generic data access for one record table. Every module uses this, so
 * timestamps, archiving, activity history and link safety behave identically everywhere.
 */
export class Repository<K extends RecordTableName> {
  constructor(readonly tableName: K) {}

  private get table() {
    return recordTable(this.tableName);
  }

  get(id: string): Promise<RecordTables[K] | undefined> {
    return this.table.get(id);
  }

  async list(options: { includeArchived?: boolean } = {}): Promise<RecordTables[K][]> {
    const all = await this.table.toArray();
    return options.includeArchived ? all : all.filter((r) => !r.archived);
  }

  count(): Promise<number> {
    return this.table.count();
  }

  private async applyCreateRules(inputs: Array<NewRecord<RecordTables[K]>>): Promise<Array<NewRecord<RecordTables[K]>>> {
    const rule = CREATE_RULES[this.tableName];
    if (!rule) return inputs;
    const existing = await this.table.count();
    return inputs.map((input, index) => rule(input as unknown as Record<string, unknown>, index, existing) as unknown as NewRecord<RecordTables[K]>);
  }

  async create(rawInput: NewRecord<RecordTables[K]>, options: { log?: boolean } = {}): Promise<RecordTables[K]> {
    const [input] = await this.applyCreateRules([rawInput]);
    const now = nowISO();
    const record = {
      ...input,
      id: input.id ?? createId(),
      createdAt: now,
      updatedAt: now,
      archived: 0,
      archivedAt: null,
      isDemo: input.isDemo ?? 0,
    } as unknown as RecordTables[K];
    await db.transaction('rw', this.table, db.activity, async () => {
      await this.table.add(record);
      if (options.log !== false) {
        await logActivity({ action: 'create', table: this.tableName, recordId: record.id, label: `Added ${titleOf(this.tableName, record)}`, isDemo: record.isDemo });
      }
    });
    return record;
  }

  async bulkCreate(rawInputs: Array<NewRecord<RecordTables[K]>>, options: { label?: string; isDemo?: 0 | 1 } = {}): Promise<RecordTables[K][]> {
    const inputs = await this.applyCreateRules(rawInputs);
    const now = nowISO();
    const records = inputs.map(
      (input) =>
        ({
          ...input,
          id: input.id ?? createId(),
          createdAt: now,
          updatedAt: now,
          archived: 0,
          archivedAt: null,
          isDemo: input.isDemo ?? options.isDemo ?? 0,
        }) as unknown as RecordTables[K],
    );
    await db.transaction('rw', this.table, db.activity, async () => {
      await this.table.bulkAdd(records);
      await logActivity({
        action: 'import',
        table: this.tableName,
        recordId: null,
        label: options.label ?? `Imported ${records.length} ${getEntity(this.tableName).plural}`,
        isDemo: options.isDemo ?? 0,
      });
    });
    return records;
  }

  async update(id: string, changes: Partial<Omit<RecordTables[K], keyof BaseRecord>> & { notes?: string }): Promise<RecordTables[K]> {
    return db.transaction('rw', this.table, db.activity, async () => {
      const existing = await this.table.get(id);
      if (!existing) throw new Error(`That ${getEntity(this.tableName).singular} could not be found.`);
      const { id: _ignoredId, createdAt: _c, isDemo: _d, ...rest } = changes as Record<string, unknown>;
      const rule = UPDATE_RULES[this.tableName];
      const safe = rule ? rule(existing as unknown as Record<string, unknown>, rest) : rest;
      // Values you change yourself count as confirmed (setup marks estimates and missing details).
      const dataStatus = statusAfterEdit(existing as unknown as Record<string, unknown>, safe);
      const updated = { ...existing, ...safe, ...(dataStatus !== undefined ? { dataStatus } : {}), updatedAt: nowISO() } as RecordTables[K];
      await this.table.put(updated);
      await logActivity({ action: 'update', table: this.tableName, recordId: id, label: `Edited ${titleOf(this.tableName, updated)}`, isDemo: updated.isDemo });
      return updated;
    });
  }

  private async setArchived(id: string, archived: boolean): Promise<RecordTables[K]> {
    return db.transaction('rw', this.table, db.activity, async () => {
      const existing = await this.table.get(id);
      if (!existing) throw new Error(`That ${getEntity(this.tableName).singular} could not be found.`);
      const updated = { ...existing, archived: archived ? 1 : 0, archivedAt: archived ? nowISO() : null, updatedAt: nowISO() } as RecordTables[K];
      await this.table.put(updated);
      await logActivity({
        action: archived ? 'archive' : 'restore',
        table: this.tableName,
        recordId: id,
        label: `${archived ? 'Archived' : 'Restored'} ${titleOf(this.tableName, updated)}`,
        isDemo: updated.isDemo,
      });
      return updated;
    });
  }

  archive(id: string) {
    return this.setArchived(id, true);
  }

  restore(id: string) {
    return this.setArchived(id, false);
  }

  /** Which other records link to this one (shown before deleting). */
  async findReferences(id: string): Promise<ReferenceSummary[]> {
    const summaries: ReferenceSummary[] = [];
    for (const ref of referencesTo(this.tableName)) {
      const count = await recordTable(ref.table).filter((r) => (r as unknown as Record<string, unknown>)[ref.field] === id).count();
      if (count > 0) summaries.push({ table: ref.table, label: getEntity(ref.table).plural, count });
    }
    return summaries;
  }

  /** Permanently delete. Linked records keep their own details; only the link is cleared. Returns undo info. */
  async delete(id: string): Promise<DeletedRecord<RecordTables[K]>> {
    const refs = referencesTo(this.tableName);
    const tables = [this.table, db.activity, ...refs.map((r) => recordTable(r.table))];
    return db.transaction('rw', tables, async () => {
      const record = await this.table.get(id);
      if (!record) throw new Error(`That ${getEntity(this.tableName).singular} could not be found.`);
      const unlinked: UnlinkedReference[] = [];
      for (const ref of refs) {
        const linked = await recordTable(ref.table)
          .filter((r) => (r as unknown as Record<string, unknown>)[ref.field] === id)
          .toArray();
        for (const item of linked) {
          await recordTable(ref.table).update(item.id, { [ref.field]: null } as never);
          unlinked.push({ table: ref.table, id: item.id, field: ref.field });
        }
      }
      await this.table.delete(id);
      await logActivity({ action: 'delete', table: this.tableName, recordId: id, label: `Deleted ${titleOf(this.tableName, record)}`, isDemo: record.isDemo });
      return { record, unlinked };
    });
  }

  /** Undo a delete: put the record back and restore any links that were cleared. */
  async undoDelete(deleted: DeletedRecord<RecordTables[K]>): Promise<void> {
    const tables = [this.table, db.activity, ...referencesTo(this.tableName).map((r) => recordTable(r.table))];
    await db.transaction('rw', tables, async () => {
      await this.table.put(deleted.record);
      for (const link of deleted.unlinked) {
        const target = await recordTable(link.table).get(link.id);
        if (target && (target as unknown as Record<string, unknown>)[link.field] == null) {
          await recordTable(link.table).update(link.id, { [link.field]: deleted.record.id } as never);
        }
      }
      await logActivity({ action: 'restore', table: this.tableName, recordId: deleted.record.id, label: `Brought back ${titleOf(this.tableName, deleted.record)}`, isDemo: deleted.record.isDemo });
    });
  }
}

const cache = new Map<RecordTableName, unknown>();

export function repo<K extends RecordTableName>(table: K): Repository<K> {
  let instance = cache.get(table) as Repository<K> | undefined;
  if (!instance) {
    instance = new Repository(table);
    cache.set(table, instance);
  }
  return instance;
}
