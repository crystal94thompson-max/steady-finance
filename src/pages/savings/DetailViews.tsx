import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState, Notice, ProgressBar } from '../../components/display';
import { DateInput, MoneyInput, SegmentedControl, Select, TextInput } from '../../components/fields';
import { CONTRIBUTION_FREQUENCY_LABELS, GOAL_ENTRY_LABELS } from '../../db/entities';
import type { ContributionFrequency, GoalMilestone } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { paycheckViews } from '../../finance/income';
import { addSuggestedGoalMilestones, markGoalMilestoneSeen, removeSavingsRule, saveGoalMilestone, saveSavingsRule } from '../../finance/savingsActions';
import { entryKind, goalMilestoneStates, paychecksPerYear, ruleAmounts, simulateSavings, type SavingsSimInput } from '../../finance/savingsMath';
import { addDays, addMonths } from '../../lib/dates';
import { centsToDecimalString, parseMoney, parsePercentToBps, sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { EntryList } from './GoalsView';
import { monthLabel, pct, useSavingsPrefs, useUndoToast, type SavingsModel } from './savingsUi';

// ---------------------------------------------------------------- rules and priorities

/** How savings come out of each paycheck in the Paycheck Planner. Nothing is moved automatically. */
export function RulesView({ data, model }: { data: FinanceData; model: SavingsModel }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const [prefs, setPrefs] = useSavingsPrefs();
  const goals = model.views.filter((v) => v.status === 'active');
  const rules = data.savingsRules.filter((r) => !r.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  const [goalId, setGoalId] = useState('');
  const [kind, setKind] = useState<'percent' | 'fixed'>('fixed');
  const [value, setValue] = useState('');
  const [sourceId, setSourceId] = useState('');
  const next = paycheckViews(data, model.today, addDays(model.today, 45)).find((p) => !p.received) ?? null;
  const preview = next ? ruleAmounts(data, next.amountCents, next.source?.id ?? null, money) : [];
  const add = async () => {
    try {
      const res = await saveSavingsRule({ goalId, kind, percentBps: kind === 'percent' ? parsePercentToBps(value) : null, amountCents: kind === 'fixed' ? parseMoney(value) : null, incomeSourceId: sourceId || null });
      undoToast('Savings rule added. The Paycheck Planner will suggest it.', res);
      setValue('');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  return (
    <section className="stack" aria-labelledby="rules-heading">
      <h2 id="rules-heading" className="section-title">Rules and priorities</h2>
      <Card title="How savings are shared out" headingLevel={3}>
        <SegmentedControl label="Savings from each paycheck go" value={prefs.fundingMode} onChange={(v) => setPrefs({ fundingMode: v })} options={[{ value: 'split', label: 'To several goals at once' }, { value: 'one', label: 'To one goal at a time' }]} />
        <p className="small muted">{prefs.fundingMode === 'one' ? 'The first goal in your order gets the savings until it is reached, then the next. Change the order on the Goals tab.' : 'Each goal gets its own rule or plan.'} The Paycheck Planner shows these as suggestions. Steady never moves money for you.</p>
      </Card>
      <Card title="Savings rules" headingLevel={3} description="A percentage or a fixed amount from each paycheck. A rule replaces the goal’s own plan in the Paycheck Planner.">
        {rules.length === 0 ? <p className="small muted">No rules yet.</p> : (
          <ul className="entry-list">
            {rules.map((r) => {
              const g = data.goals.find((x) => x.id === r.goalId);
              const src = data.incomeSources.find((s) => s.id === r.incomeSourceId);
              const text = r.kind === 'percent' ? `${(r.percentBps ?? 0) / 100}% of ${src ? `each ${src.name} paycheck` : 'each paycheck'}` : `${money(r.amountCents ?? 0)} from ${src ? `each ${src.name} paycheck` : 'each paycheck'}`;
              return (
                <li key={r.id}>
                  <span className="entry-main"><span>{g?.name ?? 'Goal'}</span><span className="muted small">{text}{g && g.status !== 'active' && g.status ? ' · goal is not active, so it is skipped' : ''}</span></span>
                  <span />
                  <span className="row"><Button size="sm" variant="ghost" onClick={async () => undoToast('Rule removed.', await removeSavingsRule(r.id))} aria-label={`Remove the rule for ${g?.name ?? 'this goal'}`}>Remove</Button></span>
                </li>
              );
            })}
          </ul>
        )}
        {goals.length > 0 ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void add(); }} noValidate>
            <div className="form-grid">
              <Select label="Goal" required value={goalId} onChange={setGoalId} placeholder="Choose a goal" options={goals.map((v) => ({ value: v.goal.id, label: v.goal.name }))} />
              <Select label="Kind" value={kind} onChange={(v) => setKind(v as 'percent' | 'fixed')} options={[{ value: 'fixed', label: 'A fixed amount' }, { value: 'percent', label: 'A percentage' }]} />
              {kind === 'fixed' ? <MoneyInput label="Amount from each paycheck" required value={value} onChange={setValue} /> : <TextInput label="Percentage of each paycheck" required value={value} onChange={setValue} inputMode="decimal" help="For example 10 for 10%." />}
              <Select label="From" value={sourceId} onChange={setSourceId} placeholder="Every paycheck" options={data.incomeSources.filter((s) => !s.archived).map((s) => ({ value: s.id, label: s.name }))} />
            </div>
            <div className="row"><Button type="submit" size="sm" icon="plus">Add rule</Button></div>
          </form>
        ) : <p className="small muted">Add an active goal to make a rule.</p>}
      </Card>
      {next && preview.length > 0 && (
        <Card title={`Your next paycheck: ${next.name}`} headingLevel={3} description="What the rules would suggest, before reached goals and other limits are applied.">
          <ul className="debt-mini-list">
            {preview.map((p) => <li key={p.rule.id}><span>{p.goal.name}</span><span className="num">{money(p.amountCents)}</span></li>)}
          </ul>
          <p className="small muted">{money(sumCents(preview.map((p) => p.amountCents)))} of {money(next.amountCents)} expected{next.isProjected ? ' (not received yet)' : ''}.</p>
        </Card>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- simulator

const FREQ_OPTIONS = Object.entries(CONTRIBUTION_FREQUENCY_LABELS).map(([value, label]) => ({ value, label }));

/** A hypothetical. Nothing here changes a goal or records money. */
export function SimulatorView({ data, model }: { data: FinanceData; model: SavingsModel }) {
  const { money, date } = useSettings();
  const goals = model.views;
  const [goalId, setGoalId] = useState(goals.find((v) => v.status === 'active')?.goal.id ?? goals[0]?.goal.id ?? '');
  const v = goals.find((x) => x.goal.id === goalId);
  const [start, setStart] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [frequency, setFrequency] = useState<ContributionFrequency | null>(null);
  const [targetDate, setTargetDate] = useState<string | null>(null);
  const [lumps, setLumps] = useState<Array<{ id: number; date: string; amount: string }>>([]);
  const [pauses, setPauses] = useState<Array<{ id: number; from: string; to: string }>>([]);
  const reset = (id: string) => { setGoalId(id); setStart(null); setTarget(null); setAmount(null); setFrequency(null); setTargetDate(null); setLumps([]); setPauses([]); };

  const source = v?.goal.incomeSourceId ? data.incomeSources.find((s) => s.id === v.goal.incomeSourceId) : null;
  const input: SavingsSimInput | null = v ? {
    startCents: start != null ? parseMoney(start) ?? 0 : v.progressCents,
    targetCents: target != null ? parseMoney(target) ?? 0 : v.targetCents,
    contributionCents: amount != null ? parseMoney(amount) ?? 0 : v.goal.contributionCents ?? v.monthlyPlanCents,
    frequency: frequency ?? v.goal.contributionFrequency ?? 'monthly',
    paychecksPerYear: paychecksPerYear(source),
    start: model.today,
    targetDate: targetDate != null ? targetDate || null : v.goal.targetDate ?? null,
    lumps: lumps.map((l) => ({ date: l.date, amountCents: parseMoney(l.amount) ?? 0 })),
    pauses: pauses.filter((p) => p.from && p.to),
  } : null;
  const actual = useMemo(() => (v ? simulateSavings({
    startCents: v.progressCents, targetCents: v.targetCents, contributionCents: v.goal.contributionCents ?? v.monthlyPlanCents, frequency: v.goal.contributionFrequency ?? 'monthly',
    paychecksPerYear: paychecksPerYear(source), start: model.today, targetDate: v.goal.targetDate ?? null, lumps: [], pauses: [],
  }) : null), [v, source, model.today]);
  const result = useMemo(() => (input ? simulateSavings(input) : null), [JSON.stringify(input)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!v || !input || !result || !actual) {
    return <Card><EmptyState icon="sliders" title="Nothing to try yet">Add a goal first, then try different amounts here without changing anything.</EmptyState></Card>;
  }
  const freqWord = CONTRIBUTION_FREQUENCY_LABELS[input.frequency].toLowerCase();
  return (
    <section className="stack debt-whatif" aria-labelledby="sim-heading">
      <h2 id="sim-heading" className="section-title">What if?</h2>
      <Notice tone="info" title="A what-if only">Nothing here changes your goals or records money. Use it to see what different choices would do.</Notice>
      <div className="sim-grid">
        <Card title="Try different numbers" headingLevel={3}>
          <div className="stack">
            <Select label="Goal" value={goalId} onChange={reset} options={goals.map((x) => ({ value: x.goal.id, label: x.goal.name }))} />
            <div className="form-grid">
              <MoneyInput label="Starting from" value={start ?? centsToDecimalString(input.startCents)} onChange={setStart} />
              <MoneyInput label="Target" value={target ?? centsToDecimalString(input.targetCents)} onChange={setTarget} />
              <MoneyInput label="Each contribution" value={amount ?? centsToDecimalString(input.contributionCents)} onChange={setAmount} />
              <Select label="How often" value={input.frequency} onChange={(x) => setFrequency(x as ContributionFrequency)} options={FREQ_OPTIONS} />
              <DateInput label="Target date" value={targetDate ?? input.targetDate ?? ''} onChange={setTargetDate} />
            </div>
            <h4 className="section-subtitle">One-time money</h4>
            {lumps.map((l, i) => (
              <div key={l.id} className="form-grid lump-row">
                <DateInput label={`Date of one-time amount ${i + 1}`} value={l.date} onChange={(x) => setLumps((all) => all.map((y) => (y.id === l.id ? { ...y, date: x } : y)))} />
                <MoneyInput label={`One-time amount ${i + 1}`} value={l.amount} onChange={(x) => setLumps((all) => all.map((y) => (y.id === l.id ? { ...y, amount: x } : y)))} />
                <Button size="sm" variant="ghost" onClick={() => setLumps((all) => all.filter((y) => y.id !== l.id))} aria-label={`Remove one-time amount ${i + 1}`}>Remove</Button>
              </div>
            ))}
            <div className="row"><Button size="sm" icon="plus" onClick={() => setLumps((all) => [...all, { id: Date.now(), date: addMonths(model.today, 1), amount: '' }])}>Add one-time money</Button></div>
            <h4 className="section-subtitle">Breaks from saving</h4>
            {pauses.map((p, i) => (
              <div key={p.id} className="form-grid lump-row">
                <DateInput label={`Break ${i + 1} from`} value={p.from} onChange={(x) => setPauses((all) => all.map((y) => (y.id === p.id ? { ...y, from: x } : y)))} />
                <DateInput label={`Break ${i + 1} until`} value={p.to} onChange={(x) => setPauses((all) => all.map((y) => (y.id === p.id ? { ...y, to: x } : y)))} />
                <Button size="sm" variant="ghost" onClick={() => setPauses((all) => all.filter((y) => y.id !== p.id))} aria-label={`Remove break ${i + 1}`}>Remove</Button>
              </div>
            ))}
            <div className="row"><Button size="sm" icon="plus" onClick={() => setPauses((all) => [...all, { id: Date.now(), from: addMonths(model.today, 1), to: addDays(addMonths(model.today, 3), -1) }])}>Add a break</Button></div>
          </div>
        </Card>
        <Card title="What would happen" headingLevel={3}>
          <dl className="debt-facts">
            <div><dt>Reached</dt><dd><strong>{result.completionDate ? date(result.completionDate) : 'Not within 50 years'}</strong></dd></div>
            <div><dt>With your current plan</dt><dd>{actual.completionDate ? date(actual.completionDate) : 'No date (no plan yet)'}</dd></div>
            <div><dt>Contributions until then</dt><dd>{result.contributions} × {money(input.contributionCents)} {freqWord}</dd></div>
            {input.targetDate && <div><dt>Needed {freqWord} to reach it by {date(input.targetDate)}</dt><dd>{result.requiredPerContributionCents != null ? money(result.requiredPerContributionCents) : '—'}</dd></div>}
            {input.targetDate && <div><dt>Saved by {date(input.targetDate)}</dt><dd>{money(result.atTargetDateCents ?? 0)}</dd></div>}
          </dl>
          <p className="small muted">Assumes each contribution is made on schedule, one-time money arrives on its date, and nothing is taken out. No interest is added.</p>
          <div className="table-wrap" role="region" aria-label="Projected savings by month" tabIndex={0}>
            <table className="table compact">
              <thead><tr><th scope="col">Month</th><th scope="col" className="align-end">Saved</th></tr></thead>
              <tbody>{result.timeline.filter((_, i, all) => all.length <= 24 || i % Math.ceil(all.length / 24) === 0 || i === all.length - 1).map((p) => <tr key={p.month}><th scope="row">{monthLabel(p.month)}</th><td className="align-end num">{money(p.savedCents)}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- history and milestones

export function HistoryView({ data, model }: { data: FinanceData; model: SavingsModel }) {
  const [goalFilter, setGoalFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [showReversed, setShowReversed] = useState(false);
  const names = new Map(data.goals.map((g) => [g.id, g.name]));
  const entries = data.goalContributions
    .filter((e) => (showReversed || !e.archived) && (!goalFilter || e.goalId === goalFilter) && (!kindFilter || entryKind(e) === kindFilter))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  return (
    <section className="stack" aria-labelledby="history-heading">
      <h2 id="history-heading" className="section-title">History</h2>
      <div className="form-grid">
        <Select label="Goal" value={goalFilter} onChange={setGoalFilter} placeholder="All goals" options={data.goals.map((g) => ({ value: g.id, label: g.name }))} />
        <Select label="What happened" value={kindFilter} onChange={setKindFilter} placeholder="Everything" options={Object.entries(GOAL_ENTRY_LABELS).map(([value, label]) => ({ value, label }))} />
      </div>
      <div className="row"><Button size="sm" variant="ghost" aria-pressed={showReversed} onClick={() => setShowReversed((x) => !x)}>{showReversed ? 'Hide reversed entries' : 'Show reversed entries'}</Button></div>
      <Card>
        <EntryList entries={entries.slice(0, 200)} title="Savings entries" goalNames={names} />
      </Card>
      <MilestonesCard data={data} model={model} />
    </section>
  );
}

function MilestonesCard({ data, model }: { data: FinanceData; model: SavingsModel }) {
  const { money, date } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const states = goalMilestoneStates(data.goalMilestones, model.views);
  const [goalId, setGoalId] = useState('');
  const [kind, setKind] = useState<GoalMilestone['kind']>('amount');
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  const add = async () => {
    try {
      const res = await saveGoalMilestone({ goalId: goalId || null, kind, label, amountCents: kind === 'amount' ? parseMoney(value) : null, percentBps: kind === 'percent' ? parsePercentToBps(value) : null });
      undoToast('Milestone added.', res);
      setLabel(''); setValue('');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  return (
    <Card title="Milestones" headingLevel={3} description="Kept once reached, even if you later spend the money on what it was for.">
      <div className="stack">
        {states.length === 0 ? <p className="small muted">No milestones yet.</p> : (
          <ul className="milestone-list">
            {states.map((s) => (
              <li key={s.milestone.id} className={s.reached ? 'is-reached' : ''}>
                <span><strong>{s.milestone.label}</strong>{s.reached ? <span className="muted small"> · reached{s.milestone.achievedAt ? ` ${date(s.milestone.achievedAt)}` : ''}</span> : null}</span>
                {!s.reached && <ProgressBar value={s.share} label={`${s.milestone.label}: ${pct(s.share)}`} />}
                {!s.reached && <span className="small muted">{money(s.currentCents)} of {money(s.thresholdCents)}</span>}
                {s.reached && s.milestone.achievedAt && !s.milestone.celebratedAt && <Button size="sm" variant="ghost" onClick={() => void markGoalMilestoneSeen(s.milestone.id)}>Dismiss the note</Button>}
              </li>
            ))}
          </ul>
        )}
        <div className="row wrap">
          <Button size="sm" onClick={async () => undoToast('Suggested milestones added.', await addSuggestedGoalMilestones(null))}>Add suggested milestones for all savings</Button>
          {model.overview.focus && <Button size="sm" variant="ghost" onClick={async () => undoToast('Suggested milestones added.', await addSuggestedGoalMilestones(model.overview.focus!.goal.id))}>Add suggested milestones for {model.overview.focus.goal.name}</Button>}
        </div>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void add(); }} noValidate>
          <h4 className="section-subtitle">Your own milestone</h4>
          <div className="form-grid">
            <TextInput label="Name" required value={label} onChange={setLabel} />
            <Select label="For" value={goalId} onChange={setGoalId} placeholder="All savings" options={data.goals.filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name }))} />
            <Select label="Reached at" value={kind} onChange={(v) => setKind(v as GoalMilestone['kind'])} options={[{ value: 'amount', label: 'An amount saved' }, { value: 'percent', label: 'A share of the target' }, { value: 'completed', label: 'The target' }]} />
            {kind === 'amount' && <MoneyInput label="Amount" required value={value} onChange={setValue} />}
            {kind === 'percent' && <TextInput label="Percentage" required value={value} onChange={setValue} inputMode="decimal" />}
          </div>
          <div className="row"><Button type="submit" size="sm" icon="plus">Add milestone</Button></div>
        </form>
      </div>
    </Card>
  );
}
