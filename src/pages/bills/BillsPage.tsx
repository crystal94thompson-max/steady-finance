import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, ProgressBar } from '../../components/display';
import { SegmentedControl, Select, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { RecordManager } from '../../components/RecordManager';
import { ENTITIES } from '../../db/entities';
import type { BillFilter, BillGroupBy, BillView } from '../../db/settings';
import { undoAction } from '../../finance/actions';
import { billFunding, fundingSummary } from '../../finance/billFunding';
import { billReminderSummary } from '../../finance/billReminders';
import { carryOverUnpaid } from '../../finance/bills';
import { applyBillFilter, billsInView, checklistView, FILTER_LABELS, GROUP_LABELS, groupBills, nextUnpaid } from '../../finance/billView';
import type { FinanceData } from '../../finance/data';
import type { ActionRequest } from '../../finance/priorities';
import { billItems, isOpen, type RecurringItem } from '../../finance/recurring';
import { useFinanceData } from '../../hooks/useFinanceData';
import { addDays, addMonths, daysBetween, today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { QuickActionForm } from '../dashboard/QuickActions';
import { ModulePage } from '../ModulePlaceholder';
import { BillDetailsDialog } from './BillDetailsDialog';
import { isMissing } from '../../finance/dataStatus';
import { BillStatusBadge } from './BillStatusBadge';
import { BillWizard } from './BillWizard';
import { MonthCalendar, type CalendarEntry } from './MonthCalendar';
import { OccurrenceDialog } from './OccurrenceDialog';

const VIEW_LABELS: Record<BillView, string> = { list: 'List', cards: 'Cards', calendar: 'Calendar', checklist: 'Checklist' };

export function BillsPage() {
  const data = useFinanceData();
  const [wizard, setWizard] = useState(false);
  const [fullForm, setFullForm] = useState(false);
  const [paying, setPaying] = useState<ActionRequest | null>(null);
  const [openItem, setOpenItem] = useState<RecurringItem | null>(null);
  const [openBill, setOpenBill] = useState<string | null>(null);
  const today = todayISO();

  const pay = (item: RecurringItem) => {
    setOpenItem(null);
    setPaying({ type: 'billPayment', prefill: { billId: item.sourceId, dueDate: item.date, occurrenceId: item.occurrence?.id ?? '', amount: ((item.remainingCents || item.amountDueCents) / 100).toFixed(2) } });
  };
  // Keep the open dialog showing fresh numbers after a change.
  const liveItem = openItem && data ? billItems(data, addDays(today, -400), addDays(today, 400), today).find((i) => i.key === openItem.key || (i.sourceId === openItem.sourceId && i.scheduledDate === openItem.scheduledDate)) ?? null : null;

  const actions = (
    <>
      <Button variant="primary" icon="plus" onClick={() => setWizard(true)}>Add a bill</Button>
      <Button onClick={() => setFullForm(true)}>Full form</Button>
    </>
  );

  return (
    <ModulePage moduleId="bills" actions={actions}>
      {!data ? <p className="muted">Loading…</p> : data.bills.filter((b) => !b.archived).length === 0 ? (
        <Card>
          <EmptyState icon="receipt" title="No bills yet" action={<Button variant="primary" onClick={() => setWizard(true)}>Add your first bill</Button>}>
            Add bills like rent, phone or insurance. Each needs a name, an amount and a due date; Steady works out the dates after that.
          </EmptyState>
        </Card>
      ) : (
        <>
          <UndatedBills data={data} onOpen={setOpenBill} />
          <BillsContent data={data} onPay={pay} onOpen={setOpenItem} />
        </>
      )}

      {data && (
        <>
          <CollapsibleSection title="All bills" storageId="bills-definitions" defaultOpen={false} meta="Edit, pause or archive">
            <RecordManager table="bills" emptyIcon="receipt" emptyText="Bills you add appear here." />
          </CollapsibleSection>
          <OccurrenceDialog item={liveItem} data={data} onClose={() => setOpenItem(null)} onPay={pay} onOpenBill={(id) => { setOpenItem(null); setOpenBill(id); }} />
          <BillDetailsDialog billId={openBill} data={data} onClose={() => setOpenBill(null)} onOpenItem={(i) => { setOpenBill(null); setOpenItem(i); }} />
          <Modal open={paying !== null} title="Record a bill payment" onClose={() => setPaying(null)}>
            {paying && <QuickActionForm key={JSON.stringify(paying.prefill)} request={paying} data={data} onDone={() => setPaying(null)} />}
          </Modal>
        </>
      )}
      <BillWizard open={wizard} onClose={() => setWizard(false)} />
      <RecordFormModal entity={ENTITIES.bills} open={fullForm} onClose={() => setFullForm(false)} title="Add a bill" />
    </ModulePage>
  );
}

/** Bills whose due date is still to be confirmed: listed here, since they have no due dates yet. */
function UndatedBills({ data, onOpen }: { data: FinanceData; onOpen: (id: string) => void }) {
  const { money } = useSettings();
  const undated = data.bills.filter((b) => !b.archived && isMissing(b, 'dueDate'));
  if (!undated.length) return null;
  return (
    <Notice tone="warning" title={`${undated.length} ${undated.length === 1 ? 'bill needs' : 'bills need'} a due date`}>
      <p className="small">No due dates are created for {undated.length === 1 ? 'it' : 'them'}, and nothing is set aside from paychecks, until you add the date.</p>
      <ul className="undated-bills">
        {undated.map((b) => (
          <li key={b.id}>
            <span><strong>{b.name}</strong> · {money(b.amountCents)} a month</span>
            <Button size="sm" variant="ghost" icon="edit" onClick={() => onOpen(b.id)}>Add the due date</Button>
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function BillsContent({ data, onPay, onOpen }: { data: FinanceData; onPay: (i: RecurringItem) => void; onOpen: (i: RecurringItem) => void }) {
  const { settings, update } = useSettings();
  const prefs = settings.bills;
  const setPrefs = (changes: Partial<typeof prefs>) => void update({ bills: changes });
  const today = todayISO();
  const items = useMemo(() => billsInView(data, today), [data]);
  const filtered = applyBillFilter(items, prefs.filter, today);
  const summary = billReminderSummary(data, settings, today);
  const funding = fundingSummary(billFunding(data, today));
  const next = nextUnpaid(items);
  const summarySnoozed = prefs.summarySnoozedUntil && prefs.summarySnoozedUntil > today;

  return (
    <>
      {summary.items.length > 0 && !summarySnoozed && !prefs.focusMode && (
        <Notice tone="info" title={summary.text} actions={
          <>
            <Button size="sm" onClick={() => setPrefs({ filter: 'unpaid', view: 'list' })}>Show unpaid</Button>
            <Button size="sm" variant="ghost" onClick={() => setPrefs({ summarySnoozedUntil: addDays(today, 1) })}>Hide until tomorrow</Button>
          </>
        }>
          {summary.items.slice(0, 4).map((i) => `${i.title} (${i.date === today ? 'today' : i.date})`).join(', ')}{summary.items.length > 4 ? ` and ${summary.items.length - 4} more` : ''}. Total left: <Amount cents={summary.totalCents} />.
        </Notice>
      )}

      <div className="bills-toolbar">
        <Toggle label="Focus mode" checked={prefs.focusMode} onChange={(v) => setPrefs({ focusMode: v })} help="Show only the next bill to pay." />
      </div>

      {prefs.focusMode ? <FocusCard item={next} onPay={onPay} onOpen={onOpen} /> : (
        <>
          {funding.total > 0 && (
            <Card title="Paycheck set-aside" description="Bills assigned to a paycheck. Money set aside is not free to spend.">
              <dl className="bill-funding">
                <div><dt>Set aside now</dt><dd><Amount cents={funding.reservedCents} /></dd></div>
                <div><dt>Still to set aside</dt><dd><Amount cents={funding.stillToReserveCents} /></dd></div>
                <div><dt>Fully covered</dt><dd>{funding.fullyFunded} of {funding.total}</dd></div>
              </dl>
            </Card>
          )}
          <div className="bills-controls">
            <SegmentedControl label="View" value={prefs.view} onChange={(v) => setPrefs({ view: v })} options={(Object.keys(VIEW_LABELS) as BillView[]).map((v) => ({ value: v, label: VIEW_LABELS[v] }))} />
            {(prefs.view === 'list' || prefs.view === 'cards') && (
              <>
                <SegmentedControl label="Show" value={prefs.filter} onChange={(v) => setPrefs({ filter: v })} options={(Object.keys(FILTER_LABELS) as BillFilter[]).map((f) => ({ value: f, label: FILTER_LABELS[f] }))} />
                <Select label="Group by" value={prefs.groupBy} onChange={(v) => setPrefs({ groupBy: v as BillGroupBy })} options={(Object.keys(GROUP_LABELS) as BillGroupBy[]).map((g) => ({ value: g, label: GROUP_LABELS[g] }))} />
              </>
            )}
          </div>
          {prefs.view === 'calendar' && <BillCalendar data={data} onOpen={onOpen} />}
          {prefs.view === 'checklist' && <MonthChecklist data={data} onPay={onPay} onOpen={onOpen} />}
          {(prefs.view === 'list' || prefs.view === 'cards') && (
            filtered.length === 0 ? <Card><EmptyState icon="check" title="Nothing here">No bills match “{FILTER_LABELS[prefs.filter]}”.</EmptyState></Card> : (
              groupBills(filtered, prefs.groupBy, data, today).map((group) => (
                <section key={group.key} className="bill-group" aria-labelledby={`bg-${group.key}`}>
                  <h2 id={`bg-${group.key}`} className="bill-group-title">{group.label} <span className="muted small">({group.items.length})</span></h2>
                  {prefs.view === 'list' ? (
                    <ul className="bill-list">{group.items.map((i) => <BillRow key={i.key} item={i} onPay={onPay} onOpen={onOpen} />)}</ul>
                  ) : (
                    <ul className="bill-cards">{group.items.map((i) => <BillCardItem key={i.key} item={i} data={data} onPay={onPay} onOpen={onOpen} />)}</ul>
                  )}
                </section>
              ))
            )
          )}
        </>
      )}
    </>
  );
}

function whenText(date: string, today: string): string {
  const d = daysBetween(today, date);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  return d < 0 ? `${-d} days ago` : `In ${d} days`;
}

function BillRow({ item, onPay, onOpen }: { item: RecurringItem; onPay: (i: RecurringItem) => void; onOpen: (i: RecurringItem) => void }) {
  const { date } = useSettings();
  const today = todayISO();
  return (
    <li className={`bill-row${isOpen(item) ? '' : ' is-done'}`}>
      <div className="bill-row-main">
        <button type="button" className="link-button bill-name" onClick={() => onOpen(item)}>{item.title}</button>
        <span className="muted small">{date(item.date)} · {whenText(item.date, today)}{item.autopay ? ' · autopay' : ''}</span>
      </div>
      <div className="bill-row-amount">
        <Amount cents={isOpen(item) ? item.remainingCents : item.amountDueCents} />
        {item.status === 'partial' && <span className="muted small">left of <Amount cents={item.amountDueCents} /></span>}
      </div>
      <BillStatusBadge status={item.status} />
      <div className="bill-row-actions">
        {isOpen(item) ? <Button size="sm" variant="primary" onClick={() => onPay(item)} aria-label={`Record payment: ${item.title}`}>Record payment</Button> : <span aria-hidden="true" />}
      </div>
    </li>
  );
}

function BillCardItem({ item, data, onPay, onOpen }: { item: RecurringItem; data: FinanceData; onPay: (i: RecurringItem) => void; onOpen: (i: RecurringItem) => void }) {
  const { date } = useSettings();
  const account = data.accounts.find((a) => a.id === item.accountId)?.name;
  return (
    <li className={`bill-card${isOpen(item) ? '' : ' is-done'}`}>
      <div className="bill-card-head">
        <h3 className="bill-card-title">{item.title}</h3>
        <BillStatusBadge status={item.status} />
      </div>
      <p className="bill-card-amount"><Amount cents={isOpen(item) ? item.remainingCents : item.amountDueCents} /></p>
      <p className="muted small">Due {date(item.date)}{account ? ` · ${account}` : ''}{item.autopay ? ' · autopay' : ''}</p>
      {item.amountDueCents > 0 && item.paidCents > 0 && <ProgressBar value={item.paidCents / item.amountDueCents} label={`${item.title} paid so far`} />}
      <div className="bill-card-actions">
        {isOpen(item) && <Button size="sm" variant="primary" onClick={() => onPay(item)} aria-label={`Record payment: ${item.title}`}>Record payment</Button>}
        <Button size="sm" variant="ghost" onClick={() => onOpen(item)} aria-label={`Details: ${item.title}`}>Details</Button>
      </div>
    </li>
  );
}

function FocusCard({ item, onPay, onOpen }: { item: RecurringItem | null; onPay: (i: RecurringItem) => void; onOpen: (i: RecurringItem) => void }) {
  const { date } = useSettings();
  if (!item) return <Card><EmptyState icon="check" title="Nothing to pay right now">Every bill on the list is paid or skipped.</EmptyState></Card>;
  return (
    <Card className="bill-focus" title="Next bill">
      <p className="bill-focus-name">{item.title}</p>
      <p className="bill-focus-amount"><Amount cents={item.remainingCents} /></p>
      <p>Due {date(item.date, 'long')} · {whenText(item.date, todayISO()).toLowerCase()}</p>
      <BillStatusBadge status={item.status} />
      <div className="bill-card-actions">
        <Button variant="primary" onClick={() => onPay(item)}>Record payment</Button>
        <Button variant="ghost" onClick={() => onOpen(item)}>Other options</Button>
      </div>
    </Card>
  );
}

function BillCalendar({ data, onOpen }: { data: FinanceData; onOpen: (i: RecurringItem) => void }) {
  const today = todayISO();
  const [month, setMonth] = useState(today.slice(0, 7));
  const start = `${month}-01`;
  const entries: CalendarEntry[] = billItems(data, start, addDays(addMonths(start, 1), -1), today).map((i) => ({
    key: i.key, date: i.date, label: i.title, kind: 'bill', done: !isOpen(i),
    note: i.status === 'paid' ? 'Paid' : i.status === 'partial' ? 'Part paid' : i.status === 'skipped' ? 'Skipped' : undefined, onOpen: () => onOpen(i),
  }));
  return <Card><MonthCalendar entries={entries} month={month} onMonthChange={setMonth} caption="Bill due dates" /></Card>;
}

function MonthChecklist({ data, onPay, onOpen }: { data: FinanceData; onPay: (i: RecurringItem) => void; onOpen: (i: RecurringItem) => void }) {
  const today = todayISO();
  const { notify } = useToast();
  const { date } = useSettings();
  const [month, setMonth] = useState(today.slice(0, 7));
  const view = checklistView(data, month, today);
  const nextMonth = addMonths(`${month}-01`, 1).slice(0, 7);
  const label = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const unpaid = view.items.filter((i) => isOpen(i) && !(i.occurrence?.carriedToMonth && i.occurrence.carriedToMonth !== month));

  const carry = async () => {
    const { count, undo } = await carryOverUnpaid(month, nextMonth, today);
    notify(`Moved ${count} unpaid ${count === 1 ? 'bill' : 'bills'} into ${nextMonth}. Amounts are not doubled.`, { action: { label: 'Undo', onClick: async () => { await undoAction(undo); notify(undo.label, { tone: 'info' }); } } });
  };

  return (
    <Card>
      <div className="month-cal-nav">
        <Button size="sm" variant="ghost" icon="chevronLeft" label="Previous month" onClick={() => setMonth(addMonths(`${month}-01`, -1).slice(0, 7))} />
        <h3 className="month-cal-title" aria-live="polite">{label}</h3>
        <Button size="sm" variant="ghost" icon="chevronRight" label="Next month" onClick={() => setMonth(nextMonth)} />
      </div>
      {view.total === 0 && view.items.length === 0 ? <p className="muted">No bills on this month’s checklist.</p> : (
        <>
          <ProgressBar value={view.total ? view.done / view.total : 0} label={`${view.done} of ${view.total} bills done`} />
          <p className="small"><strong>{view.done} of {view.total}</strong> bills done{view.carriedIn ? ` · ${view.carriedIn} moved in from earlier` : ''}.</p>
          <ul className="bill-checklist">
            {view.items.map((i) => {
              const movedOut = i.occurrence?.carriedToMonth && i.occurrence.carriedToMonth !== month;
              return (
                <li key={i.key} className={!isOpen(i) ? 'is-done' : movedOut ? 'is-moved' : ''}>
                  <span className="check-mark" aria-hidden="true">{!isOpen(i) ? '✓' : ''}</span>
                  <button type="button" className="link-button" onClick={() => onOpen(i)}>{i.title}</button>
                  <span className="muted small">{date(i.date)}</span>
                  <Amount cents={isOpen(i) ? i.remainingCents : i.amountDueCents} />
                  {movedOut ? <span className="muted small">Moved to {i.occurrence!.carriedToMonth}</span> : isOpen(i) ? <Button size="sm" onClick={() => onPay(i)} aria-label={`Record payment: ${i.title}`}>Record payment</Button> : <BillStatusBadge status={i.status} />}
                </li>
              );
            })}
          </ul>
          {unpaid.length > 0 && month < today.slice(0, 7) && (
            <div className="form-actions">
              <Button onClick={() => void carry()}>Move {unpaid.length} unpaid to {nextMonth}</Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
