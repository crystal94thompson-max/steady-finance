import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Icon } from '../../components/Icon';
import type { FinanceData } from '../../finance/data';
import type { ReportBundle } from '../../finance/reports/bundle';
import { withStates } from '../../finance/reports/insights';
import { simpleSummary, type SummaryItem } from '../../finance/reports/summary';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

function Items({ items, empty }: { items: SummaryItem[]; empty: string }) {
  if (!items.length) return <p className="muted small">{empty}</p>;
  return (
    <ul className="rp-simple-list">
      {items.map((i) => <li key={i.text}>{i.href ? <Link to={i.href}>{i.text}</Link> : i.text}</li>)}
    </ul>
  );
}

/**
 * The short summary: three sections, never more than three lines each, and one next step. Built
 * from the same figures as the detailed report.
 */
export function SimpleView({ data, b, onDetailed }: { data: FinanceData; b: ReportBundle; onDetailed: () => void }) {
  const { moneyText } = useSettings();
  const insights = withStates(b.insights, data.insightStates);
  const s = simpleSummary({ data, range: b.range, today: todayISO(), income: b.income, spending: b.spending, budgets: b.budgets, insights, reviews: data.monthlyReviews, money: moneyText });
  return (
    <div className="rp-simple stack" aria-label="Summary">
      <Card title="What went well" headingLevel={2} className="rp-simple-card rp-well">
        <Items items={s.wentWell} empty="Nothing to note yet for this period. Recording income, savings and payments fills this in." />
      </Card>
      <Card title="What needs attention" headingLevel={2} className="rp-simple-card rp-attention">
        <Items items={s.needsAttention} empty="Nothing needs attention right now." />
      </Card>
      <Card title="What to do next" headingLevel={2} className="rp-simple-card rp-next">
        {s.next ? (
          <div className="stack-sm">
            <p className="rp-next-title"><Icon name="sparkle" size={18} /> <strong>{s.next.title}</strong></p>
            <p className="small">{s.next.detail}</p>
            <p><Link className="btn btn-primary btn-sm" to={s.next.href}>{s.next.linkLabel}</Link></p>
          </div>
        ) : <p className="small">Nothing is waiting. You are up to date.</p>}
      </Card>
      <p className="no-print"><Button variant="ghost" size="sm" icon="list" onClick={onDetailed}>Show the detailed report</Button></p>
    </div>
  );
}
