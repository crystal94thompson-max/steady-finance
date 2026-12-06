import { useState } from 'react';
import { Agenda } from './dashboard/Agenda';
import { Card } from '../components/Card';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { SegmentedControl } from '../components/fields';
import { RecordManager } from '../components/RecordManager';
import { debtEvents } from '../finance/debtReminders';
import { paycheckViews } from '../finance/income';
import { savingsEvents } from '../finance/savingsReminders';
import { coveredKeys, recurringItems } from '../finance/recurring';
import { subscriptionEvents } from '../finance/subscriptions';
import { useFinanceData } from '../hooks/useFinanceData';
import { addDays, addMonths, today as todayISO } from '../lib/dates';
import { useSettings } from '../state/SettingsContext';
import { MonthCalendar, type CalendarEntry } from './bills/MonthCalendar';
import { statusLabel } from './bills/BillStatusBadge';
import { ModulePage } from './ModulePlaceholder';

/** Month view of everything that recurs. Bills, subscriptions and debt payments come from one shared list, so nothing appears twice. */
function MonthView() {
  const data = useFinanceData();
  const { moneyText } = useSettings();
  const today = todayISO();
  const [month, setMonth] = useState(today.slice(0, 7));
  if (!data) return <p className="muted">Loading…</p>;
  const start = `${month}-01`;
  const end = addDays(addMonths(start, 1), -1);
  const entries: CalendarEntry[] = [
    ...recurringItems(data, start, end, today).map((i) => ({
      key: i.key, date: i.date, kind: i.source, label: `${i.title} ${moneyText(i.source === 'bill' && i.paidCents ? i.remainingCents : i.amountDueCents)}`,
      done: i.status === 'paid' || i.status === 'skipped', note: i.source === 'bill' && (i.status === 'paid' || i.status === 'partial' || i.status === 'skipped') ? statusLabel(i.status) : undefined,
    })),
    // Free trials ending, last days to cancel and end dates (renewals are already in the list above).
    ...subscriptionEvents(data.subscriptions, start, end, coveredKeys(data.bills)).filter((e) => e.kind === 'trial' || e.kind === 'deadline' || e.kind === 'ends')
      .map((e) => ({ key: e.key, date: e.date, kind: (e.kind === 'trial' ? 'trial' : 'deadline') as CalendarEntry['kind'], label: e.label })),
    // Promotional rates ending, last installments and estimated payoff dates (estimates are labelled).
    ...debtEvents(data, start, end, today).map((e) => ({ key: e.key, date: e.date, kind: 'debt' as const, label: e.label, note: e.estimate ? 'Estimate' : undefined })),
    // Planned expenses, goal target dates and estimated finish dates (estimates are labelled).
    ...savingsEvents(data, start, end, today).map((e) => ({ key: e.key, date: e.date, kind: 'savings' as const, label: e.label, note: e.estimate ? 'Estimate' : undefined })),
    // Paydays: received ones show what arrived; the rest are expected (a plan, not money yet).
    ...paycheckViews(data, start, end).map((p) => ({
      key: `pay-${p.key}`, date: p.expectedDate, kind: 'payday' as const, done: p.received,
      label: p.received ? `Paid: ${p.name} ${moneyText(p.receivedCents ?? 0)}` : `Payday: ${p.name} ${moneyText(p.expectedCents)} expected`,
      note: p.received ? 'Received' : undefined,
    })),
  ];
  return (
    <div className="stack">
      <ul className="cal-legend" aria-label="Colour key">
        <li><span className="cal-entry cal-bill"><span>Bill</span></span></li>
        <li><span className="cal-entry cal-subscription"><span>Subscription</span></span></li>
        <li><span className="cal-entry cal-trial"><span>Free trial ends</span></span></li>
        <li><span className="cal-entry cal-deadline"><span>Last day to cancel</span></span></li>
        <li><span className="cal-entry cal-debt"><span>Debt payment or date</span></span></li>
        <li><span className="cal-entry cal-savings"><span>Savings date</span></span></li>
        <li><span className="cal-entry cal-payday"><span>Payday</span></span></li>
      </ul>
      <MonthCalendar entries={entries} month={month} onMonthChange={setMonth} caption="Bills, subscriptions, free trials, cancellation deadlines, debt payments and dates, savings dates, and paydays" />
    </div>
  );
}

export function CalendarPage() {
  const [days, setDays] = useState<'14' | '30' | '60'>('30');
  return (
    <ModulePage moduleId="calendar">
      <CollapsibleSection title="Month" storageId="calendar-month">
        <Card><MonthView /></Card>
      </CollapsibleSection>
      <CollapsibleSection title="Timeline" storageId="calendar-timeline">
        <div className="stack">
          <SegmentedControl
            label="Show the next"
            value={days}
            onChange={setDays}
            options={[
              { value: '14', label: '2 weeks' },
              { value: '30', label: '30 days' },
              { value: '60', label: '60 days' },
            ]}
          />
          <Agenda days={Number(days)} groupByDate />
        </div>
      </CollapsibleSection>
      <CollapsibleSection title="Reminders" storageId="calendar-reminders" defaultOpen={false}>
        <RecordManager table="reminders" emptyIcon="bell" emptyText="Reminders are for money tasks on a certain day, like checking a statement. Mark the ones that must happen as required." />
      </CollapsibleSection>
    </ModulePage>
  );
}
