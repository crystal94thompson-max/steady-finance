import { CollapsibleSection } from '../components/CollapsibleSection';
import { DueBadge, Amount, ProgressBar } from '../components/display';
import { RecordManager } from '../components/RecordManager';
import type { Column } from '../components/DataTable';
import type { Account, AnyRecord, Bill, Debt, Goal, Subscription } from '../db/types';
import { useRecords } from '../hooks/useRecords';
import { currentBalance, isLiability } from '../finance/ledger';
import { dueStatus, monthlyInterest, progress } from '../lib/calculations';
import { today } from '../lib/dates';
import { monthlyEquivalent } from '../lib/recurrence';
import { useSettings } from '../state/SettingsContext';
import { ModulePage } from './ModulePlaceholder';

export function AccountsPage() {
  const transactions = useRecords('transactions', { includeArchived: false }) ?? [];
  const balance = (row: AnyRecord) => currentBalance(row as Account, transactions);
  const balanceColumn: Column<AnyRecord> = {
    key: 'currentBalance',
    label: 'Balance',
    align: 'end',
    sortable: true,
    sortValue: balance,
    render: (row) => (
      <span className="stack-xs">
        <Amount cents={balance(row)} />
        {isLiability(row as Account) && <span className="muted small">owed</span>}
      </span>
    ),
  };
  return (
    <ModulePage moduleId="accounts">
      <p className="muted small">Balances include entries added since you last updated them. Update a balance any time from the dashboard (“Update balance”) or by editing the account.</p>
      <RecordManager table="accounts" extraColumns={[balanceColumn]} emptyIcon="wallet" emptyText="Add the accounts you use: checking, savings, cards, cash, or loans. No account numbers are needed." />
    </ModulePage>
  );
}

export function BillsPage() {
  const { settings } = useSettings();
  const statusColumn: Column<AnyRecord> = {
    key: 'status',
    label: 'Status',
    sortable: true,
    sortValue: (row) => (row as Bill).dueDate,
    render: (row) => <DueBadge status={dueStatus((row as Bill).dueDate, today(), { soonDays: settings.reminders.dueSoonDays })} />,
  };
  return (
    <ModulePage moduleId="bills">
      <RecordManager table="bills" extraColumns={[statusColumn]} emptyIcon="receipt" emptyText="Add bills like rent, phone, or insurance. Each one needs a name, an amount, and a next due date." />
      <CollapsibleSection title="Payment history" storageId="bills-payments" defaultOpen={false} optional>
        <RecordManager table="billPayments" emptyIcon="history" emptyText="Payments you mark as paid on the dashboard appear here." />
      </CollapsibleSection>
    </ModulePage>
  );
}

export function SubscriptionsPage() {
  const monthlyColumn: Column<AnyRecord> = {
    key: 'monthly',
    label: 'Per month',
    align: 'end',
    hideOnMobile: true,
    sortValue: (row) => monthlyEquivalent((row as Subscription).amountCents, (row as Subscription).frequency),
    render: (row) => <Amount cents={monthlyEquivalent((row as Subscription).amountCents, (row as Subscription).frequency)} />,
  };
  return (
    <ModulePage moduleId="subscriptions">
      <RecordManager table="subscriptions" extraColumns={[monthlyColumn]} emptyIcon="repeat" emptyText="Add services that charge you automatically, like streaming, apps, or memberships." />
    </ModulePage>
  );
}

export function SpendingPage() {
  return (
    <ModulePage moduleId="spending">
      <CollapsibleSection title="Transactions" storageId="spending-transactions">
        <RecordManager table="transactions" emptyIcon="cart" emptyText="Record money in or out. Only the date, description and amount are needed." />
      </CollapsibleSection>
      <CollapsibleSection title="Categories" storageId="spending-categories" defaultOpen={false} optional>
        <RecordManager table="categories" emptyIcon="list" emptyText="Categories group your spending, like Groceries or Transport. Add only the ones you find useful." />
      </CollapsibleSection>
    </ModulePage>
  );
}

export function PaycheckPage() {
  return (
    <ModulePage moduleId="paycheck">
      <CollapsibleSection title="Income" storageId="paycheck-income">
        <RecordManager table="incomeSources" emptyIcon="paycheck" emptyText="Add where your money comes from and when it arrives. This will power the paycheck plan." />
      </CollapsibleSection>
    </ModulePage>
  );
}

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
