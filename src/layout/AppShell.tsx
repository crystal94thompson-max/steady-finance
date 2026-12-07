import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { MODULES, moduleForPath } from '../app/modules';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { QuickAdd } from './QuickAdd';
import { DemoBanner } from './DemoBanner';
import { useLock } from '../state/LockContext';
import { useSettings } from '../state/SettingsContext';

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <ul className="nav-list">
      {MODULES.map((module) => (
        <li key={module.id} className={module.id === 'settings' ? 'nav-settings' : undefined}>
          <NavLink to={module.path} end={module.path === '/'} className={({ isActive }) => `nav-link ${isActive ? 'is-active' : ''}`} onClick={onNavigate}>
            <Icon name={module.icon} />
            <span>{module.label}</span>
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="32" height="32">
          <rect width="32" height="32" rx="10" fill="var(--burgundy)" />
          <path d="M9 20c3 0 4-8 7-8s4 8 7 8" fill="none" stroke="#F3D3D0" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="16" cy="12" r="2" fill="#D9BC82" />
        </svg>
      </span>
      <span className="brand-name">Steady</span>
    </div>
  );
}

export function AppShell() {
  const location = useLocation();
  const current = moduleForPath(location.pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const { settings, update, resolvedTheme } = useSettings();
  const { lock } = useLock();
  const firstRender = useRef(true);

  // Predictable page changes: update the tab title, scroll to top, move focus to the page heading.
  useEffect(() => {
    document.title = current ? `${current.label} · Steady` : 'Steady';
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    document.getElementById('page-title')?.focus({ preventScroll: true });
  }, [location.pathname, current]);

  const toggleTheme = () => update({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
  const toggleHide = () => update({ hideAmounts: !settings.hideAmounts });

  const utilityButtons = (
    <>
      <Button variant="ghost" icon={settings.hideAmounts ? 'eye' : 'eyeOff'} label={settings.hideAmounts ? 'Show amounts' : 'Hide amounts'} aria-pressed={settings.hideAmounts} onClick={toggleHide} />
      <Button variant="ghost" icon={resolvedTheme === 'dark' ? 'sun' : 'moon'} label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleTheme} />
      {settings.lock.enabled && settings.lock.hash && <Button variant="ghost" icon="lock" label="Lock now" onClick={lock} />}
    </>
  );

  return (
    <div className="app">
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('page-title')?.focus(); }}>
        Skip to content
      </a>

      <aside className="sidebar" aria-label="Main">
        <Brand />
        <nav aria-label="Main navigation">
          <NavList />
        </nav>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-mobile-brand">
            <Brand />
          </div>
          <div className="topbar-actions">
            <Button variant="primary" icon="plus" onClick={() => setQuickAddOpen(true)} className="quick-add-button">
              Quick add
            </Button>
            {utilityButtons}
          </div>
        </header>

        <DemoBanner />

        <main id="main" className="content">
          <Outlet />
        </main>
      </div>

      <nav className="tabbar" aria-label="Quick navigation">
        {MODULES.filter((m) => m.mobileTab).map((module) => (
          <NavLink key={module.id} to={module.path} end={module.path === '/'} className={({ isActive }) => `tab ${isActive ? 'is-active' : ''}`}>
            <Icon name={module.icon} />
            <span>{module.id === 'calendar' ? 'Calendar' : module.label}</span>
          </NavLink>
        ))}
        <button type="button" className={`tab ${menuOpen ? 'is-active' : ''}`} onClick={() => setMenuOpen(true)} aria-haspopup="dialog">
          <Icon name="menu" />
          <span>Menu</span>
        </button>
      </nav>

      <Modal open={menuOpen} onClose={() => setMenuOpen(false)} title="Menu" size="sm">
        <nav aria-label="All sections">
          <NavList onNavigate={() => setMenuOpen(false)} />
        </nav>
      </Modal>

      <QuickAdd open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </div>
  );
}
