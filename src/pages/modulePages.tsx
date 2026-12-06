import { CollapsibleSection } from '../components/CollapsibleSection';
import { Amount, ProgressBar } from '../components/display';
import { RecordManager } from '../components/RecordManager';
import type { Column } from '../components/DataTable';
import type { AnyRecord, Goal } from '../db/types';
import { progress } from '../lib/calculations';
import { ModulePage } from './ModulePlaceholder';
import { useFinanceData } from '../hooks/useFinanceData';
import { setAsideFor } from './setAside';

function setAsideColumn(map: Map<string, { held: number; planned: number }>): Column<AnyRecord> {
  return {
    key: 'setAside', label: 'Set aside from pay', align: 'end', hideOnMobile: true,
    sortValue: (row) => map.get(row.id)?.held ?? 0,
    render: (row) => {
      const v = map.get(row.id);
      if (!v || (!v.held && !v.planned)) return <span className="muted">—</span>;
      return <span>{v.held ? <Amount cents={v.held} /> : null}{v.planned ? <span className="muted small">{v.held ? ' + ' : ''}<Amount cents={v.planned} /> planned</span> : null}</span>;
    },
  };
}

export { BillsPage } from './bills/BillsPage';
export { SubscriptionsPage } from './subscriptions/SubscriptionsPage';
export { SpendingPage } from './spending/SpendingPage';
export { PaycheckPage } from './paycheck/PaycheckPage';
export { DebtPage } from './debt/DebtPage';

export function SavingsPage() {
  const setAside = setAsideFor(useFinanceData(), 'goal');
  const progressColumn: Column<AnyRecord> = {
    key: 'progress',
    label: 'Progress',
    sortValue: (row) => progress((row as Goal).savedCents, (row as Goal).targetCents),
    render: (row) => {
      const goal = row as Goal;
      const value = progress(goal.savedCents, goal.targetCents);
      return (
        <div className="progress-cell">
          <ProgressBar value={value} label={`${goal.name} progress`} />
          <span className="small muted num">{Math.round(value * 100)}%</span>
        </div>
      );
    },
  };
  return (
    <ModulePage moduleId="savings">
      <RecordManager table="goals" extraColumns={[progressColumn, setAsideColumn(setAside)]} emptyIcon="sprout" emptyText="Add something you are saving toward, like an emergency fund or a planned purchase." />
      <CollapsibleSection title="Contribution history" storageId="savings-contributions" defaultOpen={false} optional>
        <RecordManager table="goalContributions" emptyIcon="history" emptyText="Savings you add on the dashboard appear here." />
      </CollapsibleSection>
    </ModulePage>
  );
}
