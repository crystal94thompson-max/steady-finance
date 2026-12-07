import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { StatusBadge } from '../../components/display';
import { DateInput, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { CATEGORY_COLOR_OPTIONS, FREQUENCY_OPTIONS } from '../../db/entities';
import type { FinancialRoutine, FinancialRoutineKind } from '../../db/types';
import { type FinancialEvent } from '../../finance/calendar';
import { addRoutineTemplate, archiveRoutine, saveRoutine, setRoutineStatus, validateRoutine, type RoutineInput } from '../../finance/calendarActions';
import { ROUTINE_KIND_LABELS, ROUTINE_TEMPLATES, routineWhen } from '../../finance/calendarRoutines';
import { active, type FinanceData } from '../../finance/data';
import { addDays, type ISODate } from '../../lib/dates';
import type { Frequency } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { useUndoToast } from './EventDetails';
import { WEEKDAY_NAMES } from './calendarUi';

const STATUS_TEXT: Record<FinancialRoutine['status'], string> = { active: 'On', paused: 'Paused', disabled: 'Turned off' };

/** Routines: ready-made ones to add, and each one's timing, status and next date. */
export function RoutinesPanel({ data, events, today, onOpen }: { data: FinanceData; events: FinancialEvent[]; today: ISODate; onOpen: (e: FinancialEvent) => void }) {
  const { date } = useSettings();
  const run = useUndoToast();
  const [editing, setEditing] = useState<FinancialRoutine | 'new' | null>(null);
  const [pausing, setPausing] = useState<FinancialRoutine | null>(null);
  const routines = active(data.financialRoutines).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const incomeName = (id?: string | null) => data.incomeSources.find((s) => s.id === id)?.name;
  const firstPaySource = active(data.incomeSources)[0]?.id ?? null;
  const missing = (Object.keys(ROUTINE_TEMPLATES) as Array<keyof typeof ROUTINE_TEMPLATES>).filter((k) => !routines.some((r) => r.kind === k));

  return (
    <div className="stack">
      <p className="small muted">Routines are short checklists on a schedule. Ticks are saved as you go, so a routine can be finished later or moved to another day without losing progress.</p>
      {routines.length === 0 && <p className="muted">No routines yet. Start with one of these, then change it to suit you.</p>}
      {routines.length > 0 && (
        <ul className="fc-routines">
          {routines.map((r) => {
            const next = events.find((e) => e.routine?.routineId === r.id && !e.completed && e.date >= today) ?? events.find((e) => e.routine?.routineId === r.id && !e.completed);
            return (
              <li key={r.id} className="fc-routine">
                <div className="fc-routine-main">
                  <h3 className="fc-routine-name">{r.name}</h3>
                  <p className="small muted">
                    {routineWhen(r, incomeName(r.incomeSourceId))} · {r.steps.length} {r.steps.length === 1 ? 'step' : 'steps'}
                    {r.status === 'paused' && r.pausedUntil ? ` · paused until ${date(r.pausedUntil)}` : ''}
                  </p>
                  {next && r.status === 'active' && (
                    <button type="button" className="link-button small" onClick={() => onOpen(next)}>
                      Next: {date(next.date)}{next.routine?.done.length ? ` (${next.routine.done.length} of ${next.routine.steps.length} done)` : ''}
                    </button>
                  )}
                </div>
                <StatusBadge tone={r.status === 'active' ? 'success' : r.status === 'paused' ? 'warning' : 'neutral'}>{STATUS_TEXT[r.status]}</StatusBadge>
                <div className="row fc-routine-actions">
                  <Button size="sm" icon="edit" onClick={() => setEditing(r)}>Edit</Button>
                  {r.status === 'active' && <Button size="sm" onClick={() => setPausing(r)}>Pause</Button>}
                  {r.status !== 'active' && <Button size="sm" onClick={() => run(() => setRoutineStatus(r.id, 'active'))}>Turn on</Button>}
                  {r.status !== 'disabled' && <Button size="sm" variant="ghost" onClick={() => run(() => setRoutineStatus(r.id, 'disabled'))}>Turn off</Button>}
                  <Button size="sm" variant="ghost" icon="archive" onClick={() => run(() => archiveRoutine(r.id))}>Remove</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="row">
        {missing.map((k) => (
          <Button key={k} size="sm" icon="plus" onClick={() => run(async () => (await addRoutineTemplate(k, today, { weekday: 1, monthDay: 1, incomeSourceId: k === 'payday' ? null : undefined })).undo)}>
            Add {ROUTINE_TEMPLATES[k].name.toLowerCase()}
          </Button>
        ))}
        <Button size="sm" icon="plus" onClick={() => setEditing('new')}>Create your own</Button>
      </div>
      {firstPaySource === null && missing.includes('payday') && <p className="small muted">The payday routine follows paydays from the Paycheck Planner.</p>}
      <RoutineFormModal key={editing === 'new' ? 'new' : editing?.id ?? 'closed'} open={editing !== null} routine={editing === 'new' ? null : editing} data={data} today={today} onClose={() => setEditing(null)} />
      <PauseModal key={pausing?.id ?? 'no-pause'} routine={pausing} today={today} onClose={() => setPausing(null)} />
    </div>
  );
}

function PauseModal({ routine, today, onClose }: { routine: FinancialRoutine | null; today: ISODate; onClose: () => void }) {
  const [until, setUntil] = useState(addDays(today, 7));
  const run = useUndoToast();
  return (
    <Modal open={Boolean(routine)} title={routine ? `Pause ${routine.name}` : ''} onClose={onClose} size="sm">
      {routine && (
        <div className="stack">
          <p>While paused it does not appear on the calendar. Its history is kept.</p>
          <DateInput label="Start again on" value={until} onChange={setUntil} help="Leave empty to stay paused until you turn it back on." />
          <div className="row">
            <Button variant="primary" onClick={async () => { if (await run(() => setRoutineStatus(routine.id, 'paused', until || null))) onClose(); }}>Pause</Button>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function RoutineFormModal({ open, routine, data, today, onClose }: { open: boolean; routine: FinancialRoutine | null; data: FinanceData; today: ISODate; onClose: () => void }) {
  const run = useUndoToast();
  const [name, setName] = useState(routine?.name ?? '');
  const [kind, setKind] = useState<FinancialRoutineKind>(routine?.kind ?? 'weekly');
  const [weekday, setWeekday] = useState(String(routine?.weekday ?? 1));
  const [monthDay, setMonthDay] = useState(String(routine?.monthDay ?? 1));
  const [incomeSourceId, setIncome] = useState(routine?.incomeSourceId ?? '');
  const [frequency, setFrequency] = useState<Frequency>(routine?.frequency ?? 'biweekly');
  const [startDate, setStart] = useState(routine?.startDate ?? today);
  const [steps, setSteps] = useState((routine?.steps ?? []).map((s) => s.label).join('\n'));
  const [color, setColor] = useState(routine?.color ?? '');
  const [preferredTime, setTime] = useState(routine?.preferredTime ?? '');
  const [duration, setDuration] = useState(routine?.durationMinutes ? String(routine.durationMinutes) : '');
  const [remindersOn, setRemindersOn] = useState(routine?.remindersOn !== false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const old = routine?.steps ?? [];
    const lines = steps.split('\n').map((s) => s.trim()).filter(Boolean);
    const input: RoutineInput = {
      name, kind, weekday: Number(weekday), monthDay: Number(monthDay), incomeSourceId: incomeSourceId || null, frequency, startDate, color: color || null,
      // Keep each step's id when its wording is unchanged, so ticks already made stay ticked.
      steps: lines.map((label) => old.find((s) => s.label === label) ?? label),
      reminderOffsets: routine?.reminderOffsets ?? null, notes: routine?.notes ?? '',
      preferredTime: preferredTime || null, durationMinutes: duration.trim() ? Number(duration) : null, remindersOn, templateId: routine?.templateId ?? null,
    };
    const found = validateRoutine(input);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (await run(async () => (await saveRoutine(input, routine?.id ?? null)).undo)) onClose();
  };

  return (
    <Modal open={open} title={routine ? `Change ${routine.name}` : 'Create a routine'} onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <TextInput label="Name" required value={name} onChange={setName} error={errors.name} />
        <div className="form-grid">
          <Select label="When" value={kind} onChange={(x) => setKind(x as FinancialRoutineKind)} options={(Object.keys(ROUTINE_KIND_LABELS) as FinancialRoutineKind[]).map((k) => ({ value: k, label: ROUTINE_KIND_LABELS[k] }))} />
          {kind === 'weekly' && <Select label="Day of the week" value={weekday} onChange={setWeekday} options={WEEKDAY_NAMES.map((n, i) => ({ value: String(i), label: n }))} error={errors.weekday} />}
          {(kind === 'monthly' || kind === 'quarterly' || kind === 'annual') && <TextInput label="Day of the month" value={monthDay} onChange={setMonthDay} inputMode="numeric" error={errors.monthDay} help="29, 30 or 31 use the last day in shorter months." />}
          {kind === 'payday' && <Select label="Which paydays" value={incomeSourceId} onChange={setIncome} options={active(data.incomeSources).map((s) => ({ value: s.id, label: s.name }))} placeholder="Every payday" />}
          {kind === 'custom' && <Select label="Repeats" value={frequency} onChange={(x) => setFrequency(x as Frequency)} options={FREQUENCY_OPTIONS.filter((o) => o.value !== 'once')} error={errors.frequency} />}
          <DateInput label="Starting" required value={startDate} onChange={setStart} error={errors.startDate} />
        </div>
        {(kind === 'quarterly' || kind === 'annual') && <p className="small muted">{kind === 'quarterly' ? 'Repeats every three months' : 'Repeats every year'}, counting from the month it starts in.</p>}
        <TextArea label="Steps" required value={steps} onChange={setSteps} rows={5} help="One step per line." error={errors.steps} />
        <div className="form-grid">
          <TextInput label="Preferred time" type="time" value={preferredTime} onChange={setTime} error={errors.preferredTime} help="Its reminder comes at this time." />
          <TextInput label="About how long (minutes)" inputMode="numeric" value={duration} onChange={setDuration} error={errors.durationMinutes} />
        </div>
        <Toggle label="Remind me about this routine" checked={remindersOn} onChange={setRemindersOn} help="Reminder days follow the routine settings under Automation." />
        <Select label="Colour" value={color} onChange={setColor} options={CATEGORY_COLOR_OPTIONS} placeholder="Same as other routines" />
        <div className="row">
          <Button type="submit" variant="primary">{routine ? 'Save changes' : 'Create routine'}</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
