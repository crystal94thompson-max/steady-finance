import { useState } from 'react';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { DateInput, Select } from '../../components/fields';
import { RecordManager } from '../../components/RecordManager';
import type { CalendarView } from '../../db/settings';
import { EVENT_TYPE_LABELS, weekOf, type FinancialEvent } from '../../finance/calendar';
import { paydayTimeline, type PaydayBreakdown } from '../../finance/calendarPayday';
import { dueReminders } from '../../finance/calendarReminders';
import { active, type FinanceData } from '../../finance/data';
import { scheduleLabel } from '../../lib/recurrence';
import { useFinanceData } from '../../hooks/useFinanceData';
import { addDays, addMonths, today as todayISO, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { DashboardActionsProvider, useDashboardActions } from '../dashboard/QuickActions';
import { ModulePage } from '../ModulePlaceholder';
import { useCalendarModel, useCalendarPrefs } from './calendarUi';
import { CustomEventModal } from './CustomEventForm';
import { EventDetailsDialog } from './EventDetails';
import { activeFilterCount, CashFlowPanel, ExportDialog, FiltersPanel, FocusPanel, type Horizon } from './panels';
import { CalendarSettingsPanel, RemindersPanel, VIEW_OPTIONS } from './RemindersPanel';
import { RoutinesPanel } from './RoutinesPanel';
import { AgendaPanel, monthGridRange, MonthGrid, PaydaysView, RangeView, UpcomingView, WeekView } from './views';

export function CalendarPage() {
  const data = useFinanceData();
  const [prefs, setPrefs] = useCalendarPrefs();
  const [custom, setCustom] = useState<{ id: string | null; date: ISODate } | null>(null);
  const [exporting, setExporting] = useState(false);
  const today = todayISO();
  const header = (
    <>
      <Button variant="primary" icon="plus" onClick={() => setCustom({ id: null, date: today })}>Add event</Button>
      <Button icon="focus" aria-pressed={prefs.focusMode} onClick={() => setPrefs({ focusMode: !prefs.focusMode })}>{prefs.focusMode ? 'Leave focus mode' : 'Focus mode'}</Button>
      <Button icon="download" onClick={() => setExporting(true)} disabled={!data}>Export</Button>
    </>
  );
  return (
    <ModulePage moduleId="calendar" actions={header}>
      {!data ? <p className="muted">Loading…</p> : (
        <DashboardActionsProvider data={data}>
          <CalendarBody data={data} today={today} exporting={exporting} onCloseExport={() => setExporting(false)} onCustom={setCustom} />
          <CustomEventModal key={custom ? `${custom.id ?? 'new'}-${custom.date}` : 'closed'} open={Boolean(custom)} data={data} eventId={custom?.id ?? null} date={custom?.date ?? today} onClose={() => setCustom(null)} />
        </DashboardActionsProvider>
      )}
    </ModulePage>
  );
}

function viewRange(view: CalendarView, cursor: ISODate, today: ISODate, weekStartsOn: 0 | 1, prefs: { upcomingDays: number; rangeFrom: string; rangeTo: string }): { from: ISODate; to: ISODate } {
  switch (view) {
    case 'month': return monthGridRange(cursor.slice(0, 7), weekStartsOn);
    case 'week': { const start = weekOf(cursor, weekStartsOn); return { from: start, to: addDays(start, 6) }; }
    case 'day': return { from: cursor, to: cursor };
    case 'upcoming': return { from: today, to: addDays(today, prefs.upcomingDays) };
    case 'paydays': return { from: addDays(today, -14), to: addDays(today, 90) };
    case 'range': {
      const from = prefs.rangeFrom || today;
      const to = prefs.rangeTo && prefs.rangeTo >= from ? prefs.rangeTo : addDays(from, 30);
      return { from, to };
    }
  }
}

function CalendarBody({ data, today, exporting, onCloseExport, onCustom }: { data: FinanceData; today: ISODate; exporting: boolean; onCloseExport: () => void; onCustom: (c: { id: string | null; date: ISODate }) => void }) {
  const { settings, date } = useSettings();
  const [prefs, setPrefs] = useCalendarPrefs();
  const { run } = useDashboardActions();
  const [view, setView] = useState<CalendarView>(prefs.defaultView);
  const [cursor, setCursor] = useState(today);
  const [selectedDay, setSelectedDay] = useState(today);
  const [horizon, setHorizon] = useState<Horizon>('30');
  const [open, setOpen] = useState<FinancialEvent | null>(null);
  const weekStartsOn = settings.weekStartsOn;
  const range = viewRange(view, cursor, today, weekStartsOn, prefs);
  const model = useCalendarModel(data, range.from, range.to, today, addDays(today, Number(horizon)));
  // The open event follows the live records (a payment recorded elsewhere updates it straight away).
  const current = open ? model.all.find((e) => e.key === open.key) ?? open : null;
  const reminderCount = dueReminders(model.all, prefs.reminders, today).length;
  const routineEvents = model.all.filter((e) => e.type === 'routine');

  const onCollapse = (id: string, isOpen: boolean) => setPrefs({ collapsed: isOpen ? prefs.collapsed.filter((c) => c !== id) : [...new Set([...prefs.collapsed, id])] });
  const selectDay = (d: ISODate) => { setSelectedDay(d); if (view === 'day') setCursor(d); };
  const goDay = (d: ISODate) => { setCursor(d); setSelectedDay(d); };
  const step = (dir: -1 | 1) => {
    const next = view === 'month' ? addMonths(cursor, dir) : addDays(cursor, view === 'week' ? 7 * dir : dir);
    setCursor(next);
    setSelectedDay(view === 'month' ? (next.slice(0, 7) === today.slice(0, 7) ? today : `${next.slice(0, 7)}-01`) : next);
  };
  const navLabel = view === 'month' ? new Date(`${cursor.slice(0, 7)}-15T12:00:00`).toLocaleDateString(settings.locale, { month: 'long', year: 'numeric' })
    : view === 'week' ? `Week of ${date(weekOf(cursor, weekStartsOn), 'long')}` : date(cursor, 'long');
  const hasNav = view === 'month' || view === 'week' || view === 'day';
  const openPayday = (b: PaydayBreakdown) => {
    const ev = model.all.find((e) => e.type === 'payday' && e.paycheckKey === b.paycheck.key);
    if (ev) setOpen(ev);
  };
  const viewProps = { data, events: model.events, prefs, today, onOpen: setOpen };

  return (
    <>
      {prefs.focusMode ? (
        <FocusPanel events={model.all} today={today} onOpen={setOpen} onExit={() => setPrefs({ focusMode: false })} />
      ) : (
        <>
          <nav className="view-tabs" aria-label="Calendar views">
            {VIEW_OPTIONS.map((o) => (
              <button key={o.value} type="button" className="view-tab" aria-current={view === o.value ? 'page' : undefined} onClick={() => setView(o.value)}>{o.label}</button>
            ))}
          </nav>
          <div className="row-between fc-toolbar">
            {hasNav ? (
              <div className="row">
                <Button size="sm" icon="chevronLeft" label={`Previous ${view}`} onClick={() => step(-1)} />
                <h2 className="fc-nav-label" aria-live="polite">{navLabel}</h2>
                <Button size="sm" icon="chevronRight" label={`Next ${view}`} onClick={() => step(1)} />
                <Button size="sm" variant="ghost" onClick={() => goDay(today)}>Today</Button>
              </div>
            ) : <h2 className="fc-nav-label">{VIEW_OPTIONS.find((o) => o.value === view)?.label}</h2>}
            {view !== prefs.defaultView && <Button size="sm" variant="ghost" onClick={() => setPrefs({ defaultView: view })}>Always open this view</Button>}
          </div>

          <CollapsibleSection title="Filters" storageId="calendar-filters" defaultOpen={false} headingLevel={3} meta={activeFilterCount(prefs) ? `${activeFilterCount(prefs)} hidden` : 'Showing everything'}>
            <FiltersPanel data={data} all={model.all} />
          </CollapsibleSection>

          {view === 'month' && (
            <MonthGrid {...viewProps} month={cursor.slice(0, 7)} selected={selectedDay} onSelect={selectDay} weekStartsOn={weekStartsOn} />
          )}
          {view === 'week' && <WeekView {...viewProps} start={weekOf(cursor, weekStartsOn)} selected={selectedDay} onSelect={selectDay} />}
          {(view === 'month' || view === 'week') && (
            <CollapsibleSection title={`Agenda for ${date(selectedDay, 'long')}`} headingLevel={2} open={!prefs.collapsed.includes('agenda')} onOpenChange={(o) => onCollapse('agenda', o)}
              actions={<Button size="sm" variant="ghost" onClick={() => { setView('day'); setCursor(selectedDay); }}>Open the day</Button>}>
              <AgendaPanel {...viewProps} day={selectedDay} projection={model.projection} onCollapse={onCollapse} />
            </CollapsibleSection>
          )}
          {view === 'day' && (
            <div className="stack">
              <AgendaPanel {...viewProps} day={cursor} projection={model.projection} onCollapse={onCollapse} />
              <div><Button size="sm" icon="plus" onClick={() => onCustom({ id: null, date: cursor })}>Add an event on this day</Button></div>
            </div>
          )}
          {view === 'upcoming' && (
            <div className="stack">
              <Select label="Show the next" value={String(prefs.upcomingDays)} onChange={(v) => setPrefs({ upcomingDays: Number(v) })}
                options={[7, 14, 30, 60, 90].map((n) => ({ value: String(n), label: `${n} days` }))} />
              <UpcomingView {...viewProps} days={prefs.upcomingDays} />
            </div>
          )}
          {view === 'paydays' && <PaydaysView timeline={paydayTimeline(data, range.from, range.to, today)} onOpenPayday={openPayday} />}
          {view === 'range' && (
            <div className="stack">
              <div className="form-grid">
                <DateInput label="From" value={range.from} onChange={(v) => setPrefs({ rangeFrom: v })} />
                <DateInput label="To" value={range.to} onChange={(v) => setPrefs({ rangeTo: v })} help="Up to two years." />
              </div>
              <RangeView {...viewProps} from={range.from} to={range.to} />
            </div>
          )}
        </>
      )}

      <CollapsibleSection title="Reminders" storageId="calendar-reminders-due" meta={reminderCount ? String(reminderCount) : 'None now'}>
        <RemindersPanel events={model.all} today={today} onOpen={setOpen} />
      </CollapsibleSection>
      <CollapsibleSection title="Cash flow projection" storageId="calendar-cashflow" meta="Projection">
        <CashFlowPanel data={data} projection={model.projection} horizon={horizon} onHorizon={setHorizon} onSelectDay={(d) => { setView('day'); goDay(d); }} />
      </CollapsibleSection>
      <CollapsibleSection title="Routines" storageId="calendar-routines" meta={String(active(data.financialRoutines).length)}>
        <RoutinesPanel data={data} events={routineEvents} today={today} onOpen={setOpen} />
      </CollapsibleSection>
      <CollapsibleSection title="Custom events" storageId="calendar-custom" defaultOpen={false} meta={String(active(data.calendarEvents).length)}>
        <CustomEventList data={data} onEdit={(id) => onCustom({ id, date: today })} />
      </CollapsibleSection>
      <CollapsibleSection title="Tasks" storageId="calendar-reminders" defaultOpen={false} optional>
        <RecordManager table="reminders" emptyIcon="bell" emptyText="Tasks are money jobs on a certain day, like checking a statement. Mark the ones that must happen as required." />
      </CollapsibleSection>
      <CollapsibleSection title="Calendar settings" storageId="calendar-settings" defaultOpen={false} optional>
        <CalendarSettingsPanel />
      </CollapsibleSection>

      <EventDetailsDialog event={current} data={data} prefs={prefs} today={today} onClose={() => setOpen(null)}
        onAction={(r) => { setOpen(null); run(r); }} onEditCustom={(id) => { setOpen(null); onCustom({ id, date: today }); }} />
      <ExportDialog key={exporting ? 'export-open' : 'export'} open={exporting} all={model.all} today={today} onClose={onCloseExport} />
    </>
  );
}

function CustomEventList({ data, onEdit }: { data: FinanceData; onEdit: (id: string) => void }) {
  const { date, moneyText } = useSettings();
  const list = active(data.calendarEvents).sort((a, b) => a.date.localeCompare(b.date));
  if (list.length === 0) return <p className="muted small">No custom events. Use “Add event” for anything that is not already in another part of Steady.</p>;
  return (
    <ul className="fc-rows">
      {list.map((e) => (
        <li key={e.id} className="fc-row">
          <span className="fc-row-main is-static">
            <span className="fc-row-title">{e.title}</span>
            <span className="fc-row-meta">
              {EVENT_TYPE_LABELS.custom} · from {date(e.date)} · {scheduleLabel(e.frequency === 'custom' ? { frequency: 'custom', customEvery: e.customEvery ?? 1, customUnit: e.customUnit ?? 'months' } : e.frequency)}
              {e.amountCents != null && <> · {e.direction === 'in' ? 'in' : 'out'} {moneyText(e.amountCents)}</>}
              {e.isTask && <> · task</>}
            </span>
          </span>
          <Button size="sm" icon="edit" onClick={() => onEdit(e.id)}>Edit<span className="visually-hidden"> {e.title}</span></Button>
        </li>
      ))}
    </ul>
  );
}
