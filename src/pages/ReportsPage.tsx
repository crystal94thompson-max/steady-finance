import { Card } from '../components/Card';
import { Amount, EmptyState, ProgressBar } from '../components/display';
import { billReports } from '../finance/billReports';
import { GROUP_LABELS } from '../finance/allocations';
import { paycheckReport } from '../finance/paycheckReports';
import { debtReport } from '../finance/debtReports';
import { savingsReport } from '../finance/savingsReminders';
import { useFinanceData } from '../hooks/useFinanceData';
import { formatBps } from '../lib/money';
import { today as todayISO } from '../lib/dates';
import { useSettings } from '../state/SettingsContext';
import { ModulePage } from './ModulePlaceholder';

/** Bill reports in plain words. Every figure is worked out from your records each time. */
export function ReportsPage() {
  const data = useFinanceData();
  const { date } = useSettings();
  const today = todayISO();
  if (!data) return <ModulePage moduleId="reports"><p className="muted">Loading…</p></ModulePage>;
  if (data.bills.filter((b) => !b.archived).length + data.subscriptions.length + data.debts.length + data.goals.filter((g) => !g.archived).length + data.incomeSources.filter((s) => !s.archived).length === 0) {
    return (
      <ModulePage moduleId="reports">
        <Card><EmptyState icon="chart" title="Nothing to report yet">Add a few bills, subscriptions, debts, savings goals or your income and this page will sum them up in plain language.</EmptyState></Card>
      </ModulePage>
    );
  }
  const r = billReports(data, today);
  const m = r.thisMonth;
  const pay = paycheckReport(data, today);
  const debt = debtReport(data, today);
  const savings = savingsReport(data, today);
  const monthName = (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  return (
    <ModulePage moduleId="reports">
      <div className="report-grid">
        <Card title="Bills this month" description="Everything due this month, counted once.">
          <dl className="bill-funding">
            <div><dt>Committed</dt><dd><Amount cents={m.committedCents} /></dd></div>
            <div><dt>Paid</dt><dd><Amount cents={m.paidCents} /></dd></div>
            <div><dt>Still to pay</dt><dd><Amount cents={m.remainingCents} /></dd></div>
          </dl>
          <ProgressBar value={m.count ? m.paidCount / m.count : 0} label={`${m.paidCount} of ${m.count} bills paid this month`} />
          <p className="small">{m.paidCount} of {m.count} bills paid{m.skippedCount ? `, ${m.skippedCount} skipped` : ''}.</p>
        </Card>
        <Card title="Yearly cost of everything that repeats" description="Bills, subscriptions and debt minimums. Something tracked twice is counted once.">
          <p className="report-big"><Amount cents={r.annual.yearlyCents} /> a year</p>
          <p className="muted small">About <Amount cents={r.annual.monthlyCents} /> a month.</p>
          <table className="report-table">
            <caption className="visually-hidden">Yearly cost by item</caption>
            <thead><tr><th scope="col">Item</th><th scope="col">Type</th><th scope="col" className="num">Per year</th></tr></thead>
            <tbody>
              {r.annual.lines.map((l) => <tr key={`${l.source}-${l.id}`}><td>{l.name}</td><td>{l.source === 'bill' ? 'Bill' : l.source === 'subscription' ? 'Subscription' : 'Debt'}</td><td className="num"><Amount cents={l.yearlyCents} /></td></tr>)}
            </tbody>
          </table>
        </Card>
        <Card title="Bills that change" description="Averages from the amounts you recorded.">
          {r.variable.length === 0 ? <p className="muted small">No bills are marked “amount changes each time”.</p> : (
            <table className="report-table">
              <caption className="visually-hidden">Variable bills</caption>
              <thead><tr><th scope="col">Bill</th><th scope="col" className="num">Average</th><th scope="col" className="num">Range</th><th scope="col" className="num">Times</th></tr></thead>
              <tbody>
                {r.variable.map((v) => (
                  <tr key={v.billId}>
                    <td>{v.name}</td>
                    <td className="num">{v.averageCents === null ? '—' : <Amount cents={v.averageCents} />}</td>
                    <td className="num">{v.lowestCents === null ? '—' : <><Amount cents={v.lowestCents} />–<Amount cents={v.highestCents} /></>}</td>
                    <td className="num">{v.samples}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Changes over time" description="The latest amount compared with the first one on record.">
          {r.changes.length === 0 ? <p className="muted small">No changes yet. This fills in as you record payments.</p> : (
            <ul className="occ-payments">
              {r.changes.map((c) => (
                <li key={c.billId}>
                  <span>{c.name}: <Amount cents={c.firstCents} /> → <Amount cents={c.latestCents} /> <span className="muted small">since {date(c.since)}</span></span>
                  <span>{c.changeCents > 0 ? 'up' : 'down'} {formatBps(Math.abs(c.changeBps))}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Coming up, by paycheck" description="The bill money each upcoming paycheck should set aside.">
          {r.byPaycheck.length === 0 ? <p className="muted small">Add income on the Paycheck Planner to see this.</p> : (
            <table className="report-table">
              <caption className="visually-hidden">Bills by paycheck</caption>
              <thead><tr><th scope="col">Payday</th><th scope="col" className="num">For bills</th><th scope="col" className="num">Left</th></tr></thead>
              <tbody>
                {r.byPaycheck.map((p) => <tr key={`${p.income.id}-${p.date}`}><td>{p.income.name}, {date(p.date)}</td><td className="num"><Amount cents={p.setAsideCents} /></td><td className="num"><Amount cents={p.leftCents} /></td></tr>)}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Income: expected and received" description="The last three months. Expected pay is a plan; only pay that arrived is counted as received.">
          {pay.byMonth.every((x) => !x.paychecks) ? <p className="muted small">Add income on the Paycheck Planner to see this.</p> : (
            <table className="report-table">
              <caption className="visually-hidden">Income expected and received by month</caption>
              <thead><tr><th scope="col">Month</th><th scope="col" className="num">Expected</th><th scope="col" className="num">Received</th><th scope="col" className="num">Paychecks</th></tr></thead>
              <tbody>
                {pay.byMonth.map((x) => <tr key={x.month}><td>{monthName(x.month)}</td><td className="num"><Amount cents={x.expectedCents} /></td><td className="num"><Amount cents={x.receivedCents} /></td><td className="num">{x.receivedCount} of {x.paychecks}</td></tr>)}
              </tbody>
            </table>
          )}
          {pay.late.length > 0 && <p className="small">Not arrived yet: {pay.late.map((p) => `${p.name} (${date(p.expectedDate)})`).join(', ')}.</p>}
        </Card>
        <Card title="Where received pay went" description="What paychecks that arrived were assigned to. These are amounts set aside in Steady, not payments.">
          {pay.receivedCents === 0 ? <p className="muted small">Nothing received in the last three months yet.</p> : (
            <>
              <table className="report-table">
                <caption className="visually-hidden">Received pay by group</caption>
                <thead><tr><th scope="col">Group</th><th scope="col" className="num">Assigned</th><th scope="col" className="num">Share</th></tr></thead>
                <tbody>
                  {pay.groups.map((g) => <tr key={g.group}><td>{GROUP_LABELS[g.group]}</td><td className="num"><Amount cents={g.amountCents} /></td><td className="num">{Math.round((g.amountCents / pay.receivedCents) * 100)}%</td></tr>)}
                  <tr><td>No job given</td><td className="num"><Amount cents={pay.unassignedCents} /></td><td className="num">{Math.round((pay.unassignedCents / pay.receivedCents) * 100)}%</td></tr>
                </tbody>
              </table>
            </>
          )}
        </Card>
        {debt.count > 0 && (
          <Card title="Debt" description="What is owed, what was repaid in the last three months, and the estimate from the plan you follow.">
            <dl className="bill-funding">
              <div><dt>Owed now</dt><dd><Amount cents={debt.owedCents} /></dd></div>
              <div><dt>Repaid, 3 months</dt><dd><Amount cents={debt.repaidCents} /></dd></div>
              <div><dt>Interest and fees, 3 months</dt><dd><Amount cents={debt.costCents} /></dd></div>
            </dl>
            <ProgressBar value={debt.progress} label={`${Math.round(debt.progress * 100)}% of starting debt paid off`} />
            <table className="report-table">
              <caption className="visually-hidden">Debt by kind</caption>
              <thead><tr><th scope="col">Kind</th><th scope="col" className="num">Owed</th><th scope="col" className="num">Required a month</th></tr></thead>
              <tbody>
                {debt.groups.map((g) => <tr key={g.label}><td>{g.label}</td><td className="num"><Amount cents={g.balanceCents} /></td><td className="num"><Amount cents={g.requiredCents} /></td></tr>)}
              </tbody>
            </table>
            <p className="small">{debt.debtFreeMonth ? `Estimated debt-free: ${monthName(debt.debtFreeMonth)} (an estimate).` : 'No debt-free estimate with the current payments.'}{debt.unclassifiedCents ? ' Interest is counted from split payments and charges; some payments are not split yet.' : ''}</p>
          </Card>
        )}
        {savings.count > 0 && (
          <Card title="Savings" description="What goals hold now, and what was added and taken out in the last three months. Moves between goals are not counted.">
            <dl className="bill-funding">
              <div><dt>Saved now</dt><dd><Amount cents={savings.savedCents} /></dd></div>
              <div><dt>Added, 3 months</dt><dd><Amount cents={savings.addedCents} /></dd></div>
              <div><dt>Taken out or spent, 3 months</dt><dd><Amount cents={savings.takenCents} /></dd></div>
            </dl>
            <table className="report-table">
              <caption className="visually-hidden">Savings by goal</caption>
              <thead><tr><th scope="col">Goal</th><th scope="col" className="num">Saved</th><th scope="col" className="num">Target</th><th scope="col" className="num">Progress</th></tr></thead>
              <tbody>
                {savings.goals.map((g) => <tr key={g.id}><td>{g.name}{g.status === 'paused' ? ' (paused)' : g.status === 'completed' ? ' (reached)' : ''}</td><td className="num"><Amount cents={g.savedCents} /></td><td className="num"><Amount cents={g.targetCents} /></td><td className="num">{Math.round(g.share * 100)}%</td></tr>)}
              </tbody>
            </table>
            {savings.emergencyMonths != null && <p className="small">The emergency fund covers about {savings.emergencyMonths.toFixed(1)} months of essential costs.</p>}
            {savings.overCents > 0 && <p className="small">Goals add up to <Amount cents={savings.overCents} /> more than their accounts hold.</p>}
          </Card>
        )}
      </div>
    </ModulePage>
  );
}
