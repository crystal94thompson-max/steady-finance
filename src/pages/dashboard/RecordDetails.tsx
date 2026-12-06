import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Amount, EmptyState } from '../../components/display';
import { Modal } from '../../components/Modal';
import { ENTITIES, GOAL_ENTRY_LABELS } from '../../db/entities';
import type { RecordTableName } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import type { ActionRequest } from '../../finance/priorities';
import { formatBps } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { MODULES } from '../../app/modules';

export interface DetailsTarget {
  table: 'bills' | 'debts' | 'subscriptions' | 'incomeSources' | 'reminders' | 'goals' | 'accounts';
  id: string;
}

interface HistoryRow { id: string; date: string; label: string; amount: number | null }

function historyFor(target: DetailsTarget, data: FinanceData): { title: string; rows: HistoryRow[] } | null {
  const sort = (rows: HistoryRow[]) => rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  switch (target.table) {
    case 'bills':
      return { title: 'Payment history', rows: sort(data.billPayments.filter((p) => !p.archived && p.billId === target.id).map((p) => ({ id: p.id, date: p.paidDate, label: `Covers the ${p.dueDate} due date`, amount: p.amountCents }))) };
    case 'debts':
      return { title: 'Payment history', rows: sort(data.debtPayments.filter((p) => !p.archived && p.debtId === target.id).map((p) => ({ id: p.id, date: p.date, label: p.dueDate ? `Scheduled payment (due ${p.dueDate})` : 'Extra payment', amount: p.amountCents }))) };
    case 'goals':
      return { title: 'Savings history', rows: sort(data.goalContributions.filter((p) => !p.archived && p.goalId === target.id).map((p) => ({ id: p.id, date: p.date, label: GOAL_ENTRY_LABELS[p.kind ?? 'regular'] ?? 'Added to savings', amount: p.amountCents }))) };
    case 'subscriptions':
    case 'incomeSources':
      return { title: target.table === 'subscriptions' ? 'Recorded charges' : 'Logged paychecks', rows: sort(data.transactions.filter((t) => !t.archived && t.linkedTable === target.table && t.linkedId === target.id).map((t) => ({ id: t.id, date: t.date, label: t.linkedDate ? `For ${t.linkedDate}` : t.description, amount: t.amountCents }))) };
    case 'accounts':
      return { title: 'Recent entries', rows: sort(data.transactions.filter((t) => !t.archived && (t.accountId === target.id || t.transferAccountId === target.id)).map((t) => ({ id: t.id, date: t.date, label: `${t.description}${t.status === 'pending' ? ' (pending)' : ''}`, amount: t.amountCents }))) };
    default:
      return null;
  }
}

const ACTION_FOR: Partial<Record<DetailsTarget['table'], (id: string) => { label: string; request: ActionRequest }>> = {
  bills: (id) => ({ label: 'Mark paid', request: { type: 'billPayment', prefill: { billId: id } } }),
  debts: (id) => ({ label: 'Record payment', request: { type: 'debtPayment', prefill: { debtId: id } } }),
  goals: (id) => ({ label: 'Add to savings', request: { type: 'savings', prefill: { goalId: id } } }),
  subscriptions: (id) => ({ label: 'Record charge', request: { type: 'subscriptionCharge', prefill: { subscriptionId: id } } }),
  incomeSources: (id) => ({ label: 'Log paycheck', request: { type: 'paycheck', prefill: { incomeSourceId: id } } }),
  accounts: (id) => ({ label: 'Update balance', request: { type: 'balance', prefill: { accountId: id } } }),
};

/** A read-only look at one record and its history, with a link to edit it on its own page. */
export function RecordDetails({ target, data, onClose, onAction }: { target: DetailsTarget | null; data: FinanceData; onClose: () => void; onAction: (request: ActionRequest) => void }) {
  const { money, date } = useSettings();
  const rows = target ? (data[target.table] as Array<{ id: string; name?: string; title?: string }>) : [];
  const record = target ? rows.find((r) => r.id === target.id) : undefined;
  const entity = target ? ENTITIES[target.table as RecordTableName] : undefined;
  const module = target ? MODULES.find((m) => m.tables?.includes(target.table as RecordTableName)) : undefined;
  const history = target && record ? historyFor(target, data) : null;
  const action = target && ACTION_FOR[target.table]?.(target.id);

  const display = (key: string, value: unknown): string => {
    const field = entity?.fields.find((f) => f.key === key);
    if (!field || value === null || value === undefined || value === '') return '—';
    switch (field.type) {
      case 'money': return money(value as number);
      case 'date': return date(value as string);
      case 'boolean': return value ? 'Yes' : 'No';
      case 'percent': return formatBps(value as number);
      case 'select': return field.options?.find((o) => o.value === value)?.label ?? String(value);
      case 'reference': {
        const ref = field.ref ? (data[field.ref as keyof FinanceData] as Array<{ id: string; name?: string }> | undefined) : undefined;
        return ref?.find((r) => r.id === value)?.name ?? '—';
      }
      default: return String(value);
    }
  };

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      title={record ? (record.name ?? record.title ?? 'Details') : 'Details'}
      description={entity?.singular ? `${entity.singular[0].toUpperCase()}${entity.singular.slice(1)} details` : undefined}
      footer={
        <>
          {module && <Link className="btn btn-ghost btn-md" to={module.path} onClick={onClose}>Edit on the {module.label} page</Link>}
          {action && record && <Button variant="primary" onClick={() => onAction(action.request)}>{action.label}</Button>}
        </>
      }
    >
      {!record || !entity ? (
        <EmptyState title="This record is no longer available" icon="info">It may have been archived or deleted.</EmptyState>
      ) : (
        <div className="stack">
          <dl className="details-list">
            {entity.fields.filter((f) => !f.hidden && f.key !== 'notes').map((f) => (
              <div key={f.key}>
                <dt>{f.shortLabel ?? f.label}</dt>
                <dd className={f.type === 'money' ? 'num' : undefined}>{display(f.key, (record as Record<string, unknown>)[f.key])}</dd>
              </div>
            ))}
          </dl>
          {Boolean((record as { notes?: string }).notes) && <p className="small"><strong>Notes: </strong>{(record as { notes?: string }).notes}</p>}
          {history && (
            <section className="stack-sm" aria-label={history.title}>
              <h3 className="subsection-title">{history.title}</h3>
              {history.rows.length === 0 ? (
                <p className="muted small">Nothing recorded yet.</p>
              ) : (
                <ul className="history-list">
                  {history.rows.map((row) => (
                    <li key={row.id}>
                      <span className="num">{date(row.date)}</span>
                      <span className="history-label">{row.label}</span>
                      {row.amount !== null && <Amount cents={row.amount} />}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}
