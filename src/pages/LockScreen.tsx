import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { TextInput } from '../components/fields';
import { Icon } from '../components/Icon';
import { useLock } from '../state/LockContext';

export function LockScreen() {
  const { unlock } = useLock();
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    formRef.current?.querySelector('input')?.focus();
  }, []);

  return (
    <main className="lock-screen">
      <form
        ref={formRef}
        className="lock-card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const ok = await unlock(passcode);
          setBusy(false);
          if (!ok) {
            setError('That passcode did not match. Please try again.');
            setPasscode('');
          }
        }}
      >
        <span className="page-icon" aria-hidden="true">
          <Icon name="lock" size={22} />
        </span>
        <h1>Steady is locked</h1>
        <p className="muted">Enter your passcode to continue.</p>
        <TextInput label="Passcode" type="password" autoComplete="current-password" value={passcode} onChange={(v) => { setPasscode(v); setError(undefined); }} error={error} showOptional={false} />
        <Button type="submit" variant="primary" busy={busy} disabled={!passcode}>
          Unlock
        </Button>
        <p className="muted small">
          Forgot it? Your data stays on this device. You can clear this site's data in your browser settings and restore from a backup file.
        </p>
      </form>
    </main>
  );
}
