import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { db } from '../db/database';
import { syncSubscriptions } from './startup';

/**
 * Keeps each subscription's price history in step with its current price. When a price is
 * edited anywhere (a form, an import or an undo), the change is added to its history.
 * Renders nothing.
 */
export function SubscriptionPriceSync() {
  const signature = useLiveQuery(async () => (await db.subscriptions.toArray()).map((s) => `${s.id}:${s.amountCents}:${s.feesCents ?? 0}:${s.archived}`).sort().join('|'), []);
  useEffect(() => {
    if (signature === undefined) return;
    const timer = window.setTimeout(() => void syncSubscriptions(), 50);
    return () => window.clearTimeout(timer);
  }, [signature]);
  return null;
}
