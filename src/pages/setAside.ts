import { allocationStates } from '../finance/allocations';
import type { FinanceData } from '../finance/data';
import { today as todayISO } from '../lib/dates';

/** Money from paychecks that is set aside for each goal or debt (held, not moved), and planned from paychecks to come. */
export function setAsideFor(data: FinanceData | undefined, targetType: 'goal' | 'debt') {
  const out = new Map<string, { held: number; planned: number }>();
  if (!data) return out;
  for (const s of allocationStates(data, todayISO()).values()) {
    if (s.allocation.targetType !== targetType || !s.allocation.targetId) continue;
    const v = out.get(s.allocation.targetId) ?? { held: 0, planned: 0 };
    out.set(s.allocation.targetId, { held: v.held + s.reservedCents, planned: v.planned + s.plannedCents });
  }
  return out;
}

