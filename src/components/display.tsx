import type { ReactNode } from 'react';
import type { DueStatus } from '../lib/calculations';
import { useSettings } from '../state/SettingsContext';
import type { Cents } from '../lib/money';
import { Icon, type IconName } from './Icon';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** Status always pairs colour with an icon and words, so it never relies on colour alone. */
export function StatusBadge({ tone, children, icon }: { tone: StatusTone; children: ReactNode; icon?: IconName }) {
  const defaultIcon: Record<StatusTone, IconName> = { success: 'check', warning: 'clock', danger: 'alert', info: 'info', neutral: 'clock' };
  return (
    <span className={`badge badge-${tone}`}>
      <Icon name={icon ?? defaultIcon[tone]} size={14} />
      <span>{children}</span>
    </span>
  );
}

export const DUE_STATUS_DISPLAY: Record<DueStatus, { tone: StatusTone; label: string }> = {
  paid: { tone: 'success', label: 'Paid' },
  overdue: { tone: 'danger', label: 'Overdue' },
  'due-today': { tone: 'warning', label: 'Due today' },
  'due-soon': { tone: 'warning', label: 'Due soon' },
  upcoming: { tone: 'neutral', label: 'Upcoming' },
  none: { tone: 'neutral', label: 'No date' },
};

export function DueBadge({ status }: { status: DueStatus }) {
  const display = DUE_STATUS_DISPLAY[status];
  return <StatusBadge tone={display.tone}>{display.label}</StatusBadge>;
}

/** Formatted money that respects the "Hide amounts" privacy setting. */
export function Amount({ cents, className, signDisplay }: { cents: Cents | null | undefined; className?: string; signDisplay?: 'auto' | 'always' | 'exceptZero' }) {
  const { money } = useSettings();
  return <span className={`amount num ${className ?? ''}`} tabIndex={-1}>{money(cents, { signDisplay })}</span>;
}

export function PageHeader({ title, description, icon, actions }: { title: string; description?: ReactNode; icon?: IconName; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-heading">
        {icon && (
          <span className="page-icon" aria-hidden="true">
            <Icon name={icon} size={22} />
          </span>
        )}
        <div className="stack-sm" style={{ gap: 'var(--space-1)' }}>
          <h1 tabIndex={-1} id="page-title">
            {title}
          </h1>
          {description && <p className="muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function EmptyState({ icon = 'sparkle', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon" aria-hidden="true">
        <Icon name={icon} size={24} />
      </span>
      <h3 className="empty-title">{title}</h3>
      {children && <div className="muted small empty-text">{children}</div>}
      {action && <div>{action}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, icon }: { label: string; value: ReactNode; hint?: ReactNode; icon?: IconName }) {
  return (
    <div className="stat-card">
      <div className="stat-label">
        {icon && <Icon name={icon} size={16} />}
        <span>{label}</span>
      </div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint muted small">{hint}</div>}
    </div>
  );
}

export function ProgressBar({ value, label, tone = 'sage' }: { value: number; label: string; tone?: 'sage' | 'blush' }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}%`}>
      <div className={`progress-fill progress-${tone}`} style={{ width: `${percent}%` }} />
    </div>
  );
}

export function Notice({ tone = 'info', title, children, actions }: { tone?: StatusTone; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const icon: Record<StatusTone, IconName> = { success: 'check', warning: 'clock', danger: 'alert', info: 'info', neutral: 'info' };
  return (
    <div className={`notice notice-${tone}`}>
      <Icon name={icon[tone]} />
      <div className="notice-body">
        {title && <p className="notice-title">{title}</p>}
        {children && <div className="small">{children}</div>}
      </div>
      {actions && <div className="row notice-actions">{actions}</div>}
    </div>
  );
}
