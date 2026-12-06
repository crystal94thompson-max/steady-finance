import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { verifyPasscode } from '../lib/crypto';
import { useSettings } from './SettingsContext';

interface LockContextValue {
  locked: boolean;
  lock: () => void;
  unlock: (passcode: string) => Promise<boolean>;
}

const LockContext = createContext<LockContextValue | null>(null);

/**
 * Optional app lock. It hides the app behind a passcode on open and after a
 * period without activity. It is a privacy screen for a shared device; data
 * in the browser's storage is protected by the device's own account security.
 */
export function LockProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const { enabled, hash, salt, iterations, autoLockMinutes } = settings.lock;
  const lockActive = enabled && Boolean(hash && salt);
  const [locked, setLocked] = useState(lockActive);
  const lastActivity = useRef(Date.now());

  useEffect(() => {
    if (!lockActive) setLocked(false);
  }, [lockActive]);

  const lock = useCallback(() => {
    if (lockActive) setLocked(true);
  }, [lockActive]);

  const unlock = useCallback(
    async (passcode: string) => {
      if (!hash || !salt) return true;
      const ok = await verifyPasscode(passcode, { hash, salt, iterations });
      if (ok) {
        lastActivity.current = Date.now();
        setLocked(false);
      }
      return ok;
    },
    [hash, salt, iterations],
  );

  useEffect(() => {
    if (!lockActive || autoLockMinutes <= 0) return;
    const touch = () => (lastActivity.current = Date.now());
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivity.current > autoLockMinutes * 60_000) setLocked(true);
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      window.clearInterval(timer);
    };
  }, [lockActive, autoLockMinutes]);

  const value = useMemo(() => ({ locked: lockActive && locked, lock, unlock }), [lockActive, locked, lock, unlock]);
  return <LockContext.Provider value={value}>{children}</LockContext.Provider>;
}

export function useLock(): LockContextValue {
  const ctx = useContext(LockContext);
  if (!ctx) throw new Error('useLock must be used inside LockProvider');
  return ctx;
}
