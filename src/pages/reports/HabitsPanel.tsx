import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Toggle } from '../../components/fields';
import type { HabitKey } from '../../db/settings';
import type { FinanceData } from '../../finance/data';
import { monthLabel } from '../../finance/period';
import { HABITS, habitViews, type HabitView } from '../../finance/reports/habits';
import { markHabit, unmarkHabit } from '../../finance/reports/reportActions';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useUndoToast } from '../calendar/EventDetails';
import { useReportPrefs } from './reportUi';

function periodName(v: HabitView, key: string, locale?: string) {
  return v.def.cadence === 'week' ? `Week of ${key}` : monthLabel(key, locale);
}

function HabitRow({ v }: { v: HabitView }) {
  const { settings } = useSettings();
  const withUndo = useUndoToast();
  const today = todayISO();
  const current = v.periods[v.periods.length - 1];
  const noun = v.def.cadence === 'week' ? 'week' : 'month';
  return (
    <li className="rp-habit">
      <div className="row-between">
        <h3 className="rp-habit-title">{v.def.label}</h3>
        <span className="small">{v.doneCount} of the last {v.periods.length} {noun}s</span>
      </div>
      <ol className="rp-habit-dots" aria-label={`${v.def.label}: each ${noun}`}>
        {v.periods.map((p) => (
          <li key={p.key} className={`rp-dot ${p.done ? 'is-done' : ''} ${p.current ? 'is-current' : ''}`} title={`${periodName(v, p.key, settings.locale)}: ${p.done ? 'done' : 'not recorded'}`}>
            <span className="visually-hidden">{periodName(v, p.key, settings.locale)}: {p.done ? (p.byHand ? 'done, marked by you' : 'done') : p.current ? 'not yet' : 'not recorded'}</span>
            {p.done && <span aria-hidden="true">✓</span>}
          </li>
        ))}
      </ol>
      <p className="muted small">{v.def.counts} Done {v.totalDone} {v.totalDone === 1 ? 'time' : 'times'} in all; a missed {noun} never takes that away.</p>
      <div className="row">
        {v.doneThisPeriod ? (
          v.entryThisPeriod
            ? <Button size="sm" variant="ghost" onClick={() => void withUndo(() => unmarkHabit(v.def.id, current.key))}>Unmark this {noun}</Button>
            : <span className="small">Done this {noun}, from your records.</span>
        ) : v.canMark && <Button size="sm" onClick={() => void withUndo(() => markHabit(v.def.id, current.key, today))}>Mark done for this {noun}</Button>}
      </div>
    </li>
  );
}

/** Optional habits: shown only if turned on. Consistency is shown without streaks that reset. */
export function HabitsPanel({ data }: { data: FinanceData }) {
  const { settings } = useSettings();
  const [prefs, setPrefs] = useReportPrefs();
  if (!prefs.habitsEnabled) {
    return (
      <Card title="Habits are turned off" headingLevel={2}>
        <p className="small">Habit tracking is optional. When it is on, this shows how often you did a few money routines, without streaks that reset.</p>
        <Toggle checked={false} onChange={(on) => setPrefs({ habitsEnabled: on })} label="Track habits" />
      </Card>
    );
  }
  const views = habitViews(data, prefs.habits, todayISO(), settings.weekStartsOn);
  const toggleHabit = (id: HabitKey, on: boolean) => setPrefs({ habits: on ? [...new Set([...prefs.habits, id])] : prefs.habits.filter((h) => h !== id) });
  return (
    <div className="stack">
      {views.length === 0 ? <p className="muted small">No habits chosen. Pick some below.</p> : <ul className="rp-habits">{views.map((v) => <HabitRow key={v.def.id} v={v} />)}</ul>}
      <CollapsibleSection title="Choose habits" storageId="reports-habit-choice" defaultOpen={false} headingLevel={2} optional>
        <div className="stack-sm">
          {HABITS.map((h) => <Toggle key={h.id} checked={prefs.habits.includes(h.id)} onChange={(on) => toggleHabit(h.id, on)} label={h.label} help={h.counts} />)}
          <Toggle checked onChange={(on) => setPrefs({ habitsEnabled: on })} label="Track habits" help="Turn off to hide habits everywhere. Nothing recorded is deleted." />
        </div>
      </CollapsibleSection>
    </div>
  );
}
