import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice, ProgressBar } from '../../components/display';
import { Modal } from '../../components/Modal';
import type { AllocationGroup } from '../../db/types';
import { allocationStates, GROUP_LABELS, obligationFunding, suggestAllocations, zeroBased } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { findPaycheck, type PaycheckView } from '../../finance/income';
import { finalizePaycheck, saveRoutineProgress } from '../../finance/paycheckActions';
import { addDays, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { ReceiveForm, SuggestionReview } from './PaycheckParts';
import { paycheckTitle, usePaycheckPrefs } from './paycheckUi';

interface RoutineStep { id: string; title: string; groups?: AllocationGroup[]; intro: string }

export const ROUTINE_STEPS: RoutineStep[] = [
  { id: 'confirm', title: 'Confirm it arrived', intro: 'Check the amount that really landed. Until it is here, everything else is a plan.' },
  { id: 'review', title: 'Look at what is due', intro: 'What is due before the next payday, and what is already covered.' },
  { id: 'bills', title: 'Essential bills', groups: ['bills'], intro: 'Bills come first. They are always suggested in full.' },
  { id: 'debts', title: 'Debt payments', groups: ['debts'], intro: 'Minimum payments due before the next payday.' },
  { id: 'essentials', title: 'Everyday essentials', groups: ['essentials'], intro: 'Groceries, transport and household money until the next payday.' },
  { id: 'savings', title: 'Savings', groups: ['savings'], intro: 'Your savings goals and planned expenses.' },
  { id: 'discretionary', title: 'Spending money and extras', groups: ['discretionary', 'extra_debt', 'buffer', 'other'], intro: 'Personal spending, extra debt payments and your buffer.' },
  { id: 'finish', title: 'Review and finish', intro: 'Every dollar has a job, or you can see what is left.' },
];

/**
 * The guided payday routine: one step at a time (or all steps in a list). Progress is saved on
 * the paycheck, so you can stop and come back later.
 */
export function PaydayRoutine({ paycheckKey, data, onClose }: { paycheckKey: string | null; data: FinanceData; onClose: () => void }) {
  const { date } = useSettings();
  const p = paycheckKey ? findPaycheck(data, paycheckKey) : null;
  return (
    <Modal open={Boolean(paycheckKey)} onClose={onClose} title={p ? `Payday routine: ${paycheckTitle(p, date)}` : 'Payday routine'} size="lg"
      description="One step at a time. Your place is saved, so you can stop whenever you like.">
      {p && <RoutineBody key={p.key} paycheck={p} data={data} onClose={onClose} />}
    </Modal>
  );
}

function RoutineBody({ paycheck: p, data, onClose }: { paycheck: PaycheckView; data: FinanceData; onClose: () => void }) {
  const [prefs, setPrefs] = usePaycheckPrefs();
  const { notify } = useToast();
  const saved = p.record?.routine;
  const [step, setStep] = useState(Math.min(saved?.step ?? (p.received ? 1 : 0), ROUTINE_STEPS.length - 1));
  const [done, setDone] = useState<string[]>(saved?.done ?? (p.received ? ['confirm'] : []));
  const focus = prefs.focusMode;

  // Keep progress on the paycheck whenever it changes (not on first open).
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) void saveRoutineProgress(p.key, { step, done });
  }, [touched, step, done, p.key]);

  const go = (next: number, markDone?: string) => {
    setTouched(true);
    if (markDone && !done.includes(markDone)) setDone([...done, markDone]);
    setStep(Math.max(0, Math.min(ROUTINE_STEPS.length - 1, next)));
  };
  const finish = async () => {
    setTouched(true);
    setDone(ROUTINE_STEPS.map((s) => s.id));
    if (p.received) {
      await finalizePaycheck(p.key);
      notify('Paycheck finished. Nice work.');
    } else {
      notify('Plan saved. Come back when the paycheck arrives to confirm it.');
    }
    onClose();
  };
  const fraction = done.length / ROUTINE_STEPS.length;

  const stepNav = (
    <ol className="routine-steps" aria-label="Steps">
      {ROUTINE_STEPS.map((s, i) => (
        <li key={s.id} className={i === step ? 'is-current' : done.includes(s.id) ? 'is-done' : ''}>
          <button type="button" className="routine-step-btn" aria-current={i === step ? 'step' : undefined} onClick={() => go(i)}>
            <span className="routine-num" aria-hidden="true">{done.includes(s.id) ? '✓' : i + 1}</span>
            <span>{s.title}<span className="visually-hidden">{done.includes(s.id) ? ' (done)' : ''}</span></span>
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <div className="stack routine">
      <ProgressBar value={fraction} label={`${done.length} of ${ROUTINE_STEPS.length} payday steps done`} />
      <div className="row wrap between">
        <p className="small muted">{done.length} of {ROUTINE_STEPS.length} steps done</p>
        <Button size="sm" variant="ghost" icon={focus ? 'list' : 'focus'} aria-pressed={!focus} onClick={() => setPrefs({ focusMode: !focus })}>
          {focus ? 'Show all steps' : 'One step at a time'}
        </Button>
      </div>
      {!focus && stepNav}
      {focus ? (
        <StepPanel index={step} paycheck={p} data={data} onNext={(id) => go(step + 1, id)} onBack={() => go(step - 1)} onFinish={() => void finish()} />
      ) : (
        ROUTINE_STEPS.map((s, i) => i === step && <StepPanel key={s.id} index={i} paycheck={p} data={data} onNext={(id) => go(i + 1, id)} onBack={() => go(i - 1)} onFinish={() => void finish()} />)
      )}
      <div className="row">
        <Button variant="ghost" onClick={() => { setTouched(true); onClose(); }}>Save and come back later</Button>
      </div>
    </div>
  );
}

function StepPanel({ index, paycheck: p, data, onNext, onBack, onFinish }: { index: number; paycheck: PaycheckView; data: FinanceData; onNext: (id: string) => void; onBack: () => void; onFinish: () => void }) {
  const { money, date } = useSettings();
  const [prefs] = usePaycheckPrefs();
  const s = ROUTINE_STEPS[index];
  const today = todayISO();
  const nav = (
    <div className="row wrap routine-nav">
      {index > 0 && <Button variant="ghost" icon="chevronLeft" onClick={onBack}>Back</Button>}
      {s.id === 'finish'
        ? <Button variant="primary" icon="check" onClick={onFinish}>{p.received ? 'Finish this paycheck' : 'Save the plan'}</Button>
        : <Button variant="primary" icon="chevronRight" onClick={() => onNext(s.id)}>{s.groups ? 'Done, next step' : 'Next step'}</Button>}
    </div>
  );

  let body: React.ReactNode = null;
  if (s.id === 'confirm') {
    body = p.received
      ? <Notice tone="success" title="It arrived">{money(p.receivedCents ?? 0)} on {date(p.receivedDate!)}.</Notice>
      : <>
          <ReceiveForm paycheck={p} data={data} />
          <p className="muted small">Not here yet? You can still plan it: go to the next step. Planned amounts are not counted as money you have.</p>
        </>;
  } else if (s.id === 'review') {
    const suggestion = suggestAllocations(data, p, today, prefs);
    const until = suggestion.nextPayday ? addDays(suggestion.nextPayday, -1) : addDays(p.expectedDate, 14);
    const due = obligationFunding(data, today, p.expectedDate < today ? p.expectedDate : today, until, allocationStates(data, today));
    body = due.length === 0 ? <p>Nothing is due before {suggestion.nextPayday ? `the next payday on ${date(suggestion.nextPayday)}` : 'the next payday'}.</p> : (
      <ul className="routine-due">
        {due.map((f) => (
          <li key={f.key}>
            <span>{f.item.title} <span className="muted small">due {date(f.item.date)}</span></span>
            <span className="small">{f.stillNeededCents > 0 ? `${money(f.stillNeededCents)} still needed` : 'Covered'}</span>
          </li>
        ))}
      </ul>
    );
  } else if (s.groups) {
    const suggestion = suggestAllocations(data, p, today, prefs);
    const lines = suggestion.lines.filter((l) => s.groups!.includes(l.group));
    const shortfall = s.groups.some((g) => g === 'bills' || g === 'debts' || g === 'essentials') ? suggestion.shortfallCents : 0;
    const have = p.allocations.filter((a) => s.groups!.includes(a.group));
    body = (
      <>
        {have.length > 0 && (
          <p className="small">Already set aside here: {have.map((a) => `${a.label} ${money(a.amountCents)}`).join(', ')}.</p>
        )}
        <SuggestionReview key={`${s.id}-${p.allocations.length}`} paycheck={p} lines={lines} availableCents={suggestion.availableCents} shortfallCents={shortfall}
          approveLabel="Set these aside" empty={have.length ? 'Nothing more is needed here.' : `Nothing to set aside for ${GROUP_LABELS[s.groups[0]].toLowerCase()} right now.`} />
      </>
    );
  } else if (s.id === 'finish') {
    const zb = zeroBased(p);
    body = (
      <>
        <dl className="zb-totals">
          <div><dt>{p.received ? 'Paycheck' : 'Expected'}</dt><dd><Amount cents={zb.amountCents} /></dd></div>
          <div><dt>Assigned</dt><dd><Amount cents={zb.assignedCents} /></dd></div>
          <div><dt>{zb.overCents > 0 ? 'Over by' : 'Left to assign'}</dt><dd><Amount cents={zb.overCents || zb.leftToAssignCents} /></dd></div>
        </dl>
        <ul className="routine-due">
          {zb.groups.map((g) => <li key={g.group}><span>{GROUP_LABELS[g.group]}</span><Amount cents={g.amountCents} /></li>)}
        </ul>
        {zb.overCents > 0
          ? <Notice tone="warning" title="More is assigned than this paycheck">Go back a step and lower an amount, or plan part of it from the next paycheck.</Notice>
          : zb.leftToAssignCents > 0
            ? <Notice tone="info" title={`${money(zb.leftToAssignCents)} has no job yet`}>That is fine. It stays unassigned, or you can give it to your buffer in the last spending step.</Notice>
            : <Notice tone="success" title="Every dollar has a job" />}
        <p className="muted small">Finishing only marks this paycheck as done in Steady. Move or pay money in your bank yourself; nothing is sent from here.</p>
      </>
    );
  }

  return (
    <section className="card routine-panel" aria-labelledby={`routine-${s.id}`}>
      <p className="small muted">Step {index + 1} of {ROUTINE_STEPS.length}</p>
      <h3 id={`routine-${s.id}`} className="section-subtitle">{s.title}</h3>
      <p className="muted">{s.intro}</p>
      {body}
      {nav}
    </section>
  );
}
