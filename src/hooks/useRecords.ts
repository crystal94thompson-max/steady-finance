import { useLiveQuery } from 'dexie-react-hooks';
import { recordTable } from '../db/database';
import { getEntity } from '../db/entities';
import type { RecordTableName, RecordTables } from '../db/types';

/** Live list of a table's records (re-renders automatically when data changes). */
export function useRecords<K extends RecordTableName>(table: K, options: { includeArchived?: boolean } = { includeArchived: true }): RecordTables[K][] | undefined {
  return useLiveQuery(async () => {
    const all = await recordTable(table).toArray();
    return options.includeArchived ? all : all.filter((r) => !r.archived);
  }, [table, options.includeArchived]);
}

/** id -> display name for every record in the given tables (for showing links like "Paid from: Checking"). */
export function useReferenceNames(tables: RecordTableName[]): Map<string, { name: string; archived: boolean; table: RecordTableName }> {
  const key = [...new Set(tables)].sort().join(',');
  return (
    useLiveQuery(async () => {
      const map = new Map<string, { name: string; archived: boolean; table: RecordTableName }>();
      for (const table of key ? (key.split(',') as RecordTableName[]) : []) {
        const titleField = getEntity(table).titleField;
        for (const row of await recordTable(table).toArray()) {
          map.set(row.id, { name: String((row as unknown as Record<string, unknown>)[titleField] ?? ''), archived: Boolean(row.archived), table });
        }
      }
      return map;
    }, [key]) ?? new Map()
  );
}
