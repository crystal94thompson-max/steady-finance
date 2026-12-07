import { useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../components/Button';
import { ProgressBar } from '../../components/display';
import { focusState, priorityTasks, routineTasks, type FocusTask } from '../../finance/automation/focus';
import { smartPriorities } from '../../finance/automation/priorityEngine';
import { endFocus, focusStep, startFocus } from '../../finance/automation/supportActions';
import { toggleRoutineStep } from '../../finance/calendarActions';
import type { FinanceData } from '../../finance/data';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { DashboardActionsProvider } from '../dashboard/QuickActions';
import { usePriorityHandlers } from '../dashboard/widgets';

/**
 * Focus mode: one task at a time, with only what is needed for it. No navigation, charts or
 * totals. Progress is saved after every task, so leaving and coming back picks up the same place.
 */
export function FocusPage() {
  const data = useFinanceData();
  useEffect(() => { document.title = 'Focus · Steady'; }, []);
  if (!data) return <main className="focus-page" id="main"><p role="status" className="muted">Loading…</p></main>;
  return (
    <DashboardActionsProvider data={data}>
      <FocusWorkspace data={data} />
    </DashboardActionsProvider>
  );
}

function FocusWorkspace({ data }: { data: FinanceData }) {
  const { settings } = useSettings();
  const { notify } = useToast();
  const navigate = useNavigate();
  const { complete, label } = usePriorityHandlers();
  const prefs = settings.focus;
  const session = prefs.session;
  const today = todayISO();
  const starting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const routine = session?.source === 'routine' ? data.financialRoutines.find((r) => r.id === session.routineId && !r.archived) ?? null : null;
  const priorities = useMemo(() => smartPriorities(data, settings, today), [data, settings, today]);
  const tasks: FocusTask[] = useMemo(() => {
    if (session?.source === 'routine') return routine ? routineTasks(routine, session.scheduledDate) : [];
    return priorityTasks(priorities);
  }, [session?.source, session?.scheduledDate, routine, priorities]);

  // No saved session yet: start one with today's priorities.
  useEffect(() => {
    if (session || starting.current) return;
    starting.current = true;
    void startFocus({ source: 'priorities', routineId: '', scheduledDate: '', keys: priorities.map((p) => p.id) }).finally(() => { starting.current = false; });
  }, [session, priorities]);

  // A priority finished somewhere else (a form, another page) counts as done here too.
  useEffect(() => {
    if (!session || session.source !== 'priorities') return;
    const present = new Set(tasks.map((t) => t.key));
    const gone = session.keys.filter((k) => !present.has(k) && !session.done.includes(k) && !session.skipped.includes(k));
    if (gone.length) void (async () => { for (const k of gone) await focusStep(k, 'done'); })();
  }, [session, tasks]);

  const state = session ? focusState(tasks, session, prefs.laterAtEnd) : null;
  const current = state?.current ?? null;
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [current?.key]);

  const leave = () => navigate(session?.source === 'routine' ? '/routines' : '/');
  const finish = async () => { await endFocus(); leave(); };
  const act = async (outcome: 'done' | 'skipped' | 'later') => {
    if (!current) return;
    try {
      if (outcome === 'done' && current.routineStep) await toggleRoutineStep(current.routineStep.routineId, current.routineStep.scheduledDate, current.routineStep.stepId, true);
      await focusStep(current.key, outcome);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
    }
  };

  // Tasks already passed in this session: finished, skipped or saved for later (other than this one).
  const position = state ? Math.min(state.handled + state.later.filter((t) => t.key !== current?.key).length + 1, state.total) : 0;
  return (
    <div className="focus-page">
      <header className="focus-top">
        <p className="eyebrow">{session?.source === 'routine' && routine ? routine.name : 'Focus mode'}</p>
        <Button variant="ghost" icon="x" onClick={leave}>Leave focus mode</Button>
      </header>
      <main id="main" className="focus-main">
        <h1 className="visually-hidden">Focus</h1>
        {!state ? <p className="muted" role="status">Getting your tasks ready…</p> : state.finished || !current ? (
          <section className="focus-task" aria-labelledby="focus-done">
            <h2 id="focus-done" ref={heading} tabIndex={-1} className="focus-task-title">{state.total ? 'That is everything' : 'Nothing to do right now'}</h2>
            <p className="muted">{state.total ? `You worked through ${state.handled} ${state.handled === 1 ? 'task' : 'tasks'}.` : 'There is nothing that needs doing. That is a good place to be.'}{state.later.length && !prefs.laterAtEnd ? ` ${state.later.length} saved for later.` : ''}</p>
            <div className="row">
              <Button variant="primary" icon="check" onClick={() => void finish()}>Finish</Button>
              {state.later.length > 0 && !prefs.laterAtEnd && <Link className="btn btn-secondary btn-md" to="/settings">Show saved tasks at the end</Link>}
            </div>
          </section>
        ) : (
          <section className="focus-task" aria-labelledby="focus-current">
            {prefs.showProgress && (
              <div className="focus-progress">
                <p className="small">Task {position} of {state.total}{session?.later.includes(current.key) ? ' (saved for later)' : ''}</p>
                <ProgressBar value={state.total ? state.handled / state.total : 0} label="Focus progress" tone="sage" />
              </div>
            )}
            <h2 id="focus-current" ref={heading} tabIndex={-1} className="focus-task-title">{current.title}</h2>
            {prefs.showDetails && current.detail && <p>{current.detail}</p>}
            {prefs.showDetails && current.why && <p className="small muted"><strong>Why:</strong> {current.why}</p>}
            {prefs.showEstimates && <p className="small">About {current.minutes} {current.minutes === 1 ? 'minute' : 'minutes'}{state.remainingMinutes > current.minutes ? ` · about ${state.remainingMinutes} minutes for everything left` : ''}</p>}
            {current.priority && (current.priority.action || current.priority.href) && (
              <div><Button variant="secondary" onClick={() => void complete(current.priority!)}>{label(current.priority)}</Button></div>
            )}
            <div className="focus-actions">
              <Button variant="primary" icon="check" onClick={() => void act('done')}>Complete</Button>
              <Button onClick={() => void act('skipped')}>Skip</Button>
              <Button variant="ghost" icon="clock" onClick={() => void act('later')}>Save for later</Button>
            </div>
            <p className="small muted">Your place is saved after every task. Leave any time and come back to this same task.</p>
          </section>
        )}
      </main>
    </div>
  );
}
