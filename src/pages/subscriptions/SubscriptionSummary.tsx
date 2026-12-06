import { Link } from 'react-router-dom';
import { Amount, EmptyState } from '../../components/display';
import type { FinanceData } from '../../finance/data';
import { coveredKeys } from '../../finance/recurring';
import { reviewProgress, savingsSummary, subscriptionEvents, subscriptionTotals } from '../../finance/subscriptions';
import { addDays, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

/** Dashboard summary: monthly cost, the next renewals, trials ending, and this month's review. */
export function SubscriptionSummary({ data }: { data: FinanceData }) {
  const { date } = useSettings();
  const today = todayISO();
  const subs = data.subscriptions.filter((s) => !s.archived);
  if (subs.length === 0) {
    return <EmptyState icon="repeat" title="No subscriptions yet">Add services that renew on a schedule on the <Link to="/subscriptions">Subscriptions page</Link>.</EmptyState>;
  }
  const covered = coveredKeys(data.bills);
  const totals = subscriptionTotals(data.subscriptions, today, 14, covered);
  const alerts = subscriptionEvents(data.subscriptions, today, addDays(today, 14), covered).filter((e) => e.kind === 'trial' || e.kind === 'deadline' || e.kind === 'ends');
  const review = reviewProgress(data.subscriptions, data.subscriptionReviews, today.slice(0, 7));
  const savings = savingsSummary(data.subscriptions, today);
  return (
    <div className="stack">
      <dl className="occ-facts">
        <div><dt>Per month</dt><dd><Amount cents={totals.monthlyCents} /></dd></div>
        <div><dt>Per year</dt><dd><Amount cents={totals.yearlyCents} /></dd></div>
        <div><dt>Next 2 weeks</dt><dd><Amount cents={totals.upcomingCents} /></dd></div>
        {savings.actual.length > 0 && <div><dt>Saved so far</dt><dd><Amount cents={savings.actualCents} /></dd></div>}
      </dl>
      {(alerts.length > 0 || totals.upcoming.length > 0) && (
        <ul className="occ-payments">
          {alerts.map((e) => <li key={e.key}><span>{e.label}</span><span className="muted small">{date(e.date)}</span></li>)}
          {totals.upcoming.slice(0, 3).map((u) => <li key={`${u.sub.id}-${u.date}`}><span>{u.sub.name} <span className="muted small">renews {date(u.date)}</span></span><Amount cents={u.amountCents} /></li>)}
        </ul>
      )}
      <p className="small">Monthly review: {review.done} of {review.total} looked at. <Link to="/subscriptions">Open subscriptions</Link></p>
    </div>
  );
}
