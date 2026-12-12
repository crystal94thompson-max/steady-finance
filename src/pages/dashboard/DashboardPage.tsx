import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { EmptyState, Notice, PageHeader } from '../../components/display';
import { NetWorthPanel } from '../accounts/NetWorthPanel';
import { SubscriptionSummary } from '../subscriptions/SubscriptionSummary';
import { Link } from 'react-router-dom';
import { budgetVsActual, debtProgress, incomeAllocation, savingsProgress, spendingTrend } from '../../finance/charts';
import { buildObligations } from '../../finance/obligations';
import { computeOverview } from '../../finance/overview';
import { isValidMonthKey, monthKeyOf, monthLabel } from '../../finance/period';
import { smartPriorities } from '../../finance/automation/priorityEngine';
import { resetSuggestion } from '../../finance/automation/reset';
import { SmartPriorityPanel } from '../automation/shared';
import { computeSafeToSpend } from '../../finance/safeToSpend';
import { useFinanceData } from '../../hooks/useFinanceData';
import { formatDate, today } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { AllocationChart, BudgetChart, DebtProgressList, SavingsProgressList, TrendChart } from './charts';
import { CustomizeDialog, MonthPicker } from './DashboardControls';
import { DashboardActionsProvider } from './QuickActions';
import { GlanceStrip } from './Glance';
import { PaycheckLeft } from './PaycheckLeft';
import { SECTION_BY_ID, visibleSections, type SectionId } from './sections';
import { FocusView, GettingStarted, Obligations, Overview, QuickActionsBar, Routines, SafeToSpend } from './widgets';

export function DashboardPage() {
  const data = useFinanceData();
  const { settings, update } = useSettings();
  const [customizing, setCustomizing] = useState(false);
  const prefs = settings.dashboard;
  const todayDate = today();
  const currentMonth = monthKeyOf(todayDate);
  const month = prefs.month && isValidMonthKey(prefs.month) ? prefs.month : currentMonth;
  const simple = settings.dashboardComplexity === 'simple';
  const greeting = settings.displayName ? `Hello, ${settings.displayName}.` : 'Hello.';

  // Every figure is derived from the live records, so any change anywhere recalculates it.
  const view = useMemo(() => {
    if (!data) return null;
    const overview = computeOverview(data, month);
    return {
      overview,
      safe: computeSafeToSpend(data, todayDate, { weekStartsOn: settings.weekStartsOn }),
      obligations: buildObligations(data, todayDate),
      priorities: smartPriorities(data, settings, todayDate),
      reset: resetSuggestion(data, todayDate),
      allocation: incomeAllocation(overview),
      budget: budgetVsActual(data, month),
      trend: spendingTrend(data, month),
      debt: debtProgress(data),
      savings: savingsProgress(data, todayDate, settings.savings.focusMode),
    };
  }, [data, month, settings, todayDate]);

  const setFocus = (focusMode: boolean) => void update({ dashboard: { focusMode } });
  const setCollapsed = (id: SectionId, open: boolean) =>
    void update({ dashboard: { collapsed: open ? prefs.collapsed.filter((c) => c !== id) : [...new Set([...prefs.collapsed, id])] } });

  const header = (
    <PageHeader
      title="Dashboard"
      icon="home"
      description={`${greeting} Today is ${formatDate(todayDate, settings.locale, 'long')}.`}
      actions={simple ? undefined :
        <>
          <Button variant={prefs.focusMode ? 'primary' : 'secondary'} icon="focus" aria-pressed={prefs.focusMode} onClick={() => setFocus(!prefs.focusMode)}>
            Focus mode
          </Button>
          {!prefs.focusMode && <Button variant="ghost" icon="sliders" onClick={() => setCustomizing(true)}>Customize</Button>}
        </>
      }
    />
  );

  if (!data || !view) {
    return (
      <div className="page stack">
        <PageHeader title="Dashboard" icon="home" description={`${greeting} Today is ${formatDate(todayDate, settings.locale, 'long')}.`} />
        <p className="muted" role="status">Loading your dashboard…</p>
      </div>
    );
  }

  const monthName = monthLabel(month, settings.locale);
  // Simple dashboards show only the sections about things that need doing.
  const sections = visibleSections(prefs)
    .filter((id) => id !== 'gettingStarted' || !settings.onboardingDismissed)
    .filter((id) => settings.dashboardComplexity !== 'simple' || !SECTION_BY_ID.get(id)!.optional || id === 'gettingStarted');

  const content: Record<SectionId, () => { body: ReactNode; meta?: string }> = {
    gettingStarted: () => ({ body: <GettingStarted data={data} /> }),
    priorities: () => ({ body: <SmartPriorityPanel list={view.priorities} />, meta: view.priorities.length ? `${Math.min(1 + settings.priorities.secondaryCount, view.priorities.length)} of ${view.priorities.length}` : undefined }),
    safeToSpend: () => ({ body: <SafeToSpend result={view.safe} /> }),
    quickActions: () => ({ body: <QuickActionsBar /> }),
    obligations: () => ({ body: <Obligations items={view.obligations} />, meta: view.obligations.length ? `${view.obligations.length}` : undefined }),
    paycheckLeft: () => ({ body: <PaycheckLeft data={data} today={todayDate} /> }),
    overview: () => ({ body: <Overview overview={view.overview} isCurrentMonth={month === currentMonth} />, meta: monthName }),
    allocation: () => ({
      meta: monthName,
      body: view.allocation.income > 0 || view.allocation.parts.some((p) => p.amount > 0)
        ? <AllocationChart {...view.allocation} />
        : <EmptyState icon="paycheck" title="No income for this month yet">Add your income on the Paycheck Planner page, or log a paycheck, to see how it is split between bills, savings, debt and spending.</EmptyState>,
    }),
    budget: () => ({
      meta: monthName,
      body: view.budget.length > 0
        ? <BudgetChart rows={view.budget} />
        : <EmptyState icon="list" title="No budgets or spending yet">Give a category a monthly budget on the Spending page, or add a transaction, to compare them here.</EmptyState>,
    }),
    trend: () => ({
      meta: `6 months to ${monthLabel(month, settings.locale, 'short')}`,
      body: view.trend.some((p) => p.amount > 0)
        ? <TrendChart points={view.trend} selected={month} />
        : <EmptyState icon="chart" title="No everyday spending recorded">Add transactions on the Spending page and the monthly trend appears here.</EmptyState>,
    }),
    debt: () => ({ body: <DebtProgressList rows={view.debt} /> }),
    savings: () => ({ body: <SavingsProgressList rows={view.savings} /> }),
    subscriptions: () => ({ body: <SubscriptionSummary data={data} /> }),
    netWorth: () => ({
      body: data.accounts.some((a) => !a.archived)
        ? <NetWorthPanel data={data} />
        : <EmptyState icon="wallet" title="No accounts yet" action={<Link className="btn btn-primary btn-md" to="/accounts">Add an account</Link>}>Add your accounts to see what you own, what you owe and how it changes.</EmptyState>,
    }),
    routines: () => ({ body: <Routines /> }),
  };

  return (
    <DashboardActionsProvider data={data}>
      <div className="page stack">
        {header}
        {prefs.focusMode && !simple ? (
          <FocusView tasks={view.priorities} onExit={() => setFocus(false)} />
        ) : (
          <>
            {view.reset && (
              <Notice tone="info" title={`Welcome back. It has been ${view.reset.gapDays} days since anything was recorded.`} actions={<Link className="btn btn-secondary btn-sm" to="/guides?view=reset">Start a financial reset</Link>}>
                A reset starts from today in a few short steps. Nothing missed has to be caught up first, and everything you recorded before is kept.
              </Notice>
            )}
            <GlanceStrip safe={view.safe} obligations={view.obligations} overview={view.overview} today={todayDate} />
            {!simple && (
              <div className="dash-toolbar">
                <MonthPicker month={month} onChange={(m) => void update({ dashboard: { month: m } })} />
                <p className="muted small">The month applies to the overview and charts. Safe to spend and priorities always use today.</p>
              </div>
            )}
            {sections.length === 0 ? (
              <EmptyState icon="sliders" title="All sections are hidden" action={<Button variant="primary" onClick={() => setCustomizing(true)}>Choose sections</Button>}>
                Choose which sections to show.
              </EmptyState>
            ) : (
              <div className="dash-grid">
                {sections.map((id) => {
                  const def = SECTION_BY_ID.get(id)!;
                  const { body, meta } = content[id]();
                  return (
                    <div key={id} className={`dash-section card span-${def.width}${def.optional ? '' : ' is-essential'}`} data-section={id}>
                      <CollapsibleSection title={def.title} optional={def.optional} meta={meta} open={!prefs.collapsed.includes(id)} onOpenChange={(open) => setCollapsed(id, open)}>
                        {body}
                      </CollapsibleSection>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
      <CustomizeDialog open={customizing} onClose={() => setCustomizing(false)} />
    </DashboardActionsProvider>
  );
}
