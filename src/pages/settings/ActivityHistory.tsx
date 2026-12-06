import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { db } from '../../db/database';
import { useSettings } from '../../state/SettingsContext';

/** A plain record of changes, for accountability ("when did I change that?"). */
export function ActivityHistory() {
  const { settings } = useSettings();
  const [limit, setLimit] = useState(25);
  const entries = useLiveQuery(() => db.activity.orderBy('at').reverse().limit(limit).toArray(), [limit]);
  const total = useLiveQuery(() => db.activity.count(), []);
  if (!entries) return null;
  if (entries.length === 0) return <p className="muted small">No changes recorded yet. Adding, editing, archiving and deleting will be listed here.</p>;
  const format = new Intl.DateTimeFormat(settings.locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="stack-sm">
      <ul className="activity-list">
        {entries.map((entry) => (
          <li key={entry.id}>
            <span>{entry.label}</span>
            <time className="muted small num" dateTime={entry.at}>{format.format(new Date(entry.at))}</time>
          </li>
        ))}
      </ul>
      {total !== undefined && total > limit && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setLimit((l) => l + 50)}>Show older changes</Button>
        </div>
      )}
    </div>
  );
}
