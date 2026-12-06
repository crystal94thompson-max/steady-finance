import { useState } from 'react';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { disableDemoMode } from '../demo/demoMode';
import { useSettings } from '../state/SettingsContext';
import { useToast } from '../state/ToastContext';

export function DemoBanner() {
  const { settings } = useSettings();
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  if (!settings.demoMode) return null;
  return (
    <div className="demo-banner" role="region" aria-label="Demo mode">
      <Icon name="sparkle" />
      <p>
        <strong>Demo mode is on.</strong> <span className="muted">Records marked “Sample” are examples, not real data.</span>
      </p>
      <Button
        size="sm"
        variant="secondary"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const removed = await disableDemoMode();
            notify(`Demo mode is off. Removed ${removed} sample records; your own records were kept.`);
          } finally {
            setBusy(false);
          }
        }}
      >
        Remove sample data
      </Button>
    </div>
  );
}
