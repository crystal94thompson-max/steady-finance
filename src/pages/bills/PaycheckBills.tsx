import { Card } from '../../components/Card';
import { Amount, EmptyState } from '../../components/display';
import { billFunding, fundingSummary, paycheckPlans } from '../../finance/billFunding';
import { recurringItems } from '../../finance/recurring';
import { addDays } from '../../lib/dates';
import { useFinanceData } from '../../hooks/useFinanceData';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

/** Upcoming paychecks and the bill money each one should set aside. */
export function PaycheckBills() {
  const data = useFinanceData();
  const { date } = useSettings();
  if (!data) return null;
  const today = todayISO();
  const plans = paycheckPlans(data, today);
  const summary = fundingSummary(billFunding(data, today));
  if (plans.length === 0) {
    return <Card><EmptyState icon="paycheck" title="No paydays yet">Add an income source above, then choose “Paid from paycheck” on a bill to plan which paycheck covers it.</EmptyState></Card>;
  }
  return (
    <div className="stack">
      {summary.total > 0 && (
        <p className="small">Set aside now for bills: <strong><Amount cents={summary.reservedCents} /></strong> · still to set aside: <strong><Amount cents={summary.stillToReserveCents} /></strong> · fully covered: {summary.fullyFunded} of {summary.total}.</p>
      )}
      <ul className="bill-cards">
        {plans.map((p) => {
          // Subscriptions that renew before this income's next payday (shown so nothing is a surprise).
          const nextPay = plans.find((o) => o.income.id === p.income.id && o.date > p.date)?.date ?? addDays(p.date, 14);
          const subs = recurringItems(data, p.date, addDays(nextPay, -1), today, { sources: ['subscription'] });
          return (
          <li key={`${p.income.id}-${p.date}`} className="bill-card">
            <div className="bill-card-head">
              <h3 className="bill-card-title">{p.income.name}</h3>
              <span className="muted small">{date(p.date)}</span>
            </div>
            <dl className="occ-facts">
              <div><dt>Expected</dt><dd><Amount cents={p.expectedCents} /></dd></div>
              <div><dt>For bills</dt><dd><Amount cents={p.setAsideCents} /></dd></div>
              <div><dt>Left after bills</dt><dd><Amount cents={p.leftCents} /></dd></div>
            </dl>
            {p.shares.length === 0 ? <p className="muted small">No bills assigned to this paycheck.</p> : (
              <ul className="occ-payments">
                {p.shares.map((s) => (
                  <li key={s.item.key}><span>{s.item.title} <span className="muted small">(due {date(s.item.date)})</span></span><Amount cents={s.amountCents} /></li>
                ))}
              </ul>
            )}
            {subs.length > 0 && (
              <>
                <p className="small"><strong>Subscriptions renewing before the next payday</strong></p>
                <ul className="occ-payments">
                  {subs.map((s) => <li key={s.key}><span>{s.title} <span className="muted small">({date(s.date)})</span></span><Amount cents={s.amountDueCents} /></li>)}
                </ul>
              </>
            )}
          </li>
          );
        })}
      </ul>
    </div>
  );
}
