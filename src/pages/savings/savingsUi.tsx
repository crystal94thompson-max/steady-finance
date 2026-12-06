import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, SegmentedControl, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { Icon, type IconName } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import { CATEGORY_COLOR_OPTIONS, CONTRIBUTION_FREQUENCY_LABELS, GOAL_ENTRY_LABELS, GOAL_TYPE_LABELS } from '../../db/entities';
import type { SavingsPrefs, SavingsStat } from '../../db/settings';
import type { ContributionFrequency, Goal, GoalEntryKind, GoalStatus, GoalType } from '../../db/types';
import { DuplicateError } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import { currentBalance, hasKnownBalance, isLiability } from '../../finance/ledger';
import { closeSinkingRound, reallocateBetweenGoals, recordGoalEntry, saveGoal, type GoalInput } from '../../finance/savingsActions';
import {
  challengeViews, CONTRIBUTION_KINDS, essentialCosts, goalType, goalViews, savingsFunding, savingsOverview, type GoalView, type PaceStatus,
} from '../../finance/savingsMath';
import { addMonths, daysBetween, today as todayISO, type ISODate } from '../../lib/dates';
import { centsToDecimalString, parseMoney, type Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { useUndoToast } from '../spending/TransactionDialogs';
import { setAsideFor } from '../setAside';

export { useUndoToast };

/** Savings preferences and a setter that sends only what changed. */
export function useSavingsPrefs(): [SavingsPrefs, (changes: Partial<SavingsPrefs>) => void] {
  const { settings, update } = useSettings();
  return [settings.savings, (changes) => void update({ savings: changes })];
}

export const STAT_LABELS: Record<SavingsStat, string> = {
  remaining: 'Still to save', perPaycheck: 'Needed per paycheck', perMonth: 'Needed per month', estimate: 'Estimated date', pace: 'Pace toward the date',
  average: 'Average contribution', totals: 'Added and taken out', chart: 'Growth chart',
};

export const PACE_TEXT: Record<PaceStatus, string> = {
  reached: 'Target reached', on_pace: 'On pace for the date', needs_more: 'A little more each month would reach the date', past_date: 'The target date has passed', no_date: 'No target date',
};

export const STATUS_TEXT: Record<GoalStatus, string> = { active: 'Active', paused: 'Paused', completed: 'Reached' };

export const TYPE_ICONS: Record<GoalType, IconName> = {
  emergency: 'shield', vacation: 'sun', vehicle: 'car', education: 'school', home: 'home', medical: 'info', holiday: 'sparkle', gifts: 'sparkle',
  annual_bills: 'receipt', retirement: 'clock', purchase: 'cart', custom: 'sprout',
};
export const ICON_OPTIONS: Array<{ value: IconName; label: string }> = [
  { value: 'sprout', label: 'Sprout' }, { value: 'piggy', label: 'Piggy bank' }, { value: 'shield', label: 'Shield' }, { value: 'sun', label: 'Sun' }, { value: 'car', label: 'Car' },
  { value: 'school', label: 'School' }, { value: 'home', label: 'Home' }, { value: 'sparkle', label: 'Sparkle' }, { value: 'receipt', label: 'Receipt' }, { value: 'cart', label: 'Cart' },
  { value: 'calendar', label: 'Calendar' }, { value: 'cash', label: 'Cash' },
];

export const TYPE_OPTIONS = Object.entries(GOAL_TYPE_LABELS).map(([value, label]) => ({ value, label }));
const FREQUENCY_OPTIONS = Object.entries(CONTRIBUTION_FREQUENCY_LABELS).map(([value, label]) => ({ value, label }));

export function monthLabel(ym: string | null | undefined): string {
  if (!ym) return '—';
  return new Date(`${ym.slice(0, 7)}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
export const pct = (share: number | null | undefined) => (share == null ? '—' : `${Math.round(share * 100)}%`);

/** The goal's colour dot and icon (decorative: the name is always written next to it). */
export function GoalMark({ goal }: { goal: Goal }) {
  const icon = (goal.icon as IconName | null) ?? TYPE_ICONS[goalType(goal)];
  return (
    <span className="goal-mark" aria-hidden="true">
      <span className={`cat-dot cat-${goal.color ?? 'sage'}`} />
      <Icon name={icon} size={18} />
    </span>
  );
}

export function GoalStatusBadge({ view }: { view: GoalView }) {
  if (view.status === 'active') return view.sinking ? <StatusBadge tone="info" icon="calendar">Planned expense</StatusBadge> : null;
  return <StatusBadge tone={view.status === 'completed' ? 'success' : 'neutral'} icon={view.status === 'completed' ? 'check' : 'clock'}>{STATUS_TEXT[view.status]}</StatusBadge>;
}

/** Everything the savings views share. */
export interface SavingsModel {
  today: ISODate;
  views: GoalView[];
  overview: ReturnType<typeof savingsOverview>;
  funding: ReturnType<typeof savingsFunding>;
  challenges: ReturnType<typeof challengeViews>;
  essentials: ReturnType<typeof essentialCosts>;
  /** From paychecks: held for each goal (not moved yet) and planned from paychecks to come. */
  setAside: Map<string, { held: number; planned: number }>;
}

export function useSavingsModel(data: FinanceData): SavingsModel {
  const today = todayISO();
  return useMemo(() => {
    const views = goalViews(data, today);
    const emergency = views.find((v) => v.type === 'emergency');
    return {
      today, views, overview: savingsOverview(views), funding: savingsFunding(data), challenges: challengeViews(data, today),
      essentials: essentialCosts(data, emergency?.goal.essentials ?? null, today), setAside: setAsideFor(data, 'goal'),
    };
  }, [data, today]);
}

const money0 = (raw: string): Cents | null => (raw.trim() ? parseMoney(raw) : null);

/** Accounts money can come from or go to (not cards or loans). */
export function cashAccounts(data: FinanceData) {
  const txs = data.transactions.filter((t) => !t.archived);
  return data.accounts.filter((a) => !a.archived && !isLiability(a)).map((a) => ({ account: a, balance: hasKnownBalance(a) ? currentBalance(a, txs) : null }));
}

// ---------------------------------------------------------------- add and edit a goal

export function GoalFormModal({ open, data, goal, preset, onClose }: { open: boolean; data: FinanceData; goal?: Goal | null; preset?: Partial<GoalInput>; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} size="lg" title={goal ? `Edit ${goal.name}` : preset?.sinkingFund ? 'Add a planned expense' : 'Add a savings goal'}
      description={goal ? 'Changes update every estimate straight away. Past entries are kept.' : 'A name and a target are enough to start. Everything else is optional.'}>
      {open && <GoalForm data={data} goal={goal ?? null} preset={preset ?? {}} onDone={onClose} />}
    </Modal>
  );
}

function GoalForm({ data, goal, preset, onDone }: { data: FinanceData; goal: Goal | null; preset: Partial<GoalInput>; onDone: () => void }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const init = { ...preset, ...(goal ?? {}) } as Partial<Goal & GoalInput>;
  const [name, setName] = useState(init.name ?? '');
  const [type, setType] = useState<GoalType>(goal ? goalType(goal) : (preset.goalType ?? 'custom'));
  const [target, setTarget] = useState(init.targetCents ? centsToDecimalString(init.targetCents) : '');
  const [saved, setSaved] = useState(init.savedCents != null ? centsToDecimalString(init.savedCents) : '');
  const [date, setDate] = useState(init.targetDate ?? '');
  const [priority, setPriority] = useState<Goal['priority']>(init.priority ?? 'medium');
  const [accountId, setAccountId] = useState(init.accountId ?? '');
  const [contribution, setContribution] = useState(init.contributionCents ? centsToDecimalString(init.contributionCents) : '');
  const [frequency, setFrequency] = useState<ContributionFrequency>(init.contributionFrequency ?? 'monthly');
  const [incomeSourceId, setIncomeSourceId] = useState(init.incomeSourceId ?? '');
  const [color, setColor] = useState(init.color ?? '');
  const [icon, setIcon] = useState(init.icon ?? '');
  const [notes, setNotes] = useState(init.notes ?? '');
  const [status, setStatus] = useState<GoalStatus>(init.status ?? 'active');
  const [sinking, setSinking] = useState(Boolean(init.sinkingFund));
  const [yearly, setYearly] = useState(Boolean(init.repeatsYearly));
  const [billId, setBillId] = useState(init.billId ?? '');
  const [basis, setBasis] = useState<'fixed' | 'months'>(init.emergencyBasis === 'months' ? 'months' : 'fixed');
  const [monthsChoice, setMonthsChoice] = useState(String(init.emergencyMonths && [1, 3, 6].includes(init.emergencyMonths) ? init.emergencyMonths : init.emergencyMonths ? 'custom' : 3));
  const [customMonths, setCustomMonths] = useState(init.emergencyMonths && ![1, 3, 6].includes(init.emergencyMonths) ? String(init.emergencyMonths) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const accounts = cashAccounts(data);
  const months = monthsChoice === 'custom' ? Number.parseInt(customMonths, 10) || 0 : Number(monthsChoice);
  const emergencyMonthly = essentialCosts(data, goal?.essentials ?? null, todayISO()).totalCents;

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      const byMonths = type === 'emergency' && basis === 'months';
      const res = await saveGoal({
        name, goalType: type, targetCents: byMonths ? Math.round(emergencyMonthly * months) : money0(target) ?? 0, savedCents: money0(saved) ?? 0, targetDate: date || null, priority,
        accountId: accountId || null, contributionCents: money0(contribution), contributionFrequency: frequency, incomeSourceId: incomeSourceId || null, color: color || null, icon: icon || null,
        notes, status, sinkingFund: sinking, repeatsYearly: yearly, billId: billId || null, emergencyBasis: type === 'emergency' ? basis : null, emergencyMonths: byMonths ? months : null,
        essentials: goal?.essentials ?? null,
      }, goal?.id ?? null);
      undoToast(goal ? `${res.goal.name} updated.` : `${res.goal.name} added.`, res);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
      <div className="form-grid">
        <TextInput label="Goal name" required value={name} onChange={setName} />
        <Select label="Type" required value={type} onChange={(v) => setType(v as GoalType)} options={TYPE_OPTIONS} />
        {type === 'emergency' && (
          <SegmentedControl label="Target based on" value={basis} onChange={setBasis} options={[{ value: 'fixed', label: 'A fixed amount' }, { value: 'months', label: 'Months of essential costs' }]} />
        )}
        {type === 'emergency' && basis === 'months' ? (
          <>
            <Select label="How many months" required value={monthsChoice} onChange={setMonthsChoice} options={[{ value: '1', label: '1 month' }, { value: '3', label: '3 months' }, { value: '6', label: '6 months' }, { value: 'custom', label: 'Another number' }]} />
            {monthsChoice === 'custom' && <TextInput label="Number of months" required value={customMonths} onChange={setCustomMonths} inputMode="numeric" />}
            <p className="small muted span-all">Essential costs are about {money(emergencyMonthly)} a month (choose which ones count on the Emergency fund tab), so the target is {money(Math.round(emergencyMonthly * months))}.</p>
          </>
        ) : (
          <MoneyInput label={sinking ? 'Expected cost' : 'Target amount'} required value={target} onChange={setTarget} />
        )}
        <MoneyInput label={goal ? 'Saved now' : 'Already saved (starting balance)'} value={saved} onChange={setSaved} help={goal ? 'Changing this corrects the starting balance; it is not a contribution.' : 'Not counted as a contribution.'} />
        <DateInput label={sinking ? 'Date it is due' : 'Target date'} required={sinking} value={date} onChange={setDate} />
        <Select label="Priority" value={priority} onChange={(v) => setPriority(v as Goal['priority'])} options={[{ value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
        <Select label="Saved in account" value={accountId} onChange={setAccountId} placeholder="Not tied to an account" options={accounts.map((a) => ({ value: a.account.id, label: a.account.name }))} help="Several goals can share one account." />
        <MoneyInput label="Plan to add" value={contribution} onChange={setContribution} />
        <Select label="How often" value={frequency} onChange={(v) => setFrequency(v as ContributionFrequency)} options={FREQUENCY_OPTIONS} />
        <Select label="Funded from paycheck" value={incomeSourceId} onChange={setIncomeSourceId} placeholder="Any paycheck" options={data.incomeSources.filter((s) => !s.archived).map((s) => ({ value: s.id, label: s.name }))} />
        <Select label="Colour" value={color} onChange={setColor} placeholder="Default" options={CATEGORY_COLOR_OPTIONS} />
        <Select label="Icon" value={icon} onChange={setIcon} placeholder="Default for the type" options={ICON_OPTIONS} />
        {goal && <Select label="Status" value={status} onChange={(v) => setStatus(v as GoalStatus)} options={[{ value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }, { value: 'completed', label: 'Reached' }]} />}
      </div>
      <Toggle label="This is a planned expense (sinking fund)" checked={sinking} onChange={setSinking} help="Saving for a known cost on a known date, like car insurance or holiday gifts." />
      {sinking && (
        <div className="form-grid">
          <Toggle label="It comes back every year" checked={yearly} onChange={setYearly} help="After it is paid, the fund starts again for next year. Earlier years stay in the history." />
          <Select label="Bill it pays" value={billId} onChange={setBillId} placeholder="None" options={data.bills.filter((b) => !b.archived).map((b) => ({ value: b.id, label: b.name }))} />
        </div>
      )}
      <TextArea label="Notes" value={notes} onChange={setNotes} />
      <div className="row wrap">
        <Button type="submit" variant="primary" disabled={busy}>{goal ? 'Save changes' : 'Add goal'}</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- contributions and withdrawals

const IN_OPTIONS: GoalEntryKind[] = ['regular', 'additional', 'automatic', 'bonus'];
const OUT_OPTIONS: GoalEntryKind[] = ['withdrawal', 'expense'];

/**
 * Record money going into or out of a goal: a transfer you made, an entry already in your accounts,
 * or money already in the goal's account given to it (no money moves). It never moves money for you.
 */
export function GoalEntryDialog({ open, data, goalId, direction, amountCents, onClose }: { open: boolean; data: FinanceData; goalId?: string | null; direction: 'in' | 'out'; amountCents?: Cents | null; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={direction === 'in' ? 'Add to savings' : 'Take money out'}
      description={direction === 'in' ? 'Record money you saved. Steady never moves money for you.' : 'Record money taken out of a goal. Reached milestones stay reached.'}>
      {open && <EntryForm data={data} goalId={goalId ?? ''} direction={direction} amountCents={amountCents ?? null} onDone={onClose} />}
    </Modal>
  );
}

function EntryForm({ data, goalId: initialGoal, direction, amountCents, onDone }: { data: FinanceData; goalId: string; direction: 'in' | 'out'; amountCents: Cents | null; onDone: () => void }) {
  const { money, date: fmtDate } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const today = todayISO();
  const goals = data.goals.filter((g) => !g.archived);
  const [goalId, setGoalId] = useState(initialGoal || goals[0]?.id || '');
  const goal = goals.find((g) => g.id === goalId);
  const plan = goal?.contributionCents ?? null;
  const [kind, setKind] = useState<GoalEntryKind>(direction === 'in' ? 'regular' : 'withdrawal');
  const [amount, setAmount] = useState(amountCents ? centsToDecimalString(amountCents) : direction === 'in' && plan ? centsToDecimalString(plan) : '');
  const [typed, setTyped] = useState(Boolean(amountCents));
  const [when, setWhen] = useState(today);
  const [how, setHow] = useState<'assigned' | 'transfer' | 'linked'>('assigned');
  const [accountId, setAccountId] = useState('');
  const [linkId, setLinkId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cents = money0(amount);
  const accounts = cashAccounts(data).filter((a) => a.account.id !== goal?.accountId);
  const goalAccount = data.accounts.find((a) => a.id === goal?.accountId);
  const linked = new Set([...data.goalContributions, ...data.billPayments, ...data.debtPayments].filter((p) => !p.archived && p.transactionId).map((p) => p.transactionId));
  // Entries already in your accounts that could be this one: same amount, within a week, not linked to anything.
  const candidates = cents ? data.transactions.filter((t) => !t.archived && !linked.has(t.id) && t.amountCents === cents && Math.abs(daysBetween(t.date, when)) <= 7
    && (t.kind === 'transfer' || (direction === 'out' && t.kind === 'expense'))) : [];

  const save = async (allowDuplicate = false) => {
    setError(null);
    setBusy(true);
    try {
      if (!goal) throw new Error('Choose the goal.');
      if (!cents || cents <= 0) throw new Error('Enter the amount, like 50.00.');
      if (how === 'linked' && !linkId) throw new Error('Choose the entry from your accounts, or record it another way.');
      const res = await recordGoalEntry({ goalId: goal.id, kind, date: when, amountCents: cents, method: how === 'linked' ? undefined : how, accountId: how === 'transfer' ? accountId || null : null, linkTransactionId: how === 'linked' ? linkId : null, note, allowDuplicate });
      undoToast(`${GOAL_ENTRY_LABELS[kind]}: ${money(cents)} ${CONTRIBUTION_KINDS.has(kind) ? 'to' : 'from'} ${goal.name}.`, res);
      if (res.milestones.length) notify(`Milestone reached: ${res.milestones.map((m) => m.label).join(', ')}.`, { tone: 'success' });
      onDone();
    } catch (e) {
      if (e instanceof DuplicateError && e.canOverride) setDuplicate(e.message);
      else setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  if (!goals.length) return <p className="muted">Add a goal first.</p>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
      {duplicate && (
        <Notice tone="warning" title="This may already be recorded" actions={<><Button size="sm" onClick={() => { setDuplicate(null); void save(true); }}>Record it anyway</Button><Button size="sm" variant="ghost" onClick={() => setDuplicate(null)}>Keep editing</Button></>}>
          {duplicate}
        </Notice>
      )}
      <div className="form-grid">
        <Select label="Goal" required value={goalId} onChange={(v) => { setGoalId(v); const p = goals.find((g) => g.id === v)?.contributionCents; if (!typed && direction === 'in') setAmount(p ? centsToDecimalString(p) : ''); }} options={goals.map((g) => ({ value: g.id, label: g.name }))} />
        <Select label="What happened" required value={kind} onChange={(v) => setKind(v as GoalEntryKind)} options={(direction === 'in' ? IN_OPTIONS : OUT_OPTIONS).map((k) => ({ value: k, label: GOAL_ENTRY_LABELS[k] }))} />
        <MoneyInput label="Amount" required value={amount} onChange={(v) => { setAmount(v); setTyped(true); }} help={goal ? `${goal.name} has ${money(goal.savedCents)} now.` : undefined} />
        <DateInput label="Date" required value={when} onChange={setWhen} />
      </div>
      {kind === 'expense' && <p className="small muted">Money spent on what the goal was for still counts as progress.</p>}
      <SegmentedControl label="How" value={how} onChange={setHow} options={[
        { value: 'assigned', label: direction === 'in' ? 'Already in the account' : 'Just record it' },
        { value: 'transfer', label: 'I moved it' },
        { value: 'linked', label: 'It is in my accounts' },
      ]} />
      {how === 'assigned' && <p className="small muted">{direction === 'in' ? `No money moves: money already in ${goalAccount?.name ?? 'your savings'} is given to this goal. It is not counted twice.` : 'Only the goal changes; no account entry is added.'}</p>}
      {how === 'transfer' && (
        <Select label={direction === 'in' ? 'Moved from' : 'Moved to'} required value={accountId} onChange={setAccountId} placeholder="Choose an account" options={accounts.map((a) => ({ value: a.account.id, label: a.account.name }))}
          help={goalAccount ? `A transfer ${direction === 'in' ? 'into' : 'out of'} ${goalAccount.name} is added to your accounts.` : 'The goal has no account, so the money is recorded as leaving or arriving in the account you choose.'} />
      )}
      {how === 'linked' && (candidates.length === 0
        ? <p className="small muted">No unlinked entry of {cents ? money(cents) : 'this amount'} within a week of the date was found in your accounts.</p>
        : <Select label="Entry in your accounts" required value={linkId} onChange={setLinkId} placeholder="Choose the entry" options={candidates.map((t) => ({ value: t.id, label: `${fmtDate(t.date)} · ${t.description} · ${money(t.amountCents)}` }))} />)}
      <TextInput label="Note" value={note} onChange={setNote} />
      <div className="row wrap">
        <Button type="submit" variant="primary" disabled={busy}>Record it</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- move between goals

export function MoveDialog({ open, data, fromGoalId, onClose }: { open: boolean; data: FinanceData; fromGoalId?: string | null; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Move money between goals" description="Gives saved money to a different goal. Both goals keep a record of the move.">
      {open && <MoveForm data={data} fromGoalId={fromGoalId ?? ''} onDone={onClose} />}
    </Modal>
  );
}

function MoveForm({ data, fromGoalId, onDone }: { data: FinanceData; fromGoalId: string; onDone: () => void }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const goals = data.goals.filter((g) => !g.archived);
  const [from, setFrom] = useState(fromGoalId || goals.find((g) => g.savedCents > 0)?.id || '');
  const [to, setTo] = useState(goals.find((g) => g.id !== (fromGoalId || from))?.id ?? '');
  const [amount, setAmount] = useState('');
  const [when, setWhen] = useState(todayISO());
  const [transfer, setTransfer] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const a = goals.find((g) => g.id === from);
  const b = goals.find((g) => g.id === to);
  const different = Boolean(a?.accountId && b?.accountId && a.accountId !== b.accountId);
  const save = async () => {
    setError(null);
    try {
      const cents = money0(amount);
      if (!cents) throw new Error('Enter the amount, like 50.00.');
      const res = await reallocateBetweenGoals({ fromGoalId: from, toGoalId: to, amountCents: cents, date: when, recordTransfer: different && transfer });
      undoToast(`Moved ${money(cents)} from ${a?.name} to ${b?.name}.`, res);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {error && <Notice tone="danger" title="Not moved">{error}</Notice>}
      <div className="form-grid">
        <Select label="From" required value={from} onChange={setFrom} options={goals.map((g) => ({ value: g.id, label: `${g.name} (${money(g.savedCents)})` }))} />
        <Select label="To" required value={to} onChange={setTo} options={goals.filter((g) => g.id !== from).map((g) => ({ value: g.id, label: g.name }))} />
        <MoneyInput label="Amount" required value={amount} onChange={setAmount} />
        <DateInput label="Date" required value={when} onChange={setWhen} />
      </div>
      {different && <Toggle label="The goals are in different accounts: record a transfer between them" checked={transfer} onChange={setTransfer} help="Only if you moved the money." />}
      <div className="row wrap">
        <Button type="submit" variant="primary">Move it</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- planned expense paid

export function ExpensePaidDialog({ view, data, onClose }: { view: GoalView | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={Boolean(view)} onClose={onClose} title={view ? `${view.goal.name} was paid` : 'Expense paid'} description="Records what was spent from the fund. Nothing is paid for you.">
      {view && <PaidForm view={view} data={data} onDone={onClose} />}
    </Modal>
  );
}

function PaidForm({ view, data, onDone }: { view: GoalView; data: FinanceData; onDone: () => void }) {
  const { money, date: fmtDate } = useSettings();
  const undoToast = useUndoToast();
  const g = view.goal;
  const [spent, setSpent] = useState(centsToDecimalString(Math.min(view.savedCents, view.targetCents)));
  const [when, setWhen] = useState(todayISO());
  const [next, setNext] = useState(addMonths(g.targetDate ?? todayISO(), 12));
  const [nextTarget, setNextTarget] = useState(centsToDecimalString(g.targetCents));
  const [linkId, setLinkId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cents = money0(spent) ?? 0;
  const linked = new Set([...data.goalContributions, ...data.billPayments, ...data.debtPayments].filter((p) => !p.archived && p.transactionId).map((p) => p.transactionId));
  const candidates = cents ? data.transactions.filter((t) => !t.archived && !linked.has(t.id) && t.amountCents === cents && (t.kind === 'expense' || t.kind === 'transfer') && Math.abs(daysBetween(t.date, when)) <= 14) : [];
  const save = async () => {
    setError(null);
    try {
      const res = await closeSinkingRound({ goalId: g.id, date: when, spentCents: cents, linkTransactionId: linkId || null, nextDueDate: g.repeatsYearly ? next : null, nextTargetCents: g.repeatsYearly ? money0(nextTarget) : null });
      undoToast(g.repeatsYearly ? `${g.name} starts again for ${fmtDate(next)}.` : `${g.name} is marked reached.`, res);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
      <div className="form-grid">
        <MoneyInput label="Spent from the fund" value={spent} onChange={setSpent} help={`${money(view.savedCents)} is in it.`} />
        <DateInput label="Paid on" required value={when} onChange={setWhen} />
        {candidates.length > 0 && <Select label="The payment in your accounts" value={linkId} onChange={setLinkId} placeholder="Do not link" options={candidates.map((t) => ({ value: t.id, label: `${fmtDate(t.date)} · ${t.description}` }))} />}
        {g.repeatsYearly && <DateInput label="Next due date" required value={next} onChange={setNext} />}
        {g.repeatsYearly && <MoneyInput label="Expected cost next time" value={nextTarget} onChange={setNextTarget} />}
      </div>
      <p className="small muted">{g.repeatsYearly ? 'Anything left over stays in the fund for next time. This round is kept in the history.' : 'The goal is marked reached; it stays in your history.'}</p>
      <div className="row wrap">
        <Button type="submit" variant="primary">Save</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

export { OUT_OPTIONS, IN_OPTIONS };
