import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { db } from '../db/database';
import { syncBills } from './startup';

/**
 * Keeps each bill's due dates in step with its schedule. Whenever a bill is added or edited
 * (from any page, an import or an undo), its upcoming due dates are brought up to date.
 * Renders nothing.
 */
export function BillScheduleSync() {
  const signature = useLiveQuery(async () => (await db.bills.toArray()).map((b) => `${b.id}:${b.updatedAt}:${b.archived}`).sort().join('|'), []);
  useEffect(() => {
    if (signature === undefined) return;
    const timer = window.setTimeout(() => void syncBills(), 50);
    return () => window.clearTimeout(timer);
  }, [signature]);
  return null;
}
