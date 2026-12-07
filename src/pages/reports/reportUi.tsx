import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import type { ReportsPrefs } from '../../db/settings';
import type { IncomeNature, Transaction } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { monthLabel } from '../../finance/period';
import { INCOME_NATURE_LABELS, incomeNature, type Bucket, type TrendPoint } from '../../finance/reports/areas';
import { changeText } from '../../finance/reports/bundle';
import { setIncomeType } from '../../finance/reports/reportActions';
import type { Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { ChartFrame, useTooltip } from '../dashboard/charts';
import { useUndoToast } from '../calendar/EventDetails';

/** Report preferences, saved in settings. */
export function useReportPrefs(): [ReportsPrefs, (patch: Partial<ReportsPrefs>) => void] {
  const { settings, update } = useSettings();
  return [settings.reports, (patch) => void update({ reports: patch })];
}

/** What the drill-down shows: a title and the transactions (or entries) behind a figure. */
export interface DrillRequest { title: string; ids: string[]; note?: string; /** Amounts as counted in spending (debt payments: interest only). */ spending?: boolean }

/** A figure with its label, and optionally how it compares with the other period. */
export function Figure({ label, cents, before, hint, onOpen, emphasis }: { label: string; cents: Cents; before?: Cents | null; hint?: ReactNode; onOpen?: () => void; emphasis?: boolean }) {
  const { money, moneyText } = useSettings();
  const value = <span className={`rp-figure-value num ${emphasis ? 'is-big' : ''}`}>{money(cents)}</span>;
  return (
    <div className="rp-figure">
      <dt>{label}</dt>
      <dd>
        {onOpen ? <button type="button" className="rp-link-button" onClick={onOpen} aria-label={`${label}: ${moneyText(cents)}. Show the records`}>{value}</button> : value}
        {before != null && <span className="rp-compare small">{changeText(cents, before, moneyText)}</span>}
        {hint && <span className="muted small">{hint}</span>}
      </dd>
    </div>
  );
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/**
 * Horizontal bars for a breakdown. Each bar is a button: it opens the transactions behind it.
 * The list stays in the order given (largest first); colour is one series hue for every bar.
 */
export function BarList({ label, buckets, total, onOpen, chart = true, limit = 8, note }: { label: string; buckets: Bucket[]; total: Cents; onOpen?: (b: Bucket) => void; chart?: boolean; limit?: number; note?: ReactNode }) {
  const { moneyText } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const shown = buckets.slice(0, limit);
  const max = Math.max(1, ...shown.map((b) => Math.abs(b.cents)));
  const table = (
    <table className="table compact">
      <caption className="visually-hidden">{label}</caption>
      <thead><tr><th scope="col">Item</th><th scope="col" className="align-end">Amount</th><th scope="col" className="align-end">Share</th><th scope="col" className="align-end">Entries</th></tr></thead>
      <tbody>
        {buckets.map((b) => (
          <tr key={b.key}>
            <th scope="row">{onOpen ? <button type="button" className="rp-link-button" onClick={() => onOpen(b)}>{b.label}</button> : b.label}</th>
            <td className="align-end num">{moneyText(b.cents)}</td><td className="align-end num">{pct(b.cents, total)}%</td><td className="align-end num">{b.count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  if (!buckets.length) return <p className="muted small">Nothing recorded in this period.</p>;
  if (!chart) return <div className="chart-table-wrap" role="region" aria-label={label} tabIndex={0}>{table}</div>;
  return (
    <ChartFrame label={label} table={table} note={note ?? (buckets.length > limit ? `Showing the largest ${limit} of ${buckets.length}. The table lists all.` : undefined)}>
      <div className="chart-plot" ref={plotRef}>
        <ul className="hbars rp-bars">
          {shown.map((b) => {
            const text = `${b.label}: ${moneyText(b.cents)}, ${pct(b.cents, total)}%`;
            const bar = <div className="hbar-fill" style={{ width: `${(Math.max(0, b.cents) / max) * 100}%` }} />;
            return (
              <li key={b.key} className="hbar-row">
                <div className="hbar-head">
                  <span className="hbar-name">{b.label}</span>
                  <span className="hbar-status small num">{moneyText(b.cents)} · {pct(b.cents, total)}%</span>
                </div>
                {onOpen ? (
                  <button type="button" className="hbar-track rp-bar-button" aria-label={`${text}. Show the ${b.count} ${b.count === 1 ? 'entry' : 'entries'}`} onClick={() => onOpen(b)} {...handlers(<><strong>{b.label}</strong><span className="num">{moneyText(b.cents)}</span><span>{b.count} {b.count === 1 ? 'entry' : 'entries'}, select to see them</span></>)}>{bar}</button>
                ) : (
                  <div className="hbar-track" role="img" tabIndex={0} aria-label={text} {...handlers(<><strong>{b.label}</strong><span className="num">{moneyText(b.cents)}</span></>)}>{bar}</div>
                )}
              </li>
            );
          })}
        </ul>
        {node}
      </div>
    </ChartFrame>
  );
}

/** Month name only ("Dec"); the year is in the tooltip and the table. */
function shortMonth(month: string, locale?: string) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(y, m - 1, 1));
}

/** Monthly columns (oldest first). Columns with records open them when selected. */
export function MonthColumns({ label, points, selected, onOpen, chart = true, note, valueLabel = 'Amount' }: { label: string; points: TrendPoint[]; selected?: string; onOpen?: (p: TrendPoint) => void; chart?: boolean; note?: ReactNode; valueLabel?: string }) {
  const { moneyText, settings } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const max = Math.max(1, ...points.map((p) => Math.abs(p.cents)));
  const table = (
    <table className="table compact">
      <caption className="visually-hidden">{label}</caption>
      <thead><tr><th scope="col">Month</th><th scope="col" className="align-end">{valueLabel}</th></tr></thead>
      <tbody>{points.map((p) => <tr key={p.month}><th scope="row">{monthLabel(p.month, settings.locale)}</th><td className="align-end num">{moneyText(p.cents)}</td></tr>)}</tbody>
    </table>
  );
  if (!chart) return <div className="chart-table-wrap" role="region" aria-label={label} tabIndex={0}>{table}</div>;
  return (
    <ChartFrame label={label} table={table} note={note}>
      <div className="chart-plot" ref={plotRef}>
        <div className="columns" role="list">
          {points.map((p, i) => {
            const name = `${monthLabel(p.month, settings.locale)}: ${moneyText(p.cents)}`;
            const style = { height: `${Math.max(p.cents !== 0 ? 2 : 0, (Math.abs(p.cents) / max) * 100)}%` };
            const tip = handlers(<><strong>{monthLabel(p.month, settings.locale)}</strong><span className="num">{moneyText(p.cents)}</span></>);
            return (
              <div key={p.month} className={`column-slot ${p.month === selected ? 'is-selected' : ''}`} role="listitem">
                <div className="column-area">
                  {onOpen && p.ids?.length
                    ? <button type="button" className={`column-bar rp-column-button ${p.cents < 0 ? 'is-negative' : ''}`} style={style} aria-label={`${name}. Show the records`} onClick={() => onOpen(p)} {...tip} />
                    : <div className={`column-bar ${p.cents < 0 ? 'is-negative' : ''}`} role="img" style={style} tabIndex={0} aria-label={name} {...tip} />}
                </div>
                <span className={`column-label small ${i % 2 === (points.length - 1) % 2 ? '' : 'rp-label-alt'}`} aria-hidden="true">{shortMonth(p.month, settings.locale)}</span>
              </div>
            );
          })}
        </div>
        {node}
      </div>
    </ChartFrame>
  );
}

const NATURE_OPTIONS = (Object.keys(INCOME_NATURE_LABELS) as IncomeNature[]).map((k) => ({ value: k, label: INCOME_NATURE_LABELS[k] }));

/** The transactions (or savings entries) behind a figure. */
export function DrillDown({ data, request, onClose }: { data: FinanceData; request: DrillRequest | null; onClose: () => void }) {
  const { money, date } = useSettings();
  const withUndo = useUndoToast();
  const rows = useMemo(() => {
    if (!request) return [];
    const ids = new Set(request.ids);
    const accounts = new Map(data.accounts.map((a) => [a.id, a.name]));
    const cats = new Map(data.categories.map((c) => [c.id, c.name]));
    const goals = new Map(data.goals.map((g) => [g.id, g.name]));
    const txs = data.transactions.filter((t) => ids.has(t.id)).map((t) => ({ id: t.id, date: t.date, text: t.description || 'No description', where: t.accountId ? accounts.get(t.accountId) ?? '' : '', what: t.categoryId ? cats.get(t.categoryId) ?? '' : kindLabel(t), cents: signed(t, Boolean(request.spending)), tx: t }));
    const entries = data.goalContributions.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, date: e.date, text: goals.get(e.goalId) ?? 'Savings goal', where: e.accountId ? accounts.get(e.accountId) ?? '' : '', what: 'Savings entry', cents: e.amountCents, tx: null as Transaction | null }));
    return [...txs, ...entries].sort((a, b) => b.date.localeCompare(a.date));
  }, [data, request]);
  const total = rows.reduce((s, r) => s + r.cents, 0);
  return (
    <Modal open={Boolean(request)} title={request?.title ?? ''} description={request?.note} onClose={onClose} size="lg" footer={<Button onClick={onClose}>Close</Button>}>
      {rows.length === 0 ? <p className="muted">No records.</p> : (
        <div className="chart-table-wrap" role="region" aria-label="Records" tabIndex={0}>
          <table className="table compact rp-drill">
            <caption className="visually-hidden">{request?.title}</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Account</th><th scope="col">Category or type</th><th scope="col" className="align-end">Amount</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{date(r.date)}</td>
                  <th scope="row">{r.text}</th>
                  <td>{r.where || '—'}</td>
                  <td>
                    {r.tx?.kind === 'income' ? (
                      <label className="rp-inline-select">
                        <span className="visually-hidden">What this money is</span>
                        <select className="input select" value={incomeNature(r.tx)} onChange={(e) => void withUndo(() => setIncomeType(r.tx!.id, e.target.value as IncomeNature))}>
                          {NATURE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      </label>
                    ) : r.what || '—'}
                  </td>
                  <td className="align-end num">{money(r.cents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row" colSpan={4}>Total ({rows.length} {rows.length === 1 ? 'record' : 'records'})</th><td className="align-end num">{money(total)}</td></tr></tfoot>
          </table>
        </div>
      )}
      <p className="small"><Link to="/spending" onClick={onClose}>Open Spending to change these transactions</Link></p>
    </Modal>
  );
}

function kindLabel(t: Transaction): string {
  switch (t.kind) {
    case 'income': return INCOME_NATURE_LABELS[incomeNature(t)];
    case 'refund': return 'Refund';
    case 'transfer': return 'Transfer';
    case 'interest': return 'Interest or fee';
    case 'adjustment': return 'Balance correction';
    default: return 'No category';
  }
}

/** Refunds show as negative, so totals match the report. */
function signed(t: Transaction, spendingOnly: boolean): Cents {
  if (t.kind === 'refund') return -t.amountCents;
  // In spending, a debt payment counts only its interest part.
  if (spendingOnly && t.linkedTable === 'debts' && t.kind === 'expense') return Math.min(t.amountCents, t.interestCents ?? 0);
  return t.amountCents;
}
