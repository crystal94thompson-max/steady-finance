import { useState } from 'react';
import { Agenda } from './dashboard/Agenda';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { SegmentedControl } from '../components/fields';
import { RecordManager } from '../components/RecordManager';
import { ModulePage } from './ModulePlaceholder';

export function CalendarPage() {
  const [days, setDays] = useState<'14' | '30' | '60'>('30');
  return (
    <ModulePage moduleId="calendar">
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
