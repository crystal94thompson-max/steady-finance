import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Notice } from '../../components/display';
import { Select, TextInput, Toggle } from '../../components/fields';
import { createId } from '../../lib/ids';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

export function ReminderSettings() {
  const { settings, update } = useSettings();
  const { notify } = useToast();
  const [newItem, setNewItem] = useState('');
  const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;
  const items = settings.checkin.items;

  const setItems = (next: typeof items) => update({ checkin: { items: next } });

  return (
    <div className="stack">
      <Card title="Reminders" headingLevel={3}>
        <div className="stack">
          <Toggle label="Show due-soon reminders in the app" help="Items due soon appear in “Needs your attention” on the Dashboard." checked={settings.reminders.enabled} onChange={(enabled) => update({ reminders: { enabled } })} />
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

      <Card title="Daily check-in checklist" headingLevel={3} description="A short routine shown on the Dashboard. Ticks reset each day.">
        <div className="stack">
          <Toggle label="Show the daily check-in on the Dashboard" checked={settings.checkin.enabled} onChange={(enabled) => update({ checkin: { enabled } })} />
          {items.length === 0 && <Notice tone="info">No steps yet. Add one below.</Notice>}
          <ul className="editable-list">
            {items.map((item, index) => (
              <li key={item.id} className="editable-item">
                <span className="editable-label">{item.label}</span>
                <span className={`tag ${item.required ? 'tag-required' : 'tag-optional'}`}>{item.required ? 'Required' : 'Optional'}</span>
                <div className="row-actions">
                  <Button size="sm" variant="ghost" onClick={() => setItems(items.map((i) => (i.id === item.id ? { ...i, required: !i.required } : i)))}>
                    Make {item.required ? 'optional' : 'required'}
                  </Button>
                  <Button size="sm" variant="ghost" icon="chevronUp" label={`Move “${item.label}” up`} disabled={index === 0} onClick={() => {
                    const next = [...items];
                    [next[index - 1], next[index]] = [next[index], next[index - 1]];
                    setItems(next);
                  }} />
                  <Button size="sm" variant="ghost" icon="trash" label={`Remove “${item.label}”`} onClick={() => setItems(items.filter((i) => i.id !== item.id))} />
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
              setItems([...items, { id: createId(), label: newItem.trim(), required: false }]);
              setNewItem('');
            }}
          >
            <div style={{ flex: '1 1 16rem' }}>
              <TextInput label="New step" showOptional={false} value={newItem} onChange={setNewItem} placeholder="e.g. Move $20 to savings" />
            </div>
            <Button type="submit" icon="plus" disabled={!newItem.trim()}>
              Add step
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
}
