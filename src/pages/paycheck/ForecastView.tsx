import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, Notice, StatCard, StatusBadge } from '../../components/display';
import { DateInput, Select } from '../../components/fields';
import type { ForecastRange } from '../../db/settings';
import type { FinanceData } from '../../finance/data';
import { forecast, type ForecastEventKind } from '../../finance/forecast';
import { nextPaydayAfter } from '../../finance/income';
import { addDays, daysBetween, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { usePaycheckPrefs } from './paycheckUi';

const RANGE_OPTIONS: Array<{ value: ForecastRange; label: string }> = [
  { value: 'next', label: 'Until the next paycheck' }, { value: '30', label: 'Next 30 days' }, { value: '90', label: 'Next 90 days' }, { value: 'custom', label: 'Until a date I choose' },
];
const KIND_LABELS: Record<ForecastEventKind, string> = { income: 'Expected pay', bill: 'Bill', subscription: 'Subscription', debt: 'Debt payment', pending: 'Pending' };

/** Paydays and what is due, with projected balances clearly marked as projections. */
export function ForecastView({ data }: { data: FinanceData }) {
  const { money, date } = useSettings();
  const [prefs, setPrefs] = usePaycheckPrefs();
  const today = todayISO();
  const next = nextPaydayAfter(data, today);
  const to = prefs.forecastRange === 'next' ? (next ? addDays(next, -1) : addDays(today, 14))
    : prefs.forecastRange === '30' ? addDays(today, 30)
      : prefs.forecastRange === '90' ? addDays(today, 90)
        : addDays(today, Math.max(1, Math.min(366, prefs.forecastDays)));
  const f = forecast(data, today, to < today ? today : to);

  return (
    <section className="stack" aria-labelledby="forecast-heading">
      <h2 id="forecast-heading" className="section-title">Forecast</h2>
      <div className="row wrap forecast-controls">
        <Select showOptional={false} label="Show" value={prefs.forecastRange} onChange={(v) => setPrefs({ forecastRange: v as ForecastRange })} options={RANGE_OPTIONS} />
        {prefs.forecastRange === 'custom' && (
          <DateInput showOptional={false} label="Until" value={addDays(today, prefs.forecastDays)} onChange={(v) => v && setPrefs({ forecastDays: Math.max(1, Math.min(366, daysBetween(today, v))) })} />
        )}
      </div>
      <Notice tone="info" title="Actual now, projected after">
        It starts from the balances in your everyday accounts today. Everything after that is a projection: expected pay may differ, and nothing is counted until it arrives.
      </Notice>
      {f.startIncomplete && <p className="small muted">Some everyday accounts have no balance yet, so the starting amount is lower than it may really be.</p>}
      <div className="stat-grid">
        <StatCard label="In your accounts now (actual)" value={<Amount cents={f.startCents} />} icon="bank" />
        <StatCard label="Expected pay (projected)" value={<Amount cents={f.incomeCents} />} icon="paycheck" />
        <StatCard label="Due (projected)" value={<Amount cents={f.obligationsCents} />} icon="receipt" />
        <StatCard label={`Projected on ${date(f.to)}`} value={<Amount cents={f.endCents} />} hint={`Lowest: ${money(f.lowest.balanceCents)} on ${date(f.lowest.date)}`} icon="chart" />
      </div>
      {f.shortfallDates.length > 0 ? (
        <Notice tone="warning" title={`Projected to run short on ${date(f.shortfallDates[0])}`}>
          The projected balance goes below zero by {money(-f.lowest.balanceCents)}. Moving a bill date, splitting it across paychecks or using a buffer could help.
        </Notice>
      ) : f.events.length > 0 && <p className="small">No shortfall is projected in this range.</p>}
      {(f.reserved.obligationsCents + f.reserved.goalsCents + f.reserved.envelopesCents + f.reserved.otherCents > 0) && <p className="small">{money(f.reserved.obligationsCents + f.reserved.goalsCents + f.reserved.envelopesCents + f.reserved.otherCents)} of what you have now is set aside for bills, envelopes and goals.</p>}

      <Card title="By paycheck" headingLevel={3}>
        <div className="chart-table-wrap" role="region" aria-label="Forecast by paycheck" tabIndex={0}>
          <table className="report-table">
            <thead><tr><th scope="col">From</th><th scope="col">Paycheck</th><th scope="col" className="num">Pay (projected)</th><th scope="col" className="num">Due</th><th scope="col" className="num">Lowest balance</th></tr></thead>
            <tbody>
              {f.periods.map((p) => (
                <tr key={p.start}>
                  <td>{date(p.start)}{p.start === today ? ' (today)' : ''}</td>
                  <td>{p.paycheck ? p.paycheck.name : '—'}</td>
                  <td className="num"><Amount cents={p.incomeCents} /></td>
                  <td className="num"><Amount cents={p.obligationsCents} /></td>
                  <td className="num">{p.shortfallCents > 0 ? <StatusBadge tone="warning" icon="alert">{money(p.lowestCents)}</StatusBadge> : <Amount cents={p.lowestCents} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <CollapsibleSection title="Day by day" storageId="forecast-events" defaultOpen={false} headingLevel={3} meta={String(f.events.length)}>
        {f.events.length === 0 ? <p className="muted small">Nothing is expected in this range.</p> : (
          <div className="chart-table-wrap" role="region" aria-label="Forecast day by day" tabIndex={0}>
            <table className="report-table">
              <thead><tr><th scope="col">Date</th><th scope="col">What</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Balance (projected)</th></tr></thead>
              <tbody>
                {f.events.map((e, i) => (
                  <tr key={`${e.date}-${i}`}>
                    <td>{date(e.date)}</td>
                    <td>
                      {e.label} <span className="muted small">· {KIND_LABELS[e.kind]}{e.late ? ', late' : ''}{e.reservedCents ? `, ${money(e.reservedCents)} set aside` : ''}</span>
                    </td>
                    <td className="num"><Amount cents={e.amountCents} signDisplay="exceptZero" /></td>
                    <td className={`num${e.balanceCents < 0 ? ' is-negative' : ''}`}><Amount cents={e.balanceCents} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CollapsibleSection>
      <p className="muted small">Card charges are left out: the card payment is what leaves your accounts. Everyday spending is not projected.</p>
    </section>
  );
}
