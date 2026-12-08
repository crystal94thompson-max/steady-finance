import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/display';
import type { AllocationPart, BudgetRow, DebtProgressRow, SavingsRow, TrendPoint } from '../../finance/charts';
import { monthLabel } from '../../finance/period';
import type { Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';

/* Charts follow one system: series colours come from tokens (--series-*), text always uses text tokens,
   every chart has a table view, and hover or keyboard focus shows a tooltip. */

export const SERIES_VAR: Record<AllocationPart['key'] | 'rest', string> = {
  bills: 'var(--series-bills)',
  savings: 'var(--series-savings)',
  debts: 'var(--series-debt)',
  spending: 'var(--series-spending)',
  rest: 'var(--series-rest)',
};

interface Tip { x: number; y: number; content: ReactNode }

export function useTooltip() {
  const plotRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (target: Element, content: ReactNode) => {
    const plot = plotRef.current;
    if (!plot) return;
    const a = plot.getBoundingClientRect();
    const b = target.getBoundingClientRect();
    // Keep the tooltip inside the plot so it is never cut off at either edge.
    const half = Math.min(120, a.width / 2);
    const x = Math.min(Math.max(b.left - a.left + b.width / 2, half), a.width - half);
    setTip({ x, y: b.top - a.top, content });
  };
  const handlers = (content: ReactNode) => ({
    onMouseEnter: (e: React.MouseEvent) => show(e.currentTarget, content),
    onMouseLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent) => show(e.currentTarget, content),
    onBlur: () => setTip(null),
  });
  const node = tip ? (
    <div className="chart-tooltip" role="presentation" style={{ left: tip.x, top: tip.y }}>
      {tip.content}
    </div>
  ) : null;
  return { plotRef, handlers, node };
}

/** Chart wrapper: optional legend, the plot, and a "Show as table" switch. */
export function ChartFrame({ label, legend, table, children, note }: { label: string; legend?: Array<{ key: string; label: string; color: string; marker?: 'swatch' | 'tick' }>; table: ReactNode; children: ReactNode; note?: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  const tableId = useId();
  return (
    <figure className="chart" aria-label={label}>
      <div className="chart-toolbar">
        {legend && legend.length > 0 ? (
          <ul className="chart-legend" aria-label="Legend">
            {legend.map((item) => (
              <li key={item.key}>
                <span className={`legend-key legend-${item.marker ?? 'swatch'}`} style={{ background: item.color }} aria-hidden="true" />
                {item.label}
              </li>
            ))}
          </ul>
        ) : <span />}
        <Button size="sm" variant="ghost" icon={asTable ? 'chart' : 'list'} aria-pressed={asTable} aria-controls={tableId} onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show as chart' : 'Show as table'}
        </Button>
      </div>
      <div id={tableId}>{asTable ? <div className="chart-table-wrap" role="region" aria-label={`${label} (table)`} tabIndex={0}>{table}</div> : children}</div>
      {note && <figcaption className="muted small">{note}</figcaption>}
    </figure>
  );
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

// ---------------------------------------------------------------- income allocation (tall segmented bar)

export function AllocationChart({ income, parts, unallocated, overBy }: { income: Cents; parts: AllocationPart[]; unallocated: Cents; overBy: Cents }) {
  const { moneyText, settings } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const blocks = [...parts.map((p) => ({ key: p.key, label: p.label, amount: p.amount, color: SERIES_VAR[p.key], ink: `var(--ink-${p.key})` })),
    ...(unallocated > 0 ? [{ key: 'rest' as const, label: 'Not yet assigned', amount: unallocated, color: SERIES_VAR.rest, ink: 'var(--ink-rest)' }] : [])];
  const whole = Math.max(income, blocks.reduce((s, b) => s + b.amount, 0));
  const visible = blocks.filter((b) => b.amount > 0);
  const summary = visible.map((b) => `${b.label} ${moneyText(b.amount)} (${pct(b.amount, whole)}%)`).join(', ');
  return (
    <ChartFrame
      label="Where this month's income goes"
      legend={blocks.map((b) => ({ key: b.key, label: b.label, color: b.color }))}
      table={
        <table className="table compact">
          <thead><tr><th scope="col">Part</th><th scope="col" className="align-end">Amount</th><th scope="col" className="align-end">Share</th></tr></thead>
          <tbody>
            {blocks.map((b) => <tr key={b.key}><th scope="row">{b.label}</th><td className="align-end num">{moneyText(b.amount)}</td><td className="align-end num">{pct(b.amount, whole)}%</td></tr>)}
            <tr><th scope="row">Income this month</th><td className="align-end num">{moneyText(income)}</td><td /></tr>
          </tbody>
        </table>
      }
      note={overBy > 0 ? <>Planned and spent money is {moneyText(overBy)} more than this month’s income. The bar shows everything, so it is wider than income.</> : undefined}
    >
      <div className="chart-plot" ref={plotRef}>
        <div className="segbar" role="group" aria-label={`Income ${moneyText(income)}: ${summary || 'nothing assigned yet'}`}>
          {visible.map((b) => {
            const share = pct(b.amount, whole);
            return (
              <div
                key={b.key}
                className="segbar-part"
                role="img"
                style={{ flexGrow: b.amount, background: b.color, color: b.ink }}
                tabIndex={0}
                aria-label={`${b.label}: ${moneyText(b.amount)}, ${share}%`}
                {...handlers(<><strong>{b.label}</strong><span className="num">{moneyText(b.amount)} · {share}%</span></>)}
              >
                {share >= 9 && <span className="segbar-label num" aria-hidden="true">{settings.hideAmounts ? `${share}%` : `${share}%`}</span>}
              </div>
            );
          })}
        </div>
        {node}
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- budget vs actual

export function BudgetChart({ rows }: { rows: BudgetRow[] }) {
  const { moneyText } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const max = Math.max(1, ...rows.map((r) => Math.max(r.actual, r.budget ?? 0)));
  const status = (r: BudgetRow) => (r.budget == null ? 'No budget set' : r.actual > r.budget ? `Over by ${moneyText(r.actual - r.budget)}` : `${moneyText(r.budget - r.actual)} left`);
  return (
    <ChartFrame
      label="Budget compared with spending, by category"
      legend={[{ key: 'spent', label: 'Spent', color: 'var(--series-bills)' }, { key: 'budget', label: 'Budget', color: 'var(--text)', marker: 'tick' }]}
      table={
        <table className="table compact">
          <thead><tr><th scope="col">Category</th><th scope="col" className="align-end">Budget</th><th scope="col" className="align-end">Spent</th><th scope="col">Status</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id || 'none'}><th scope="row">{r.name}</th><td className="align-end num">{r.budget == null ? '—' : moneyText(r.budget)}</td><td className="align-end num">{moneyText(r.actual)}</td><td>{status(r)}</td></tr>)}</tbody>
        </table>
      }
    >
      <div className="chart-plot" ref={plotRef}>
        <ul className="hbars">
          {rows.map((r) => {
            const over = r.budget != null && r.actual > r.budget;
            return (
              <li key={r.id || 'none'} className="hbar-row">
                <div className="hbar-head">
                  <span className="hbar-name">{r.name}{r.isEssential && <span className="tag tag-optional">Essential</span>}</span>
                  <span className={`hbar-status small ${over ? 'is-over' : 'muted'}`}>{over && <span aria-hidden="true">▲ </span>}{status(r)}</span>
                </div>
                <div
                  className="hbar-track"
                  role="img"
                  tabIndex={0}
                  aria-label={`${r.name}: spent ${moneyText(r.actual)}${r.budget != null ? ` of ${moneyText(r.budget)} budget` : ''}. ${status(r)}.`}
                  {...handlers(<><strong>{r.name}</strong><span className="num">Spent {moneyText(r.actual)}</span>{r.budget != null && <span className="num">Budget {moneyText(r.budget)}</span>}</>)}
                >
                  <div className="hbar-fill" style={{ width: `${(r.actual / max) * 100}%` }} />
                  {r.budget != null && <div className="hbar-marker" style={{ left: `calc(${(r.budget / max) * 100}% - 1px)` }} />}
                </div>
              </li>
            );
          })}
        </ul>
        {node}
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- monthly spending trend

export function TrendChart({ points, selected }: { points: TrendPoint[]; selected: string }) {
  const { moneyText, settings } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const max = Math.max(1, ...points.map((p) => p.amount));
  const average = points.length ? Math.round(points.reduce((s, p) => s + p.amount, 0) / points.length) : 0;
  return (
    <ChartFrame
      label="Everyday spending by month"
      table={
        <table className="table compact">
          <thead><tr><th scope="col">Month</th><th scope="col" className="align-end">Everyday spending</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.month}><th scope="row">{monthLabel(p.month, settings.locale)}</th><td className="align-end num">{moneyText(p.amount)}</td></tr>)}</tbody>
        </table>
      }
      note={<>Six-month average: <span className="num">{moneyText(average)}</span>. Bills, debt payments, transfers and card payments are not included.</>}
    >
      <div className="chart-plot" ref={plotRef}>
        <div className="columns" role="list">
          {points.map((p) => (
            <div key={p.month} className={`column-slot ${p.month === selected ? 'is-selected' : ''}`} role="listitem">
              <div className="column-area">
                {p.month === selected && <span className="column-value num small" style={{ bottom: `calc(${(p.amount / max) * 100}% + 4px)` }}>{moneyText(p.amount)}</span>}
                <div
                  className="column-bar"
                  role="img"
                  style={{ height: `${Math.max(p.amount > 0 ? 2 : 0, (p.amount / max) * 100)}%` }}
                  tabIndex={0}
                  aria-label={`${monthLabel(p.month, settings.locale)}: ${moneyText(p.amount)}`}
                  {...handlers(<><strong>{monthLabel(p.month, settings.locale)}</strong><span className="num">{moneyText(p.amount)}</span></>)}
                />
              </div>
              <span className="column-label small" aria-hidden="true">{monthLabel(p.month, settings.locale, 'short')}</span>
            </div>
          ))}
        </div>
        {node}
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- progress meters

function Meter({ value, label, color }: { value: number; label: string; color: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}%`} style={{ ['--meter-color' as string]: color }}>
      <div className="meter-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

export function DebtProgressList({ rows }: { rows: DebtProgressRow[] }) {
  const { moneyText } = useSettings();
  if (rows.length === 0) return <EmptyState icon="scale" title="No debts added">If you owe money on a card or loan, add it on the Debt Management page to track payoff progress here.</EmptyState>;
  return (
    <ChartFrame
      label="Debt repayment progress"
      table={
        <table className="table compact">
          <thead><tr><th scope="col">Debt</th><th scope="col" className="align-end">Starting</th><th scope="col" className="align-end">Paid off</th><th scope="col" className="align-end">Still owed</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><th scope="row">{r.name}</th>{r.pending ? <td colSpan={3} className="align-end">{r.pending}</td> : <><td className="align-end num">{moneyText(r.starting)}</td><td className="align-end num">{moneyText(r.paid)}</td><td className="align-end num">{moneyText(r.balance)}</td></>}</tr>)}</tbody>
        </table>
      }
      note={rows.some((r) => r.estimated) ? 'Where no starting balance is saved, progress counts from payments recorded here.' : undefined}
    >
      <ul className="meter-list">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="meter-head"><span className="meter-name">{r.name}</span><span className="num small">{r.pending ?? `${Math.round(r.progress * 100)}% paid off`}</span></div>
            {r.pending ? <p className="muted small">{r.pending.startsWith('Balance') ? 'Add the balance on the Debt page to see progress.' : 'No payments due yet.'}</p> : (
              <>
                <Meter value={r.progress} label={`${r.name} paid off`} color="var(--series-debt)" />
                <p className="muted small num">{moneyText(r.balance)} still owed of {moneyText(r.starting)}</p>
              </>
            )}
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}

export function SavingsProgressList({ rows }: { rows: SavingsRow[] }) {
  const { moneyText, date } = useSettings();
  if (rows.length === 0) return <EmptyState icon="sprout" title="No savings goals yet">Add a goal, like an emergency fund, on the Savings &amp; Goals page to see progress here.</EmptyState>;
  return (
    <ChartFrame
      label="Savings goal progress"
      table={
        <table className="table compact">
          <thead><tr><th scope="col">Goal</th><th scope="col" className="align-end">Saved</th><th scope="col" className="align-end">Target</th><th scope="col" className="align-end">Monthly plan</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><th scope="row">{r.name}</th><td className="align-end num">{moneyText(r.saved)}</td><td className="align-end num">{moneyText(r.target)}</td><td className="align-end num">{r.monthly == null ? '—' : moneyText(r.monthly)}</td></tr>)}</tbody>
        </table>
      }
    >
      <ul className="meter-list">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="meter-head"><span className="meter-name">{r.name}{r.status === 'paused' ? <span className="muted small"> (paused)</span> : null}</span><span className="num small">{r.target > 0 ? `${Math.round(r.progress * 100)}%` : 'No target yet'}</span></div>
            {r.target > 0 ? (
              <>
                <Meter value={r.progress} label={`${r.name} saved`} color="var(--series-savings)" />
                <p className="muted small num">{moneyText(r.saved)} of {moneyText(r.target)}{r.targetDate ? ` · by ${date(r.targetDate)}` : ''}</p>
              </>
            ) : <p className="muted small num">{moneyText(r.saved)} saved · set a target on the Savings page</p>}
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}
