import { db } from './database';

export type ThemePreference = 'system' | 'light' | 'dark';
export type TextSize = 'standard' | 'large' | 'larger';

export interface ChecklistItem {
  id: string;
  label: string;
  required: boolean;
}

export interface AppSettings {
  displayName: string;
  theme: ThemePreference;
  textSize: TextSize;
  reduceMotion: 'system' | 'on' | 'off';
  density: 'comfortable' | 'compact';
  currency: string;
  locale: string;
  weekStartsOn: 0 | 1;
  hideAmounts: boolean;
  reminders: {
    enabled: boolean;
    dueSoonDays: number;
    browserNotifications: boolean;
  };
  checkin: {
    enabled: boolean;
    items: ChecklistItem[];
    /** Completed item ids for a given date; resets automatically each day. */
    progress: { date: string; done: string[] };
  };
  lock: {
    enabled: boolean;
    hash: string | null;
    salt: string | null;
    iterations: number;
    autoLockMinutes: number;
  };
  backup: {
    autoSnapshots: boolean;
    keepSnapshots: number;
    lastSnapshotAt: string | null;
    lastExportAt: string | null;
  };
  demoMode: boolean;
  onboardingDismissed: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  displayName: '',
  theme: 'system',
  textSize: 'standard',
  reduceMotion: 'system',
  density: 'comfortable',
  currency: 'USD',
  locale: 'en-US',
  weekStartsOn: 0,
  hideAmounts: false,
  reminders: { enabled: true, dueSoonDays: 3, browserNotifications: false },
  checkin: {
    enabled: false,
    items: [
      { id: 'look-bills', label: 'Look at bills due this week', required: true },
      { id: 'log-spending', label: 'Log any spending from yesterday', required: false },
      { id: 'check-balance', label: 'Check my main account balance', required: false },
    ],
    progress: { date: '', done: [] },
  },
  lock: { enabled: false, hash: null, salt: null, iterations: 210_000, autoLockMinutes: 10 },
  backup: { autoSnapshots: true, keepSnapshots: 10, lastSnapshotAt: null, lastExportAt: null },
  demoMode: false,
  onboardingDismissed: false,
};

const SETTINGS_KEY = 'app';

type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<unknown> ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep-merges objects; arrays and primitives are replaced. Unknown keys are kept for forward compatibility. */
export function mergeSettings<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return (patch === undefined ? base : patch) as T;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    result[key] = isPlainObject(value) && isPlainObject(result[key]) ? mergeSettings(result[key], value) : value;
  }
  return result as T;
}

export async function getSettings(): Promise<AppSettings> {
  const row = await db.settings.get(SETTINGS_KEY);
  return mergeSettings(DEFAULT_SETTINGS, row?.value ?? {});
}

export async function updateSettings(patch: DeepPartial<AppSettings>): Promise<AppSettings> {
  return db.transaction('rw', db.settings, async () => {
    const next = mergeSettings(await getSettings(), patch);
    await db.settings.put({ key: SETTINGS_KEY, value: next });
    return next;
  });
}

export async function resetSettings(keep: Array<keyof AppSettings> = ['lock']): Promise<AppSettings> {
  const current = await getSettings();
  const next: AppSettings = { ...DEFAULT_SETTINGS };
  for (const key of keep) (next as unknown as Record<string, unknown>)[key] = current[key];
  await db.settings.put({ key: SETTINGS_KEY, value: next });
  return next;
}
