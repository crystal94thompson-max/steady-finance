import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { db } from '../db/database';
import { DEFAULT_SETTINGS, getSettings, mergeSettings, updateSettings, type AppSettings } from '../db/settings';
import { formatMoney, type Cents } from '../lib/money';
import { formatDate, type ISODate } from '../lib/dates';

interface SettingsContextValue {
  settings: AppSettings;
  update: typeof updateSettings;
  resolvedTheme: 'light' | 'dark';
  money: (cents: Cents | null | undefined, options?: { signDisplay?: 'auto' | 'always' | 'exceptZero' }) => string;
  /** Like money(), but returns "Hidden" when privacy mode is on. For charts, tooltips and screen-reader labels. */
  moneyText: (cents: Cents | null | undefined) => string;
  date: (value: ISODate | null | undefined, style?: 'short' | 'medium' | 'long') => string;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function useSystemDark(): boolean {
  const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const [dark, setDark] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const listener = (e: MediaQueryListEvent) => setDark(e.matches);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, [query]);
  return dark;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  // Wrapped in an object so "still loading" (undefined) differs from "no settings saved yet".
  const result = useLiveQuery(async () => ({ row: await db.settings.get('app') }), []);
  const loaded = result !== undefined;
  const settings = useMemo(() => mergeSettings(DEFAULT_SETTINGS, result?.row?.value ?? {}), [result]);
  const systemDark = useSystemDark();
  const resolvedTheme = settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.textSize = settings.textSize;
    root.dataset.density = settings.density;
    root.dataset.hideAmounts = String(settings.hideAmounts);
    root.dataset.reduceMotion = String(settings.reduceMotion === 'on');
    root.dataset.contrast = settings.contrast;
    root.dataset.accent = settings.accent;
    root.dataset.mode = settings.interfaceMode;
    root.lang = settings.locale.split('-')[0] || 'en';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolvedTheme === 'dark' ? '#18181b' : '#f7f4f1');
  }, [resolvedTheme, settings]);

  const money = useCallback(
    (cents: Cents | null | undefined, options: { signDisplay?: 'auto' | 'always' | 'exceptZero' } = {}) =>
      formatMoney(cents, { currency: settings.currency, locale: settings.locale, ...options }),
    [settings.currency, settings.locale],
  );
  const date = useCallback((value: ISODate | null | undefined, style: 'short' | 'medium' | 'long' = 'medium') => formatDate(value, settings.locale, style), [settings.locale]);

  const moneyText = useCallback((cents: Cents | null | undefined) => (settings.hideAmounts ? 'Hidden' : money(cents)), [settings.hideAmounts, money]);
  const value = useMemo(() => ({ settings, update: updateSettings, resolvedTheme, money, moneyText, date }), [settings, resolvedTheme, money, moneyText, date]);
  if (!loaded) return null;
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider');
  return ctx;
}

export { getSettings };
