import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice, ProgressBar } from '../../components/display';
import { Modal } from '../../components/Modal';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import { isContributionEntry } from '../../finance/savingsMath';
import { addDays } from '../../lib/dates';
import { sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import type { SavingsActions } from './GoalsView';
import { monthLabel, pct, useSavingsPrefs, type SavingsModel } from './savingsUi';

export const SAVINGS_ROUTINE_STEPS = [
  { id: 'balances', title: 'Review current savings balances', intro: 'Compare each savings account with your bank. Goals divide what is really there.' },
  { id: 'paychecks', title: 'Confirm paycheck contributions', intro: 'What your goals planned to get this month, and what is recorded.' },
  { id: 'sinking', title: 'Review upcoming planned expenses', intro: 'Planned expenses due in the next 90 days.' },
  { id: 'progress', title: 'Check goal progress', intro: 'Where each goal stands. Every amount counts.' },
  { id: 'adjust', title: 'Adjust contributions if needed', intro: 'Change a plan, pause a goal, or leave everything as it is. All of these are fine.' },
] as const;

/** An optional monthly checklist: one step at a time, and your place is kept if you stop. */
export function SavingsRoutine({ open, data, model, actions, onClose }: { open: boolean; data: FinanceData; model: SavingsModel; actions: SavingsActions; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} size="lg" title={`Savings check-in: ${monthLabel(model.today)}`} description="Five short steps, one at a time. Stop whenever you like; your place is saved.">
      {open && <RoutineBody data={data} model={model} actions={actions} onClose={onClose} />}
    </Modal>
  );
}

function RoutineBody({ data, model, actions, onClose }: { data: FinanceData; model: SavingsModel; actions: SavingsActions; onClose: () => void }) {
  const { money, date } = useSettings();
  const [prefs, setPrefs] = useSavingsPrefs();
  const month = model.today.slice(0, 7);
  const saved = prefs.routine.month === month ? prefs.routine : { month, step: 0, done: [] as string[] };
  const [step, setStep] = useState(Math.min(saved.step, SAVINGS_ROUTINE_STEPS.length - 1));
  const [done, setDone] = useState<string[]>(saved.done);
  const go = (to: number, markDone?: string) => {
    const nextDone = markDone && !done.includes(markDone) ? [...done, markDone] : done;
    const nextStep = Math.max(0, Math.min(SAVINGS_ROUTINE_STEPS.length - 1, to));
    setDone(nextDone);
    setStep(nextStep);
    setPrefs({ routine: { month, step: nextStep, done: nextDone } });
  };
  const s = SAVINGS_ROUTINE_STEPS[step];
  const active = model.views.filter((v) => v.status === 'active');
  let body: React.ReactNode = null;
  if (s.id === 'balances') {
    body = model.funding.accounts.length === 0 ? <p>No savings account is linked to a goal yet. You can choose one when you edit a goal.</p> : (
      <ul className="routine-due">
        {model.funding.accounts.map((a) => (
          <li key={a.account.id}>
            <span>{a.account.name}: <strong>{money(a.balanceCents)}</strong> <span className="muted small">· {money(a.assignedCents)} given to goals{a.overCents ? ` · ${money(a.overCents)} more than the account holds` : ''}</span></span>
          </li>
        ))}
      </ul>
    );
  } else if (s.id === 'paychecks') {
    const pays = paycheckViews(data, `${month}-01`, model.today).filter((p) => p.received);
    body = (
      <>
        <p className="small muted">{pays.length ? `${pays.length} ${pays.length === 1 ? 'paycheck has' : 'paychecks have'} arrived this month.` : 'No paycheck recorded this month yet.'}</p>
        <ul className="routine-due">
          {active.filter((v) => v.monthlyPlanCents > 0).map((v) => {
            const added = sumCents(v.entries.filter((e) => e.date.startsWith(month) && isContributionEntry(e)).map((e) => e.amountCents));
            return (
              <li key={v.goal.id}>
                <span>{v.goal.name}: {money(added)} of about {money(v.monthlyPlanCents)} planned this month</span>
                {added < v.monthlyPlanCents && <Button size="sm" onClick={() => actions.onAdd(v.goal.id)} aria-label={`Record a contribution to ${v.goal.name}`}>Record one</Button>}
              </li>
            );
          })}
        </ul>
        {active.every((v) => v.monthlyPlanCents === 0) && <p>No goal has a contribution plan. That is fine; add one when it suits you.</p>}
      </>
    );
  } else if (s.id === 'sinking') {
    const soon = model.views.filter((v) => v.sinking && v.status === 'active' && v.goal.targetDate && v.goal.targetDate <= addDays(model.today, 90));
    body = soon.length === 0 ? <p>No planned expenses in the next 90 days.</p> : (
      <ul className="routine-due">
        {soon.map((v) => (
          <li key={v.goal.id}>
            <span>{v.goal.name}, due {date(v.goal.targetDate!)}: {money(v.progressCents)} of {money(v.targetCents)}{v.remainingCents > 0 && v.requiredPerPaycheckCents ? ` · ${money(v.requiredPerPaycheckCents)} a paycheck` : ' · ready'}</span>
          </li>
        ))}
      </ul>
    );
  } else if (s.id === 'progress') {
    body = (
      <ul className="routine-due">
        {model.views.filter((v) => v.status !== 'completed').map((v) => (
          <li key={v.goal.id} className="routine-progress">
            <span>{v.goal.name}: {pct(v.share)} of {money(v.targetCents)}</span>
            <ProgressBar value={v.share} label={`${v.goal.name}: ${pct(v.share)}`} />
          </li>
        ))}
      </ul>
    );
  } else {
    body = (
      <ul className="routine-due">
        {model.views.filter((v) => v.status !== 'completed').map((v) => (
          <li key={v.goal.id}>
            <span>{v.goal.name}{v.monthlyPlanCents ? `: about ${money(v.monthlyPlanCents)} a month` : ': no plan'}{v.requiredMonthlyCents && v.remainingCents > 0 ? ` · ${money(v.requiredMonthlyCents)} a month reaches it by ${date(v.goal.targetDate!)}` : ''}</span>
            <Button size="sm" variant="ghost" onClick={() => actions.onEdit(v.goal)} aria-label={`Change the plan for ${v.goal.name}`}>Change the plan</Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="stack routine">
      <ProgressBar value={done.length / SAVINGS_ROUTINE_STEPS.length} label={`${done.length} of ${SAVINGS_ROUTINE_STEPS.length} check-in steps done`} />
      <ol className="routine-steps" aria-label="Steps">
        {SAVINGS_ROUTINE_STEPS.map((x, i) => (
          <li key={x.id} className={i === step ? 'is-current' : done.includes(x.id) ? 'is-done' : ''}>
            <button type="button" className="routine-step-btn" aria-current={i === step ? 'step' : undefined} onClick={() => go(i)}>
              <span className="routine-num" aria-hidden="true">{done.includes(x.id) ? '✓' : i + 1}</span>
              <span>{x.title}<span className="visually-hidden">{done.includes(x.id) ? ' (done)' : ''}</span></span>
            </button>
          </li>
        ))}
      </ol>
      <div className="routine-panel">
        <h3 className="section-subtitle">{step + 1}. {s.title}</h3>
        <p className="muted">{s.intro}</p>
        {model.views.length === 0 ? <Notice tone="info" title="No goals yet">Add a goal to use the check-in.</Notice> : body}
        <div className="row wrap routine-nav">
          {step > 0 && <Button variant="ghost" icon="chevronLeft" onClick={() => go(step - 1)}>Back</Button>}
          {step === SAVINGS_ROUTINE_STEPS.length - 1
            ? <Button variant="primary" icon="check" onClick={() => { go(step, s.id); onClose(); }}>Finish this month</Button>
            : <Button variant="primary" icon="chevronRight" onClick={() => go(step + 1, s.id)}>Done, next step</Button>}
        </div>
      </div>
      <div className="row">
        <Button variant="ghost" onClick={() => { setPrefs({ routine: { month, step, done } }); onClose(); }}>Save and come back later</Button>
        {done.length > 0 && <Button variant="ghost" onClick={() => { setDone([]); setStep(0); setPrefs({ routine: { month, step: 0, done: [] } }); }}>Start over</Button>}
      </div>
    </div>
  );
}
