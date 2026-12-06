import { CollapsibleSection } from '../components/CollapsibleSection';
import { Amount, ProgressBar } from '../components/display';
import { RecordManager } from '../components/RecordManager';
import type { Column } from '../components/DataTable';
import type { AnyRecord, Debt, Goal } from '../db/types';
import { monthlyInterest, progress } from '../lib/calculations';
import { ModulePage } from './ModulePlaceholder';

export { BillsPage } from './bills/BillsPage';
export { SubscriptionsPage } from './subscriptions/SubscriptionsPage';
export { SpendingPage } from './spending/SpendingPage';
export { PaycheckPage } from './paycheck/PaycheckPage';

export function DebtPage() {
  const interestColumn: Column<AnyRecord> = {
    key: 'interest',
    label: 'Interest / month (est.)',
    align: 'end',
    hideOnMobile: true,
    sortValue: (row) => ((row as Debt).aprBps ? monthlyInterest((row as Debt).balanceCents, (row as Debt).aprBps!) : null),
    render: (row) => ((row as Debt).aprBps ? <Amount cents={monthlyInterest((row as Debt).balanceCents, (row as Debt).aprBps!)} /> : <span className="muted">—</span>),
  };
  return (
    <ModulePage moduleId="debt">
      <RecordManager table="debts" extraColumns={[interestColumn]} emptyIcon="scale" emptyText="Add what you owe. The balance and minimum payment are enough to start." />
      <CollapsibleSection title="Payment history" storageId="debt-payments" defaultOpen={false} optional>
        <RecordManager table="debtPayments" emptyIcon="history" emptyText="Debt payments you record on the dashboard appear here." />
      </CollapsibleSection>
    </ModulePage>
  );
}

export function SavingsPage() {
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
      <RecordManager table="goals" extraColumns={[progressColumn]} emptyIcon="sprout" emptyText="Add something you are saving toward, like an emergency fund or a planned purchase." />
      <CollapsibleSection title="Contribution history" storageId="savings-contributions" defaultOpen={false} optional>
        <RecordManager table="goalContributions" emptyIcon="history" emptyText="Savings you add on the dashboard appear here." />
      </CollapsibleSection>
    </ModulePage>
  );
}
