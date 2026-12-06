import { useId } from 'react';
import { Icon } from './Icon';

export interface ChecklistEntry {
  id: string;
  label: string;
  required?: boolean;
  done: boolean;
}

/** Tick-off list. Required items are grouped first and labelled, optional ones after. */
export function Checklist({ items, onToggle, title }: { items: ChecklistEntry[]; onToggle: (id: string, done: boolean) => void; title: string }) {
  const headingId = useId();
  const required = items.filter((i) => i.required);
  const optional = items.filter((i) => !i.required);
  const doneCount = items.filter((i) => i.done).length;

  const renderGroup = (group: ChecklistEntry[], groupLabel: string) =>
    group.length > 0 && (
      <div className="checklist-group">
        <p className="checklist-group-label">{groupLabel}</p>
        <ul className="checklist">
          {group.map((item) => (
            <li key={item.id}>
              <label className={`checklist-item ${item.done ? 'is-done' : ''}`}>
                <input type="checkbox" checked={item.done} onChange={(e) => onToggle(item.id, e.target.checked)} />
                <span className="checkbox-visual" aria-hidden="true">
                  {item.done && <Icon name="check" size={14} />}
                </span>
                <span>{item.label}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <div className="stack-sm" role="group" aria-labelledby={headingId}>
      <p id={headingId} className="visually-hidden">
        {title}
      </p>
      <p className="muted small" aria-live="polite">
        {doneCount === items.length && items.length > 0 ? 'All done. Nice work.' : `${doneCount} of ${items.length} done`}
      </p>
      {renderGroup(required, 'Needs doing')}
      {renderGroup(optional, 'If you have time')}
    </div>
  );
}
