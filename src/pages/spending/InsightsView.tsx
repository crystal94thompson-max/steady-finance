import { useState } from 'react';
import { Amount, StatCard } from '../../components/display';
import { SegmentedControl, Select } from '../../components/fields';
import type { FinanceData } from '../../finance/data';
import { addMonthsToKey, monthLabel, monthRange } from '../../finance/period';
import {
  averageDaily, budgetStatuses, byCategory, byDay, byMerchant, byMonth, byNecessity, byPlanned, bySource, byWeek, comparePeriods, debtCosts, mapById, previousRange,
  RANGE_LABELS, rangeFor, spendingRows, totalsOf, type Bucket, type Totals,
} from '../../finance/spending';
import { daysBetween, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { CategoryDot, useSpendingPrefs } from './spendingUi';

const RANGES = ['this-month', 'last-month', 'last-30', 'this-week', 'this-year'] as const;

/** A thin bar: cleared amount solid, pending amount lighter. Numbers are always shown beside it. */
function Bar({ cleared, pending, max }: { cleared: number; pending: number; max: number }) {
  const pct = (v: number) => `${max > 0 ? Math.max(0, (v / max) * 100) : 0}%`;
  return (
    <span className="insight-bar" aria-hidden="true">
      <span className="insight-bar-cleared" style={{ width: pct(cleared) }} />
      {pending > 0 && <span className="insight-bar-pending" style={{ width: pct(pending) }} />}
    </span>
  );
}

function BucketTable({ caption, rows, label }: { caption: string; rows: Array<Bucket & { name: React.ReactNode }>; label: string }) {
  const max = Math.max(0, ...rows.map((r) => r.cleared + r.pending));
  const total = rows.reduce((s, r) => s + r.cleared + r.pending, 0);
  return (
    <div className="chart-table-wrap" role="region" aria-label={caption} tabIndex={0}><table className="report-table insight-table">
      <caption className="visually-hidden">{caption}</caption>
      <thead><tr><th scope="col">{label}</th><th scope="col" className="insight-bar-col"><span className="visually-hidden">Bar</span></th><th scope="col">Spent</th><th scope="col">Pending</th><th scope="col">Share</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row">{r.name}</th>
            <td className="insight-bar-col"><Bar cleared={r.cleared} pending={r.pending} max={max} /></td>
            <td><Amount cents={r.cleared} /></td>
            <td>{r.pending ? <Amount cents={r.pending} /> : <span className="muted">—</span>}</td>
            <td className="num">{total > 0 ? `${Math.round(((r.cleared + r.pending) / total) * 100)}%` : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function SplitTable({ caption, parts }: { caption: string; parts: Array<{ key: string; label: string; totals: Totals }> }) {
  return <BucketTable caption={caption} label="Type" rows={parts.filter((p) => p.totals.total !== 0).map((p) => ({ key: p.key, name: p.label, cleared: p.totals.cleared, pending: p.totals.pending }))} />;
}

export function InsightsView({ data }: { data: FinanceData }) {
  const { settings, date } = useSettings();
  const [prefs] = useSpendingPrefs();
  const today = todayISO();
  const [rangeKey, setRangeKey] = useState<(typeof RANGES)[number]>('this-month');
  const range = rangeFor(rangeKey, today, settings.weekStartsOn);
  const length = daysBetween(range.start, range.end) + 1;
  const [timeBy, setTimeBy] = useState<'day' | 'week' | 'month'>(length > 62 ? 'month' : length > 14 ? 'week' : 'day');
  const rows = spendingRows(data.transactions, data.categories, range.start, range.end);
  // A calendar month is compared with the month before; other ranges with the same number of days before.
  const isMonth = range.start.endsWith('-01') && monthRange(range.start.slice(0, 7)).end === range.end;
  const prev = isMonth ? monthRange(addMonthsToKey(range.start.slice(0, 7), -1)) : previousRange(range.start, range.end);
  const prevRows = spendingRows(data.transactions, data.categories, prev.start, prev.end);
  const totals = totalsOf(rows);
  const comparison = comparePeriods(rows, prevRows);
  const cats = mapById(data.categories);
  const catName = (id: string) => (id ? cats.get(id)?.name ?? 'No category' : 'No category');
  const time = timeBy === 'day' ? byDay(rows) : timeBy === 'week' ? byWeek(rows, settings.weekStartsOn) : byMonth(rows);
  const merchants = byMerchant(rows).slice(0, 10);
  const necessity = byNecessity(rows);
  const planned = byPlanned(rows);
  const source = bySource(rows);
  const debt = debtCosts(data.transactions, range.start, range.end);
  const largest = byCategory(rows)[0];
  const thisMonth = today.slice(0, 7);
  const trend = Array.from({ length: 6 }, (_, i) => addMonthsToKey(thisMonth, i - 5)).map((m) => {
    const r = monthRange(m);
    const t = totalsOf(spendingRows(data.transactions, data.categories, r.start, r.end));
    return { key: m, name: monthLabel(m, settings.locale, 'short'), cleared: t.cleared, pending: t.pending };
  });
  const budgets = budgetStatuses(data, { today, weekStartsOn: settings.weekStartsOn, warnAtBps: prefs.warnAtBps });
  const timeLabel = (key: string) => (timeBy === 'month' ? monthLabel(key, settings.locale, 'short') : timeBy === 'week' ? `Week of ${date(key)}` : date(key));

  return (
    <section className="stack" aria-labelledby="insights-heading">
      <div className="section-head">
        <h2 id="insights-heading" className="section-title">Spending insights</h2>
        <Select label="Period" value={rangeKey} onChange={(v) => { setRangeKey(v as typeof rangeKey); }} options={RANGES.map((k) => ({ value: k, label: RANGE_LABELS[k] }))} />
      </div>
      <p className="muted small">{date(range.start)} – {date(range.end)}. Pending entries are shown apart from cleared ones. Transfers, card repayments and savings moves are never counted. For debt payments, only interest counts.</p>
      <div className="grid grid-stats" aria-label="Spending totals">
        <StatCard label="Spent" icon="cart" value={<Amount cents={totals.cleared} />} hint={totals.pending ? <><Amount cents={totals.pending} /> more is pending</> : 'Cleared entries'} />
        <StatCard label="Average per day" icon="calendar" value={<Amount cents={averageDaily(rows, range.start, range.end, today)} />} hint="Days so far, pending included" />
        <StatCard label="Compared with the period before" icon="chart" value={<Amount cents={comparison.changeCents} signDisplay="exceptZero" />}
          hint={<>Before: <Amount cents={comparison.previous.total} /> ({date(prev.start)} – {date(prev.end)})</>} />
        <StatCard label="Largest category" icon="list" value={largest ? catName(largest.key) : '—'} hint={largest ? <Amount cents={largest.cleared + largest.pending} /> : 'No spending yet'} />
      </div>

      {rows.length === 0 ? <p className="muted">No spending in this period yet.</p> : (
        <div className="report-grid">
          <section className="card" aria-labelledby="ins-cat">
            <h3 id="ins-cat" className="section-subtitle">By category</h3>
            <BucketTable caption="Spending by category" label="Category" rows={byCategory(rows).map((b) => ({ ...b, name: <span className="row-inline"><CategoryDot category={cats.get(b.key)} />{catName(b.key)}</span> }))} />
          </section>
          <section className="card" aria-labelledby="ins-time">
            <div className="section-head">
              <h3 id="ins-time" className="section-subtitle">Over time</h3>
              <SegmentedControl label="Group by" value={timeBy} onChange={setTimeBy} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
            </div>
            <BucketTable caption="Spending over time" label={timeBy === 'day' ? 'Day' : timeBy === 'week' ? 'Week' : 'Month'} rows={time.map((b) => ({ ...b, name: timeLabel(b.key) }))} />
          </section>
          <section className="card" aria-labelledby="ins-merchant">
            <h3 id="ins-merchant" className="section-subtitle">Top merchants</h3>
            <BucketTable caption="Spending by merchant" label="Merchant" rows={merchants.map((m) => ({ ...m, name: <>{m.label} <span className="muted small">({m.count})</span></> }))} />
          </section>
          <section className="card" aria-labelledby="ins-kind">
            <h3 id="ins-kind" className="section-subtitle">Essential and discretionary</h3>
            <SplitTable caption="Essential and discretionary spending" parts={[{ key: 'e', label: 'Essential', totals: necessity.essential }, { key: 'd', label: 'Discretionary', totals: necessity.discretionary }, { key: 'u', label: 'Not marked', totals: necessity.unset }]} />
            <h3 className="section-subtitle">Planned and unplanned</h3>
            <SplitTable caption="Planned and unplanned spending" parts={[{ key: 'p', label: 'Planned', totals: planned.planned }, { key: 'n', label: 'Unplanned', totals: planned.unplanned }, { key: 'u', label: 'Not marked', totals: planned.unset }]} />
            <p className="muted small">Entries count as essential when you mark them, or when their category is essential. Bill and subscription payments count as planned.</p>
          </section>
          <section className="card" aria-labelledby="ins-source">
            <h3 id="ins-source" className="section-subtitle">Everyday and recurring</h3>
            <SplitTable caption="Everyday and recurring spending" parts={[{ key: 'ev', label: 'Everyday', totals: source.everyday }, { key: 'b', label: 'Bills', totals: source.bill }, { key: 's', label: 'Subscriptions', totals: source.subscription }, { key: 'd', label: 'Debt interest', totals: source.debt }]} />
            <dl className="occ-facts">
              <div><dt>Debt principal paid (not spending)</dt><dd><Amount cents={debt.principalCents} /></dd></div>
              <div><dt>Interest in debt payments</dt><dd><Amount cents={debt.interestCents} /></dd></div>
              <div><dt>Interest and fees charged to accounts</dt><dd><Amount cents={debt.chargedInterestCents} /></dd></div>
            </dl>
            <p className="muted small">Each payment is counted once: a bill or subscription payment is the transaction you recorded, not the bill as well.</p>
          </section>
          <section className="card" aria-labelledby="ins-compare">
            <h3 id="ins-compare" className="section-subtitle">Change from the period before</h3>
            <div className="chart-table-wrap" role="region" aria-labelledby="ins-compare" tabIndex={0}><table className="report-table">
              <thead><tr><th scope="col">Category</th><th scope="col">Before</th><th scope="col">Now</th><th scope="col">Change</th></tr></thead>
              <tbody>
                {comparison.categories.slice(0, 8).map((c) => (
                  <tr key={c.categoryId}><th scope="row">{catName(c.categoryId)}</th><td><Amount cents={c.previous} /></td><td><Amount cents={c.current} /></td><td><Amount cents={c.change} signDisplay="exceptZero" /></td></tr>
                ))}
              </tbody>
            </table></div>
          </section>
        </div>
      )}

      <div className="report-grid">
        <section className="card" aria-labelledby="ins-trend">
          <h3 id="ins-trend" className="section-subtitle">Last six months</h3>
          <BucketTable caption="Spending in each of the last six months" label="Month" rows={trend} />
        </section>
        {budgets.length > 0 && (
          <section className="card" aria-labelledby="ins-budget">
            <h3 id="ins-budget" className="section-subtitle">Budget and actual (this period)</h3>
            <div className="chart-table-wrap" role="region" aria-labelledby="ins-budget" tabIndex={0}><table className="report-table">
              <thead><tr><th scope="col">Category</th><th scope="col">Budget</th><th scope="col">Spent</th><th scope="col">Pending</th><th scope="col">Projected (estimate)</th></tr></thead>
              <tbody>
                {budgets.map((b) => (
                  <tr key={b.category.id}><th scope="row">{b.category.name}</th><td><Amount cents={b.budgetedCents} /></td><td><Amount cents={b.actualCents} /></td><td><Amount cents={b.pendingCents} /></td><td><Amount cents={b.projectedCents} /></td></tr>
                ))}
              </tbody>
            </table></div>
          </section>
        )}
      </div>
    </section>
  );
}
