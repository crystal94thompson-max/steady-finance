import { DataStatusBadges } from '../../components/DataStatusBadge';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, ProgressBar } from '../../components/display';
import { GOAL_ENTRY_LABELS, GOAL_TYPE_LABELS } from '../../db/entities';
import type { Goal, GoalContribution, GoalType } from '../../db/types';
import { repo } from '../../db/repository';
import { reorderGoals, reverseGoalEntry, setGoalStatus } from '../../finance/savingsActions';
import { entryEffect, entryKind, type GoalView } from '../../finance/savingsMath';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { GoalMark, GoalStatusBadge, PACE_TEXT, pct, useSavingsPrefs, useUndoToast, type SavingsModel } from './savingsUi';

export interface SavingsActions {
  onAdd: (goalId?: string | null) => void;
  onTakeOut: (goalId: string) => void;
  onMove: (goalId: string) => void;
  onEdit: (goal: Goal) => void;
  onPaid: (view: GoalView) => void;
  onNewGoal: (preset?: { goalType?: GoalType; sinkingFund?: boolean }) => void;
}

/** The figures for one goal. Any of them can be hidden in the settings. */
export function GoalFacts({ view: v, setAside }: { view: GoalView; setAside?: { held: number; planned: number } }) {
  const { money, date } = useSettings();
  const [prefs] = useSavingsPrefs();
  const hide = new Set(prefs.hiddenStats);
  const facts: Array<[string, string]> = [];
  if (!hide.has('remaining')) facts.push(['Still to save', money(v.remainingCents)]);
  if (!hide.has('perPaycheck') && v.requiredPerPaycheckCents != null && v.remainingCents > 0) facts.push(['Needed per paycheck', v.paydaysLeft ? `${money(v.requiredPerPaycheckCents)} (${v.paydaysLeft} left)` : `${money(v.requiredPerPaycheckCents)} (no paycheck before the date)`]);
  if (!hide.has('perMonth') && v.requiredMonthlyCents != null && v.remainingCents > 0) facts.push(['Needed per month', money(v.requiredMonthlyCents)]);
  if (!hide.has('estimate') && v.remainingCents > 0) facts.push(['Estimated date', v.estimateDate ? `${date(v.estimateDate)}${v.estimateBasis === 'recent' ? ' (from recent saving)' : ''}` : 'Add a plan to see one']);
  if (!hide.has('pace') && v.goal.targetDate) facts.push(['Toward the date', PACE_TEXT[v.pace]]);
  if (!hide.has('average') && v.contributionCount > 0) facts.push(['Average contribution', money(v.averageCents)]);
  if (!hide.has('totals')) facts.push(['Added / taken out', `${money(v.contributedCents)} / ${money(v.withdrawnCents)}`]);
  if (v.spentTotalCents > 0 && !hide.has('totals')) facts.push(['Spent on its purpose', money(v.spentTotalCents)]);
  // Paycheck Planner reservations are not contributions until you record the transfer.
  if (setAside && (setAside.held || setAside.planned)) facts.push(['Set aside from pay (not moved yet)', `${money(setAside.held)}${setAside.planned ? ` + ${money(setAside.planned)} planned` : ''}`]);
  if (facts.length === 0) return null;
  return (
    <dl className="debt-facts">
      {facts.map(([k, val]) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}
    </dl>
  );
}

export function GoalCard({ view: v, actions, first, last, onMoveUp, onMoveDown, setAside }: { view: GoalView; actions: SavingsActions; first?: boolean; last?: boolean; onMoveUp?: () => void; onMoveDown?: () => void; setAside?: { held: number; planned: number } }) {
  const { money, date } = useSettings();
  const undoToast = useUndoToast();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const g = v.goal;
  const detailsId = `goal-details-${g.id}`;
  const status = async (s: 'active' | 'paused') => undoToast(s === 'paused' ? `${g.name} is paused. Everything is kept.` : `${g.name} is active again.`, await setGoalStatus(g.id, s));
  return (
    <li className="card goal-card">
      <div className="debt-card-head">
        <GoalMark goal={g} />
        <button type="button" className="debt-toggle" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((x) => !x)}>
          <span className="debt-name">{g.name}</span>
          <span className="muted small">{GOAL_TYPE_LABELS[v.type]}{g.targetDate ? ` · ${v.sinking ? 'due' : 'by'} ${date(g.targetDate)}` : ''}{v.account ? ` · in ${v.account.name}` : ''}</span>
        </button>
        <GoalStatusBadge view={v} />
        <span className="debt-balance"><Amount cents={v.savedCents} /></span>
      </div>
      <DataStatusBadges record={g} />
      {v.targetCents > 0 ? (
        <>
          <ProgressBar value={v.share} label={`${g.name}: ${pct(v.share)} of ${money(v.targetCents)}`} />
          <p className="small">{pct(v.share)} of {money(v.targetCents)}{v.spentCents > 0 ? `, including ${money(v.spentCents)} already spent on it` : ''}.</p>
        </>
      ) : <p className="small muted">No target yet. Edit the goal to set one, and progress will show here.</p>}
      <div className="row wrap">
        {v.status !== 'completed' && <Button size="sm" variant="primary" icon="plus" onClick={() => actions.onAdd(g.id)} aria-label={`Add money to ${g.name}`}>Add money</Button>}
        {v.savedCents > 0 && <Button size="sm" onClick={() => actions.onTakeOut(g.id)} aria-label={`Take money out of ${g.name}`}>Take money out</Button>}
        {v.sinking && v.status !== 'completed' && <Button size="sm" icon="check" onClick={() => actions.onPaid(v)} aria-label={`Expense was paid: ${g.name}`}>Expense was paid</Button>}
        {v.status === 'active' && <Button size="sm" variant="ghost" onClick={() => void status('paused')} aria-label={`Pause ${g.name}`}>Pause</Button>}
        {v.status === 'paused' && <Button size="sm" variant="ghost" onClick={() => void status('active')} aria-label={`Resume ${g.name}`}>Resume</Button>}
        {onMoveUp && !first && <Button size="sm" variant="ghost" icon="chevronUp" onClick={onMoveUp} aria-label={`Move ${g.name} up`}>Up</Button>}
        {onMoveDown && !last && <Button size="sm" variant="ghost" icon="chevronDown" onClick={onMoveDown} aria-label={`Move ${g.name} down`}>Down</Button>}
      </div>
      {open && (
        <div id={detailsId} className="stack">
          <GoalFacts view={v} setAside={setAside} />
          {(g.cycles ?? []).length > 0 && (
            <div>
              <h4 className="section-subtitle">Earlier rounds</h4>
              <ul className="entry-list">
                {(g.cycles ?? []).map((c) => (
                  <li key={c.cycle}><span className="entry-main"><span>Round {c.cycle}: due {date(c.dueDate)}</span><span className="muted small">Saved {money(c.fundedCents)} of {money(c.targetCents)}, spent {money(c.spentCents)}</span></span><span /><span /></li>
                ))}
              </ul>
            </div>
          )}
          <EntryList entries={v.entries.slice(0, 12)} title={`History for ${g.name}`} />
          <div className="row wrap">
            <Button size="sm" variant="ghost" icon="transfer" onClick={() => actions.onMove(g.id)} aria-label={`Move money from ${g.name} to another goal`}>Move to another goal</Button>
            <Button size="sm" variant="ghost" icon="edit" onClick={() => actions.onEdit(g)} aria-label={`Edit ${g.name}`}>Edit</Button>
            <Button size="sm" variant="ghost" icon="archive" onClick={async () => { await repo('goals').archive(g.id); notify(`${g.name} is archived. Its history is kept; restore it from “All goals as a table” below.`, { tone: 'info' }); }} aria-label={`Archive ${g.name}`}>Archive</Button>
          </div>
          {g.notes && <p className="small muted">{g.notes}</p>}
        </div>
      )}
    </li>
  );
}

export function EntryList({ entries, title, goalNames }: { entries: GoalContribution[]; title: string; goalNames?: Map<string, string> }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  if (entries.length === 0) return <p className="small muted">Nothing recorded yet.</p>;
  const reverse = async (e: GoalContribution) => {
    try { undoToast('Entry reversed. It stays in the history.', await reverseGoalEntry(e.id)); } catch (err) { notify(err instanceof Error ? err.message : 'That could not be reversed.', { tone: 'danger' }); }
  };
  return (
    <ul className="entry-list" aria-label={title}>
      {entries.map((e) => {
        const effect = entryEffect(e);
        const label = GOAL_ENTRY_LABELS[entryKind(e)];
        const how = e.method === 'transfer' ? 'transfer recorded' : e.method === 'linked' ? 'linked to your accounts' : 'no money moved';
        return (
          <li key={e.id} className={e.archived ? 'is-reversed' : ''}>
            <span className="entry-main">
              <span>{goalNames ? `${goalNames.get(e.goalId) ?? 'Goal'}: ` : ''}{label}{e.archived ? ' (reversed)' : ''}</span>
              <span className="muted small">{date(e.date)} · {how}{e.notes ? ` · ${e.notes}` : ''}</span>
            </span>
            <span className="num">{effect >= 0 ? '+' : '−'}{money(Math.abs(effect))}</span>
            {!e.archived ? <span className="row"><Button size="sm" variant="ghost" onClick={() => void reverse(e)} aria-label={`Reverse ${label.toLowerCase()} of ${money(e.amountCents)} on ${date(e.date)}`}>Reverse</Button></span> : <span />}
          </li>
        );
      })}
    </ul>
  );
}

const GROUPS: Array<{ id: string; title: string; match: (v: GoalView) => boolean }> = [
  { id: 'safety', title: 'Safety net', match: (v) => v.type === 'emergency' || v.type === 'medical' },
  { id: 'planned', title: 'Planned expenses', match: (v) => v.sinking },
  { id: 'future', title: 'Bigger plans', match: (v) => ['home', 'education', 'retirement', 'vehicle', 'purchase'].includes(v.type) },
  { id: 'fun', title: 'Trips, holidays and gifts', match: (v) => ['vacation', 'holiday', 'gifts'].includes(v.type) },
  { id: 'other', title: 'Other goals', match: () => true },
];

/** Goals grouped into categories you can fold away, in your order. */
export function GoalsView({ model, actions }: { model: SavingsModel; actions: SavingsActions }) {
  const [showDone, setShowDone] = useState(false);
  if (model.views.length === 0) {
    return (
      <Card>
        <EmptyState icon="sprout" title="No savings goals yet" action={<Button variant="primary" icon="plus" onClick={() => actions.onNewGoal()}>Add a goal</Button>}>
          Add something you are saving toward. A name and a target are enough to start.
        </EmptyState>
      </Card>
    );
  }
  const order = model.views.map((v) => v.goal.id);
  const move = (id: string, by: number) => {
    const i = order.indexOf(id);
    const next = [...order];
    next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + by)), 0, id);
    void reorderGoals(next);
  };
  const visible = model.views.filter((v) => showDone || v.status !== 'completed');
  const placed = new Set<string>();
  const groups = GROUPS.map((g) => {
    const list = visible.filter((v) => !placed.has(v.goal.id) && g.match(v));
    list.forEach((v) => placed.add(v.goal.id));
    return { ...g, list };
  }).filter((g) => g.list.length > 0);
  const reached = model.views.filter((v) => v.status === 'completed').length;
  return (
    <section className="stack" aria-labelledby="goals-heading">
      <div className="row wrap between">
        <h2 id="goals-heading" className="section-title">Your goals</h2>
        <div className="row wrap">
          {reached > 0 && <Button size="sm" variant="ghost" onClick={() => setShowDone((x) => !x)} aria-pressed={showDone}>{showDone ? 'Hide reached goals' : `Show reached goals (${reached})`}</Button>}
          <Button size="sm" icon="plus" onClick={() => actions.onNewGoal()}>Add a goal</Button>
        </div>
      </div>
      <p className="small muted">Goals are in your order: the first one is funded first when savings go to one goal at a time. Use Up and Down to change it.</p>
      {groups.map((g) => (
        <CollapsibleSection key={g.id} title={g.title} storageId={`savings-group-${g.id}`} headingLevel={3} meta={`${g.list.length} ${g.list.length === 1 ? 'goal' : 'goals'}`}>
          <ul className="debt-list">
            {g.list.map((v) => (
              <GoalCard key={v.goal.id} view={v} actions={actions} setAside={model.setAside.get(v.goal.id)} first={order[0] === v.goal.id} last={order[order.length - 1] === v.goal.id} onMoveUp={() => move(v.goal.id, -1)} onMoveDown={() => move(v.goal.id, 1)} />
            ))}
          </ul>
        </CollapsibleSection>
      ))}
    </section>
  );
}
