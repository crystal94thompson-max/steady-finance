import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { Select, TextInput, Toggle } from '../../components/fields';
import { Icon } from '../../components/Icon';
import { CATEGORY_COLOR_OPTIONS } from '../../db/entities';
import type { CalendarPrefs, CalendarTypeKey, CalendarView } from '../../db/settings';
import { EVENT_TYPE_LABELS, EVENT_TYPES, type FinancialEvent } from '../../finance/calendar';
import { dismissEventReminder, snoozeEvent } from '../../finance/calendarActions';
import { dueReminders, offsetLabel, REMINDER_DAY_CHOICES, reminderDigest, tomorrowMorning } from '../../finance/calendarReminders';
import type { ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { TYPE_ICON, useCalendarPrefs, WEEKDAY_NAMES } from './calendarUi';
import { useUndoToast } from './EventDetails';

/** Reminders due now, worked out from the calendar each time Steady is open. */
export function RemindersPanel({ events, today, onOpen }: { events: FinancialEvent[]; today: ISODate; onOpen: (e: FinancialEvent) => void }) {
  const [prefs] = useCalendarPrefs();
  const { settings } = useSettings();
  const run = useUndoToast();
  const [showWaiting, setShowWaiting] = useState(false);
  const reminders = dueReminders(events, prefs.reminders, today);
  const digest = reminderDigest(reminders, prefs.reminders, today);
  const list = showWaiting ? reminders : digest.shown;
  return (
    <div className="stack">
      <Notice tone="info">
        Reminders show here and on the Dashboard while Steady is open.{' '}
        {settings.reminders.browserNotifications && prefs.reminders.notify
          ? 'A device notification can also appear, but only while Steady is open in a browser tab, and not during quiet hours.'
          : 'Device notifications are off.'}{' '}
        Nothing is sent when Steady is closed.
      </Notice>
      {!prefs.reminders.enabled && <p className="muted">Calendar reminders are turned off in the calendar settings below.</p>}
      {digest.summary && <p className="fc-summary"><Icon name="bell" size={16} /> {digest.summary}</p>}
      {prefs.reminders.enabled && reminders.length === 0 && <p className="muted">No reminders right now.</p>}
      {list.length > 0 && (
        <ul className="fc-reminders">
          {list.map((r) => (
            <li key={r.event.key} className={`fc-reminder${r.event.overdue ? ' is-overdue' : ''}`}>
              <Icon name={r.event.overdue ? 'alert' : TYPE_ICON[r.event.type]} size={16} />
              <button type="button" className="link-button fc-reminder-title" onClick={() => onOpen(r.event)}>{r.event.title}</button>
              <span className="small muted">{r.when} · {EVENT_TYPE_LABELS[r.event.type]}</span>
              <span className="row fc-reminder-actions">
                <Button size="sm" variant="ghost" onClick={() => run(() => snoozeEvent(r.event, tomorrowMorning()))}>Snooze to tomorrow<span className="visually-hidden">: {r.event.title}</span></Button>
                <Button size="sm" variant="ghost" onClick={() => run(() => dismissEventReminder(r.event))}>Dismiss<span className="visually-hidden">: {r.event.title}</span></Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {digest.waiting.length > 0 && (
        <Button size="sm" variant="ghost" onClick={() => setShowWaiting(!showWaiting)}>
          {showWaiting ? 'Show fewer' : `Show ${digest.waiting.length} more (over your daily limit of ${prefs.reminders.maxPerDay})`}
        </Button>
      )}
    </div>
  );
}

const VIEW_OPTIONS: Array<{ value: CalendarView; label: string }> = [
  { value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day agenda' },
  { value: 'upcoming', label: 'Upcoming list' }, { value: 'paydays', label: 'Paycheck timeline' }, { value: 'range', label: 'Date range' },
];

export { VIEW_OPTIONS };

/** Calendar settings: default view, reminder days per kind, summaries, quiet hours, limits and colours. */
export function CalendarSettingsPanel() {
  const [prefs, setPrefs] = useCalendarPrefs();
  const { settings } = useSettings();
  const r = prefs.reminders;
  const setReminders = (changes: Partial<CalendarPrefs['reminders']>) => setPrefs({ reminders: { ...r, ...changes } });
  const setOffsets = (type: CalendarTypeKey, list: number[]) => setReminders({ offsets: { ...r.offsets, [type]: [...new Set(list)].sort((a, b) => b - a) } });
  return (
    <div className="stack">
      <Select label="Open the calendar in" value={prefs.defaultView} onChange={(v) => setPrefs({ defaultView: v as CalendarView })} options={VIEW_OPTIONS} help="Saved on this device." />

      <section className="stack-sm" aria-labelledby="fc-set-rem">
        <h3 id="fc-set-rem" className="fc-subhead">Reminders</h3>
        <Toggle label="Show calendar reminders" checked={r.enabled} onChange={(v) => setReminders({ enabled: v })} />
        <div className="form-grid">
          <Select label="Summary" value={r.summary} onChange={(v) => setReminders({ summary: v as CalendarPrefs['reminders']['summary'] })}
            options={[{ value: 'off', label: 'No summary' }, { value: 'daily', label: 'A summary every day' }, { value: 'weekly', label: 'A summary once a week' }]} />
          {r.summary === 'weekly' && <Select label="Summary day" value={String(r.summaryWeekday)} onChange={(v) => setReminders({ summaryWeekday: Number(v) })} options={WEEKDAY_NAMES.map((n, i) => ({ value: String(i), label: n }))} />}
          <TextInput label="Most reminders a day" value={String(r.maxPerDay)} inputMode="numeric" onChange={(v) => { const n = Math.round(Number(v)); if (n >= 1 && n <= 50) setReminders({ maxPerDay: n }); }} help="The rest wait in the list." />
          <TextInput label="Quiet hours start" type="time" value={r.quietStart} onChange={(v) => setReminders({ quietStart: v })} />
          <TextInput label="Quiet hours end" type="time" value={r.quietEnd} onChange={(v) => setReminders({ quietEnd: v })} />
        </div>
        <Toggle label="Device notification while Steady is open" checked={r.notify} onChange={(v) => setReminders({ notify: v })}
          help={settings.reminders.browserNotifications ? 'At most once a day, outside quiet hours, and only while Steady is open in a browser tab.' : 'Turn on browser notifications in Settings first. They only work while Steady is open.'} />
      </section>

      <section className="stack-sm" aria-labelledby="fc-set-kinds">
        <h3 id="fc-set-kinds" className="fc-subhead">Each kind of event</h3>
        <p className="small muted">The colour and reminder days for each kind. A single event can have its own reminder days in its details.</p>
        <ul className="fc-kind-settings">
          {EVENT_TYPES.map((type) => (
            <li key={type} className="fc-kind-row">
              <span className="fc-kind-name"><span className={`fc-row-icon fc-color-${prefs.colors[type]}`} aria-hidden="true"><Icon name={TYPE_ICON[type]} size={16} /></span> {EVENT_TYPE_LABELS[type]}</span>
              <Select label={`Colour for ${EVENT_TYPE_LABELS[type]}`} value={prefs.colors[type]} onChange={(v) => setPrefs({ colors: { ...prefs.colors, [type]: v } })} options={CATEGORY_COLOR_OPTIONS} />
              <fieldset className="fc-checks">
                <legend>Remind me ({EVENT_TYPE_LABELS[type]})</legend>
                {REMINDER_DAY_CHOICES.map((d) => (
                  <label key={d} className="fc-check">
                    <input type="checkbox" checked={r.offsets[type].includes(d)} onChange={(e) => setOffsets(type, e.target.checked ? [...r.offsets[type], d] : r.offsets[type].filter((o) => o !== d))} /> {offsetLabel(d)}
                  </label>
                ))}
              </fieldset>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
