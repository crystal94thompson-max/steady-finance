import type { BaseRecord } from '../db/types';
import { DATA_STATUS_LABEL, fieldLabel, openFields } from '../finance/dataStatus';
import { StatusBadge } from './display';

const TONE = { missing: 'warning', outdated: 'warning', estimate: 'info' } as const;

/**
 * Small badges saying which values are estimates, missing or out of date (from personal setup).
 * Shows nothing for a record whose values are all confirmed or were typed in by you.
 */
export function DataStatusBadges({ record, fields }: { record: Pick<BaseRecord, 'dataStatus'>; fields?: string[] }) {
  const open = openFields(record).filter((f) => !fields || fields.includes(f.field));
  if (!open.length) return null;
  const groups = (['missing', 'outdated', 'estimate'] as const)
    .map((status) => ({ status, names: open.filter((f) => f.status === status).map((f) => fieldLabel(f.field)) }))
    .filter((g) => g.names.length);
  return (
    <span className="data-status">
      {groups.map((g) => (
        <StatusBadge key={g.status} tone={TONE[g.status]} icon={g.status === 'estimate' ? 'info' : 'alert'}>
          {DATA_STATUS_LABEL[g.status]}: {g.names.join(', ')}
        </StatusBadge>
      ))}
    </span>
  );
}
