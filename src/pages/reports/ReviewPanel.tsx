import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, Notice, ProgressBar } from '../../components/display';
import { Select, TextArea, TextInput } from '../../components/fields';
import type { MonthlyReview, ReviewStepId } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { monthLabel } from '../../finance/period';
import { generateInsights, withStates } from '../../finance/reports/insights';
import { completeReview, saveReview, type ReviewPatch } from '../../finance/reports/reportActions';
import { REVIEW_STEPS, reviewChecks, reviewProgress, suggestedReviewMonth } from '../../finance/reports/review';
import { lastMonths } from '../../finance/reports/periods';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

function Summary({ review }: { review: MonthlyReview }) {
  const s = review.summary;
  if (!s) return null;
  return (
    <dl className="rp-figures">
      <div className="rp-figure"><dt>Income received</dt><dd><Amount cents={s.incomeCents} /></dd></div>
      <div className="rp-figure"><dt>Spending</dt><dd><Amount cents={s.spendingCents} /></dd></div>
      <div className="rp-figure"><dt>Net added to savings</dt><dd><Amount cents={s.savedCents} /></dd></div>
      <div className="rp-figure"><dt>Debt principal repaid</dt><dd><Amount cents={s.debtRepaidCents} /></dd></div>
      {s.netWorthCents != null && <div className="rp-figure"><dt>Net worth at month end</dt><dd><Amount cents={s.netWorthCents} /></dd></div>}
    </dl>
  );
}

function CompletedReview({ review }: { review: MonthlyReview }) {
  const { settings, date } = useSettings();
  return (
    <div className="stack-sm">
      <p className="small muted">Completed {date(review.completedAt!.slice(0, 10))}. Kept as it was; figures do not change if records are edited later.</p>
      <Summary review={review} />
      {review.accomplishments.length > 0 && <><h3 className="rp-subheading">Accomplishments</h3><ul className="small">{review.accomplishments.map((a) => <li key={a}>{a}</li>)}</ul></>}
      {review.improvement && <p className="small"><strong>Focus for the next month:</strong> {review.improvement}</p>}
      {review.reflection && <p className="small"><strong>Notes:</strong> {review.reflection}</p>}
      {Object.entries(review.stepNotes).filter(([, v]) => v).length > 0 && (
        <details className="rp-evidence"><summary>Step notes</summary><ul className="small">{REVIEW_STEPS.filter((s) => review.stepNotes[s.id]).map((s) => <li key={s.id}><strong>{s.title}:</strong> {review.stepNotes[s.id]}</li>)}</ul></details>
      )}
      <span className="visually-hidden">{monthLabel(review.month, settings.locale)}</span>
    </div>
  );
}

/** The monthly review: nine short steps, saved as you go so you can stop and come back. */
export function ReviewPanel({ data }: { data: FinanceData }) {
  const { settings, moneyText } = useSettings();
  const { notify } = useToast();
  const today = todayISO();
  const [month, setMonth] = useState(() => suggestedReviewMonth(data.monthlyReviews, today));
  const review = data.monthlyReviews.find((r) => !r.archived && r.month === month) ?? null;
  const [step, setStep] = useState(review?.step ?? 0);
  const [note, setNote] = useState('');
  const [newWin, setNewWin] = useState('');
  const [improvement, setImprovement] = useState(review?.improvement ?? '');
  const [reflection, setReflection] = useState(review?.reflection ?? '');
  const [busy, setBusy] = useState(false);
  const current = REVIEW_STEPS[step];

  // Follow the stored review when the month changes.
  useEffect(() => {
    const r = data.monthlyReviews.find((x) => !x.archived && x.month === month) ?? null;
    setStep(r?.step ?? 0);
    setImprovement(r?.improvement ?? '');
    setReflection(r?.reflection ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);
  useEffect(() => { setNote(review?.stepNotes[current.id] ?? ''); }, [current.id, review?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx = { weekStartsOn: settings.weekStartsOn, incomeSources: data.incomeSources, warnAtBps: settings.spending.warnAtBps };
  const checks = useMemo(() => reviewChecks(data, month, today, ctx, moneyText), [data, month, today, moneyText]); // eslint-disable-line react-hooks/exhaustive-deps
  const insights = useMemo(() => withStates(generateInsights(data, today, { ...ctx, money: moneyText }), data.insightStates), [data, today, moneyText]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = new Set(review?.done ?? []);
  const progress = reviewProgress(review);
  const months = lastMonths(today, 12).reverse();

  const save = async (patch: ReviewPatch, message?: string) => {
    setBusy(true);
    try {
      await saveReview(month, { stepNotes: { ...(review?.stepNotes ?? {}), [current.id]: note }, improvement, reflection, ...patch });
      if (message) notify(message);
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not save.', { tone: 'danger' });
      return false;
    } finally { setBusy(false); }
  };
  const go = async (to: number, markDone = false) => {
    const next = Math.max(0, Math.min(REVIEW_STEPS.length - 1, to));
    const doneList: ReviewStepId[] = markDone ? [...done, current.id] : [...done];
    if (await save({ step: next, done: doneList })) setStep(next);
  };
  const finish = async () => {
    if (!(await save({ done: REVIEW_STEPS.map((s) => s.id) }))) return;
    try {
      await completeReview(month, { today, weekStartsOn: settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps });
      notify(`Review for ${monthLabel(month, settings.locale)} completed and kept.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not save.', { tone: 'danger' });
    }
  };
  const addWin = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    if (await save({ accomplishments: [...(review?.accomplishments ?? []), t] })) setNewWin('');
  };
  const removeWin = (text: string) => void save({ accomplishments: (review?.accomplishments ?? []).filter((a) => a !== text) });

  const history = data.monthlyReviews.filter((r) => !r.archived && r.completedAt).sort((a, b) => b.month.localeCompare(a.month));
  const winIdeas = insights.filter((i) => i.tone === 'win').map((i) => i.title).filter((t) => !(review?.accomplishments ?? []).includes(t));
  const focusIdeas = insights.filter((i) => i.tone === 'attention').slice(0, 3).map((i) => i.title);

  return (
    <div className="stack">
      <div className="row rp-review-head no-print">
        <Select label="Month to review" showOptional={false} value={month} onChange={setMonth} options={months.map((m) => ({ value: m, label: `${monthLabel(m, settings.locale)}${data.monthlyReviews.some((r) => !r.archived && r.month === m && r.completedAt) ? ' (completed)' : data.monthlyReviews.some((r) => !r.archived && r.month === m) ? ' (in progress)' : ''}` }))} />
      </div>
      {review?.completedAt ? (
        <Card title={`Review for ${monthLabel(month, settings.locale)}`} headingLevel={2}><CompletedReview review={review} /></Card>
      ) : (
        <Card title={`Review for ${monthLabel(month, settings.locale)}`} headingLevel={2} description={review ? 'Saved as you go. You can stop any time and continue later.' : 'Nine short steps. Progress is saved as you go.'}>
          <ProgressBar value={progress.done / progress.total} label={`${progress.done} of ${progress.total} steps done`} />
          <p className="small">{progress.done} of {progress.total} steps done.</p>
          <div className="rp-review">
            <ol className="rp-steps" aria-label="Review steps">
              {REVIEW_STEPS.map((s, i) => (
                <li key={s.id}>
                  <button type="button" className="rp-step" aria-current={i === step ? 'step' : undefined} onClick={() => void go(i)}>
                    <span className={`rp-step-mark ${done.has(s.id) ? 'is-done' : ''}`} aria-hidden="true">{done.has(s.id) ? '✓' : i + 1}</span>
                    <span>{s.title}{done.has(s.id) && <span className="visually-hidden"> (done)</span>}</span>
                  </button>
                </li>
              ))}
            </ol>
            <section className="rp-step-body" aria-labelledby="rp-step-title">
              <p className="small muted">Step {step + 1} of {REVIEW_STEPS.length}</p>
              <h3 id="rp-step-title" className="rp-step-title">{current.title}</h3>
              <p>{current.help}</p>
              {checks[current.id].length > 0 && (
                <ul className="rp-checks">
                  {checks[current.id].map((c) => <li key={c.text} className={`rp-check is-${c.tone}`}><span aria-hidden="true">{c.tone === 'ok' ? '✓' : '•'}</span> {c.href ? <Link to={c.href}>{c.text}</Link> : c.text}</li>)}
                </ul>
              )}
              {current.href && <p><Link to={current.href}>{current.linkLabel}</Link></p>}

              {current.id === 'wins' && (
                <div className="stack-sm">
                  {(review?.accomplishments ?? []).length > 0 && (
                    <ul className="rp-wins">{review!.accomplishments.map((a) => <li key={a}><span>{a}</span><Button size="sm" variant="ghost" onClick={() => removeWin(a)} aria-label={`Remove ${a}`}>Remove</Button></li>)}</ul>
                  )}
                  <div className="row rp-add-row">
                    <TextInput label="Something that went well" value={newWin} onChange={setNewWin} placeholder="For example: paid every bill on time" />
                    <Button onClick={() => void addWin(newWin)} disabled={!newWin.trim() || busy}>Add</Button>
                  </div>
                  {winIdeas.length > 0 && <p className="small">From your records: {winIdeas.map((w) => <Button key={w} size="sm" variant="ghost" onClick={() => void addWin(w)}>Add “{w}”</Button>)}</p>}
                </div>
              )}
              {current.id === 'improve' && (
                <div className="stack-sm">
                  <TextInput label="One area to focus on next month" value={improvement} onChange={setImprovement} help="Just one. Small is fine." />
                  {focusIdeas.length > 0 && <p className="small">Ideas from your records: {focusIdeas.map((f) => <Button key={f} size="sm" variant="ghost" onClick={() => setImprovement(f)}>Use “{f}”</Button>)}</p>}
                </div>
              )}
              {current.id === 'budget' && <p className="small"><Link to="/reports#budgets">See how each budget went</Link> and change next month’s amounts if you want to. Nothing changes unless you choose it.</p>}

              <TextArea label="Notes for this step" value={note} onChange={setNote} rows={2} />
              {step === REVIEW_STEPS.length - 1 && <TextArea label="Reflections on the month" value={reflection} onChange={setReflection} rows={3} help="Anything you want to remember. Only you see this." />}

              <div className="row rp-step-nav">
                <Button onClick={() => void go(step - 1)} disabled={step === 0 || busy} icon="chevronLeft">Back</Button>
                {step < REVIEW_STEPS.length - 1
                  ? <Button variant="primary" onClick={() => void go(step + 1, true)} disabled={busy}>Done, next step</Button>
                  : <Button variant="primary" onClick={() => void finish()} disabled={busy}>Complete the review</Button>}
                <Button variant="ghost" onClick={() => void save({ step }, 'Progress saved. You can continue any time.')} disabled={busy}>Save and stop for now</Button>
              </div>
            </section>
          </div>
        </Card>
      )}
      <CollapsibleSection title="Past reviews" storageId="reports-review-history" defaultOpen={false} headingLevel={2} meta={`${history.length}`}>
        {history.length === 0 ? <p className="muted small">Completed reviews are kept here.</p> : (
          <div className="stack">
            {history.map((r) => (
              <Card key={r.id} title={monthLabel(r.month, settings.locale)} headingLevel={3}><CompletedReview review={r} /></Card>
            ))}
          </div>
        )}
      </CollapsibleSection>
      {!review && month < today.slice(0, 7) && <Notice tone="info">Nothing is saved for {monthLabel(month, settings.locale)} until you move to a step or press “Save and stop for now”.</Notice>}
    </div>
  );
}
