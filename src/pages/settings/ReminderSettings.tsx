import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Notice } from '../../components/display';
import { Select, TextInput, Toggle } from '../../components/fields';
import { createId } from '../../lib/ids';
import type { ChecklistItem } from '../../db/settings';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

export function ReminderSettings() {
  const { settings, update } = useSettings();
  const { notify } = useToast();
  const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;

  return (
    <div className="stack">
      <Card title="Reminders" headingLevel={3}>
        <div className="stack">
          <Toggle label="Show due-soon reminders in the app" help="Items due soon appear in Today’s priorities and Coming up on the Dashboard." checked={settings.reminders.enabled} onChange={(enabled) => update({ reminders: { enabled } })} />
          <Select
            label="Count something as “due soon” when it is due within"
            showOptional={false}
            value={String(settings.reminders.dueSoonDays)}
            options={[1, 2, 3, 5, 7].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? 'day' : 'days'}` }))}
            onChange={(v) => update({ reminders: { dueSoonDays: Number(v) } })}
          />
          <Toggle
            label="Device notifications"
            help={notificationsSupported ? 'When Steady is open, it can show one notification a day if something needs attention. Nothing is sent from a server.' : 'This browser does not support notifications.'}
            disabled={!notificationsSupported}
            checked={settings.reminders.browserNotifications}
            onChange={async (on) => {
              if (on && notificationsSupported) {
                const permission = await Notification.requestPermission();
                if (permission !== 'granted') {
                  notify('Notifications were not allowed. You can change this in your browser settings.', { tone: 'warning' });
                  return;
                }
              }
              update({ reminders: { browserNotifications: on } });
            }}
          />
        </div>
      </Card>

      <Card title="Subscription reminders" headingLevel={3} description="Renewals, free trials ending and last days to cancel. Each subscription can also set its own number of days.">
        <div className="stack">
          <Toggle label="Remind me before renewals" checked={settings.subscriptions.remindRenewals} onChange={(remindRenewals) => update({ subscriptions: { remindRenewals } })} />
          <div className="form-grid">
            <Select label="Renewals, days before" showOptional={false} value={String(settings.subscriptions.renewalDays)} options={[1, 2, 3, 5, 7, 14].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? 'day' : 'days'}` }))} onChange={(v) => update({ subscriptions: { renewalDays: Number(v) } })} />
            <Select label="Free trials ending, days before" showOptional={false} value={String(settings.subscriptions.trialDays)} options={[1, 2, 3, 5, 7].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? 'day' : 'days'}` }))} onChange={(v) => update({ subscriptions: { trialDays: Number(v) } })} />
            <Select label="Last day to cancel, days before" showOptional={false} value={String(settings.subscriptions.deadlineDays)} options={[1, 2, 3, 5, 7, 14].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? 'day' : 'days'}` }))} onChange={(v) => update({ subscriptions: { deadlineDays: Number(v) } })} />
            <Select label="Device notifications for subscriptions" showOptional={false} value={settings.subscriptions.notifyStyle} options={[{ value: 'summary', label: 'One combined summary a day' }, { value: 'individual', label: 'One notice per subscription' }]} onChange={(v) => update({ subscriptions: { notifyStyle: v as 'summary' | 'individual' } })} />
          </div>
        </div>
      </Card>

      <Card title="Daily check-in (daily reset)" headingLevel={3} description="A short routine shown on the Dashboard. Ticks reset each day. Required steps also appear in Today’s priorities.">
        <div className="stack">
          <Toggle label="Show the daily check-in on the Dashboard" checked={settings.checkin.enabled} onChange={(enabled) => update({ checkin: { enabled } })} />
          <ChecklistEditor items={settings.checkin.items} onChange={(next) => update({ checkin: { items: next } })} placeholder="e.g. Move $20 to savings" label="New daily step" />
        </div>
      </Card>
      <Card title="Weekly reset" headingLevel={3} description={`Ticks reset at the start of each week (${settings.weekStartsOn === 1 ? 'Monday' : 'Sunday'}).`}>
        <ChecklistEditor items={settings.routines.weekly.items} onChange={(next) => update({ routines: { weekly: { items: next } } })} placeholder="e.g. Check the week’s bills" label="New weekly step" />
      </Card>
      <Card title="Monthly reset" headingLevel={3} description="Ticks reset at the start of each month.">
        <ChecklistEditor items={settings.routines.monthly.items} onChange={(next) => update({ routines: { monthly: { items: next } } })} placeholder="e.g. Review subscriptions" label="New monthly step" />
      </Card>
    </div>
  );
}

/** Add, remove, reorder and mark steps required or optional. Used for every routine. */
function ChecklistEditor({ items, onChange, placeholder, label }: { items: ChecklistItem[]; onChange: (items: ChecklistItem[]) => void; placeholder: string; label: string }) {
  const [newItem, setNewItem] = useState('');
  return (
    <div className="stack">
      {items.length === 0 && <Notice tone="info">No steps yet. Add one below.</Notice>}
      <ul className="editable-list">
        {items.map((item, index) => (
          <li key={item.id} className="editable-item">
            <span className="editable-label">{item.label}</span>
            <span className={`tag ${item.required ? 'tag-required' : 'tag-optional'}`}>{item.required ? 'Required' : 'Optional'}</span>
            <div className="row-actions">
              <Button size="sm" variant="ghost" onClick={() => onChange(items.map((i) => (i.id === item.id ? { ...i, required: !i.required } : i)))}>
                Make {item.required ? 'optional' : 'required'}
              </Button>
              <Button size="sm" variant="ghost" icon="chevronUp" label={`Move “${item.label}” up`} disabled={index === 0} onClick={() => {
                const next = [...items];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                onChange(next);
              }} />
              <Button size="sm" variant="ghost" icon="trash" label={`Remove “${item.label}”`} onClick={() => onChange(items.filter((i) => i.id !== item.id))} />
            </div>
          </li>
        ))}
      </ul>
      <form
        className="row"
        style={{ alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!newItem.trim()) return;
          onChange([...items, { id: createId(), label: newItem.trim(), required: false }]);
          setNewItem('');
        }}
      >
        <div style={{ flex: '1 1 16rem' }}>
          <TextInput label={label} showOptional={false} value={newItem} onChange={setNewItem} placeholder={placeholder} />
        </div>
        <Button type="submit" icon="plus" disabled={!newItem.trim()}>
          Add step
        </Button>
      </form>
    </div>
  );
}
