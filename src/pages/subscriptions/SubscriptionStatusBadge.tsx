import { StatusBadge, type StatusTone } from '../../components/display';
import type { Subscription, SubscriptionStatus } from '../../db/types';
import { STATUS_LABELS } from '../../finance/subscriptions';

const TONES: Record<SubscriptionStatus, StatusTone> = {
  active: 'success',
  trial: 'info',
  paused: 'neutral',
  considering: 'info',
  cancel_scheduled: 'warning',
  cancelled: 'neutral',
  expired: 'neutral',
};

/** Status in words (never colour alone). */
export function SubscriptionStatusBadge({ status }: { status: SubscriptionStatus }) {
  return <StatusBadge tone={TONES[status]}>{STATUS_LABELS[status]}</StatusBadge>;
}

/** The subscription's own icon (an emoji or short text), or its first letter. */
export function SubscriptionIcon({ sub }: { sub: Pick<Subscription, 'icon' | 'name'> }) {
  const text = sub.icon?.trim() || sub.name.trim().charAt(0).toUpperCase() || '?';
  return <span className="sub-icon" aria-hidden="true">{text.slice(0, 2)}</span>;
}

