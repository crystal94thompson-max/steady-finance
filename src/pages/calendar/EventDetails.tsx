import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Checklist } from '../../components/Checklist';
import { Notice, StatusBadge } from '../../components/display';
import { DateInput, TextArea, TextInput, Toggle } from '../../components/fields';
import { Icon } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import type { CalendarPrefs } from '../../db/settings';
import { EVENT_TYPE_LABELS, FUNDING_STATUS_LABELS, PAYMENT_STATUS_LABELS, type FinancialEvent } from '../../finance/calendar';
import {
  archiveCustomEvent, completeEvent, dismissEventReminder, postponeTask, reopenEvent, rescheduleRoutineRun, setEventNote, setEventReminders,
  skipRoutineRun, snoozeEvent, toggleRoutineStep,
} from '../../finance/calendarActions';
import { paydayBreakdown } from '../../finance/calendarPayday';
import { offsetLabel, REMINDER_DAY_CHOICES, snoozeUntil, tomorrowMorning } from '../../finance/calendarReminders';
import { undoAction, type UndoInfo } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import type { ActionRequest } from '../../finance/priorities';
import { addDays, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { eventColor, TYPE_ICON } from './calendarUi';
import { PaydayCard } from './views';

const PAGE_NAMES: Record<string, string> = {
  '/bills': 'Bills', '/subscriptions': 'Subscriptions', '/debt': 'Debt Management', '/savings': 'Savings & Goals', '/paycheck': 'Paycheck Planner', '/calendar': 'Calendar',
};

export function useUndoToast() {
  const { notify } = useToast();
  return async (work: () => Promise<UndoInfo>) => {
    try {
      const undo = await work();
      notify(undo.label, { action: { label: 'Undo', onClick: () => undoAction(undo) } });
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
      return false;
    }
  };
}

/** What to do with a payment-type event: open the matching form, filled in. */
function paymentAction(e: FinancialEvent): { label: string; request: ActionRequest } | null {
  if (e.completed || e.estimate || !e.source) return null;
  switch (e.type) {
    case 'bill': return { label: 'Record payment', request: { type: 'billPayment', prefill: { billId: e.source.id, occurrenceId: e.occurrenceId ?? '', dueDate: e.originalDate } } };
    case 'subscription': return { label: 'Record charge', request: { type: 'subscriptionCharge', prefill: { subscriptionId: e.source.id, renewalDate: e.originalDate } } };
    case 'debt': case 'installment': return e.source.table === 'debts' ? { label: 'Record debt payment', request: { type: 'debtPayment', prefill: { debtId: e.source.id } } } : null;
    case 'payday': return e.source.table === 'incomeSources' ? { label: 'Log paycheck', request: { type: 'paycheck', prefill: { incomeSourceId: e.source.id, scheduledDate: e.originalDate } } } : null;
    case 'savings': return e.source.table === 'goals' && e.projected ? { label: 'Add money', request: { type: 'savings', prefill: { goalId: e.source.id } } } : null;
    default: return null;
  }
}

interface Props {
  event: FinancialEvent | null;
  data: FinanceData;
  prefs: CalendarPrefs;
  today: ISODate;
  onClose: () => void;
  onAction: (request: ActionRequest) => void;
  onEditCustom: (id: string) => void;
}

export function EventDetailsDialog({ event, data, prefs, today, onClose, onAction, onEditCustom }: Props) {
  return (
    <Modal open={Boolean(event)} title={event ? event.title : ''} description={event ? EVENT_TYPE_LABELS[event.type] : undefined} onClose={onClose} size="lg">
      {event && <EventDetailsBody key={event.key} e={event} data={data} prefs={prefs} today={today} onClose={onClose} onAction={onAction} onEditCustom={onEditCustom} />}
    </Modal>
  );
}

function EventDetailsBody({ e, data, prefs, today, onClose, onAction, onEditCustom }: Omit<Props, 'event'> & { e: FinancialEvent }) {
  const { moneyText, date } = useSettings();
  const run = useUndoToast();
  const [note, setNote] = useState(e.calendarNote);
  const [moveTo, setMoveTo] = useState(addDays(e.date < today ? today : e.date, 1));
  const [customDays, setCustomDays] = useState('');
  const account = data.accounts.find((a) => a.id === e.accountId);
  const category = data.categories.find((c) => c.id === e.categoryId);
  const pay = paymentAction(e);
  const color = eventColor(e, prefs, data);
  const canMove = !e.completed && (e.type === 'routine' || e.type === 'task' || (e.type === 'custom' && e.isTask));
  const payday = e.type === 'payday' && e.paycheckKey ? paycheckViews(data, e.originalDate, e.originalDate).find((p) => p.key === e.paycheckKey) : undefined;
  const offsets = e.reminderOffsets;

  const toggleOffset = (d: number, on: boolean) => run(() => setEventReminders(e, on ? [...offsets, d] : offsets.filter((o) => o !== d)));

  return (
    <div className="stack fc-details">
      <div className="row">
        <span className={`fc-row-icon fc-color-${color}`} aria-hidden="true"><Icon name={TYPE_ICON[e.type]} size={18} /></span>
        <strong>{EVENT_TYPE_LABELS[e.type]}</strong>
        {e.paymentStatus !== 'none' && <StatusBadge tone={e.overdue && !e.completed ? 'danger' : e.completed ? 'success' : 'neutral'}>{PAYMENT_STATUS_LABELS[e.paymentStatus]}</StatusBadge>}
        {e.estimate && <StatusBadge tone="info">Estimate</StatusBadge>}
      </div>
      {e.type === 'payday' && !e.completed && <Notice tone="info">This paycheck is expected, not received. It is not counted as money you have until you log it.</Notice>}
      {e.projected && e.type !== 'payday' && !e.completed && <p className="small muted">This amount is a plan. Nothing has moved yet.</p>}

      <dl className="fc-facts">
        <div><dt>Date</dt><dd>{date(e.date, 'long')}{e.postponed && <> (moved from {date(e.originalDate)})</>}</dd></div>
        <div><dt>Expected amount</dt><dd>{e.expectedCents != null ? moneyText(e.expectedCents) : 'None'}</dd></div>
        <div><dt>Actual amount</dt><dd>{e.actualCents != null ? moneyText(e.actualCents) : e.completed ? 'Not recorded' : 'Not yet'}</dd></div>
        <div><dt>Account</dt><dd>{account?.name ?? 'Not set'}</dd></div>
        <div><dt>Category</dt><dd>{category?.name ?? 'Not set'}</dd></div>
        <div><dt>Payment status</dt><dd>{PAYMENT_STATUS_LABELS[e.paymentStatus]}</dd></div>
        {e.fundingStatus && (
          <div><dt>Funding</dt><dd>{FUNDING_STATUS_LABELS[e.fundingStatus]}{e.reservedCents > 0 && <> · {moneyText(e.reservedCents)} set aside or paid</>}{e.plannedCents > 0 && <> · {moneyText(e.plannedCents)} planned</>}</dd></div>
        )}
        <div><dt>Reminders</dt><dd>{e.remindersOff ? 'Off for this event' : offsets.length ? [...offsets].sort((a, b) => b - a).map(offsetLabel).join(', ') : 'None'}{e.snoozedUntil && e.snoozedUntil > new Date().toISOString() ? ' · snoozed' : ''}</dd></div>
        <div><dt>Related record</dt><dd>{e.source && e.source.href !== '/calendar' ? <Link to={e.source.href} onClick={onClose}>Open in {PAGE_NAMES[e.source.href] ?? 'its page'}</Link> : e.source?.table === 'calendarEvents' ? 'Custom calendar event' : e.source?.table === 'reminders' ? 'Task' : e.type === 'routine' ? 'Financial routine' : 'None'}</dd></div>
        {e.detail && <div><dt>Detail</dt><dd>{e.detail}</dd></div>}
        {e.notes && <div><dt>Notes</dt><dd className="fc-pre">{e.notes}</dd></div>}
      </dl>

      {(pay || canMove || e.isTask || e.type === 'routine' || e.source?.table === 'calendarEvents') && (
        <section className="stack-sm" aria-labelledby="fc-actions-h">
          <h3 id="fc-actions-h" className="fc-subhead">Actions</h3>
          <div className="row">
            {pay && <Button variant="primary" icon={TYPE_ICON[e.type]} onClick={() => onAction(pay.request)}>{pay.label}</Button>}
            {!e.completed && (e.isTask || e.type === 'routine') && <Button variant={pay ? 'secondary' : 'primary'} icon="check" onClick={() => run(() => completeEvent(e))}>Mark done</Button>}
            {e.completed && (e.type === 'routine' || (e.type === 'custom' && e.isTask)) && <Button icon="restore" onClick={() => run(() => reopenEvent(e))}>Reopen</Button>}
            {e.type === 'payday' && <Link className="btn btn-secondary btn-md" to="/paycheck" onClick={onClose}><Icon name="paycheck" size={18} /> Open the Paycheck Planner</Link>}
            {e.source?.table === 'calendarEvents' && (
              <>
                <Button icon="edit" onClick={() => onEditCustom(e.source!.id)}>Edit event</Button>
                <Button variant="ghost" icon="archive" onClick={async () => { if (await run(() => archiveCustomEvent(e.source!.id))) onClose(); }}>Remove event</Button>
              </>
            )}
          </div>
        </section>
      )}

      {e.routine && (
        <section className="stack-sm" aria-labelledby="fc-steps-h">
          <h3 id="fc-steps-h" className="fc-subhead">Steps ({e.routine.done.length} of {e.routine.steps.length})</h3>
          <Checklist title={`${e.title} steps`} items={e.routine.steps.map((s) => ({ id: s.id, label: s.label, done: e.routine!.done.includes(s.id) }))}
            onToggle={(id, done) => run(() => toggleRoutineStep(e.routine!.routineId, e.routine!.scheduledDate, id, done))} />
          {!e.completed && (
            <div className="row">
              <Button variant="ghost" size="sm" onClick={() => run(() => skipRoutineRun(e.routine!.routineId, e.routine!.scheduledDate, !e.routine!.skipped))}>{e.routine.skipped ? 'Put back on the list' : 'Skip this time'}</Button>
            </div>
          )}
        </section>
      )}

      {canMove && (
        <section className="stack-sm" aria-labelledby="fc-move-h">
          <h3 id="fc-move-h" className="fc-subhead">Move to another day</h3>
          <p className="small muted">Ticks already made are kept. Moving a task never moves a bill or payment due date.</p>
          <div className="row fc-inline-form">
            <DateInput label="New date" value={moveTo} onChange={setMoveTo} />
            <Button onClick={() => run(() => (e.routine ? rescheduleRoutineRun(e.routine.routineId, e.routine.scheduledDate, moveTo) : postponeTask(e, moveTo)))}>Move</Button>
            <Button variant="ghost" onClick={() => run(() => (e.routine ? rescheduleRoutineRun(e.routine.routineId, e.routine.scheduledDate, addDays(today, 1)) : postponeTask(e, addDays(today, 1))))}>Tomorrow</Button>
          </div>
        </section>
      )}
      {!canMove && !e.isTask && e.paymentStatus !== 'none' && !e.completed && (
        <p className="small muted">The date comes from the record and is not moved from the calendar. To be reminded later, snooze the reminder below.</p>
      )}

      {payday && <PaydayCard b={paydayBreakdown(data, payday, today)} />}

      {!e.completed && !e.estimate && (
        <section className="stack-sm" aria-labelledby="fc-rem-h">
          <h3 id="fc-rem-h" className="fc-subhead">Reminders for this event</h3>
          <p className="small muted">Shown in Steady while it is open. Nothing is sent when Steady is closed.</p>
          <Toggle label="No reminders for this event" checked={e.remindersOff} onChange={(off) => run(() => setEventReminders(e, offsets, off))} />
          {!e.remindersOff && (
            <>
              <fieldset className="fc-checks">
                <legend>Remind me</legend>
                {REMINDER_DAY_CHOICES.map((d) => (
                  <label key={d} className="fc-check"><input type="checkbox" checked={offsets.includes(d)} onChange={(ev) => toggleOffset(d, ev.target.checked)} /> {offsetLabel(d)}</label>
                ))}
                {offsets.filter((o) => !(REMINDER_DAY_CHOICES as readonly number[]).includes(o)).map((d) => (
                  <label key={d} className="fc-check"><input type="checkbox" checked onChange={() => toggleOffset(d, false)} /> {offsetLabel(d)}</label>
                ))}
              </fieldset>
              <div className="row fc-inline-form">
                <TextInput label="Other number of days before" value={customDays} onChange={setCustomDays} inputMode="numeric" />
                <Button size="sm" onClick={async () => { const n = Number(customDays); if (Number.isInteger(n) && n >= 0 && n <= 60) { if (await toggleOffset(n, true)) setCustomDays(''); } else run(async () => { throw new Error('Enter a whole number of days from 0 to 60.'); }); }}>Add</Button>
                <Button size="sm" variant="ghost" onClick={() => run(() => setEventReminders(e, null))}>Use the usual days</Button>
              </div>
              <div className="row">
                <Button size="sm" icon="clock" onClick={() => run(() => snoozeEvent(e, snoozeUntil(1)))}>Snooze 1 hour</Button>
                <Button size="sm" icon="clock" onClick={() => run(() => snoozeEvent(e, tomorrowMorning()))}>Snooze until tomorrow</Button>
                <Button size="sm" variant="ghost" onClick={() => run(() => dismissEventReminder(e))}>Dismiss reminder</Button>
              </div>
            </>
          )}
        </section>
      )}

      <section className="stack-sm" aria-labelledby="fc-note-h">
        <h3 id="fc-note-h" className="fc-subhead">Your note</h3>
        <TextArea label="Note for this date" value={note} onChange={setNote} rows={2} help="Kept with this one date in the calendar." />
        <div><Button size="sm" disabled={note === e.calendarNote} onClick={() => run(() => setEventNote(e, note))}>Save note</Button></div>
      </section>
    </div>
  );
}
