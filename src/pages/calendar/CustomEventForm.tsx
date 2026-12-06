import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { ALL_FREQUENCY_OPTIONS, CATEGORY_COLOR_OPTIONS } from '../../db/entities';
import type { CustomCalendarEvent } from '../../db/types';
import { DuplicateError, undoAction } from '../../finance/actions';
import { saveCustomEvent, validateCustomEvent, type CustomEventInput } from '../../finance/calendarActions';
import { offsetLabel, REMINDER_DAY_CHOICES } from '../../finance/calendarReminders';
import { active, type FinanceData } from '../../finance/data';
import type { ISODate } from '../../lib/dates';
import { centsToDecimalString, parseMoney } from '../../lib/money';
import type { CustomUnit, Frequency } from '../../lib/recurrence';
import { useToast } from '../../state/ToastContext';

interface Values {
  title: string; date: string; frequency: Frequency; customEvery: string; customUnit: CustomUnit; endDate: string;
  direction: 'in' | 'out' | 'none'; amount: string; accountId: string; categoryId: string; color: string;
  offsets: number[]; useUsual: boolean; inForecast: boolean; isTask: boolean; notes: string;
}

function initial(ev: CustomCalendarEvent | undefined, date: ISODate): Values {
  return {
    title: ev?.title ?? '', date: ev?.date ?? date, frequency: ev?.frequency ?? 'once', customEvery: String(ev?.customEvery ?? 1), customUnit: ev?.customUnit ?? 'months',
    endDate: ev?.endDate ?? '', direction: ev?.direction ?? 'none', amount: ev?.amountCents != null ? centsToDecimalString(ev.amountCents) : '',
    accountId: ev?.accountId ?? '', categoryId: ev?.categoryId ?? '', color: ev?.color ?? '', offsets: ev?.reminderOffsets ?? [], useUsual: !ev?.reminderOffsets,
    inForecast: ev?.inForecast ?? false, isTask: ev?.isTask ?? false, notes: ev?.notes ?? '',
  };
}

function toInput(v: Values): CustomEventInput {
  return {
    title: v.title, date: v.date, frequency: v.frequency, customEvery: Number(v.customEvery) || 1, customUnit: v.customUnit, endDate: v.endDate || null,
    direction: v.direction, amountCents: v.direction === 'none' ? null : parseMoney(v.amount), accountId: v.accountId || null, categoryId: v.categoryId || null,
    color: v.color || null, reminderOffsets: v.useUsual ? null : v.offsets, inForecast: v.inForecast, isTask: v.isTask, notes: v.notes,
  };
}

/** Adds or changes a custom calendar event. Warns (and asks) before adding what looks like money already on the calendar. */
export function CustomEventModal({ open, data, eventId, date, onClose }: { open: boolean; data: FinanceData; eventId: string | null; date: ISODate; onClose: () => void }) {
  const existing = eventId ? data.calendarEvents.find((e) => e.id === eventId) : undefined;
  const [v, setV] = useState<Values>(() => initial(existing, date));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { notify } = useToast();
  const set = <K extends keyof Values>(key: K, value: Values[K]) => { setV((old) => ({ ...old, [key]: value })); setDuplicate(null); };

  const submit = async (allowDuplicate: boolean) => {
    const input = toInput(v);
    const found = validateCustomEvent(input);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const { undo } = await saveCustomEvent(input, eventId, { allowDuplicate });
      notify(undo.label, { action: { label: 'Undo', onClick: () => undoAction(undo) } });
      onClose();
    } catch (err) {
      if (err instanceof DuplicateError) setDuplicate(err.message);
      else notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const accounts = active(data.accounts).map((a) => ({ value: a.id, label: a.name }));
  const categories = active(data.categories).map((c) => ({ value: c.id, label: c.name }));
  return (
    <Modal open={open} title={existing ? `Change ${existing.title}` : 'Add a calendar event'} onClose={onClose} size="lg">
      <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void submit(false); }} noValidate>
        <p className="small muted">For something that is not already in Bills, Subscriptions, Debt, Savings or the Paycheck Planner. Those show on the calendar by themselves.</p>
        <TextInput label="Name" required value={v.title} onChange={(x) => set('title', x)} error={errors.title} />
        <div className="form-grid">
          <DateInput label="Date" required value={v.date} onChange={(x) => set('date', x)} error={errors.date} />
          <Select label="Repeats" value={v.frequency} onChange={(x) => set('frequency', x as Frequency)} options={ALL_FREQUENCY_OPTIONS} />
          {v.frequency === 'custom' && (
            <>
              <TextInput label="Every" value={v.customEvery} onChange={(x) => set('customEvery', x)} inputMode="numeric" error={errors.customEvery} />
              <Select label="Unit" value={v.customUnit} onChange={(x) => set('customUnit', x as CustomUnit)} options={[{ value: 'days', label: 'Days' }, { value: 'weeks', label: 'Weeks' }, { value: 'months', label: 'Months' }]} />
            </>
          )}
          {v.frequency !== 'once' && <DateInput label="Last date" value={v.endDate} onChange={(x) => set('endDate', x)} error={errors.endDate} help="Leave empty to keep repeating." />}
        </div>
        <Select label="Money" value={v.direction} onChange={(x) => set('direction', x as Values['direction'])}
          options={[{ value: 'none', label: 'No money (a date or task)' }, { value: 'in', label: 'Money coming in' }, { value: 'out', label: 'Money going out' }]} />
        {v.direction !== 'none' && (
          <div className="form-grid">
            <MoneyInput label="Amount" value={v.amount} onChange={(x) => set('amount', x)} error={errors.amountCents} />
            <Select label="Account" value={v.accountId} onChange={(x) => set('accountId', x)} options={accounts} placeholder="No account" />
            <Select label="Category" value={v.categoryId} onChange={(x) => set('categoryId', x)} options={categories} placeholder="No category" />
          </div>
        )}
        {v.direction !== 'none' && <Toggle label="Count it in the cash-flow projection" checked={v.inForecast} onChange={(x) => set('inForecast', x)} help="Off by default, so nothing is counted twice." />}
        <Toggle label="It is a task to tick off" checked={v.isTask} onChange={(x) => set('isTask', x)} help="Tasks can be marked done and moved to another day." />
        <Select label="Colour" value={v.color} onChange={(x) => set('color', x)} options={CATEGORY_COLOR_OPTIONS} placeholder="Same as other custom events" />
        <fieldset className="fc-checks">
          <legend>Reminders</legend>
          <label className="fc-check"><input type="checkbox" checked={v.useUsual} onChange={(e) => set('useUsual', e.target.checked)} /> Use the usual days for custom events</label>
          {!v.useUsual && REMINDER_DAY_CHOICES.map((d) => (
            <label key={d} className="fc-check"><input type="checkbox" checked={v.offsets.includes(d)} onChange={(e) => set('offsets', e.target.checked ? [...v.offsets, d] : v.offsets.filter((o) => o !== d))} /> {offsetLabel(d)}</label>
          ))}
        </fieldset>
        <TextArea label="Notes" value={v.notes} onChange={(x) => set('notes', x)} rows={2} />
        {duplicate && (
          <Notice tone="warning" title="This may already be on the calendar" actions={<Button onClick={() => void submit(true)} busy={busy}>{existing ? 'Save it anyway' : 'Add it anyway'}</Button>}>
            {duplicate}
          </Notice>
        )}
        <div className="row">
          <Button type="submit" variant="primary" busy={busy}>{existing ? 'Save changes' : 'Add event'}</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
