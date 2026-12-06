import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount } from '../../components/display';
import type { FinanceData } from '../../finance/data';
import { coveredKeys } from '../../finance/recurring';
import { costByCategory, formatChangeBps, recentIncreases, savingsSummary, spendingByMonth, subscriptionTotals } from '../../finance/subscriptions';
import { addMonths, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

/** Totals by category, price changes, what has been paid, and savings (estimated vs actual). */
export function SubscriptionInsights({ data }: { data: FinanceData }) {
  const { date } = useSettings();
  const today = todayISO();
  const covered = coveredKeys(data.bills);
  const byCategory = costByCategory(data.subscriptions, data.categories, covered);
  const totals = subscriptionTotals(data.subscriptions, today, 30, covered);
  const increases = recentIncreases(data.subscriptions, data.subscriptionPrices, addMonths(today, -12));
  const from = `${addMonths(today, -11).slice(0, 7)}-01`;
  const months = spendingByMonth(data.transactions, from, today);
  const paid12 = months.reduce((sum, m) => sum + m.cents, 0);
  const savings = savingsSummary(data.subscriptions, today);
  const monthLabel = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

  return (
    <CollapsibleSection title="Totals and history" storageId="subscriptions-insights" defaultOpen={false} meta="By category, price changes, savings">
      <div className="report-grid">
        <section className="card" aria-labelledby="si-cat">
          <h3 id="si-cat" className="section-subtitle">By category</h3>
          {byCategory.length === 0 ? <p className="muted small">No subscriptions are charging right now.</p> : (
            <table className="report-table">
              <thead><tr><th scope="col">Category</th><th scope="col">Per month</th><th scope="col">Per year</th></tr></thead>
              <tbody>
                {byCategory.map((c) => <tr key={c.categoryId ?? 'none'}><td>{c.name} <span className="muted small">({c.count})</span></td><td><Amount cents={c.monthlyCents} /></td><td><Amount cents={c.yearlyCents} /></td></tr>)}
                <tr><th scope="row">Total</th><td><Amount cents={totals.monthlyCents} /></td><td><Amount cents={totals.yearlyCents} /></td></tr>
              </tbody>
            </table>
          )}
        </section>

        <section className="card" aria-labelledby="si-price">
          <h3 id="si-price" className="section-subtitle">Price increases in the last year</h3>
          {increases.length === 0 ? <p className="muted small">No price increases recorded.</p> : (
            <table className="report-table">
              <thead><tr><th scope="col">Subscription</th><th scope="col">From</th><th scope="col">Was → now</th></tr></thead>
              <tbody>
                {increases.map(({ sub, change }) => (
                  <tr key={sub.id}><td>{sub.name}</td><td>{date(change.date)}</td><td><Amount cents={change.fromCents} /> → <Amount cents={change.toCents} /> ({formatChangeBps(change.changeBps)})</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card" aria-labelledby="si-paid">
          <h3 id="si-paid" className="section-subtitle">Paid in the last 12 months</h3>
          <p className="report-big"><Amount cents={paid12} /></p>
          <p className="muted small">From charges you recorded. Upcoming charges are not included.</p>
          {months.length > 0 && (
            <table className="report-table">
              <thead><tr><th scope="col">Month</th><th scope="col">Paid</th></tr></thead>
              <tbody>{months.slice().reverse().map((m) => <tr key={m.month}><td>{monthLabel(m.month)}</td><td><Amount cents={m.cents} /></td></tr>)}</tbody>
            </table>
          )}
        </section>

        <section className="card" aria-labelledby="si-save">
          <h3 id="si-save" className="section-subtitle">Savings</h3>
          <dl className="occ-facts">
            <div><dt>Saved so far</dt><dd><Amount cents={savings.actualCents} /></dd></div>
            <div><dt>Could save next year (estimate)</dt><dd><Amount cents={savings.potentialCents} /></dd></div>
          </dl>
          <p className="muted small">“Saved so far” counts charges that did not happen after a subscription was canceled, less any fees. The estimate covers subscriptions you are thinking about canceling or have planned to cancel, and is not counted as saved.</p>
          {[...savings.actual, ...savings.potential].length > 0 && (
            <ul className="occ-payments">
              {savings.actual.map(({ sub, netCents }) => <li key={sub.id}><span>{sub.name} <span className="muted small">(saved)</span></span><Amount cents={netCents} /></li>)}
              {savings.potential.map(({ sub, netCents }) => <li key={sub.id}><span>{sub.name} <span className="muted small">(estimate)</span></span><Amount cents={netCents} /></li>)}
            </ul>
          )}
        </section>
      </div>
    </CollapsibleSection>
  );
}
