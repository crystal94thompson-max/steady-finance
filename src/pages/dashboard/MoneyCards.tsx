import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Card } from '../../components/Card';
import { Amount, EmptyState, Notice, ProgressBar } from '../../components/display';
import { Icon, type IconName } from '../../components/Icon';
import { db } from '../../db/database';
import { progress } from '../../lib/calculations';
import { safeToSpend, spendingBreakdown } from '../../lib/dashboard';
import { today } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useAgenda } from './Agenda';

/** How much can be spent until the next payday after everything due has been set aside. */
export function SafeToSpendCard() {
  const { date } = useSettings();
  const agenda = useAgenda(35);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);

  if (!agenda || !accounts) {
    return <Card title="Safe to spend"><p className="muted">Loading…</p></Card>;
  }
  const hasSpendable = accounts.some((a) => !a.archived && (a.type === 'checking' || a.type === 'cash'));
  if (!hasSpendable) {
    return (
      <Card title="Safe to spend" tone="sage">
        <EmptyState icon="wallet" title="Add a checking account to see this" action={<Link className="btn btn-secondary btn-md" to="/accounts">Add an account</Link>}>
          This shows what is left to spend after bills and payments that are due before your next payday.
        </EmptyState>
      </Card>
    );
  }

  const result = safeToSpend(accounts, agenda, today());
  const negative = result.safeCents < 0;
  return (
    <Card
      title="Safe to spend"
      tone="sage"
      description={result.hasPayday ? `Until payday, ${date(result.untilDate, 'long')}.` : `Over the next 14 days, through ${date(result.untilDate, 'long')}. Add a paycheck source to count to your real payday.`}
    >
      <div className="stack-sm">
        <p className="stat-value" aria-live="polite"><Amount cents={result.safeCents} /></p>
        <p className="muted small">
          <Amount cents={result.availableCents} /> in checking and cash, minus <Amount cents={result.committedCents} /> already
          spoken for across {result.obligationCount} {result.obligationCount === 1 ? 'item' : 'items'}.
        </p>
        {negative && (
          <Notice tone="warning" title="Things are tight before payday.">
            Nothing is wrong with you or your plan. A good first step is to look at which bills can wait or be moved.{' '}
            <Link to="/bills">Review bills</Link>
          </Notice>
        )}
      </div>
    </Card>
  );
}

/** This month's spending by category, with the percentage written out so it never relies on colour. */
export function SpendingBreakdownCard() {
  const data = useLiveQuery(async () => {
    const [transactions, categories] = await Promise.all([db.transactions.toArray(), db.categories.toArray()]);
    return spendingBreakdown(transactions, categories, today());
  }, []);

  return (
    <Card title="This month's spending" description="Expenses recorded so far this month, by category.">
      {!data ? (
        <p className="muted">Loading…</p>
      ) : data.slices.length === 0 ? (
        <EmptyState icon="cart" title="No spending recorded this month" action={<Link className="btn btn-secondary btn-md" to="/spending">Add an expense</Link>}>
          Once you add expenses, you will see where the money went here.
        </EmptyState>
      ) : (
        <div className="stack">
          <p className="muted small">Total: <Amount cents={data.totalCents} /></p>
          <ul className="stack-sm" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {data.slices.map((slice) => (
              <li key={slice.id} className="stack-sm" style={{ gap: 'var(--space-1)' }}>
                <div className="row-between">
                  <span>{slice.name}</span>
                  <span className="muted small"><Amount cents={slice.cents} /> · {Math.round(slice.share * 100)}%</span>
                </div>
                <ProgressBar value={slice.share} label={`${slice.name} share of spending`} tone="blush" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Progress toward each active savings goal, highest priority first. */
export function GoalsCard() {
  const goals = useLiveQuery(async () => {
    const order = { high: 0, medium: 1, low: 2 } as const;
    return (await db.goals.toArray()).filter((g) => !g.archived).sort((a, b) => order[a.priority] - order[b.priority] || a.name.localeCompare(b.name));
  }, []);

  return (
    <Card title="Savings goals" actions={<Link to="/savings" className="small">All goals</Link>}>
      {!goals ? (
        <p className="muted">Loading…</p>
      ) : goals.length === 0 ? (
        <EmptyState icon="sprout" title="No goals yet" action={<Link className="btn btn-secondary btn-md" to="/savings">Add a goal</Link>}>
          A goal can be an emergency fund, a trip, or anything you are saving toward.
        </EmptyState>
      ) : (
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {goals.slice(0, 5).map((goal) => {
            const percent = Math.round(progress(goal.savedCents, goal.targetCents) * 100);
            return (
              <li key={goal.id} className="stack-sm" style={{ gap: 'var(--space-1)' }}>
                <div className="row-between">
                  <span>{goal.name}</span>
                  <span className="muted small">{percent}%</span>
                </div>
                <ProgressBar value={progress(goal.savedCents, goal.targetCents)} label={`${goal.name} progress`} />
                <span className="muted small"><Amount cents={goal.savedCents} /> of <Amount cents={goal.targetCents} /></span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

const ACTIONS: Array<{ to: string; label: string; icon: IconName }> = [
  { to: '/spending', label: 'Add expense', icon: 'cart' },
  { to: '/bills', label: 'Pay a bill', icon: 'receipt' },
  { to: '/savings', label: 'Add savings', icon: 'sprout' },
  { to: '/calendar', label: 'View calendar', icon: 'calendar' },
];

/** The same four places in the same order every time, so the dashboard stays predictable. */
export function QuickActions() {
  return (
    <nav aria-label="Quick actions" className="row">
      {ACTIONS.map((action) => (
        <Link key={action.to} to={action.to} className="btn btn-secondary btn-md">
          <Icon name={action.icon} size={18} />
          <span>{action.label}</span>
        </Link>
      ))}
    </nav>
  );
}
