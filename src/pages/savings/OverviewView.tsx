import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice, StatCard } from '../../components/display';
import type { FinanceData } from '../../finance/data';
import { markGoalMilestoneSeen } from '../../finance/savingsActions';
import { entriesByDay, growthSeries, monthsCovered } from '../../finance/savingsMath';
import { monthLabel as periodMonthLabel } from '../../finance/period';
import { addDays, addMonths, today as todayISO } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { ChartFrame, useTooltip } from '../dashboard/charts';
import { MonthCalendar, type CalendarEntry } from '../bills/MonthCalendar';
import { GoalCard, type SavingsActions } from './GoalsView';
import { pct, useSavingsPrefs, type SavingsModel } from './savingsUi';

/** The big picture: what is saved, what is planned, the real money behind it, and one goal to focus on. */
export function OverviewView({ data, model, actions }: { data: FinanceData; model: SavingsModel; actions: SavingsActions }) {
  const { money } = useSettings();
  const [prefs, setPrefs] = useSavingsPrefs();
  const { overview: o, funding: f } = model;
  const fresh = data.goalMilestones.filter((m) => !m.archived && m.enabled && m.achievedAt && !m.celebratedAt);

  if (model.views.length === 0) {
    return (
      <Card>
        <EmptyState icon="sprout" title="No savings goals yet" action={<div className="row wrap"><Button variant="primary" icon="plus" onClick={() => actions.onNewGoal()}>Add a goal</Button><Button icon="shield" onClick={() => actions.onNewGoal({ goalType: 'emergency' })}>Start an emergency fund</Button></div>}>
          Add something you are saving toward, like an emergency fund, a trip or a yearly bill.
        </EmptyState>
      </Card>
    );
  }

  const celebration = prefs.celebrations && fresh.length > 0 && (
    <Notice tone="success" title={fresh.length === 1 ? `Milestone reached: ${fresh[0].label}` : `${fresh.length} milestones reached`}
      actions={<Button size="sm" variant="ghost" onClick={() => void Promise.all(fresh.map((m) => markGoalMilestoneSeen(m.id)))}>Dismiss</Button>}>
      {fresh.length > 1 ? `${fresh.map((m) => m.label).join(', ')}. ` : ''}Each one stays reached, even if you use the money later.
    </Notice>
  );

  const gap = f.overCents > 0 && (
    <Notice tone="warning" title="Goals hold more than the account has">
      {f.accounts.filter((a) => a.overCents > 0).map((a) => `${a.account.name}: goals add up to ${money(a.assignedCents)}, the account has ${money(a.balanceCents)}`).join('. ')}.
      {' '}Check the account balance or move money between goals. Nothing is changed for you.
    </Notice>
  );

  if (prefs.focusMode) {
    return (
      <section className="stack" aria-labelledby="savings-focus-heading">
        <div className="row wrap between">
          <h2 id="savings-focus-heading" className="section-title">One goal at a time</h2>
          <Button size="sm" variant="ghost" icon="list" onClick={() => setPrefs({ focusMode: false })}>Show everything</Button>
        </div>
        {celebration}
        {gap}
        {o.focus ? <ul className="debt-list"><GoalCard view={o.focus} actions={actions} /></ul> : <Notice tone="success" title="Nothing to focus on">Every goal is reached or paused.</Notice>}
        <p className="small muted">This is the first active goal in your order. Change the order on the Goals tab.</p>
      </section>
    );
  }

  const emergency = model.views.find((v) => v.type === 'emergency');
  const covered = emergency ? monthsCovered(emergency.savedCents, model.essentials.totalCents) : null;
  const upcoming = model.views.filter((v) => v.sinking && v.status === 'active' && v.goal.targetDate && v.goal.targetDate <= addDays(model.today, 90));
  const hideChart = prefs.hiddenStats.includes('chart');
  return (
    <section className="stack" aria-labelledby="savings-overview-heading">
      <h2 id="savings-overview-heading" className="visually-hidden">Overview</h2>
      {celebration}
      {gap}
      <div className="stat-grid">
        <StatCard icon="sprout" label="Saved toward goals" value={<Amount cents={o.savedCents} />} hint={`${o.count} ${o.count === 1 ? 'goal' : 'goals'} · ${o.reached} reached`} />
        <StatCard icon="calendar" label="Planned each month" value={<Amount cents={o.monthlyPlanCents} />} hint="From your contribution plans" />
        <StatCard icon="chart" label="Still to save" value={<Amount cents={o.remainingCents} />} hint="For active goals" />
        <StatCard icon="shield" label="Emergency fund" value={covered == null ? '—' : `${covered.toFixed(1)} months`} hint={emergency ? (covered == null ? 'Choose essential costs on the Emergency fund tab' : 'Of essential costs covered') : 'Not set up yet'} />
      </div>

      <Card title="The real money behind your goals" headingLevel={3} description="Goals divide money in your accounts. They are not extra money, so they are never added to what you own.">
        {f.accounts.length === 0 ? <p className="small muted">No savings account is linked yet. Choose the account each goal is kept in to see this.</p> : (
          <ul className="debt-mini-list">
            {f.accounts.map((a) => (
              <li key={a.account.id}>
                <span>{a.account.name} <span className="muted small">· {a.goals.length} {a.goals.length === 1 ? 'goal' : 'goals'}</span></span>
                <span className="num small">{money(a.balanceCents)} in the account · {money(a.assignedCents)} given to goals · {a.overCents > 0 ? <strong>{money(a.overCents)} more than it holds</strong> : `${money(a.unassignedCents)} not given to a goal`}</span>
              </li>
            ))}
          </ul>
        )}
        {f.unlinkedGoals.length > 0 && <p className="small muted">{money(f.unlinkedCents)} in {f.unlinkedGoals.length} {f.unlinkedGoals.length === 1 ? 'goal is' : 'goals are'} not tied to an account.</p>}
      </Card>

      {o.focus && (
        <Card title="Next goal in your order" headingLevel={3}>
          <p>{o.focus.goal.name} <span className="muted small">({pct(o.focus.share)} of {money(o.focus.targetCents)})</span></p>
          <div className="row wrap">
            <Button size="sm" icon="plus" onClick={() => actions.onAdd(o.focus!.goal.id)}>Add money</Button>
            <Button size="sm" variant="ghost" icon="focus" onClick={() => setPrefs({ focusMode: true })}>Focus on this goal</Button>
          </div>
        </Card>
      )}

      {upcoming.length > 0 && (
        <Card title="Planned expenses in the next 90 days" headingLevel={3}>
          <ul className="debt-mini-list">
            {upcoming.map((v) => (
              <li key={v.goal.id}>
                <span>{v.goal.name}</span>
                <span className="num small">{money(v.savedCents + v.spentCents)} of {money(v.targetCents)}{v.remainingCents > 0 && v.requiredPerPaycheckCents ? ` · ${money(v.requiredPerPaycheckCents)} a paycheck` : ' · ready'}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!hideChart && <GrowthChart data={data} model={model} />}
      <ContributionCalendar data={data} />
    </section>
  );
}

/** Saved at the end of each month (one series, so no legend: the title names it). */
export function GrowthChart({ data, model, goalIds }: { data: FinanceData; model: SavingsModel; goalIds?: string[] }) {
  const { moneyText, settings } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const goals = data.goals.filter((g) => !g.archived && (!goalIds || goalIds.includes(g.id)));
  const points = growthSeries(goals, data.goalContributions, model.today, 12);
  const max: Cents = Math.max(1, ...points.map((p) => p.savedCents));
  const last = points[points.length - 1]?.month;
  return (
    <Card title="Saved over the last 12 months" headingLevel={3}>
      <ChartFrame
        label="Saved toward goals at the end of each month"
        table={
          <table className="table compact">
            <thead><tr><th scope="col">Month</th><th scope="col" className="align-end">Saved</th></tr></thead>
            <tbody>{points.map((p) => <tr key={p.month}><th scope="row">{periodMonthLabel(p.month, settings.locale)}</th><td className="align-end num">{moneyText(p.savedCents)}</td></tr>)}</tbody>
          </table>
        }
        note="From the entries recorded here. Money spent on what a goal was for leaves the balance but still counts as progress on the goal."
      >
        <div className="chart-plot" ref={plotRef}>
          <div className="columns savings-columns" role="list">
            {points.map((p) => (
              <div key={p.month} className={`column-slot ${p.month === last ? 'is-selected' : ''}`} role="listitem">
                <div className="column-area">
                  {p.month === last && <span className="column-value num small" style={{ bottom: `calc(${(p.savedCents / max) * 100}% + 4px)` }}>{moneyText(p.savedCents)}</span>}
                  <div className="column-bar" role="img" tabIndex={0} style={{ height: `${Math.max(p.savedCents > 0 ? 2 : 0, (p.savedCents / max) * 100)}%` }}
                    aria-label={`${periodMonthLabel(p.month, settings.locale)}: ${moneyText(p.savedCents)}`}
                    {...handlers(<><strong>{periodMonthLabel(p.month, settings.locale)}</strong><span className="num">{moneyText(p.savedCents)}</span></>)} />
                </div>
                <span className="column-label small" aria-hidden="true">{periodMonthLabel(p.month, settings.locale, 'short')}</span>
              </div>
            ))}
          </div>
          {node}
        </div>
      </ChartFrame>
    </Card>
  );
}

/** Days money went into or out of goals, plus planned-expense dates. */
export function ContributionCalendar({ data }: { data: FinanceData }) {
  const { moneyText } = useSettings();
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const days = entriesByDay(data.goalContributions, month);
  const entries: CalendarEntry[] = [...days.entries()].flatMap(([date, d]) => [
    ...(d.inCents > 0 ? [{ key: `in-${date}`, date, kind: 'savings' as const, label: `Saved ${moneyText(d.inCents)}` }] : []),
    ...(d.outCents > 0 ? [{ key: `out-${date}`, date, kind: 'savings' as const, label: `Taken out ${moneyText(d.outCents)}`, note: 'Out' }] : []),
  ]);
  const end = addDays(addMonths(`${month}-01`, 1), -1);
  for (const g of data.goals.filter((x) => !x.archived && x.targetDate && x.targetDate >= `${month}-01` && x.targetDate <= end)) {
    entries.push({ key: `goal-${g.id}`, date: g.targetDate!, kind: 'deadline', label: `${g.sinkingFund ? 'Due' : 'Target date'}: ${g.name}` });
  }
  return (
    <Card title="Contribution calendar" headingLevel={3}>
      <MonthCalendar entries={entries} month={month} onMonthChange={setMonth} caption="Money saved and taken out each day, and goal dates" />
    </Card>
  );
}
