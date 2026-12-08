import { Link } from 'react-router-dom';
import { Amount, EmptyState, ProgressBar } from '../../components/display';
import type { FinanceData } from '../../finance/data';
import { paycheckRemaining } from '../../finance/paycheckRemaining';
import type { ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

/** What is left from your paychecks: unassigned money and assigned money not used yet, plus monthly limits. */
export function PaycheckLeft({ data, today }: { data: FinanceData; today: ISODate }) {
  const { money, date } = useSettings();
  const { paychecks, limits } = paycheckRemaining(data, today);
  if (!paychecks.length && !limits.length) {
    return (
      <EmptyState icon="paycheck" title="No paychecks yet" action={<Link className="btn btn-secondary btn-sm" to="/paycheck">Open the Paycheck Planner</Link>}>
        Add your income on the Paycheck Planner page to see what is left from each paycheck.
      </EmptyState>
    );
  }
  return (
    <div className="stack">
      <ul className="paycheck-left">
        {paychecks.map(({ paycheck: p, unassignedCents, byGroup }) => (
          <li key={p.key} className="paycheck-left-item">
            <div className="row wrap between">
              <span>
                <strong>{p.name}</strong> <span className="muted small">{date(p.expectedDate, 'short')} · {p.received ? `received ${money(p.amountCents)}` : `expected ${money(p.amountCents)}`}</span>
              </span>
              <span className="small">
                {unassignedCents >= 0 ? <><Amount cents={unassignedCents} /> not assigned yet</> : <><Amount cents={-unassignedCents} /> over-assigned</>}
              </span>
            </div>
            {byGroup.length > 0 ? (
              <ul className="paycheck-left-groups">
                {byGroup.map((g) => (
                  <li key={g.group}>
                    <span>{g.label}</span>
                    <span className="num small">{money(g.leftCents)} left of {money(g.assignedCents)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="small muted">Nothing assigned yet. <Link to="/paycheck">Plan this paycheck</Link></p>}
            {!p.received && <p className="small muted">Not received yet: these are plans, not money you have.</p>}
          </li>
        ))}
      </ul>
      {limits.map(({ id, name, view }) => (
        <div key={id} className="stack-sm">
          <div className="row wrap between">
            <span><strong>{name}</strong> <span className="muted small">monthly limit</span></span>
            <span className="small num">{money(view.chargedCents)} of {money(view.limitCents)} used · {money(view.remainingCents)} left</span>
          </div>
          <ProgressBar value={view.usedFraction} label={`${name}: ${money(view.chargedCents)} of ${money(view.limitCents)} used this month`} tone="blush" />
          {view.overCents > 0 && <p className="small">Over the limit by {money(view.overCents)} this month.</p>}
        </div>
      ))}
    </div>
  );
}
