import { useEffect } from 'react';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import { BillScheduleSync } from './app/BillScheduleSync';
import { SubscriptionPriceSync } from './app/SubscriptionPriceSync';
import { runAutomationCycle, runStartupTasks } from './app/startup';
import { getSettings } from './db/settings';
import { FocusPage } from './pages/automation/FocusPage';
import { AutomationPage } from './pages/automation/AutomationPage';
import { GuidesPage } from './pages/automation/GuidesPage';
import { InboxPage } from './pages/automation/InboxPage';
import { RoutinesPage } from './pages/automation/RoutinesPage';
import { AppShell } from './layout/AppShell';
import { CalendarPage } from './pages/calendar/CalendarPage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { LockScreen } from './pages/LockScreen';
import { AccountsPage } from './pages/accounts/AccountsPage';
import { BillsPage, DebtPage, PaycheckPage, SavingsPage, SpendingPage, SubscriptionsPage } from './pages/modulePages';
import { NotFoundPage } from './pages/NotFoundPage';
import { ReportsPage } from './pages/reports/ReportsPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { LockProvider, useLock } from './state/LockContext';
import { SettingsProvider } from './state/SettingsContext';
import { ToastProvider } from './state/ToastContext';

/** Routes. Paths must match app/modules.tsx (a test checks this). */
export const ROUTES = [
  { path: '/', element: <DashboardPage /> },
  { path: '/accounts', element: <AccountsPage /> },
  { path: '/bills', element: <BillsPage /> },
  { path: '/subscriptions', element: <SubscriptionsPage /> },
  { path: '/spending', element: <SpendingPage /> },
  { path: '/paycheck', element: <PaycheckPage /> },
  { path: '/debt', element: <DebtPage /> },
  { path: '/savings', element: <SavingsPage /> },
  { path: '/calendar', element: <CalendarPage /> },
  { path: '/reports', element: <ReportsPage /> },
  { path: '/inbox', element: <InboxPage /> },
  { path: '/routines', element: <RoutinesPage /> },
  { path: '/guides', element: <GuidesPage /> },
  { path: '/automation', element: <AutomationPage /> },
  { path: '/settings', element: <SettingsPage /> },
];

// Hash routing works on any static host and from a local file, with no server setup.
// Focus mode sits outside the app frame: no navigation, charts or numbers beyond the task at hand.
const router = createHashRouter([{ path: '/focus', element: <FocusPage /> }, { path: '/', element: <AppShell />, children: [...ROUTES.map((r) => (r.path === '/' ? { index: true, element: r.element } : { path: r.path.slice(1), element: r.element })), { path: '*', element: <NotFoundPage /> }] }]);

/** How often automations check while Steady is open. */
const AUTOMATION_CHECK_MS = 5 * 60_000;

/** Open the chosen first page when Steady starts on the Dashboard address. */
async function openLandingPage(): Promise<void> {
  const hash = window.location.hash;
  if (hash && hash !== '#/' && hash !== '#') return;
  const { landingPage } = await getSettings();
  if (landingPage && landingPage !== '/' && ROUTES.some((r) => r.path === landingPage)) window.location.hash = `#${landingPage}`;
}

function Gate() {
  const { locked } = useLock();
  useEffect(() => {
    if (locked) return;
    void runAutomationCycle('open');
    const timer = window.setInterval(() => void runAutomationCycle(), AUTOMATION_CHECK_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void runAutomationCycle(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [locked]);
  return locked ? <LockScreen /> : (
    <>
      <BillScheduleSync />
      <SubscriptionPriceSync />
      <RouterProvider router={router} />
    </>
  );
}

export function App() {
  useEffect(() => {
    void openLandingPage();
    void runStartupTasks();
  }, []);
  return (
    <SettingsProvider>
      <ToastProvider>
        <LockProvider>
          <Gate />
        </LockProvider>
      </ToastProvider>
    </SettingsProvider>
  );
}
