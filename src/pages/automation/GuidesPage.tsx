import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice, ProgressBar } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import type { ResetMode, ResetSession } from '../../db/types';
import { billsFirst, canAfford, debtExtra, GUIDES, incomeChange, planPaycheck, reserveFor, subscriptionsToReview, type GuideId, type GuideResult } from '../../finance/automation/decisions';
import { lastActivityDate, resetChecks, STEP_BY_ID, stepsFor, type ResetChecks } from '../../finance/automation/reset';
import { completeReset, markResetStep, saveReset, startReset } from '../../finance/automation/supportActions';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import { addDays, daysBetween, today as todayISO } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import { useFinanceData } from '../../hooks/useFinanceData';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { ModulePage } from '../ModulePlaceholder';
import { GuideAnswer } from './shared';

/** Guided decisions and the financial reset. */
export function GuidesPage() {
  const data = useFinanceData();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'reset' ? 'reset' : 'guides';
  if (!data) return <ModulePage moduleId="guides"><p className="muted" role="status">Loading…</p></ModulePage>;
  return (
    <ModulePage moduleId="guides">
      <nav className="view-tabs" aria-label="Guides views">
        <button type="button" className="view-tab" aria-current={view === 'guides' ? 'page' : undefined} onClick={() => setParams({}, { replace: true })}>Money questions</button>
        <button type="button" className="view-tab" aria-current={view === 'reset' ? 'page' : undefined} onClick={() => setParams({ view: 'reset' }, { replace: true })}>Financial reset</button>
      </nav>
      {view === 'guides' ? <Guides data={data} /> : <Reset data={data} />}
    </ModulePage>
  );
}

// ---------------------------------------------------------------- guided decisions

function Guides({ data }: { data: FinanceData }) {
  const [params, setParams] = useSearchParams();
  const id = (GUIDES.some((g) => g.id === params.get('guide')) ? params.get('guide') : 'afford') as GuideId;
  return (
    <div className="guides-layout">
      <nav aria-label="Questions" className="guide-nav">
        <ul>
          {GUIDES.map((g) => (
            <li key={g.id}>
              <button type="button" className="guide-link" aria-current={g.id === id ? 'true' : undefined} onClick={() => setParams({ guide: g.id }, { replace: true })}>{g.title}</button>
            </li>
          ))}
        </ul>
      </nav>
      <Card title={GUIDES.find((g) => g.id === id)!.question} className="guide-card">
        <GuideBody key={id} id={id} data={data} />
      </Card>
    </div>
  );
}

function GuideBody({ id, data }: { id: GuideId; data: FinanceData }) {
  const { settings, date } = useSettings();
  const today = todayISO();
  const [amount, setAmount] = useState<Cents | null>(null);
  const [percent, setPercent] = useState('');
  const [when, setWhen] = useState(addDays(today, 60));
  const [paycheck, setPaycheck] = useState('');
  const paychecks = useMemo(() => paycheckViews(data, addDays(today, -31), addDays(today, 45)), [data, today]);

  let result: GuideResult | null = null;
  let inputs: ReactNode = null;
  switch (id) {
    case 'afford':
      inputs = <MoneyInput label="Price" value={amount} onChange={(_r, c) => setAmount(c)} help="Include tax and delivery." />;
      result = amount && amount > 0 ? canAfford(data, settings, today, { amountCents: amount }) : null;
      break;
    case 'bills_first':
      result = billsFirst(data, settings, today);
      break;
    case 'paycheck':
      inputs = (
        <div className="form-grid">
          <Select label="Paycheck" value={paycheck} onChange={setPaycheck} placeholder="The next one that needs a plan" options={paychecks.map((p) => ({ value: p.key, label: `${p.name}, ${date(p.expectedDate)}${p.received ? ' (received)' : ' (expected)'}` }))} />
          <MoneyInput label="Try a different amount" value={amount} onChange={(_r, c) => setAmount(c)} help="Optional. Shown as “what if”." />
        </div>
      );
      result = planPaycheck(data, settings, today, { paycheckKey: paycheck || undefined, amountCents: amount });
      break;
    case 'income_change':
      inputs = (
        <div className="form-grid">
          <TextInput label="Change in percent" inputMode="decimal" value={percent} onChange={setPercent} help="For example -20 for 20% less." />
          <MoneyInput label="Or a new monthly income" value={amount} onChange={(_r, c) => setAmount(c)} />
        </div>
      );
      result = (amount && amount > 0) || (percent.trim() && Number.isFinite(Number(percent)))
        ? incomeChange(data, settings, today, { changePercent: percent.trim() ? Number(percent) : null, newMonthlyCents: amount })
        : null;
      break;
    case 'debt_extra':
      inputs = <MoneyInput label="Extra each month" value={amount} onChange={(_r, c) => setAmount(c)} />;
      result = amount && amount > 0 ? debtExtra(data, settings, today, { extraMonthlyCents: amount }) : null;
      break;
    case 'subscriptions':
      result = subscriptionsToReview(data, settings, today);
      break;
    case 'reserve':
      inputs = (
        <div className="form-grid">
          <MoneyInput label="How much it will cost" value={amount} onChange={(_r, c) => setAmount(c)} />
          <DateInput label="When it is due" value={when} onChange={setWhen} />
        </div>
      );
      result = amount && amount > 0 && when > today ? reserveFor(data, settings, today, { amountCents: amount, date: when }) : null;
      break;
  }
  return (
    <div className="stack">
      {inputs}
      {result ? <GuideAnswer result={result} /> : <p className="muted">Fill in the details above to see the figures.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- financial reset

function Reset({ data }: { data: FinanceData }) {
  const today = todayISO();
  const { notify } = useToast();
  const open = data.resetSessions.find((r) => !r.archived && !r.completedAt) ?? null;
  const past = data.resetSessions.filter((r) => !r.archived && r.completedAt).sort((a, b) => b.completedAt!.localeCompare(a.completedAt!));
  const last = lastActivityDate(data);
  const gap = last ? daysBetween(last, today) : 0;
  const begin = async (mode: ResetMode) => {
    try { await startReset(mode, gap); } catch (err) { notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' }); }
  };
  return (
    <div className="stack">
      {open ? <ResetSteps session={open} data={data} /> : (
        <Card title="Start again from today">
          <div className="stack">
            <p>A reset is a calm way back after time away. It starts from where things are today. Nothing missed has to be done first, no routine has to be caught up, and every record you kept stays as it is.</p>
            {last && gap >= 7 && <p className="small">It has been {gap} days since anything was recorded.</p>}
            <div className="reset-modes">
              <div className="card reset-mode">
                <h3 className="h4">Quick reset</h3>
                <p className="small muted">Four steps, about 10 minutes: balances, what is due, money to work with, one next step.</p>
                <Button variant="primary" onClick={() => void begin('quick')}>Start a quick reset</Button>
              </div>
              <div className="card reset-mode">
                <h3 className="h4">Full reset</h3>
                <p className="small muted">Seven steps, about 25 minutes. Adds missing transactions, payments already made and paycheck plans.</p>
                <Button onClick={() => void begin('full')}>Start a full reset</Button>
              </div>
            </div>
          </div>
        </Card>
      )}
      {past.length > 0 && (
        <Card title="Past resets" tone="subtle">
          <ul className="plain-rows">
            {past.slice(0, 10).map((r) => (
              <li key={r.id} className="small">{new Date(r.completedAt!).toLocaleDateString()} · {r.mode === 'quick' ? 'Quick' : 'Full'} · {r.done.length} done{r.skipped.length ? `, ${r.skipped.length} skipped` : ''}{r.nextPriority ? ` · next: ${r.nextPriority}` : ''}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function ResetSteps({ session, data }: { session: ResetSession; data: FinanceData }) {
  const { settings } = useSettings();
  const { notify } = useToast();
  const today = todayISO();
  const steps = stepsFor(session.mode);
  const index = Math.min(session.step, steps.length - 1);
  const stepId = steps[index];
  const def = STEP_BY_ID.get(stepId)!;
  const checks = useMemo(() => resetChecks(data, settings, today), [data, settings, today]);
  const [next, setNext] = useState(session.nextPriority || checks.priorities[0]?.title || '');
  const handled = steps.filter((s) => session.done.includes(s) || session.skipped.includes(s)).length;
  const safe = async (work: () => Promise<unknown>) => {
    try { await work(); } catch (err) { notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' }); }
  };
  const finish = () => safe(async () => {
    await completeReset(session.id, next);
    notify(next ? `Reset finished. Your next step: ${next}` : 'Reset finished.');
  });
  return (
    <Card title={`${session.mode === 'quick' ? 'Quick' : 'Full'} reset · step ${index + 1} of ${steps.length}`}>
      <div className="stack">
        <ProgressBar value={handled / steps.length} label="Reset progress" tone="sage" />
        <ol className="reset-steps" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={s} className={i === index ? 'is-current' : ''} aria-current={i === index ? 'step' : undefined}>
              <span className="visually-hidden">{session.done.includes(s) ? 'Done: ' : session.skipped.includes(s) ? 'Skipped: ' : ''}</span>
              {STEP_BY_ID.get(s)!.title}
            </li>
          ))}
        </ol>
        <h3 className="h3">{def.title}</h3>
        <p>{def.purpose} <span className="small muted">About {def.minutes} minutes.</span></p>
        <StepContent stepId={stepId} checks={checks} next={next} setNext={setNext} />
        <div className="row">
          {stepId === 'next'
            ? <Button variant="primary" icon="check" onClick={() => void finish()}>Finish the reset</Button>
            : <Button variant="primary" icon="check" onClick={() => void safe(() => markResetStep(session.id, stepId, 'done'))}>Done, next step</Button>}
          {stepId !== 'next' && <Button onClick={() => void safe(() => markResetStep(session.id, stepId, 'skipped'))}>Skip this step</Button>}
          {index > 0 && <Button variant="ghost" icon="chevronLeft" onClick={() => void safe(() => saveReset(session.id, { step: index - 1 }))}>Back</Button>}
          <Link className="btn btn-ghost btn-md" to="/">Save and leave</Link>
        </div>
        <p className="small muted">Progress is saved after every step. You can leave and come back to this exact step.</p>
      </div>
    </Card>
  );
}

function StepContent({ stepId, checks, next, setNext }: { stepId: string; checks: ResetChecks; next: string; setNext: (v: string) => void }) {
  const { date, money } = useSettings();
  const missing = checks.missing.length > 0 && <Notice tone="info" title="Missing information"><ul className="plain-list">{checks.missing.map((m) => <li key={m}>{m}</li>)}</ul></Notice>;
  switch (stepId) {
    case 'balances':
      return (
        <div className="stack-sm">
          {checks.balances.length === 0 ? <EmptyState icon="wallet" title="No everyday accounts yet" action={<Link className="btn btn-secondary btn-sm" to="/accounts">Add an account</Link>} /> : (
            <ul className="plain-rows">
              {checks.balances.map((b) => (
                <li key={b.account.id}><strong>{b.account.name}</strong> <span className="small muted">· {b.known ? (b.ageDays === 0 ? 'updated today' : `last updated ${b.ageDays} days ago`) : 'no balance yet'}</span></li>
              ))}
            </ul>
          )}
          <div><Link className="btn btn-secondary btn-sm" to="/accounts">Update balances</Link></div>
          {missing}
        </div>
      );
    case 'obligations':
      return (
        <div className="stack-sm">
          <p><strong>Overdue:</strong> {checks.overdue.length ? `${checks.overdue.length} (${money(checks.totals.overdueCents)})` : 'nothing'} · <strong>Next two weeks:</strong> {checks.upcoming.length ? `${checks.upcoming.length} (${money(checks.totals.upcomingCents)})` : 'nothing'}</p>
          {[...checks.overdue, ...checks.upcoming].length > 0 && (
            <ul className="plain-rows">
              {[...checks.overdue, ...checks.upcoming].slice(0, 12).map((o) => (
                <li key={o.key}><strong>{o.title}</strong> <span className="small muted">· {o.date < todayISO() ? 'was due' : 'due'} {date(o.date)}</span> {o.amountCents !== null && <Amount cents={o.amountCents} />}</li>
              ))}
            </ul>
          )}
          <p className="small muted">Just looking is enough for this step. Payments come later.</p>
        </div>
      );
    case 'transactions':
      return (
        <div className="stack-sm">
          <p>Last spending entry: {checks.lastEntryDate ? date(checks.lastEntryDate) : 'none yet'}. {checks.inbox.length ? `${checks.inbox.length} entries are waiting for a decision.` : ''}</p>
          <div className="row">
            <Link className="btn btn-secondary btn-sm" to="/spending">Add transactions</Link>
            {checks.inbox.length > 0 && <Link className="btn btn-ghost btn-sm" to="/automation?view=transactions">Open the transaction inbox</Link>}
          </div>
        </div>
      );
    case 'payments':
      return (
        <div className="stack-sm">
          {checks.unpaid.length === 0 ? <p>Nothing is showing as overdue.</p> : (
            <ul className="plain-rows">{checks.unpaid.map((o) => <li key={o.key}><strong>{o.title}</strong> <span className="small muted">· was due {date(o.date)}</span></li>)}</ul>
          )}
          <p className="small muted">If you paid any of these, mark them paid on the Bills or Debt page. Steady never marks anything paid by itself.</p>
          <div className="row"><Link className="btn btn-secondary btn-sm" to="/bills">Open Bills</Link><Link className="btn btn-ghost btn-sm" to="/debt">Open Debt</Link></div>
        </div>
      );
    case 'funds':
      return (
        <div className="stack-sm">
          {checks.safe.status === 'empty' ? <p>Add an everyday account with its balance to see this.</p> : (
            <p className="reset-figure">Safe to spend until {date(checks.safe.until)}: <Amount cents={checks.safe.amount} /></p>
          )}
          <p className="small muted">Money in everyday accounts, less bills, payments and money set aside before then. Expected income is not counted until it arrives.</p>
          {missing}
        </div>
      );
    case 'allocations':
      return (
        <div className="stack-sm">
          {checks.paychecks.length === 0 ? <p>Every recent paycheck has a plan.</p> : (
            <ul className="plain-rows">{checks.paychecks.map((p) => <li key={p.key}><strong>{p.name}</strong> <span className="small muted">· {date(p.receivedDate ?? p.expectedDate)} · {money(p.unallocatedCents)} without a job</span></li>)}</ul>
          )}
          <div><Link className="btn btn-secondary btn-sm" to="/paycheck">Open the Paycheck Planner</Link></div>
        </div>
      );
    case 'next':
      return (
        <fieldset className="stack-sm reset-next">
          <legend>What will you do next?</legend>
          {checks.priorities.slice(0, 4).map((p) => (
            <label key={p.id} className="check-row"><input type="radio" name="reset-next" checked={next === p.title} onChange={() => setNext(p.title)} /> {p.title}</label>
          ))}
          <TextInput label="Or write your own" value={checks.priorities.slice(0, 4).some((p) => p.title === next) ? '' : next} onChange={setNext} />
          <p className="small muted">One thing is enough for today.</p>
        </fieldset>
      );
    default:
      return null;
  }
}
