import { logActivity } from '../db/activity';
import { createSnapshot } from '../db/backup';
import { db, RECORD_TABLES, recordTable } from '../db/database';
import { referencesTo } from '../db/entities';
import { repo } from '../db/repository';
import { updateSettings } from '../db/settings';
import type { NewRecord, RecordTableName } from '../db/types';
import { today } from '../lib/dates';
import { buildDemoData } from './demoData';

export async function countDemoRecords(): Promise<number> {
  let total = 0;
  for (const table of RECORD_TABLES) total += await recordTable(table).where('isDemo').equals(1).count();
  return total;
}

/** Add sample records (tagged isDemo = 1). Does nothing if sample data is already present. */
export async function enableDemoMode(): Promise<number> {
  if ((await countDemoRecords()) > 0) {
    await updateSettings({ demoMode: true });
    return 0;
  }
  const dataset = buildDemoData(today());
  let added = 0;
  for (const table of Object.keys(dataset) as RecordTableName[]) {
    const rows = dataset[table] as Array<NewRecord<never>> | undefined;
    if (!rows?.length) continue;
    await repo(table).bulkCreate(rows, { isDemo: 1, label: `Added sample ${table} for demo mode` });
    added += rows.length;
  }
  await updateSettings({ demoMode: true });
  return added;
}

/**
 * Remove every sample record and its history. Real records are never deleted;
 * if one was linked to a sample record, only that link is cleared.
 */
export async function disableDemoMode(): Promise<number> {
  const count = await countDemoRecords();
  if (count > 0) await createSnapshot('Before removing demo data', { force: true });
  const tables = [...RECORD_TABLES.map((t) => recordTable(t)), db.activity];
  await db.transaction('rw', tables, async () => {
    for (const table of RECORD_TABLES) {
      const demoIds = new Set(await recordTable(table).where('isDemo').equals(1).primaryKeys());
      if (demoIds.size === 0) continue;
      for (const ref of referencesTo(table)) {
        const linked = await recordTable(ref.table)
          .filter((r) => !r.isDemo && demoIds.has((r as unknown as Record<string, string>)[ref.field]))
          .toArray();
        for (const row of linked) await recordTable(ref.table).update(row.id, { [ref.field]: null } as never);
      }
      await recordTable(table).bulkDelete([...demoIds]);
    }
    await db.activity.where('isDemo').equals(1).delete();
  });
  await updateSettings({ demoMode: false });
  if (count > 0) await logActivity({ action: 'demo', table: 'all', recordId: null, label: `Removed ${count} sample records` });
  return count;
}
