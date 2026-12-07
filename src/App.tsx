import { useEffect } from 'react';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import { BillScheduleSync } from './app/BillScheduleSync';
import { SubscriptionPriceSync } from './app/SubscriptionPriceSync';
import { maybeNotify, maybeNotifyCalendar, runStartupTasks } from './app/startup';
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
  { path: '/settings', element: <SettingsPage /> },
];

// Hash routing works on any static host and from a local file, with no server setup.
const router = createHashRouter([{ path: '/', element: <AppShell />, children: [...ROUTES.map((r) => (r.path === '/' ? { index: true, element: r.element } : { path: r.path.slice(1), element: r.element })), { path: '*', element: <NotFoundPage /> }] }]);

function Gate() {
  const { locked } = useLock();
  useEffect(() => {
    if (locked) return;
    void maybeNotify();
    void maybeNotifyCalendar();
    const timer = window.setInterval(() => void maybeNotifyCalendar(), 15 * 60_000);
    return () => window.clearInterval(timer);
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
