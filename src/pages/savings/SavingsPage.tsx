import { useState } from 'react';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { TextInput, Toggle } from '../../components/fields';
import type { SavingsStat, SavingsView as SavingsTab } from '../../db/settings';
import type { AnyRecord, Goal, GoalType } from '../../db/types';
import { saveGoal, type GoalInput } from '../../finance/savingsActions';
import { RecordManager } from '../../components/RecordManager';
import type { GoalView } from '../../finance/savingsMath';
import { useFinanceData } from '../../hooks/useFinanceData';
import { ModulePage } from '../ModulePlaceholder';
import { ChallengesView } from './ChallengesView';
import { HistoryView, RulesView, SimulatorView } from './DetailViews';
import { EmergencyView, SinkingView } from './FundViews';
import { GoalsView, type SavingsActions } from './GoalsView';
import { OverviewView } from './OverviewView';
import { SavingsRoutine } from './SavingsRoutine';
import { ExpensePaidDialog, GoalEntryDialog, GoalFormModal, MoveDialog, STAT_LABELS, useSavingsModel, useSavingsPrefs } from './savingsUi';

const TABS: Array<{ id: SavingsTab; label: string }> = [
  { id: 'overview', label: 'Overview' }, { id: 'goals', label: 'Goals' }, { id: 'sinking', label: 'Planned expenses' }, { id: 'emergency', label: 'Emergency fund' },
  { id: 'challenges', label: 'Challenges' }, { id: 'rules', label: 'Rules' }, { id: 'simulator', label: 'What if' }, { id: 'history', label: 'History' },
];

export function SavingsPage() {
  const data = useFinanceData();
  const [prefs, setPrefs] = useSavingsPrefs();
  const [entry, setEntry] = useState<{ goalId: string | null; direction: 'in' | 'out' } | null>(null);
  const [editing, setEditing] = useState<{ goal: Goal | null; preset?: Partial<GoalInput> } | null>(null);
  const [moving, setMoving] = useState<string | null | false>(false);
  const [paid, setPaid] = useState<GoalView | null>(null);
  const [routine, setRoutine] = useState(false);
  const hasGoals = Boolean(data?.goals.some((g) => !g.archived));

  const actions: SavingsActions = {
    onAdd: (goalId) => setEntry({ goalId: goalId ?? null, direction: 'in' }),
    onTakeOut: (goalId) => setEntry({ goalId, direction: 'out' }),
    onMove: (goalId) => setMoving(goalId),
    onEdit: (goal) => setEditing({ goal }),
    onPaid: setPaid,
    onNewGoal: (preset?: { goalType?: GoalType; sinkingFund?: boolean }) => setEditing({ goal: null, preset }),
  };
  const header = (
    <>
      <Button variant="primary" icon="plus" onClick={() => actions.onAdd(null)} disabled={!hasGoals}>Add to savings</Button>
      <Button icon="focus" onClick={() => setRoutine(true)} disabled={!hasGoals}>Savings check-in</Button>
      <Button icon="plus" onClick={() => actions.onNewGoal()}>Add a goal</Button>
    </>
  );

  return (
    <ModulePage moduleId="savings" actions={header}>
      <nav className="view-tabs" aria-label="Savings views">
        {TABS.map((t) => (
          <button key={t.id} type="button" className="view-tab" aria-current={prefs.view === t.id ? 'page' : undefined} onClick={() => setPrefs({ view: t.id })}>{t.label}</button>
        ))}
      </nav>
      {!data ? <p className="muted">Loading…</p> : <SavingsBody data={data} view={prefs.view} actions={actions} routine={routine} onCloseRoutine={() => setRoutine(false)} />}
      {data && (
        <>
          <GoalEntryDialog key={entry ? `${entry.goalId}-${entry.direction}` : 'closed'} open={Boolean(entry)} data={data} goalId={entry?.goalId} direction={entry?.direction ?? 'in'} onClose={() => setEntry(null)} />
          <GoalFormModal key={editing ? editing.goal?.id ?? `new-${editing.preset?.goalType ?? ''}-${editing.preset?.sinkingFund ?? ''}` : 'no-goal'} open={Boolean(editing)} data={data} goal={editing?.goal} preset={editing?.preset} onClose={() => setEditing(null)} />
          <MoveDialog key={moving === false ? 'no-move' : moving ?? 'move'} open={moving !== false} data={data} fromGoalId={moving || null} onClose={() => setMoving(false)} />
          <ExpensePaidDialog key={paid?.goal.id ?? 'no-paid'} view={paid} data={data} onClose={() => setPaid(null)} />
        </>
      )}
      <CollapsibleSection title="All goals as a table" storageId="savings-table" defaultOpen={false} optional>
        <p className="small muted">Sort and search every goal, and restore or delete archived ones.</p>
        <RecordManager table="goals" emptyIcon="sprout" emptyText="Add something you are saving toward, like an emergency fund or a planned purchase."
          onSubmit={async (values, record) => (await saveGoal(goalInputFrom(values), record?.id ?? null)).goal as AnyRecord} />
      </CollapsibleSection>
      <SavingsSettings />
    </ModulePage>
  );
}

function SavingsBody({ data, view, actions, routine, onCloseRoutine }: { data: NonNullable<ReturnType<typeof useFinanceData>>; view: SavingsTab; actions: SavingsActions; routine: boolean; onCloseRoutine: () => void }) {
  const model = useSavingsModel(data);
  return (
    <>
      {view === 'overview' && <OverviewView data={data} model={model} actions={actions} />}
      {view === 'goals' && <GoalsView model={model} actions={actions} />}
      {view === 'sinking' && <SinkingView model={model} actions={actions} />}
      {view === 'emergency' && <EmergencyView data={data} model={model} actions={actions} />}
      {view === 'challenges' && <ChallengesView data={data} model={model} />}
      {view === 'rules' && <RulesView data={data} model={model} />}
      {view === 'simulator' && <SimulatorView data={data} model={model} />}
      {view === 'history' && <HistoryView data={data} model={model} />}
      <SavingsRoutine open={routine} data={data} model={model} actions={actions} onClose={onCloseRoutine} />
    </>
  );
}

function SavingsSettings() {
  const [prefs, setPrefs] = useSavingsPrefs();
  const days = (raw: string) => Math.max(0, Math.min(120, Number.parseInt(raw, 10) || 0));
  const toggleStat = (stat: SavingsStat, show: boolean) => setPrefs({ hiddenStats: show ? prefs.hiddenStats.filter((s) => s !== stat) : [...prefs.hiddenStats, stat] });
  return (
    <CollapsibleSection title="Savings settings and reminders" storageId="savings-settings" defaultOpen={false} optional>
      <div className="stack">
        <p className="small muted">Reminders appear on your Dashboard. All are optional. Steady never moves money for you.</p>
        <Toggle label="Remind me before a planned expense is due" checked={prefs.remindSinking} onChange={(v) => setPrefs({ remindSinking: v })} />
        {prefs.remindSinking && <TextInput label="Days before" value={String(prefs.sinkingDays)} onChange={(v) => setPrefs({ sinkingDays: days(v) })} inputMode="numeric" />}
        <Toggle label="Remind me when a monthly plan has nothing added yet" checked={prefs.remindContributions} onChange={(v) => setPrefs({ remindContributions: v })} help="Only after the 20th of the month." />
        <Toggle label="Remind me to do the savings check-in" checked={prefs.remindRoutine} onChange={(v) => setPrefs({ remindRoutine: v })} />
        <Toggle label="One summary line instead of a reminder per goal" checked={prefs.summary} onChange={(v) => setPrefs({ summary: v })} />
        <Toggle label="Show one goal at a time on the overview" checked={prefs.focusMode} onChange={(v) => setPrefs({ focusMode: v })} />
        <Toggle label="Show a short note when a milestone is reached" checked={prefs.celebrations} onChange={(v) => setPrefs({ celebrations: v })} />
        <fieldset className="stack">
          <legend className="section-subtitle">Figures shown on each goal</legend>
          {(Object.keys(STAT_LABELS) as SavingsStat[]).map((s) => (
            <Toggle key={s} label={STAT_LABELS[s]} checked={!prefs.hiddenStats.includes(s)} onChange={(on) => toggleStat(s, on)} />
          ))}
        </fieldset>
      </div>
    </CollapsibleSection>
  );
}

/** Values from the generic table form, in the shape the savings action expects. */
function goalInputFrom(v: Record<string, unknown>): GoalInput {
  const type = String(v.goalType ?? 'custom');
  return {
    name: String(v.name ?? ''), goalType: (type === 'other' || type === 'sinking_fund' ? 'custom' : type) as GoalType, targetCents: Number(v.targetCents) || 0,
    savedCents: typeof v.savedCents === 'number' ? v.savedCents : undefined, targetDate: (v.targetDate as string) || null, priority: (v.priority as Goal['priority']) ?? 'medium',
    accountId: (v.accountId as string) || null, contributionCents: typeof v.contributionCents === 'number' ? v.contributionCents : typeof v.monthlyContributionCents === 'number' ? v.monthlyContributionCents : null,
    contributionFrequency: (v.contributionFrequency as GoalInput['contributionFrequency']) ?? 'monthly', incomeSourceId: (v.incomeSourceId as string) || null,
    status: (v.status as GoalInput['status']) || undefined, sinkingFund: Boolean(v.sinkingFund) || type === 'sinking_fund', repeatsYearly: Boolean(v.repeatsYearly), billId: (v.billId as string) || null,
    notes: String(v.notes ?? ''),
  };
}
