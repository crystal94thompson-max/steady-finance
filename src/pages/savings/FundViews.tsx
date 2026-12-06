import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice, ProgressBar } from '../../components/display';
import { Toggle } from '../../components/fields';
import type { EssentialSelection } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { saveGoal } from '../../finance/savingsActions';
import { DEFAULT_ESSENTIALS, essentialCosts, monthsCovered, goalType } from '../../finance/savingsMath';
import { daysBetween } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { GoalCard, type SavingsActions } from './GoalsView';
import { pct, type SavingsModel } from './savingsUi';

/** Planned expenses (sinking funds): what each paycheck needs to set aside to be ready on time. */
export function SinkingView({ model, actions }: { model: SavingsModel; actions: SavingsActions }) {
  const { money, date } = useSettings();
  const funds = model.views.filter((v) => v.sinking);
  const open = funds.filter((v) => v.status !== 'completed');
  const perPaycheck = open.filter((v) => v.status === 'active').reduce((s, v) => s + (v.requiredPerPaycheckCents ?? 0), 0);
  if (funds.length === 0) {
    return (
      <Card>
        <EmptyState icon="calendar" title="No planned expenses yet" action={<Button variant="primary" icon="plus" onClick={() => actions.onNewGoal({ sinkingFund: true, goalType: 'annual_bills' })}>Add a planned expense</Button>}>
          A planned expense (a sinking fund) is a known cost on a known date: car insurance, holiday gifts, a yearly membership. Steady works out how much to set aside from each paycheck so it is ready in time.
        </EmptyState>
      </Card>
    );
  }
  return (
    <section className="stack" aria-labelledby="sinking-heading">
      <div className="row wrap between">
        <h2 id="sinking-heading" className="section-title">Planned expenses</h2>
        <Button size="sm" icon="plus" onClick={() => actions.onNewGoal({ sinkingFund: true, goalType: 'annual_bills' })}>Add a planned expense</Button>
      </div>
      <Card title="From each paycheck" headingLevel={3}>
        <p className="report-big"><Amount cents={perPaycheck} /></p>
        <p className="small muted">Set aside across your active planned expenses to have each one ready before it is due. The Paycheck Planner suggests these amounts; nothing is moved for you.</p>
      </Card>
      <div className="table-wrap" role="region" aria-label="Planned expenses table" tabIndex={0}>
        <table className="table">
          <thead><tr><th scope="col">Expense</th><th scope="col">Due</th><th scope="col" className="align-end">Ready</th><th scope="col" className="align-end">Per paycheck</th><th scope="col" className="align-end">Per month</th></tr></thead>
          <tbody>
            {open.map((v) => (
              <tr key={v.goal.id}>
                <th scope="row">{v.goal.name}{v.goal.repeatsYearly ? <span className="muted small"> · yearly</span> : null}</th>
                <td>{v.goal.targetDate ? `${date(v.goal.targetDate)} (${Math.max(0, daysBetween(model.today, v.goal.targetDate))} days)` : '—'}</td>
                <td className="align-end num">{money(v.progressCents)} of {money(v.targetCents)} ({pct(v.share)})</td>
                <td className="align-end num">{v.remainingCents === 0 ? 'Ready' : v.requiredPerPaycheckCents != null ? money(v.requiredPerPaycheckCents) : '—'}</td>
                <td className="align-end num">{v.remainingCents === 0 ? '—' : v.requiredMonthlyCents != null ? money(v.requiredMonthlyCents) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="debt-list">
        {funds.map((v) => <GoalCard key={v.goal.id} view={v} actions={actions} />)}
      </ul>
    </section>
  );
}

/** The emergency fund, measured in months of essential costs. */
export function EmergencyView({ data, model, actions }: { data: FinanceData; model: SavingsModel; actions: SavingsActions }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const fund = model.views.find((v) => v.type === 'emergency');
  const selection: EssentialSelection = fund?.goal.essentials ?? DEFAULT_ESSENTIALS;
  const [busy, setBusy] = useState(false);
  if (!fund) {
    return (
      <Card>
        <EmptyState icon="shield" title="No emergency fund yet" action={<Button variant="primary" icon="plus" onClick={() => actions.onNewGoal({ goalType: 'emergency' })}>Start an emergency fund</Button>}>
          Money set aside for the unexpected. Set a fixed amount, or a number of months of your essential costs.
        </EmptyState>
      </Card>
    );
  }
  const costs = essentialCosts(data, selection, model.today);
  const months = monthsCovered(fund.savedCents, costs.totalCents);
  const g = fund.goal;
  const change = async (next: EssentialSelection) => {
    setBusy(true);
    try {
      await saveGoal({
        name: g.name, goalType: goalType(g), targetCents: g.targetCents, targetDate: g.targetDate, priority: g.priority, accountId: g.accountId, contributionCents: g.contributionCents, contributionFrequency: g.contributionFrequency,
        incomeSourceId: g.incomeSourceId, color: g.color, icon: g.icon, notes: g.notes, status: g.status, emergencyBasis: g.emergencyBasis ?? 'fixed', emergencyMonths: g.emergencyMonths, essentials: next,
      }, g.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const billIds = selection.billIds ?? data.bills.filter((b) => !b.archived && b.isEssential).map((b) => b.id);
  const catIds = selection.categoryIds ?? data.categories.filter((c) => !c.archived && c.isEssential).map((c) => c.id);
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  return (
    <section className="stack" aria-labelledby="emergency-heading">
      <h2 id="emergency-heading" className="section-title">{g.name}</h2>
      <Card title="Months covered" headingLevel={3}>
        <p className="report-big">{months == null ? '—' : `${months.toFixed(1)} months`}</p>
        <p className="small muted">{months == null ? 'Choose the essential costs below to see how long the fund would last.' : `${money(fund.savedCents)} covers about ${months.toFixed(1)} months of essential costs (${money(costs.totalCents)} a month).`}</p>
        <ProgressBar value={fund.share} label={`${g.name}: ${pct(fund.share)} of ${money(fund.targetCents)}`} />
        <p className="small">{pct(fund.share)} of the target, {money(fund.targetCents)}{g.emergencyBasis === 'months' ? ` (${g.emergencyMonths} months of essential costs)` : ' (a fixed amount)'}.</p>
        <div className="row wrap">
          <Button size="sm" icon="plus" onClick={() => actions.onAdd(g.id)}>Add money</Button>
          <Button size="sm" variant="ghost" icon="edit" onClick={() => actions.onEdit(g)}>Change the target</Button>
        </div>
      </Card>
      <Card title="Essential costs counted" headingLevel={3} description="Bills, required debt payments and spending categories you choose. Flexible spending is only counted if you turn it on here.">
        <div className="stack">
          <h4 className="section-subtitle">Bills</h4>
          {data.bills.filter((b) => !b.archived).length === 0 ? <p className="small muted">No bills yet.</p> : data.bills.filter((b) => !b.archived).map((b) => (
            <Toggle key={b.id} label={`${b.name}${b.isEssential ? '' : ' (not marked essential)'}`} checked={billIds.includes(b.id)} disabled={busy} onChange={(on) => void change({ ...selection, billIds: toggle(billIds, b.id, on) })} />
          ))}
          <h4 className="section-subtitle">Debts</h4>
          <Toggle label="Required debt payments" checked={selection.includeDebts} disabled={busy} onChange={(on) => void change({ ...selection, includeDebts: on })} help={costs.debtsCents ? `${money(costs.debtsCents)} a month` : undefined} />
          <h4 className="section-subtitle">Spending categories</h4>
          {data.categories.filter((c) => !c.archived && c.kind === 'expense' && !c.parentId).map((c) => (
            <Toggle key={c.id} label={`${c.name}${c.isEssential ? '' : ' (flexible)'}`} checked={catIds.includes(c.id)} disabled={busy} onChange={(on) => void change({ ...selection, categoryIds: toggle(catIds, c.id, on) })} />
          ))}
        </div>
      </Card>
      <div className="table-wrap" role="region" aria-label="Essential costs each month" tabIndex={0}>
        <table className="table compact">
          <caption className="visually-hidden">Essential costs each month</caption>
          <thead><tr><th scope="col">Cost</th><th scope="col">From</th><th scope="col" className="align-end">A month</th></tr></thead>
          <tbody>
            {costs.lines.map((l) => <tr key={`${l.kind}-${l.id}`}><th scope="row">{l.name}</th><td>{l.basis}</td><td className="align-end num">{money(l.monthlyCents)}</td></tr>)}
            <tr><th scope="row">Total</th><td /><td className="align-end num"><strong>{money(costs.totalCents)}</strong></td></tr>
          </tbody>
        </table>
      </div>
      {costs.totalCents === 0 && <Notice tone="info" title="No essential costs yet">Mark bills or spending categories as essential, or turn some on above.</Notice>}
      <ul className="debt-list"><GoalCard view={fund} actions={actions} /></ul>
    </section>
  );
}
