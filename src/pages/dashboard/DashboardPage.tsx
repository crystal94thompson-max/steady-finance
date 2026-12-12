import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Checklist } from '../../components/Checklist';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, Notice, PageHeader, ProgressBar, StatCard } from '../../components/display';
import { db } from '../../db/database';
import { netWorth, progress, totalMonthly } from '../../lib/calculations';
import { formatDate, today } from '../../lib/dates';
import { sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { AgendaList, useAgenda } from './Agenda';
import { GoalsCard, QuickActions, SafeToSpendCard, SpendingBreakdownCard } from './MoneyCards';
import { PlannedFeatures } from '../ModulePlaceholder';
import { MODULES } from '../../app/modules';

function useSummary() {
  return useLiveQuery(async () => {
    const [accounts, bills, subscriptions, goals, counts] = await Promise.all([
      db.accounts.toArray(),
      db.bills.toArray(),
      db.subscriptions.toArray(),
      db.goals.toArray(),
      Promise.all([db.accounts.count(), db.bills.count(), db.transactions.count()]),
    ]);
    const activeGoals = goals.filter((g) => !g.archived);
    return {
      worth: netWorth(accounts),
      hasAccounts: accounts.some((a) => !a.archived),
      billsMonthly: totalMonthly(bills),
      hasBills: bills.some((b) => !b.archived),
      subsMonthly: totalMonthly(subscriptions.filter((s) => s.status === 'active' || s.status === 'trial')),
      hasSubs: subscriptions.some((s) => !s.archived),
      goalSaved: sumCents(activeGoals.map((g) => g.savedCents)),
      goalTarget: sumCents(activeGoals.map((g) => g.targetCents)),
      hasGoals: activeGoals.length > 0,
      counts: { accounts: counts[0], bills: counts[1], transactions: counts[2] },
    };
  }, []);
}

function GettingStarted({ summary }: { summary: NonNullable<ReturnType<typeof useSummary>> }) {
  const { settings, update } = useSettings();
  const steps = [
    { id: 'display', label: 'Choose how the app looks (text size, light or dark)', done: settings.theme !== 'system' || settings.textSize !== 'standard', to: '/settings', required: false },
    { id: 'account', label: 'Add your main account', done: summary.counts.accounts > 0, to: '/accounts', required: true },
    { id: 'bills', label: 'Add the bills you pay regularly', done: summary.counts.bills > 0, to: '/bills', required: true },
    { id: 'backup', label: 'Save your first backup file', done: Boolean(settings.backup.lastExportAt), to: '/settings', required: true },
    { id: 'lock', label: 'Turn on the app lock (if others use this device)', done: settings.lock.enabled, to: '/settings', required: false },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <Card
      tone="blush"
      title="Getting started"
      description={`${doneCount} of ${steps.length} steps done. Take them in any order, at your own pace.`}
      actions={
        <Button size="sm" variant="ghost" onClick={() => update({ onboardingDismissed: true })}>
          Hide this
        </Button>
      }
    >
      <ProgressBar value={doneCount / steps.length} label="Getting started progress" tone="blush" />
      <ol className="steps">
        {steps.map((step) => (
          <li key={step.id} className={step.done ? 'is-done' : ''}>
            <span className="step-mark" aria-hidden="true">{step.done ? '✓' : ''}</span>
            <span className="step-text">
              {step.done ? <span>{step.label}</span> : <Link to={step.to}>{step.label}</Link>}
              {!step.required && <span className="tag tag-optional">Optional</span>}
              <span className="visually-hidden">{step.done ? ' (done)' : ' (not done yet)'}</span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function DailyCheckin() {
  const { settings, update } = useSettings();
  const todayDate = today();
  const done = settings.checkin.progress.date === todayDate ? settings.checkin.progress.done : [];
  const items = settings.checkin.items.map((item) => ({ ...item, done: done.includes(item.id) }));
  return (
    <Card title="Today's money check-in" description="A short routine. It resets each day.">
      <Checklist
        title="Today's money check-in"
        items={items}
        onToggle={(id, checked) =>
          update({ checkin: { progress: { date: todayDate, done: checked ? [...new Set([...done, id])] : done.filter((d) => d !== id) } } })
        }
      />
    </Card>
  );
}

export function DashboardPage() {
  const { settings } = useSettings();
  const summary = useSummary();
  const agenda = useAgenda(7);
  const dashboardModule = MODULES.find((m) => m.id === 'dashboard')!;
  const greeting = settings.displayName ? `Hello, ${settings.displayName}.` : 'Hello.';

  const attention = (agenda ?? []).filter((i) => i.required && ['overdue', 'due-today', 'due-soon'].includes(i.status));
  const comingUp = (agenda ?? []).filter((i) => !attention.includes(i));
  const overdueCount = attention.filter((i) => i.status === 'overdue').length;

  return (
    <div className="page stack">
      <PageHeader title="Dashboard" icon="home" description={`${greeting} Today is ${formatDate(today(), settings.locale, 'long')}.`} />

      <QuickActions />

      {summary && !settings.onboardingDismissed && <GettingStarted summary={summary} />}

      <Card
        title="Needs your attention"
        description="Required actions due soon or overdue. Autopay items are not listed here."
        actions={attention.length > 0 ? <span className="count-pill">{attention.length}</span> : undefined}
      >
        {agenda === undefined ? (
          <p className="muted">Loading…</p>
        ) : attention.length === 0 ? (
          <Notice tone="success" title="Nothing needs your attention right now.">
            When a bill, debt payment or required reminder is due within {settings.reminders.dueSoonDays} days, it will show up here.
          </Notice>
        ) : (
          <div className="stack">
            {overdueCount > 0 && (
              <Notice tone="danger" title={`${overdueCount} ${overdueCount === 1 ? 'item is' : 'items are'} past due.`}>
                It is okay. Start with the first one on the list.
              </Notice>
            )}
            <AgendaList items={attention} />
          </div>
        )}
      </Card>

      <SafeToSpendCard />

      {settings.checkin.enabled && <DailyCheckin />}

      <CollapsibleSection title="At a glance" storageId="dashboard-glance" optional>
        {summary && (
          <div className="grid grid-stats">
            <StatCard icon="wallet" label="Net worth" value={summary.hasAccounts ? <Amount cents={summary.worth.net} /> : '—'} hint={summary.hasAccounts ? <>Assets <Amount cents={summary.worth.assets} /> · Owed <Amount cents={summary.worth.liabilities} /></> : <Link to="/accounts">Add accounts to see this</Link>} />
            <StatCard icon="receipt" label="Bills per month" value={summary.hasBills ? <Amount cents={summary.billsMonthly} /> : '—'} hint={summary.hasBills ? 'Average across all schedules' : <Link to="/bills">Add bills to see this</Link>} />
            <StatCard icon="repeat" label="Subscriptions per month" value={summary.hasSubs ? <Amount cents={summary.subsMonthly} /> : '—'} hint={summary.hasSubs ? 'Active and trial services' : <Link to="/subscriptions">Add subscriptions to see this</Link>} />
            <StatCard
              icon="sprout"
              label="Saved toward goals"
              value={summary.hasGoals ? <Amount cents={summary.goalSaved} /> : '—'}
              hint={summary.hasGoals ? <><ProgressBar value={progress(summary.goalSaved, summary.goalTarget)} label="All goals progress" />of <Amount cents={summary.goalTarget} /> total</> : <Link to="/savings">Add a goal to see this</Link>}
            />
          </div>
        )}
      </CollapsibleSection>

      <CollapsibleSection title="Spending and goals" storageId="dashboard-spending-goals" optional>
        <div className="grid grid-2">
          <SpendingBreakdownCard />
          <GoalsCard />
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="Coming up this week" storageId="dashboard-coming-up" optional meta={agenda ? `${comingUp.length}` : undefined}>
        {agenda && <AgendaList items={comingUp} emptyTitle="A quiet week" emptyText="Nothing else is scheduled in the next 7 days." />}
      </CollapsibleSection>

      <PlannedFeatures items={dashboardModule.planned} storageId="planned-dashboard" />
    </div>
  );
}
