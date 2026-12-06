import { useState } from 'react';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { addMonthsToKey, monthKeyOf, monthLabel, type MonthKey } from '../../finance/period';
import { today } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { DEFAULT_ORDER, moveSection, normalizeOrder, SECTION_BY_ID, type SectionId } from './sections';

/** Month and year selector for the overview and charts. The choice is saved. */
export function MonthPicker({ month, onChange }: { month: MonthKey; onChange: (month: MonthKey | null) => void }) {
  const { settings } = useSettings();
  const current = monthKeyOf(today());
  const [year, monthNumber] = month.split('-').map(Number);
  const thisYear = Number(current.slice(0, 4));
  const years = Array.from({ length: 8 }, (_, i) => thisYear - 6 + i).filter((y) => y >= 2000);
  if (!years.includes(year)) years.push(year);
  years.sort((a, b) => a - b);
  const set = (key: MonthKey) => onChange(key === current ? null : key);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="month-picker" role="group" aria-label="Month shown in the overview and charts">
      <Button size="sm" variant="ghost" icon="chevronLeft" label="Previous month" onClick={() => set(addMonthsToKey(month, -1))} />
      <label className="visually-hidden" htmlFor="dash-month">Month</label>
      <select id="dash-month" className="input select compact" value={monthNumber} onChange={(e) => set(`${year}-${pad(Number(e.target.value))}`)}>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
          <option key={m} value={m}>{monthLabel(`2000-${pad(m)}`, settings.locale).replace(/\s*2000\s*/, '')}</option>
        ))}
      </select>
      <label className="visually-hidden" htmlFor="dash-year">Year</label>
      <select id="dash-year" className="input select compact" value={year} onChange={(e) => set(`${e.target.value}-${pad(monthNumber)}`)}>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      <Button size="sm" variant="ghost" icon="chevronRight" label="Next month" onClick={() => set(addMonthsToKey(month, 1))} />
      {month !== current && <Button size="sm" variant="secondary" onClick={() => onChange(null)}>This month</Button>}
    </div>
  );
}

/** Rearrange, show or hide dashboard sections. Changes save immediately. */
export function CustomizeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, update } = useSettings();
  const prefs = settings.dashboard;
  const order = normalizeOrder(prefs.order);
  const [announcement, setAnnouncement] = useState('');
  const save = (patch: Partial<typeof prefs>) => void update({ dashboard: patch });

  const move = (id: SectionId, delta: -1 | 1) => {
    const next = moveSection(order, id, delta);
    save({ order: next });
    setAnnouncement(`${SECTION_BY_ID.get(id)!.title} moved to position ${next.indexOf(id) + 1} of ${next.length}.`);
  };
  const toggle = (id: SectionId, visible: boolean) => {
    save({ hidden: visible ? prefs.hidden.filter((h) => h !== id) : [...prefs.hidden, id] });
    if (id === 'gettingStarted' && visible) void update({ onboardingDismissed: false });
  };

  return (
    <Modal open={open} onClose={onClose} title="Customize the dashboard" description="Choose what to show and in what order. Changes are saved straight away." size="md"
      footer={<>
        <Button variant="ghost" onClick={() => { save({ order: [...DEFAULT_ORDER], hidden: [], collapsed: [] }); setAnnouncement('Dashboard layout reset to the default.'); }}>Reset to default</Button>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </>}
    >
      <p className="visually-hidden" aria-live="polite">{announcement}</p>
      <ol className="customize-list">
        {order.map((id, index) => {
          const section = SECTION_BY_ID.get(id)!;
          const visible = !prefs.hidden.includes(id);
          return (
            <li key={id} className={visible ? '' : 'is-hidden'}>
              <label className="customize-check">
                <input type="checkbox" checked={visible} onChange={(e) => toggle(id, e.target.checked)} />
                <span>
                  <span className="customize-title">{section.title}</span>
                  <span className="muted small">{section.description}</span>
                </span>
              </label>
              <div className="row customize-move">
                <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${section.title} up`} disabled={index === 0} onClick={() => move(id, -1)} />
                <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${section.title} down`} disabled={index === order.length - 1} onClick={() => move(id, 1)} />
              </div>
            </li>
          );
        })}
      </ol>
    </Modal>
  );
}
