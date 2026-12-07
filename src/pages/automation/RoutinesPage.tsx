import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Checklist } from '../../components/Checklist';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { EmptyState, StatusBadge } from '../../components/display';
import { DateInput, Select, TextArea, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { FinancialRoutine, FinancialRoutineKind, RoutineTemplate } from '../../db/types';
import { consistencyView } from '../../finance/automation/consistency';
import { deleteRoutineTemplate, routineFromTemplate, saveRoutineTemplate, startFocus, templateFromRoutine } from '../../finance/automation/supportActions';
import { archiveRoutine, setRoutineStatus, skipRoutineRun, toggleRoutineStep } from '../../finance/calendarActions';
import { ROUTINE_KIND_LABELS, ROUTINE_TEMPLATES, routineOccurrences, routineWhen, type RoutineOccurrence } from '../../finance/calendarRoutines';
import { active, type FinanceData } from '../../finance/data';
import { useFinanceData } from '../../hooks/useFinanceData';
import { addDays, today as todayISO, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { WEEKDAY_NAMES } from '../calendar/calendarUi';
import { RoutineFormModal } from '../calendar/RoutinesPanel';
import { ModulePage } from '../ModulePlaceholder';
import { useUndoable } from './shared';

type BuiltIn = Exclude<FinancialRoutineKind, 'custom'>;
const STATUS_TEXT: Record<FinancialRoutine['status'], string> = { active: 'On', paused: 'Paused', disabled: 'Turned off' };

/** Routines: today's checklists, your routines and templates, history and consistency. */
export function RoutinesPage() {
  const data = useFinanceData();
  const [editing, setEditing] = useState<FinancialRoutine | 'new' | null>(null);
  const [fromTemplate, setFromTemplate] = useState<{ template?: RoutineTemplate; builtIn?: BuiltIn } | null>(null);
  const [newTemplate, setNewTemplate] = useState(false);
  const today = todayISO();
  if (!data) return <ModulePage moduleId="routines"><p className="muted" role="status">Loading…</p></ModulePage>;
  return (
    <ModulePage moduleId="routines" actions={<Button icon="plus" onClick={() => setEditing('new')}>Create a routine</Button>}>
      <p className="muted">Missing a routine is fine. Nothing piles up: only the latest missed one is shown, and everything you have done stays counted.</p>
      <DueNow data={data} today={today} />
      <CollapsibleSection title="Your routines" storageId="routines-list">
        <RoutineList data={data} onEdit={setEditing} />
      </CollapsibleSection>
      <CollapsibleSection title="Templates" storageId="routines-templates" defaultOpen={false}>
        <Templates data={data} onUse={setFromTemplate} onNew={() => setNewTemplate(true)} />
      </CollapsibleSection>
      <CollapsibleSection title="Completion history" storageId="routines-history" defaultOpen={false} optional>
        <History data={data} />
      </CollapsibleSection>
      <ConsistencyPanel data={data} />
      <RoutineFormModal key={editing === 'new' ? 'new' : editing?.id ?? 'closed'} open={editing !== null} routine={editing === 'new' ? null : editing} data={data} today={today} onClose={() => setEditing(null)} />
      <FromTemplateModal key={fromTemplate?.template?.id ?? fromTemplate?.builtIn ?? 'none'} source={fromTemplate} data={data} onClose={() => setFromTemplate(null)} />
      <TemplateModal open={newTemplate} onClose={() => setNewTemplate(false)} />
    </ModulePage>
  );
}

/** Routines due today or recently missed (only the latest one each), plus the next week. */
function DueNow({ data, today }: { data: FinanceData; today: ISODate }) {
  const { date } = useSettings();
  const run = useUndoable();
  const navigate = useNavigate();
  const list = useMemo(() => routineOccurrences(data, addDays(today, -31), addDays(today, 7), today).filter((o) => !o.skipped && o.routine.status === 'active'), [data, today]);
  const now = list.filter((o) => o.dueDate <= today && !o.complete);
  const soon = list.filter((o) => o.dueDate > today && !o.complete).slice(0, 5);
  const focus = async (o: RoutineOccurrence) => {
    await startFocus({ source: 'routine', routineId: o.routine.id, scheduledDate: o.scheduledDate, keys: o.routine.steps.map((s) => `${o.routine.id}:${s.id}`) });
    navigate('/focus');
  };
  return (
    <Card title="Today">
      {now.length === 0 ? <EmptyState icon="check" title="No routines due right now">{soon.length ? `Next: ${soon[0].routine.name} on ${date(soon[0].dueDate)}.` : 'Add a routine to get started.'}</EmptyState> : (
        <div className="stack">
          {now.map((o) => (
            <div key={`${o.routine.id}-${o.scheduledDate}`} className="routine-due stack-sm">
              <div className="row-between">
                <h3 className="h4">{o.routine.name}</h3>
                <span className="small muted">{o.dueDate < today ? `From ${date(o.dueDate)}` : 'Today'}{o.routine.preferredTime ? ` · ${o.routine.preferredTime}` : ''}{o.routine.durationMinutes ? ` · about ${o.routine.durationMinutes} min` : ''}</span>
              </div>
              <Checklist
                title={o.routine.name}
                items={o.routine.steps.map((s) => ({ id: s.id, label: s.label, done: o.done.includes(s.id) }))}
                onToggle={(stepId, done) => void run(() => toggleRoutineStep(o.routine.id, o.scheduledDate, stepId, done))}
              />
              <div className="row">
                <Button size="sm" variant="primary" icon="focus" onClick={() => void focus(o)}>Do it in focus mode<span className="visually-hidden">: {o.routine.name}</span></Button>
                <Button size="sm" variant="ghost" onClick={() => void run(() => skipRoutineRun(o.routine.id, o.scheduledDate), `Skipped ${o.routine.name} this time. Nothing is lost.`)}>Skip this time<span className="visually-hidden">: {o.routine.name}</span></Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {soon.length > 0 && now.length > 0 && <p className="small muted">Coming up: {soon.map((o) => `${o.routine.name} (${date(o.dueDate)})`).join(', ')}.</p>}
    </Card>
  );
}

function RoutineList({ data, onEdit }: { data: FinanceData; onEdit: (r: FinancialRoutine) => void }) {
  const run = useUndoable();
  const { notify } = useToast();
  const routines = active(data.financialRoutines).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const income = (id?: string | null) => data.incomeSources.find((s) => s.id === id)?.name;
  if (routines.length === 0) return <EmptyState icon="list" title="No routines yet">Start from a template below, or create your own.</EmptyState>;
  return (
    <ul className="fc-routines">
      {routines.map((r) => (
        <li key={r.id} className="fc-routine">
          <div className="fc-routine-main">
            <h3 className="fc-routine-name">{r.name}</h3>
            <p className="small muted">
              {routineWhen(r, income(r.incomeSourceId))}{r.preferredTime ? ` at ${r.preferredTime}` : ''} · {r.steps.length} {r.steps.length === 1 ? 'step' : 'steps'}
              {r.durationMinutes ? ` · about ${r.durationMinutes} min` : ''}{r.remindersOn === false ? ' · no reminders' : ''}
            </p>
          </div>
          <StatusBadge tone={r.status === 'active' ? 'success' : r.status === 'paused' ? 'warning' : 'neutral'}>{STATUS_TEXT[r.status]}</StatusBadge>
          <div className="row fc-routine-actions">
            <Button size="sm" icon="edit" onClick={() => onEdit(r)}>Edit<span className="visually-hidden">: {r.name}</span></Button>
            {r.status === 'active'
              ? <Button size="sm" onClick={() => void run(() => setRoutineStatus(r.id, 'paused', null))}>Pause<span className="visually-hidden">: {r.name}</span></Button>
              : <Button size="sm" onClick={() => void run(() => setRoutineStatus(r.id, 'active'))}>Turn on<span className="visually-hidden">: {r.name}</span></Button>}
            <Button size="sm" variant="ghost" onClick={async () => {
              try { await templateFromRoutine(r); notify(`Saved “${r.name}” as a template.`); } catch (err) { notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' }); }
            }}>Save as template<span className="visually-hidden">: {r.name}</span></Button>
            <Button size="sm" variant="ghost" icon="archive" onClick={() => void run(() => archiveRoutine(r.id))}>Remove<span className="visually-hidden">: {r.name}</span></Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Templates({ data, onUse, onNew }: { data: FinanceData; onUse: (s: { template?: RoutineTemplate; builtIn?: BuiltIn }) => void; onNew: () => void }) {
  const run = useUndoable();
  const own = active(data.routineTemplates).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="stack">
      <p className="small muted">A template is a routine you can reuse: its steps, timing and reminders. Using one makes a new routine you can change freely.</p>
      {own.length > 0 && (
        <ul className="template-list">
          {own.map((t) => (
            <li key={t.id} className="template card">
              <strong>{t.name}</strong>
              <p className="small muted">{ROUTINE_KIND_LABELS[t.kind]} · {t.steps.length} steps{t.preferredTime ? ` · ${t.preferredTime}` : ''}{t.durationMinutes ? ` · about ${t.durationMinutes} min` : ''}</p>
              <div className="row">
                <Button size="sm" onClick={() => onUse({ template: t })}>Use<span className="visually-hidden"> template {t.name}</span></Button>
                <Button size="sm" variant="ghost" icon="trash" onClick={() => void run(() => deleteRoutineTemplate(t.id))}>Delete<span className="visually-hidden"> template {t.name}</span></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <h3 className="h4">Ready-made</h3>
      <ul className="template-list">
        {(Object.keys(ROUTINE_TEMPLATES) as BuiltIn[]).map((k) => (
          <li key={k} className="template card">
            <strong>{ROUTINE_TEMPLATES[k].name}</strong>
            <p className="small muted">{ROUTINE_KIND_LABELS[k]} · {ROUTINE_TEMPLATES[k].steps.join(', ')}</p>
            <div><Button size="sm" onClick={() => onUse({ builtIn: k })}>Use<span className="visually-hidden"> {ROUTINE_TEMPLATES[k].name}</span></Button></div>
          </li>
        ))}
      </ul>
      <div><Button size="sm" icon="plus" onClick={onNew}>Make a template</Button></div>
    </div>
  );
}

function FromTemplateModal({ source, data, onClose }: { source: { template?: RoutineTemplate; builtIn?: BuiltIn } | null; data: FinanceData; onClose: () => void }) {
  const run = useUndoable();
  const kind = source?.template?.kind ?? source?.builtIn ?? 'weekly';
  const name = source?.template?.name ?? (source?.builtIn ? ROUTINE_TEMPLATES[source.builtIn].name : '');
  const [start, setStart] = useState(todayISO());
  const [weekday, setWeekday] = useState('1');
  const [monthDay, setMonthDay] = useState('1');
  const [income, setIncome] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!source) return;
    if (await run(async () => (await routineFromTemplate(source, start, { weekday: Number(weekday), monthDay: Number(monthDay), incomeSourceId: income || null })).undo, `Added ${name}`)) onClose();
  };
  return (
    <Modal open={source !== null} title={`Use ${name}`} onClose={onClose} size="sm">
      <form className="stack" onSubmit={submit} noValidate>
        <p className="small muted">{ROUTINE_KIND_LABELS[kind]}. You can change anything afterwards.</p>
        <DateInput label="Starting" required value={start} onChange={setStart} />
        {kind === 'weekly' && <Select label="Day of the week" value={weekday} onChange={setWeekday} options={WEEKDAY_NAMES.map((n, i) => ({ value: String(i), label: n }))} />}
        {(kind === 'monthly' || kind === 'quarterly' || kind === 'annual') && <TextInput label="Day of the month" inputMode="numeric" value={monthDay} onChange={setMonthDay} />}
        {kind === 'payday' && <Select label="Which paydays" value={income} onChange={setIncome} options={active(data.incomeSources).map((s) => ({ value: s.id, label: s.name }))} placeholder="Every payday" />}
        <div className="row">
          <Button type="submit" variant="primary">Add routine</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

function TemplateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<FinancialRoutineKind>('weekly');
  const [steps, setSteps] = useState('');
  const [time, setTime] = useState('');
  const [minutes, setMinutes] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await saveRoutineTemplate({ name, kind, steps: steps.split('\n').map((s) => s.trim()).filter(Boolean), preferredTime: time || undefined, durationMinutes: minutes ? Number(minutes) : undefined });
      notify(`Template saved: ${name.trim()}`);
      setName(''); setSteps('');
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
    }
  };
  return (
    <Modal open={open} title="Make a template" onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <TextInput label="Name" required value={name} onChange={setName} />
        <Select label="How often" value={kind} onChange={(v) => setKind(v as FinancialRoutineKind)} options={(Object.keys(ROUTINE_KIND_LABELS) as FinancialRoutineKind[]).filter((k) => k !== 'custom').map((k) => ({ value: k, label: ROUTINE_KIND_LABELS[k] }))} />
        <TextArea label="Steps" required value={steps} onChange={setSteps} rows={5} help="One step per line." />
        <div className="form-grid">
          <TextInput label="Preferred time" type="time" value={time} onChange={setTime} />
          <TextInput label="About how long (minutes)" inputMode="numeric" value={minutes} onChange={setMinutes} />
        </div>
        <div className="row">
          <Button type="submit" variant="primary">Save template</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

const LOG_TEXT = { done: 'ticked', undone: 'unticked', skipped: 'skipped', later: 'saved for later' };

function History({ data }: { data: FinanceData }) {
  const { settings } = useSettings();
  const names = new Map(data.financialRoutines.map((r) => [r.id, r.name]));
  const runs = data.routineRuns.filter((r) => !r.archived && r.completedAt).sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)).slice(0, 20);
  const logs = data.checklistLogs.filter((l) => !l.archived).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  const time = (iso: string) => new Date(iso).toLocaleString(settings.locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="stack">
      <h3 className="h4">Finished</h3>
      {runs.length === 0 ? <p className="muted">Finished routines appear here.</p> : (
        <ul className="plain-rows">{runs.map((r) => <li key={r.id}><strong>{names.get(r.routineId) ?? 'A routine'}</strong> <span className="small muted">· finished {time(r.completedAt!)}</span></li>)}</ul>
      )}
      <h3 className="h4">Checklist activity</h3>
      {logs.length === 0 ? <p className="muted">Each tick is kept here.</p> : (
        <ul className="plain-rows">{logs.map((l) => <li key={l.id}><span className="small">{time(l.at)}: {l.stepLabel || 'Whole routine'} {LOG_TEXT[l.action]} <span className="muted">({names.get(l.routineId) ?? 'a routine'})</span></span></li>)}</ul>
      )}
    </div>
  );
}

/** Consistency: totals that only go up. Streaks only if turned on. No pressure. */
function ConsistencyPanel({ data }: { data: FinanceData }) {
  const { settings, update } = useSettings();
  const prefs = settings.consistency;
  const view = useMemo(() => consistencyView(data, todayISO(), settings.weekStartsOn), [data, settings.weekStartsOn]);
  if (!prefs.enabled) {
    return (
      <Card title="What you have done" tone="subtle">
        <p className="small muted">Counting is turned off. <Button size="sm" variant="ghost" onClick={() => void update({ consistency: { enabled: true } })}>Turn it on</Button></p>
      </Card>
    );
  }
  const total = view.lines.reduce((s, l) => s + l.total, 0);
  return (
    <CollapsibleSection title="What you have done" storageId="routines-consistency" optional>
      <div className="stack">
        <p className="small muted">Counted from your records. These numbers never go down, and a missed week takes nothing away.</p>
        {prefs.celebrations && total > 0 && <p className="celebrate">{total} money tasks done so far. Each one counts.</p>}
        <dl className="consistency-grid">
          {view.lines.map((l) => (
            <div key={l.key} className="consistency-item">
              <dt className="small">{l.label}</dt>
              <dd className="consistency-total">{l.total}</dd>
            </div>
          ))}
        </dl>
        <div className="chart-table-wrap" role="region" aria-label="Month by month" tabIndex={0}>
          <table className="report-table">
            <thead><tr><th scope="col">Month by month</th>{view.months.map((m) => <th key={m} scope="col" className="num">{m}</th>)}</tr></thead>
            <tbody>
              {view.lines.filter((l) => l.key !== 'milestones').map((l) => (
                <tr key={l.key}><th scope="row">{l.label}</th>{l.months.map((m) => <td key={m.month} className="num">{m.count}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        {prefs.streaks && <p className="small">Weeks in a row with something done: <strong>{view.run.current}</strong> · best so far: <strong>{view.run.best}</strong></p>}
        <p className="small muted">Streaks, celebrations and progress notes can each be turned on or off in Settings.</p>
      </div>
    </CollapsibleSection>
  );
}
