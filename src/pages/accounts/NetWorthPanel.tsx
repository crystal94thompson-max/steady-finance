import { useMemo } from 'react';
import { StatCard } from '../../components/display';
import type { FinanceData } from '../../finance/data';
import { computeNetWorth, netWorthHistory, type NetWorthPoint } from '../../finance/netWorth';
import { monthKeyOf, monthLabel } from '../../finance/period';
import { today } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { ChartFrame, useTooltip } from '../dashboard/charts';

/**
 * Net worth: what you own minus what you owe. Liquid cash is shown apart from investments and
 * retirement, and available credit is shown on its own because it is not money you have.
 */
export function NetWorthPanel({ data }: { data: Pick<FinanceData, 'accounts' | 'transactions'> }) {
  const { moneyText } = useSettings();
  const now = today();
  const summary = useMemo(() => computeNetWorth(data), [data]);
  const history = useMemo(() => netWorthHistory(data, monthKeyOf(now), now, 12).filter((p) => p.accounts > 0), [data, now]);

  return (
    <div className="stack">
      <div className="networth-hero">
        <span className="small muted">Net worth</span>
        <strong className="hero-figure num">{moneyText(summary.net)}</strong>
        <span className="small muted">
          <span className="num">{moneyText(summary.assets)}</span> you own − <span className="num">{moneyText(summary.liabilities)}</span> you owe
          {summary.unknownCount > 0 && <> · {summary.unknownCount} {summary.unknownCount === 1 ? 'account has' : 'accounts have'} no balance yet and {summary.unknownCount === 1 ? 'is' : 'are'} not counted</>}
        </span>
      </div>
      <div className="grid grid-stats">
        <StatCard icon="wallet" label="Cash and savings" value={moneyText(summary.liquid)} hint="Checking, cash and savings" />
        <StatCard icon="chart" label="Investments" value={moneyText(summary.investments)} />
        <StatCard icon="sprout" label="Retirement" value={moneyText(summary.retirement)} />
        <StatCard icon="scale" label="Owed" value={moneyText(summary.liabilities)} hint="Cards, loans and credit" />
        <StatCard icon="card" label="Available credit" value={summary.creditAvailable === null ? '—' : moneyText(summary.creditAvailable)} hint="Not part of net worth" />
      </div>
      {history.length >= 2 ? <NetWorthChart points={history} /> : <p className="small muted">A trend appears here once there is more than one month of history.</p>}
    </div>
  );
}

/** Two or three round gridline values that cover the data, so the line uses the full height. */
export function niceTicks(lo: number, hi: number): number[] {
  if (lo === hi) { lo -= Math.max(100, Math.abs(lo) * 0.05); hi += Math.max(100, Math.abs(hi) * 0.05); }
  const raw = (hi - lo) / 2;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = start; v < hi + step; v += step) ticks.push(v);
  return ticks;
}

const W = 600;
const H = 180;
const PAD = { top: 0, right: 12, bottom: 0, left: 12 };

export function NetWorthChart({ points }: { points: NetWorthPoint[] }) {
  const { moneyText, settings } = useSettings();
  const { plotRef, handlers, node } = useTooltip();
  const values = points.map((p) => p.net);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const min = ticks[0];
  const max = ticks[ticks.length - 1];
  const span = max - min || 1;
  const x = (i: number) => PAD.left + (i / Math.max(1, points.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - min) / span) * (H - PAD.top - PAD.bottom);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.net).toFixed(1)}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const change = last.net - first.net;
  return (
    <ChartFrame
      label="Net worth by month"
      table={
        <table className="table compact">
          <thead><tr><th scope="col">Month</th><th scope="col" className="align-end">Own</th><th scope="col" className="align-end">Owe</th><th scope="col" className="align-end">Net worth</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.month}><th scope="row">{monthLabel(p.month, settings.locale)}</th><td className="align-end num">{moneyText(p.assets)}</td><td className="align-end num">{moneyText(p.liabilities)}</td><td className="align-end num">{moneyText(p.net)}</td></tr>)}</tbody>
        </table>
      }
      note={<>Change since {monthLabel(first.month, settings.locale)}: <span className="num">{settings.hideAmounts ? 'Hidden' : `${change >= 0 ? '+' : '−'}${moneyText(Math.abs(change))}`}</span>. Worked out from your entries at the end of each month.</>}
    >
      <div className="chart-plot networth-plot" ref={plotRef}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="line-svg" aria-hidden="true">
          {ticks.map((t) => <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} className={t === 0 ? 'line-zero' : 'line-grid'} />)}
          <path d={path} className="line-path" vectorEffect="non-scaling-stroke" />
        </svg>
        <ol className="line-points" aria-label="Net worth each month">
          {points.map((p, i) => (
            <li key={p.month} style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(p.net) / H) * 100}%` }}>
              <span
                className={`line-dot ${i === points.length - 1 ? 'is-last' : ''}`}
                role="img"
                tabIndex={0}
                aria-label={`${monthLabel(p.month, settings.locale)}: net worth ${moneyText(p.net)}`}
                {...handlers(<><strong>{monthLabel(p.month, settings.locale)}</strong><span className="num">Net worth {moneyText(p.net)}</span><span className="num">Own {moneyText(p.assets)} · Owe {moneyText(p.liabilities)}</span></>)}
              />
            </li>
          ))}
        </ol>
        <div className="line-ticks small muted" aria-hidden="true">
          {ticks.map((t) => <span key={t} style={{ top: `${(y(t) / H) * 100}%` }}>{settings.hideAmounts ? '' : moneyText(t).replace(/\.00$/, '')}</span>)}
        </div>
        <div className="line-axis small muted" aria-hidden="true">
          <span>{monthLabel(first.month, settings.locale, 'short')}</span>
          <span>{monthLabel(last.month, settings.locale, 'short')}</span>
        </div>
        {node}
      </div>
    </ChartFrame>
  );
}
