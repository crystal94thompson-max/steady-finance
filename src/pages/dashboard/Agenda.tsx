import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '../../components/Button';
import { Amount, DueBadge, EmptyState } from '../../components/display';
import { Icon, type IconName } from '../../components/Icon';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { buildAgenda, type AgendaItem, type AgendaKind } from '../../lib/agenda';
import { addDays, relativeDays, today } from '../../lib/dates';
import { nextOccurrence } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

const KIND: Record<AgendaKind, { label: string; icon: IconName }> = {
  bill: { label: 'Bill', icon: 'receipt' },
  subscription: { label: 'Subscription', icon: 'repeat' },
  income: { label: 'Payday', icon: 'paycheck' },
  debt: { label: 'Debt payment', icon: 'scale' },
  reminder: { label: 'Reminder', icon: 'bell' },
};

export function useAgenda(days: number): AgendaItem[] | undefined {
  const { settings } = useSettings();
  return useLiveQuery(async () => {
    const [bills, billOccurrences, billPayments, subscriptions, incomeSources, debts, reminders] = await Promise.all([
      db.bills.toArray(),
      db.billOccurrences.toArray(),
      db.billPayments.toArray(),
      db.subscriptions.toArray(),
      db.incomeSources.toArray(),
      db.debts.toArray(),
      db.reminders.toArray(),
    ]);
    return buildAgenda({ bills, billOccurrences, billPayments, subscriptions, incomeSources, debts, reminders }, today(), days, settings.reminders.dueSoonDays);
  }, [days, settings.reminders.dueSoonDays]);
}

export function AgendaList({ items, emptyTitle = 'Nothing scheduled', emptyText, groupByDate = false }: { items: AgendaItem[]; emptyTitle?: string; emptyText?: string; groupByDate?: boolean }) {
  const { date } = useSettings();
  const { notify } = useToast();

  const completeReminder = async (item: AgendaItem) => {
    const reminder = await repo('reminders').get(item.sourceId);
    if (!reminder) return;
    if (reminder.frequency === 'once') {
      await repo('reminders').update(reminder.id, { done: true });
      notify(`Marked “${reminder.title}” as done.`, { action: { label: 'Undo', onClick: async () => void (await repo('reminders').update(reminder.id, { done: false })) } });
    } else {
      const next = nextOccurrence(reminder.dueDate, reminder.frequency, addDays(reminder.dueDate, 1)) ?? reminder.dueDate;
      await repo('reminders').update(reminder.id, { dueDate: next });
      notify(`Done. Next reminder: ${date(next)}.`, { action: { label: 'Undo', onClick: async () => void (await repo('reminders').update(reminder.id, { dueDate: reminder.dueDate })) } });
    }
  };

  if (items.length === 0) {
    return (
      <EmptyState icon="check" title={emptyTitle}>
        {emptyText}
      </EmptyState>
    );
  }

  const renderItem = (item: AgendaItem) => (
    <li key={item.key} className={`agenda-item status-${item.status}`}>
      <span className="agenda-icon" aria-hidden="true">
        <Icon name={KIND[item.kind].icon} size={18} />
      </span>
      <div className="agenda-main">
        <p className="agenda-title">{item.title}</p>
        <p className="muted small">
          {KIND[item.kind].label}
          {!groupByDate && <> · {date(item.date, 'short')} ({relativeDays(item.date)})</>}
          {item.autopay && ' · Autopay'}
          {item.required && <span className="tag tag-required">Action needed</span>}
        </p>
      </div>
      <div className="agenda-side">
        {item.amountCents !== null && <Amount cents={item.amountCents} className={item.kind === 'income' ? 'amount-in' : undefined} />}
        {item.kind !== 'income' && <DueBadge status={item.status} />}
        {item.kind === 'reminder' && (
          <Button size="sm" variant="secondary" icon="check" onClick={() => completeReminder(item)}>
            Done
          </Button>
        )}
      </div>
    </li>
  );

  if (!groupByDate) return <ul className="agenda">{items.map(renderItem)}</ul>;

  const groups = new Map<string, AgendaItem[]>();
  for (const item of items) groups.set(item.date, [...(groups.get(item.date) ?? []), item]);
  return (
    <div className="stack">
      {[...groups.entries()].map(([day, dayItems]) => (
        <section key={day} className="agenda-day" aria-label={date(day, 'long')}>
          <h3 className="agenda-day-heading">
            {date(day, 'long')} <span className="muted small">· {relativeDays(day)}</span>
          </h3>
          <ul className="agenda">{dayItems.map(renderItem)}</ul>
        </section>
      ))}
    </div>
  );
}

export function Agenda({ days, groupByDate }: { days: number; groupByDate?: boolean }) {
  const items = useAgenda(days);
  if (!items) return <p className="muted">Loading…</p>;
  return <AgendaList items={items} groupByDate={groupByDate} emptyTitle="Nothing scheduled" emptyText="Bills, paydays, renewals and reminders you add will appear here in date order." />;
}
