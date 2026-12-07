import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState, Notice, StatusBadge } from '../../components/display';
import { DateInput, Select, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { AppNotification, NotificationCategory } from '../../db/types';
import { NOTIFICATION_KIND_LABELS } from '../../finance/automation/definitions';
import { notificationWhen } from '../../finance/automation/reminderPlan';
import { addCustomReminder, dismissCategory, setNotificationStatus, snoozeNotification } from '../../finance/automation/supportActions';
import { useFinanceData } from '../../hooks/useFinanceData';
import { addDays, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { ModulePage } from '../ModulePlaceholder';
import { SnoozeMenu, useUndoable } from './shared';

type Group = NotificationCategory | 'completed' | 'dismissed';

export const GROUPS: Array<{ id: Group; label: string; empty: string }> = [
  { id: 'action', label: 'Requires action', empty: 'Nothing needs doing right now.' },
  { id: 'upcoming', label: 'Upcoming', empty: 'Nothing coming up that you asked to be reminded about.' },
  { id: 'review', label: 'Needs review', empty: 'Nothing waiting for a look.' },
  { id: 'info', label: 'Informational', empty: 'No notes.' },
  { id: 'completed', label: 'Completed', empty: 'Messages you finish appear here.' },
  { id: 'dismissed', label: 'Dismissed', empty: 'Messages you dismiss appear here. They are never sent again.' },
];

const ICON_TONE: Record<Group, 'danger' | 'info' | 'warning' | 'neutral' | 'success'> = {
  action: 'danger', upcoming: 'info', review: 'warning', info: 'neutral', completed: 'success', dismissed: 'neutral',
};

export function groupOf(n: AppNotification): Group {
  return n.status === 'open' ? n.category : n.status;
}

/** Notification inbox: every reminder and message, grouped by what it needs from you. */
export function InboxPage() {
  const data = useFinanceData();
  const { date } = useSettings();
  const run = useUndoable();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string[]>([]);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [adding, setAdding] = useState(false);
  const today = todayISO();
  const nowIso = new Date().toISOString();

  const all = useMemo(() => (data?.notifications ?? []).filter((n) => !n.archived).sort((a, b) => (b.createdAt).localeCompare(a.createdAt)), [data]);
  const isSnoozed = (n: AppNotification) => n.status === 'open' && Boolean(n.snoozedUntil && n.snoozedUntil > nowIso);
  const counts = new Map<Group, number>(GROUPS.map((g) => [g.id, all.filter((n) => groupOf(n) === g.id && !isSnoozed(n)).length]));
  const firstWithItems = GROUPS.find((g) => (counts.get(g.id) ?? 0) > 0)?.id ?? 'action';
  const group = (GROUPS.some((g) => g.id === params.get('group')) ? params.get('group') : firstWithItems) as Group;
  const setGroup = (g: Group) => { setSelected([]); setParams({ group: g }, { replace: true }); };
  const snoozed = all.filter((n) => groupOf(n) === group && isSnoozed(n));
  const items = all.filter((n) => groupOf(n) === group && (!isSnoozed(n) || showSnoozed));
  const open = group !== 'completed' && group !== 'dismissed';
  const def = GROUPS.find((g) => g.id === group)!;

  const toggle = (id: string, on: boolean) => setSelected((s) => (on ? [...new Set([...s, id])] : s.filter((x) => x !== id)));
  const bulk = async (status: AppNotification['status']) => {
    if (await run(() => setNotificationStatus(selected, status))) setSelected([]);
  };

  if (!data) return <ModulePage moduleId="inbox"><p className="muted" role="status">Loading…</p></ModulePage>;

  return (
    <ModulePage moduleId="inbox" actions={<Button icon="plus" onClick={() => setAdding(true)}>Add a reminder</Button>}>
      <Notice tone="info" title="Reminders only work while Steady is open">
        Steady runs in your browser and has no server, so it cannot send reminders while it is closed. When you open it again, anything missed arrives once (not one message per missed day). <Link to="/settings">Notification settings</Link>
      </Notice>

      <nav className="view-tabs" aria-label="Message groups">
        {GROUPS.map((g) => (
          <button key={g.id} type="button" className="view-tab" aria-current={group === g.id ? 'page' : undefined} onClick={() => setGroup(g.id)}>
            {g.label} <span className="tab-count">{counts.get(g.id) ?? 0}</span>
          </button>
        ))}
      </nav>

      <Card>
        <div className="stack">
          <div className="row-between">
            <h2 className="h3">{def.label}</h2>
            {items.length > 0 && (
              <div className="row">
                <Button size="sm" variant="ghost" onClick={() => setSelected(selected.length === items.length ? [] : items.map((n) => n.id))}>
                  {selected.length === items.length ? 'Select none' : 'Select all'}
                </Button>
                {open && <Button size="sm" variant="ghost" onClick={() => void run(() => dismissCategory(group as NotificationCategory))}>Dismiss all in {def.label.toLowerCase()}</Button>}
              </div>
            )}
          </div>
          {selected.length > 0 && (
            <div className="inbox-bulk row" role="group" aria-label="With the selected messages">
              <span className="small">{selected.length} selected</span>
              {open && <Button size="sm" icon="check" onClick={() => void bulk('completed')}>Mark done</Button>}
              {open && <Button size="sm" icon="x" onClick={() => void bulk('dismissed')}>Dismiss</Button>}
              {!open && <Button size="sm" icon="restore" onClick={() => void bulk('open')}>Back to the inbox</Button>}
            </div>
          )}
          {items.length === 0 ? (
            <EmptyState icon="check" title={def.empty} />
          ) : (
            <ul className="inbox-list">
              {items.map((n) => {
                const when = n.status === 'open' ? notificationWhen(n, today) : null;
                const checked = selected.includes(n.id);
                return (
                  <li key={n.id} className={`inbox-item tone-${ICON_TONE[group]}`}>
                    <input type="checkbox" className="inbox-check" checked={checked} onChange={(e) => toggle(n.id, e.target.checked)} aria-label={`Select: ${n.title}`} />
                    <div className="inbox-body">
                      <div className="row inbox-meta">
                        <StatusBadge tone={ICON_TONE[group]}>{NOTIFICATION_KIND_LABELS[n.kind]}</StatusBadge>
                        {when && <span className="small strong">{when}</span>}
                        {isSnoozed(n) && <span className="small muted">Snoozed until {date(n.snoozedUntil!.slice(0, 10))}</span>}
                      </div>
                      <p className="inbox-title">{n.title}</p>
                      {n.body && <p className="small muted">{n.body}</p>}
                      <div className="row">
                        {n.href && <Link className="btn btn-secondary btn-sm" to={n.href}>Open</Link>}
                        {n.status === 'open' ? (
                          <>
                            <Button size="sm" variant="ghost" icon="check" onClick={() => void run(() => setNotificationStatus([n.id], 'completed'))} aria-label={`Mark done: ${n.title}`}>Done</Button>
                            <SnoozeMenu label={n.title} onPick={(days) => void run(() => snoozeNotification(n.id, new Date(`${addDays(today, days)}T00:00:00`).toISOString()))} />
                            <Button size="sm" variant="ghost" icon="x" onClick={() => void run(() => setNotificationStatus([n.id], 'dismissed'))} aria-label={`Dismiss: ${n.title}`}>Dismiss</Button>
                          </>
                        ) : (
                          <Button size="sm" variant="ghost" icon="restore" onClick={() => void run(() => setNotificationStatus([n.id], 'open'))} aria-label={`Back to the inbox: ${n.title}`}>Back to the inbox</Button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {snoozed.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setShowSnoozed(!showSnoozed)}>
              {showSnoozed ? 'Hide snoozed messages' : `Show ${snoozed.length} snoozed ${snoozed.length === 1 ? 'message' : 'messages'}`}
            </Button>
          )}
          {group === 'dismissed' && items.length > 0 && <p className="small muted">Dismissed messages are kept here for your records and are never sent again.</p>}
        </div>
      </Card>
      <CustomReminderModal open={adding} onClose={() => setAdding(false)} />
    </ModulePage>
  );
}

function CustomReminderModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const run = useUndoable();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(todayISO());
  const [frequency, setFrequency] = useState<'once' | 'weekly' | 'monthly' | 'yearly'>('once');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => addCustomReminder({ title, dueDate: due, frequency }), `Reminder added: ${title.trim()}`)) {
      setTitle('');
      onClose();
    }
  };
  return (
    <Modal open={open} title="Add a reminder" onClose={onClose} size="sm" description="It appears on its day, on the calendar and here. Reminder timing follows your notification settings.">
      <form className="stack" onSubmit={submit} noValidate>
        <TextInput label="What to remember" required value={title} onChange={setTitle} />
        <DateInput label="On" required value={due} onChange={setDue} />
        <Select label="Repeats" showOptional={false} value={frequency} onChange={(v) => setFrequency(v as typeof frequency)} options={[
          { value: 'once', label: 'Just once' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }, { value: 'yearly', label: 'Every year' },
        ]} />
        <div className="row">
          <Button type="submit" variant="primary">Add reminder</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
