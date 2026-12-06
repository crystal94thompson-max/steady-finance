import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Notice } from '../../components/display';
import { Select, TextInput } from '../../components/fields';
import { hashPasscode, verifyPasscode } from '../../lib/crypto';
import { useLock } from '../../state/LockContext';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

export function PrivacySettings() {
  const { settings, update } = useSettings();
  const { lock } = useLock();
  const { notify } = useToast();
  const [mode, setMode] = useState<'idle' | 'set' | 'remove'>('idle');
  const [current, setCurrent] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const hasLock = settings.lock.enabled && Boolean(settings.lock.hash);

  const reset = () => {
    setMode('idle');
    setCurrent('');
    setPasscode('');
    setConfirm('');
    setError(undefined);
  };

  const checkCurrent = async () => {
    if (!hasLock) return true;
    return verifyPasscode(current, { hash: settings.lock.hash!, salt: settings.lock.salt!, iterations: settings.lock.iterations });
  };

  return (
    <div className="stack">
      <Card title="Where your data lives" headingLevel={3}>
        <ul className="plain-list small">
          <li>Everything you enter is saved only in this browser, on this device. There is no account and no server.</li>
          <li>The app never connects to your bank and cannot send your data anywhere.</li>
          <li>Because data stays on this device, keep a backup file somewhere safe (see Data and backup). Encrypted backups need a password to open.</li>
          <li>Anyone who can use this device and browser profile could open the app. The app lock below adds a passcode screen.</li>
        </ul>
      </Card>

      <Card title="App lock" headingLevel={3} description={hasLock ? 'On. A passcode is needed to open Steady.' : 'Off.'}>
        <div className="stack">
          {mode === 'idle' && (
            <div className="row">
              <Button variant={hasLock ? 'secondary' : 'primary'} icon="lock" onClick={() => setMode('set')}>
                {hasLock ? 'Change passcode' : 'Set a passcode'}
              </Button>
              {hasLock && (
                <>
                  <Button variant="secondary" onClick={lock}>Lock now</Button>
                  <Button variant="ghost" onClick={() => setMode('remove')}>Turn off app lock</Button>
                </>
              )}
            </div>
          )}

          {mode !== 'idle' && (
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setError(undefined);
                setBusy(true);
                try {
                  if (!(await checkCurrent())) return setError('Your current passcode did not match.');
                  if (mode === 'remove') {
                    await update({ lock: { enabled: false, hash: null, salt: null } });
                    notify('App lock is off.');
                    return reset();
                  }
                  if (passcode.length < 4) return setError('Use at least 4 characters.');
                  if (passcode !== confirm) return setError('The two passcodes are different. Please type them again.');
                  const hashed = await hashPasscode(passcode, settings.lock.iterations);
                  await update({ lock: { enabled: true, ...hashed } });
                  notify('Passcode saved. Steady will ask for it when opened.');
                  reset();
                } finally {
                  setBusy(false);
                }
              }}
            >
              {hasLock && <TextInput label="Current passcode" type="password" autoComplete="current-password" required value={current} onChange={setCurrent} />}
              {mode === 'set' && (
                <>
                  <TextInput label="New passcode" type="password" autoComplete="new-password" required value={passcode} onChange={setPasscode} help="At least 4 characters. Numbers or words are fine." />
                  <TextInput label="Type the new passcode again" type="password" autoComplete="new-password" required value={confirm} onChange={setConfirm} />
                  <Notice tone="warning">If you forget the passcode, it cannot be recovered. You would need to clear this site's data and restore a backup file.</Notice>
                </>
              )}
              {error && <Notice tone="danger">{error}</Notice>}
              <div className="row">
                <Button variant="secondary" onClick={reset}>Cancel</Button>
                <Button type="submit" variant={mode === 'remove' ? 'danger' : 'primary'} busy={busy}>
                  {mode === 'remove' ? 'Turn off app lock' : 'Save passcode'}
                </Button>
              </div>
            </form>
          )}

          {hasLock && (
            <Select
              label="Lock automatically after no activity for"
              showOptional={false}
              value={String(settings.lock.autoLockMinutes)}
              options={[
                { value: '0', label: 'Never (only when the app is opened)' },
                { value: '2', label: '2 minutes' },
                { value: '5', label: '5 minutes' },
                { value: '10', label: '10 minutes' },
                { value: '30', label: '30 minutes' },
              ]}
              onChange={(v) => update({ lock: { autoLockMinutes: Number(v) } })}
            />
          )}
        </div>
      </Card>
    </div>
  );
}
