import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, StatCard } from '../../components/display';
import { MoneyInput, SegmentedControl, Select, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { RecordManager } from '../../components/RecordManager';
import { ENTITIES, IMPORTANCE_OPTIONS, SUBSCRIPTION_STATUS_OPTIONS } from '../../db/entities';
import type { SubscriptionGroupBy, SubscriptionView } from '../../db/settings';
import type { Subscription } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import type { ActionRequest } from '../../finance/priorities';
import { coveredKeys } from '../../finance/recurring';
import { subscriptionReminderSummary } from '../../finance/subscriptionReminders';
import {
  activeFilterCount, applySubscriptionFilters, chargeAmount, EMPTY_FILTERS, hasMonthlyLimit, isCharging, monthlyChargeCost, monthlyCost, monthlyLimitView, nextChargeDate, savingsSummary,
  STATUS_LABELS, subscriptionEvents, subscriptionTotals, subSchedule, IMPORTANCE_LABELS, type SubscriptionEvent,
} from '../../finance/subscriptions';
import { useFinanceData } from '../../hooks/useFinanceData';
import { DataStatusBadges } from '../../components/DataStatusBadge';
import { addDays, addMonths, daysBetween, today as todayISO } from '../../lib/dates';
import { scheduleLabel } from '../../lib/recurrence';
import { useSettings } from '../../state/SettingsContext';
import { QuickActionForm } from '../dashboard/QuickActions';
import { MonthCalendar, type CalendarEntry } from '../bills/MonthCalendar';
import { ModulePage } from '../ModulePlaceholder';
import { QuickEditDialog } from './QuickEditDialog';
import { ReviewDialog } from './ReviewDialog';
import { SimulatorDialog } from './SimulatorDialog';
import { SubscriptionDetailsDialog } from './SubscriptionDetailsDialog';
import { SubscriptionInsights } from './SubscriptionInsights';
import { SubscriptionIcon, SubscriptionStatusBadge } from './SubscriptionStatusBadge';
import { SubscriptionWizard } from './SubscriptionWizard';

const VIEW_LABELS: Record<SubscriptionView, string> = { list: 'List', cards: 'Cards', calendar: 'Calendar' };
const GROUP_LABELS: Record<SubscriptionGroupBy, string> = { category: 'Category', status: 'Status', importance: 'How much it is used', none: 'No groups' };

export function SubscriptionsPage() {
  const data = useFinanceData();
  const [wizard, setWizard] = useState(false);
  const [fullForm, setFullForm] = useState(false);
  const [review, setReview] = useState(false);
  const [simulator, setSimulator] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [charge, setCharge] = useState<ActionRequest | null>(null);

  const subs = (data?.subscriptions ?? []).filter((s) => !s.archived);
  const actions = (
    <>
      <Button variant="primary" icon="plus" onClick={() => setWizard(true)}>Add a subscription</Button>
      <Button onClick={() => setFullForm(true)}>Full form</Button>
      {subs.length > 0 && <Button onClick={() => setReview(true)}>Monthly review</Button>}
      {subs.length > 0 && <Button onClick={() => setSimulator(true)}>What if…</Button>}
    </>
  );
  const recordCharge = (sub: Subscription, renewalDate?: string) => {
    setOpenId(null);
    setCharge({ type: 'subscriptionCharge', prefill: { subscriptionId: sub.id, renewalDate: renewalDate ?? sub.nextRenewalDate } });
  };

  return (
    <ModulePage moduleId="subscriptions" actions={actions}>
      {!data ? <p className="muted">Loading…</p> : subs.length === 0 ? (
        <Card>
          <EmptyState icon="repeat" title="No subscriptions yet" action={<Button variant="primary" onClick={() => setWizard(true)}>Add your first subscription</Button>}>
            Add services that charge you on a schedule, like streaming, apps, storage or memberships. Only the name, price, how often and the next renewal date are needed.
          </EmptyState>
        </Card>
      ) : (
        <SubscriptionsContent data={data} onOpen={setOpenId} onEdit={setEditId} onCharge={recordCharge} onReview={() => setReview(true)} />
      )}

      {data && (
        <>
          {subs.length > 0 && <SubscriptionInsights data={data} />}
          <CollapsibleSection title="All subscription records" storageId="subscriptions-records" defaultOpen={false} meta="Edit, archive or export">
            <RecordManager table="subscriptions" emptyIcon="repeat" emptyText="Subscriptions you add appear here." />
          </CollapsibleSection>
          <SubscriptionDetailsDialog subscriptionId={openId} data={data} onClose={() => setOpenId(null)} onEdit={(id) => { setOpenId(null); setEditId(id); }} onCharge={recordCharge} />
          <QuickEditDialog subscriptionId={editId} data={data} onClose={() => setEditId(null)} />
          <ReviewDialog open={review} data={data} onClose={() => setReview(false)} />
          <SimulatorDialog open={simulator} data={data} onClose={() => setSimulator(false)} />
          <Modal open={charge !== null} title="Record a subscription charge" onClose={() => setCharge(null)}>
            {charge && <QuickActionForm key={JSON.stringify(charge.prefill)} request={charge} data={data} onDone={() => setCharge(null)} />}
          </Modal>
        </>
      )}
      <SubscriptionWizard open={wizard} onClose={() => setWizard(false)} />
      <RecordFormModal entity={ENTITIES.subscriptions} open={fullForm} onClose={() => setFullForm(false)} title="Add a subscription" />
    </ModulePage>
  );
}

function SubscriptionsContent({ data, onOpen, onEdit, onCharge, onReview }: {
  data: FinanceData; onOpen: (id: string) => void; onEdit: (id: string) => void; onCharge: (sub: Subscription, renewal?: string) => void; onReview: () => void;
}) {
  const { settings, update, date } = useSettings();
  const prefs = settings.subscriptions;
  const setPrefs = (changes: Partial<typeof prefs>) => void update({ subscriptions: changes });
  const setFilters = (changes: Partial<typeof prefs.filters>) => void update({ subscriptions: { filters: changes } });
  const today = todayISO();
  const covered = useMemo(() => coveredKeys(data.bills), [data.bills]);
  const totals = subscriptionTotals(data.subscriptions, today, 30, covered);
  const charging = data.subscriptions.filter((x) => isCharging(x) && !covered.has(`subscriptions:${x.id}`));
  const limited = charging.filter(hasMonthlyLimit);
  const chargesOnly = charging.reduce((n, x) => n + monthlyChargeCost(x), 0);
  const savings = savingsSummary(data.subscriptions, today);
  const reminders = subscriptionReminderSummary(data, settings, today);
  const snoozed = prefs.summarySnoozedUntil && prefs.summarySnoozedUntil > today;
  const filtered = applySubscriptionFilters(data.subscriptions, prefs.filters, today);
  const filterCount = activeFilterCount(prefs.filters);
  const [showFilters, setShowFilters] = useState(filterCount > 0);
  const groups = groupSubscriptions(filtered, prefs.groupBy, data);

  return (
    <>
      {reminders.items.length > 0 && !snoozed && (
        <Notice tone="info" title={reminders.text} actions={<Button size="sm" variant="ghost" onClick={() => setPrefs({ summarySnoozedUntil: addDays(today, 1) })}>Hide until tomorrow</Button>}>
          {reminders.items.slice(0, 4).map((e) => `${e.label} (${e.date === today ? 'today' : date(e.date)})`).join(', ')}{reminders.items.length > 4 ? ` and ${reminders.items.length - 4} more` : ''}.
        </Notice>
      )}

      <div className="grid grid-stats" aria-label="Subscription totals">
        <StatCard label="Per month" icon="repeat" value={<Amount cents={totals.monthlyCents} />} hint={<>
          {`${totals.activeCount} ${totals.activeCount === 1 ? 'subscription that still charges' : 'subscriptions that still charge'}`}
          {limited.length > 0 && <> · budgeted with {limited.map((s) => s.name).join(', ')} at {limited.length === 1 ? 'its' : 'their'} monthly limit; regular charges come to <Amount cents={chargesOnly} /></>}
        </>} />
        <StatCard label="Per year" icon="calendar" value={<Amount cents={totals.yearlyCents} />} hint="Including taxes and fees" />
        <StatCard label="Next 30 days" icon="clock" value={<Amount cents={totals.upcomingCents} />} hint={`${totals.upcoming.length} ${totals.upcoming.length === 1 ? 'renewal' : 'renewals'}`} />
        {(savings.potential.length > 0 || savings.actual.length > 0) && (
          <StatCard label="Savings" icon="sprout" value={<Amount cents={savings.actualCents} />}
            hint={<>Saved so far from canceled subscriptions.{savings.potentialCents > 0 && <> Could save about <Amount cents={savings.potentialCents} /> over the next year (an estimate).</>}</>} />
        )}
      </div>

      <div className="bills-controls">
        <SegmentedControl label="View" value={prefs.view} onChange={(v) => setPrefs({ view: v })} options={(Object.keys(VIEW_LABELS) as SubscriptionView[]).map((v) => ({ value: v, label: VIEW_LABELS[v] }))} />
        {prefs.view !== 'calendar' && <Select label="Group by" value={prefs.groupBy} onChange={(v) => setPrefs({ groupBy: v as SubscriptionGroupBy })} options={(Object.keys(GROUP_LABELS) as SubscriptionGroupBy[]).map((g) => ({ value: g, label: GROUP_LABELS[g] }))} />}
        <Button variant="ghost" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-controls="subscription-filters">
          Filters{filterCount ? ` (${filterCount})` : ''}
        </Button>
        <Button variant="ghost" onClick={onReview}>Review one at a time</Button>
      </div>
      {showFilters && <FilterPanel data={data} onChange={setFilters} onClear={() => setFilters(EMPTY_FILTERS)} />}

      {prefs.view === 'calendar' ? <SubscriptionCalendar data={data} onOpen={onOpen} /> : filtered.length === 0 ? (
        <Card><EmptyState icon="check" title="Nothing matches">No subscriptions match these filters.{filterCount > 0 && <> <button type="button" className="link-button" onClick={() => setFilters(EMPTY_FILTERS)}>Clear filters</button></>}</EmptyState></Card>
      ) : (
        groups.map((group) => {
          const list = prefs.view === 'list'
            ? <ul className="bill-list">{group.items.map((s) => <SubscriptionRow key={s.id} sub={s} data={data} onOpen={onOpen} onEdit={onEdit} onCharge={onCharge} />)}</ul>
            : <ul className="bill-cards">{group.items.map((s) => <SubscriptionCard key={s.id} sub={s} data={data} onOpen={onOpen} onEdit={onEdit} onCharge={onCharge} />)}</ul>;
          if (prefs.groupBy === 'none') return <div key={group.key}>{list}</div>;
          const monthly = group.items.filter(isCharging).reduce((sum, s) => sum + monthlyCost(s), 0);
          return (
            <CollapsibleSection key={group.key} id={`sub-group-${group.key}`} headingLevel={3} title={group.label}
              meta={<>{group.items.length} · <Amount cents={monthly} /> a month</>}
              open={!prefs.collapsed.includes(group.key)}
              onOpenChange={(open) => setPrefs({ collapsed: open ? prefs.collapsed.filter((k) => k !== group.key) : [...prefs.collapsed, group.key] })}>
              {list}
            </CollapsibleSection>
          );
        })
      )}
    </>
  );
}

function groupSubscriptions(subs: Subscription[], by: SubscriptionGroupBy, data: FinanceData): Array<{ key: string; label: string; items: Subscription[] }> {
  const sorted = [...subs].sort((a, b) => a.name.localeCompare(b.name));
  if (by === 'none') return [{ key: 'all', label: 'All', items: sorted }];
  const keyOf = (s: Subscription) => (by === 'category' ? s.categoryId ?? 'none' : by === 'status' ? s.status : s.importance ?? 'none');
  const labelOf = (key: string) => {
    if (by === 'category') return data.categories.find((c) => c.id === key)?.name ?? 'No category';
    if (by === 'status') return STATUS_LABELS[key as Subscription['status']] ?? key;
    return key === 'none' ? 'Not set' : IMPORTANCE_LABELS[key as keyof typeof IMPORTANCE_LABELS];
  };
  const order = by === 'status' ? Object.keys(STATUS_LABELS) : by === 'importance' ? [...Object.keys(IMPORTANCE_LABELS), 'none'] : null;
  const map = new Map<string, Subscription[]>();
  for (const s of sorted) map.set(keyOf(s), [...(map.get(keyOf(s)) ?? []), s]);
  return [...map.entries()]
    .map(([key, items]) => ({ key, label: labelOf(key), items }))
    .sort((a, b) => (order ? order.indexOf(a.key) - order.indexOf(b.key) : a.key === 'none' ? 1 : b.key === 'none' ? -1 : a.label.localeCompare(b.label)));
}

function FilterPanel({ data, onChange, onClear }: { data: FinanceData; onChange: (f: Partial<FinanceFilters>) => void; onClear: () => void }) {
  const { settings } = useSettings();
  const f = settings.subscriptions.filters;
  const categories = data.categories.filter((c) => !c.archived && c.kind === 'expense');
  const accounts = data.accounts.filter((a) => !a.archived);
  return (
    <Card id="subscription-filters" title="Filters" headingLevel={3}>
      <div className="form-grid">
        <Select label="Category" value={f.categoryId} onChange={(v) => onChange({ categoryId: v })} placeholder="Any category" options={[...categories.map((c) => ({ value: c.id, label: c.name })), { value: 'none', label: 'No category' }]} />
        <Select label="Status" value={f.status} onChange={(v) => onChange({ status: v })} placeholder="Any status (not ended)" options={SUBSCRIPTION_STATUS_OPTIONS} />
        <Select label="Paid from" value={f.accountId} onChange={(v) => onChange({ accountId: v })} placeholder="Any account" options={[...accounts.map((a) => ({ value: a.id, label: a.name })), { value: 'none', label: 'No account' }]} />
        <Select label="How much it is used" value={f.importance} onChange={(v) => onChange({ importance: v })} placeholder="Any" options={[...IMPORTANCE_OPTIONS, { value: 'none', label: 'Not set' }]} />
        <Select label="Renews within" value={String(f.renewsWithinDays || '')} onChange={(v) => onChange({ renewsWithinDays: Number(v) || 0 })} placeholder="Any date" options={[{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
        <MoneyInput label="Monthly cost from" value={f.minMonthlyCents || ''} onChange={(_, cents) => onChange({ minMonthlyCents: cents ?? 0 })} />
        <MoneyInput label="Monthly cost up to" value={f.maxMonthlyCents || ''} onChange={(_, cents) => onChange({ maxMonthlyCents: cents ?? 0 })} />
      </div>
      <Toggle label="Show canceled and ended" checked={f.showEnded} onChange={(v) => onChange({ showEnded: v })} help="Their history is kept, so you can look back at them." />
      <div className="form-actions"><Button variant="ghost" onClick={onClear}>Clear filters</Button></div>
    </Card>
  );
}
type FinanceFilters = typeof EMPTY_FILTERS;

/** A usage-based subscription: this month's charges against its limit. */
function LimitLine({ sub, data }: { sub: Subscription; data: FinanceData }) {
  const { money } = useSettings();
  if (!hasMonthlyLimit(sub) || !isCharging(sub)) return null;
  const v = monthlyLimitView(sub, data.transactions, todayISO().slice(0, 7))!;
  return (
    <span className="small sub-limit">
      {money(v.chargedCents)} charged of {money(v.limitCents)} this month · {money(v.remainingCents)} left{v.perPaycheckCents ? ` · ${money(v.perPaycheckCents)} set aside each paycheck` : ''}
    </span>
  );
}

function renewalText(sub: Subscription, today: string, date: (d: string) => string): string {
  if (sub.status === 'cancelled') return sub.cancelledOn ? `Canceled ${date(sub.cancelledOn)}` : 'Canceled';
  if (sub.status === 'expired') return 'Ended';
  if (sub.status === 'paused') return 'Paused, not charging';
  if (sub.autoRenew === false) return `Ends ${date(sub.nextRenewalDate)} (does not renew)`;
  if (!sub.nextRenewalDate) return 'Renewal date not added yet';
  const next = nextChargeDate(sub, today);
  if (!next) return sub.status === 'cancel_scheduled' ? 'No more charges expected' : 'No upcoming charge';
  const days = daysBetween(today, next);
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  return `${sub.status === 'trial' ? 'First charge' : 'Renews'} ${date(next)} · ${when}`;
}

function SubscriptionRow({ sub, data, onOpen, onEdit, onCharge }: { sub: Subscription; data: FinanceData; onOpen: (id: string) => void; onEdit: (id: string) => void; onCharge: (s: Subscription) => void }) {
  const { date } = useSettings();
  const today = todayISO();
  const account = data.accounts.find((a) => a.id === sub.accountId)?.name;
  return (
    <li className={`bill-row sub-row${isCharging(sub) ? '' : ' is-done'}`}>
      <div className="sub-row-main">
        <SubscriptionIcon sub={sub} />
        <div className="bill-row-main">
          <button type="button" className="link-button bill-name" onClick={() => onOpen(sub.id)}>{sub.name}</button>
          <span className="muted small">{renewalText(sub, today, date)}{account ? ` · ${account}` : ''}{sub.plan ? ` · ${sub.plan}` : ''}</span>
        </div>
      </div>
      <div className="bill-row-amount">
        <Amount cents={chargeAmount(sub)} />
        <span className="muted small">{scheduleLabel(subSchedule(sub)).toLowerCase()}</span>
        <LimitLine sub={sub} data={data} />
      </div>
      <DataStatusBadges record={sub} />
      <SubscriptionStatusBadge status={sub.status} />
      <div className="bill-row-actions sub-row-actions">
        <Button size="sm" variant="ghost" onClick={() => onEdit(sub.id)} aria-label={`Quick edit: ${sub.name}`}>Edit</Button>
        {isCharging(sub) && <Button size="sm" onClick={() => onCharge(sub)} aria-label={`Record charge: ${sub.name}`}>Record charge</Button>}
      </div>
    </li>
  );
}

function SubscriptionCard({ sub, data, onOpen, onEdit, onCharge }: { sub: Subscription; data: FinanceData; onOpen: (id: string) => void; onEdit: (id: string) => void; onCharge: (s: Subscription) => void }) {
  const { date } = useSettings();
  const today = todayISO();
  const account = data.accounts.find((a) => a.id === sub.accountId)?.name;
  return (
    <li className={`bill-card${isCharging(sub) ? '' : ' is-done'}`}>
      <div className="bill-card-head">
        <div className="sub-row-main">
          <SubscriptionIcon sub={sub} />
          <h3 className="bill-card-title">{sub.name}</h3>
        </div>
        <SubscriptionStatusBadge status={sub.status} />
      </div>
      <p className="bill-card-amount"><Amount cents={chargeAmount(sub)} /> <span className="muted small">{scheduleLabel(subSchedule(sub)).toLowerCase()}</span></p>
      <p className="muted small">{renewalText(sub, today, date)}</p>
      <LimitLine sub={sub} data={data} />
      <DataStatusBadges record={sub} />
      <p className="muted small"><Amount cents={monthlyCost(sub)} /> a month{account ? ` · ${account}` : ''}{sub.importance ? ` · ${IMPORTANCE_LABELS[sub.importance]}` : ''}</p>
      <div className="bill-card-actions">
        {isCharging(sub) && <Button size="sm" onClick={() => onCharge(sub)} aria-label={`Record charge: ${sub.name}`}>Record charge</Button>}
        <Button size="sm" variant="ghost" onClick={() => onEdit(sub.id)} aria-label={`Quick edit: ${sub.name}`}>Edit</Button>
        <Button size="sm" variant="ghost" onClick={() => onOpen(sub.id)} aria-label={`Details: ${sub.name}`}>Details</Button>
      </div>
    </li>
  );
}

const EVENT_KIND: Record<SubscriptionEvent['kind'], CalendarEntry['kind']> = {
  renewal: 'subscription', annual: 'subscription', trial: 'trial', deadline: 'deadline', ends: 'deadline', followup: 'reminder',
};

function SubscriptionCalendar({ data, onOpen }: { data: FinanceData; onOpen: (id: string) => void }) {
  const { moneyText } = useSettings();
  const today = todayISO();
  const [month, setMonth] = useState(today.slice(0, 7));
  const start = `${month}-01`;
  const events = subscriptionEvents(data.subscriptions, start, addDays(addMonths(start, 1), -1), coveredKeys(data.bills));
  const entries: CalendarEntry[] = events.map((e) => ({
    key: e.key, date: e.date, kind: EVENT_KIND[e.kind], onOpen: () => onOpen(e.sub.id),
    label: e.amountCents != null ? `${e.sub.name} ${moneyText(e.amountCents)}` : e.label,
    note: e.kind === 'annual' ? 'Yearly' : undefined,
  }));
  return (
    <Card>
      <ul className="cal-legend" aria-label="Colour key">
        <li><span className="cal-entry cal-subscription"><span>Renewal</span></span></li>
        <li><span className="cal-entry cal-trial"><span>Free trial ends</span></span></li>
        <li><span className="cal-entry cal-deadline"><span>Last day to cancel, or ends</span></span></li>
      </ul>
      <MonthCalendar entries={entries} month={month} onMonthChange={setMonth} caption="Subscription renewals, free trials and cancellation deadlines" />
    </Card>
  );
}
