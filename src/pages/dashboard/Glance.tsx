import { Link } from 'react-router-dom';
import { Amount } from '../../components/display';
import { Icon, type IconName } from '../../components/Icon';
import type { Obligation } from '../../finance/obligations';
import type { MonthlyOverview } from '../../finance/overview';
import type { SafeToSpendResult } from '../../finance/safeToSpend';
import type { Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';

interface Tile {
  key: string;
  label: string;
  icon: IconName;
  to: string;
  value: Cents | null;
  /** Shown instead of an amount when there is nothing to count yet. */
  empty?: string;
  hint: string;
  tone?: 'attention';
}

/**
 * Four quick-glance figures above the dashboard sections. Each one is a link to the page with the detail,
 * so the summary never has to carry everything. Words, not colour, say when something needs a look.
 */
export function GlanceStrip({ safe, obligations, overview, monthName }: { safe: SafeToSpendResult; obligations: Obligation[]; overview: MonthlyOverview; monthName: string }) {
  const { date } = useSettings();
  const due = obligations.filter((o) => o.kind !== 'payday' && (o.group === 'overdue' || o.group === 'today' || o.group === 'week'));
  const overdue = due.filter((o) => o.group === 'overdue').length;
  const dueTotal = due.reduce((sum, o) => sum + (o.amountCents ?? 0), 0);
  const safeKnown = safe.status === 'complete' || safe.status === 'estimate';

  const tiles: Tile[] = [
    {
      key: 'safe', label: 'Safe to spend now', icon: 'wallet', to: '/paycheck',
      value: safeKnown ? safe.amount : null, empty: safe.status === 'empty' ? 'Not set up yet' : 'More details needed',
      hint: safeKnown ? `Until ${date(safe.until, 'short')}${safe.status === 'estimate' ? ' · estimate' : ''}` : 'See the Safe to spend section',
      tone: safeKnown && safe.amount < 0 ? 'attention' : undefined,
    },
    {
      key: 'due', label: 'Due in the next 7 days', icon: 'calendar', to: '/bills',
      value: due.length ? dueTotal : null, empty: 'Nothing due',
      hint: due.length ? `${due.length} ${due.length === 1 ? 'payment' : 'payments'}${overdue ? ` · ${overdue} overdue` : ''}` : 'You are clear for the week',
      tone: overdue ? 'attention' : undefined,
    },
    { key: 'spent', label: `Spent in ${monthName}`, icon: 'cart', to: '/spending', value: overview.spending, hint: 'Everyday spending' },
    {
      key: 'saved', label: `Saved in ${monthName}`, icon: 'piggy', to: '/savings', value: overview.savings.contributedThisMonth,
      hint: 'Added to savings goals',
    },
  ];

  return (
    <section className="glance" aria-labelledby="glance-heading">
      <h2 id="glance-heading" className="visually-hidden">At a glance</h2>
      <ul className="glance-list">
        {tiles.map((t) => (
          <li key={t.key}>
            <Link className={`glance-tile${t.tone ? ` is-${t.tone}` : ''}`} to={t.to}>
              <span className="glance-label"><Icon name={t.icon} size={16} /> {t.label}</span>
              <span className="glance-value">{t.value === null ? <span className="glance-empty">{t.empty}</span> : <Amount cents={t.value} />}</span>
              <span className="glance-hint">{t.tone === 'attention' && <><Icon name="alert" size={14} /> <span className="visually-hidden">Needs a look: </span></>}{t.hint}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
