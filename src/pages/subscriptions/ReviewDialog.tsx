import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice, ProgressBar } from '../../components/display';
import { SegmentedControl } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { IMPORTANCE_OPTIONS } from '../../db/entities';
import type { ReviewAnswer, ReviewDecision, Subscription, SubscriptionImportance } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { saveReview } from '../../finance/subscriptionActions';
import { chargeAmount, monthlyCost, reviewFor, reviewQueue, subSchedule, yearlyCost } from '../../finance/subscriptions';
import { today as todayISO } from '../../lib/dates';
import { scheduleLabel } from '../../lib/recurrence';
import { useToast } from '../../state/ToastContext';
import { SubscriptionIcon, SubscriptionStatusBadge } from './SubscriptionStatusBadge';

/**
 * The monthly review, one subscription at a time. Every question is optional and can be
 * skipped. Steady never suggests canceling based on how often something is used: you decide.
 */

const QUESTIONS: Array<{ key: 'usedRecently' | 'meaningfulValue' | 'overlaps' | 'cheaperPlanFits'; text: string }> = [
  { key: 'usedRecently', text: 'Have you used it recently?' },
  { key: 'meaningfulValue', text: 'Does it still add something you value?' },
  { key: 'overlaps', text: 'Does another subscription do the same thing?' },
  { key: 'cheaperPlanFits', text: 'Would a cheaper plan be enough?' },
];
const ANSWERS: Array<{ value: ReviewAnswer | ''; label: string }> = [{ value: '', label: 'Skip' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure' }];
const DECISIONS: Array<{ value: ReviewDecision | ''; label: string }> = [
  { value: '', label: 'Skip' }, { value: 'keep', label: 'Keep' }, { value: 'downgrade', label: 'Cheaper plan' }, { value: 'pause', label: 'Pause' }, { value: 'cancel', label: 'Cancel' }, { value: 'undecided', label: 'Later' },
];

export function ReviewDialog({ open, data, onClose }: { open: boolean; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} title="Monthly subscription review" description="One at a time. Every question is optional." onClose={onClose} size="md">
      {open && <ReviewBody data={data} onClose={onClose} />}
    </Modal>
  );
}

function ReviewBody({ data, onClose }: { data: FinanceData; onClose: () => void }) {
  const month = todayISO().slice(0, 7);
  // The list is fixed when the review starts, so answering does not reorder it.
  const [queue] = useState<Subscription[]>(() => {
    const all = reviewQueue(data.subscriptions);
    const pending = all.filter((s) => !reviewFor(s.id, month, data.subscriptionReviews));
    return pending.length ? [...pending, ...all.filter((s) => !pending.includes(s))] : all;
  });
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState(queue.length === 0);
  const done = queue.filter((s) => reviewFor(s.id, month, data.subscriptionReviews)).length;

  if (finished) {
    return (
      <div className="stack">
        <Notice tone="success" title={queue.length ? 'Review done for this month' : 'Nothing to review'}>
          {queue.length ? `You looked at ${done} of ${queue.length}. You can come back to it any time this month.` : 'Add a subscription first.'}
        </Notice>
        <div className="form-actions"><Button variant="primary" onClick={onClose}>Close</Button></div>
      </div>
    );
  }
  const sub = data.subscriptions.find((s) => s.id === queue[index].id) ?? queue[index];
  const next = () => (index + 1 >= queue.length ? setFinished(true) : setIndex(index + 1));
  return (
    <div className="stack">
      <ProgressBar value={(index + 1) / queue.length} label={`Subscription ${index + 1} of ${queue.length}`} />
      <p className="small muted">{index + 1} of {queue.length} · {done} reviewed this month</p>
      <ReviewCard key={sub.id} sub={sub} data={data} month={month} onNext={next} onBack={index > 0 ? () => setIndex(index - 1) : undefined} />
    </div>
  );
}

function ReviewCard({ sub, data, month, onNext, onBack }: { sub: Subscription; data: FinanceData; month: string; onNext: () => void; onBack?: () => void }) {
  const { notify } = useToast();
  const existing = reviewFor(sub.id, month, data.subscriptionReviews);
  const [answers, setAnswers] = useState<Record<string, string>>({
    usedRecently: existing?.usedRecently ?? '', meaningfulValue: existing?.meaningfulValue ?? '', overlaps: existing?.overlaps ?? '', cheaperPlanFits: existing?.cheaperPlanFits ?? '',
    decision: existing?.decision ?? '', importance: existing?.importance ?? sub.importance ?? '',
  });
  const [saving, setSaving] = useState(false);
  const headingId = useId();
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const set = (key: string, value: string) => setAnswers((a) => ({ ...a, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      const n = (v: string) => (v || null) as never;
      await saveReview({
        subscriptionId: sub.id, month, usedRecently: n(answers.usedRecently), meaningfulValue: n(answers.meaningfulValue), overlaps: n(answers.overlaps),
        cheaperPlanFits: n(answers.cheaperPlanFits), decision: n(answers.decision), importance: (answers.importance || null) as SubscriptionImportance | null,
      });
      if (answers.decision === 'cancel') notify(`${sub.name} marked as thinking about canceling. Nothing is canceled until you cancel it with the service and confirm it here.`, { tone: 'info' });
      else if (answers.decision === 'pause') notify(`Saved. Once you pause ${sub.name} with the service, mark it as paused from its details.`, { tone: 'info' });
      else if (answers.decision === 'downgrade') notify(`Saved. Once you change ${sub.name}’s plan, enter the new price from its details.`, { tone: 'info' });
      onNext();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="stack review-card" aria-labelledby={headingId} noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="sub-detail-head">
        <SubscriptionIcon sub={sub} />
        <h3 id={headingId} ref={ref} tabIndex={-1} className="bill-focus-name">{sub.name}</h3>
        <SubscriptionStatusBadge status={sub.status} />
      </div>
      <p className="small">
        <Amount cents={chargeAmount(sub)} /> {scheduleLabel(subSchedule(sub)).toLowerCase()} · <Amount cents={monthlyCost(sub)} /> a month · <Amount cents={yearlyCost(sub)} /> a year
      </p>
      {QUESTIONS.map((q) => (
        <SegmentedControl key={q.key} label={q.text} value={answers[q.key] as ReviewAnswer | ''} onChange={(v) => set(q.key, v)} options={ANSWERS} />
      ))}
      <SegmentedControl label="How much do you use it?" value={answers.importance as SubscriptionImportance | ''} onChange={(v) => set('importance', v)} options={[{ value: '', label: 'Skip' }, ...IMPORTANCE_OPTIONS.map((o) => ({ value: o.value as SubscriptionImportance, label: o.label }))]} />
      <SegmentedControl label="What would you like to do?" value={answers.decision as ReviewDecision | ''} onChange={(v) => set('decision', v)} options={DECISIONS} />
      <p className="muted small">Your answers are just notes for you. Nothing changes with the service.</p>
      <div className="wizard-actions">
        {onBack ? <Button variant="ghost" icon="chevronLeft" onClick={onBack}>Back</Button> : <span />}
        <div className="row-actions">
          <Button variant="ghost" onClick={onNext}>Skip</Button>
          <Button variant="primary" type="submit" busy={saving}>Save and next</Button>
        </div>
      </div>
    </form>
  );
}
