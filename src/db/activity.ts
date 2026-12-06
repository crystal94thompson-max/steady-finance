import { createId, nowISO } from '../lib/ids';
import { db } from './database';
import type { ActivityEntry } from './types';

export const ACTIVITY_LIMIT = 1000;

export async function logActivity(entry: Omit<ActivityEntry, 'id' | 'at' | 'isDemo'> & { isDemo?: 0 | 1 }): Promise<void> {
  await db.activity.add({ id: createId(), at: nowISO(), isDemo: 0, ...entry });
}

/** Keep the history from growing without limit. */
export async function pruneActivity(limit = ACTIVITY_LIMIT): Promise<void> {
  const count = await db.activity.count();
  if (count <= limit) return;
  const oldest = await db.activity.orderBy('at').limit(count - limit).primaryKeys();
  await db.activity.bulkDelete(oldest);
}
