import { StatusBadge, type StatusTone } from '../../components/display';
import type { IconName } from '../../components/Icon';
import { OCCURRENCE_STATUS_LABEL, type OccurrenceStatus } from '../../finance/billSchedule';

/**
 * Calm, predictable status labels. Colour is never the only signal (each has an icon and words),
 * and nothing uses alarm red: a bill past its due date is shown in a soft amber.
 */
const DISPLAY: Record<OccurrenceStatus, { tone: StatusTone; icon: IconName; label?: string }> = {
  upcoming: { tone: 'neutral', icon: 'calendar' },
  'due-today': { tone: 'info', icon: 'clock' },
  overdue: { tone: 'warning', icon: 'clock' },
  scheduled: { tone: 'info', icon: 'repeat' },
  partial: { tone: 'info', icon: 'sliders' },
  paid: { tone: 'success', icon: 'check' },
  skipped: { tone: 'neutral', icon: 'chevronRight' },
};

export function statusLabel(status: OccurrenceStatus): string {
  return DISPLAY[status].label ?? OCCURRENCE_STATUS_LABEL[status];
}

export function BillStatusBadge({ status }: { status: OccurrenceStatus }) {
  const d = DISPLAY[status];
  return <StatusBadge tone={d.tone} icon={d.icon}>{statusLabel(status)}</StatusBadge>;
}
