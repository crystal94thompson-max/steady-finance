import { createId, nowISO } from '../lib/ids';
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
 * Per-table rules applied on every edit, wherever it comes from.
 * Accounts: changing the balance by hand means "this is what the bank shows now",
 * so the balance anchor moves and earlier entries stop adjusting it.
 */
const UPDATE_RULES: Partial<Record<RecordTableName, (existing: Record<string, unknown>, changes: Record<string, unknown>) => Record<string, unknown>>> = {
  accounts: (existing, changes) => {
    if (changes.balanceCents === undefined || changes.balanceCents === existing.balanceCents) return changes;
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return { ...changes, balanceUpdatedAt: nowISO(), balanceAsOf: changes.balanceAsOf && changes.balanceAsOf !== existing.balanceAsOf ? changes.balanceAsOf : iso };
  },
};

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

  async create(input: NewRecord<RecordTables[K]>, options: { log?: boolean } = {}): Promise<RecordTables[K]> {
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

  async bulkCreate(inputs: Array<NewRecord<RecordTables[K]>>, options: { label?: string; isDemo?: 0 | 1 } = {}): Promise<RecordTables[K][]> {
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
      const updated = { ...existing, ...safe, updatedAt: nowISO() } as RecordTables[K];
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
