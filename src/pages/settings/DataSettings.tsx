import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Notice, StatusBadge } from '../../components/display';
import { Select, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import {
  backupFileName,
  clearAllData,
  countRecords,
  createBackup,
  createSnapshot,
  parseBackup,
  restoreBackup,
  restoreSnapshot,
  serializeBackup,
  type BackupFile,
} from '../../db/backup';
import { commitCsvImport, csvFileName, exportTableCsv, previewCsvImport, type CsvImportPreview } from '../../db/csv';
import { db, RECORD_TABLES, requestPersistentStorage } from '../../db/database';
import { ENTITIES } from '../../db/entities';
import type { RecordTableName } from '../../db/types';
import { countDemoRecords, disableDemoMode, enableDemoMode } from '../../demo/demoMode';
import { downloadText, readFileText } from '../../lib/download';
import { nowISO } from '../../lib/ids';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

const TABLE_OPTIONS = RECORD_TABLES.filter((t) => t !== 'paycheckPlans').map((t) => ({ value: t, label: ENTITIES[t].plural.replace(/^./, (c) => c.toUpperCase()) }));
/** Balance checks and snapshots are created by the app itself, so they are exported but not imported. */
const IMPORT_OPTIONS = TABLE_OPTIONS.filter((o) => o.value !== 'reconciliations' && o.value !== 'balanceSnapshots');

function formatTimestamp(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

function StorageStatus() {
  const [status, setStatus] = useState<'persisted' | 'not-persisted' | 'unsupported' | 'checking'>('checking');
  const [usage, setUsage] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      if (!navigator.storage?.persisted) return setStatus('unsupported');
      setStatus((await navigator.storage.persisted()) ? 'persisted' : 'not-persisted');
      const estimate = await navigator.storage.estimate?.();
      if (estimate?.usage !== undefined) setUsage(`${(estimate.usage / 1024).toFixed(0)} KB used`);
    })();
  }, []);
  return (
    <div className="row-between">
      <div className="stack-sm" style={{ gap: 'var(--space-1)' }}>
        <p>
          {status === 'persisted' && <StatusBadge tone="success">Protected storage is on</StatusBadge>}
          {status === 'not-persisted' && <StatusBadge tone="warning">Standard storage</StatusBadge>}
          {status === 'unsupported' && <StatusBadge tone="neutral">Storage status unavailable</StatusBadge>}
        </p>
        <p className="muted small">
          {status === 'persisted'
            ? 'The browser will not clear Steady’s data to free up space.'
            : 'Asking for protected storage makes it less likely the browser clears data when space is low.'}
          {usage && ` ${usage}.`}
        </p>
      </div>
      {status === 'not-persisted' && (
        <Button size="sm" onClick={async () => setStatus((await requestPersistentStorage()) === 'persisted' ? 'persisted' : 'not-persisted')}>
          Ask for protected storage
        </Button>
      )}
    </div>
  );
}

function BackupCard() {
  const { settings, update } = useSettings();
  const { notify } = useToast();
  const [encrypt, setEncrypt] = useState(true);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setError(undefined);
    if (encrypt) {
      if (password.length < 8) return setError('Please use a backup password of at least 8 characters.');
      if (password !== confirm) return setError('The two passwords are different.');
    }
    setBusy(true);
    try {
      const text = await serializeBackup(await createBackup(), encrypt ? password : undefined);
      downloadText(backupFileName(encrypt), text, 'application/json');
      await update({ backup: { lastExportAt: nowISO() } });
      notify('Backup file downloaded. Keep it somewhere safe, like a cloud drive or USB stick.');
      setPassword('');
      setConfirm('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Download a backup"
      headingLevel={3}
      description={settings.backup.lastExportAt ? `Last backup file: ${formatTimestamp(settings.backup.lastExportAt, settings.locale)}` : 'You have not downloaded a backup yet.'}
    >
      <div className="stack">
        <Toggle label="Protect the backup with a password (recommended)" help="The file is encrypted on this device. Without the password, it cannot be read or restored." checked={encrypt} onChange={setEncrypt} />
        {encrypt && (
          <div className="form-grid">
            <TextInput label="Backup password" type="password" autoComplete="new-password" required value={password} onChange={setPassword} help="At least 8 characters. Write it down somewhere safe." />
            <TextInput label="Type the password again" type="password" autoComplete="new-password" required value={confirm} onChange={setConfirm} />
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <div>
          <Button variant="primary" icon="download" busy={busy} onClick={download}>
            Download backup file
          </Button>
        </div>
      </div>
    </Card>
  );
}

function RestoreCard() {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileText, setFileText] = useState<string | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [error, setError] = useState<string>();

  const reset = () => {
    setFileText(null);
    setNeedsPassword(false);
    setPassword('');
    setPending(null);
    setError(undefined);
    if (fileRef.current) fileRef.current.value = '';
  };

  const readBackup = async (text: string, pw?: string) => {
    setError(undefined);
    try {
      const parsed = await parseBackup(text, pw);
      if (parsed.status === 'needs-password') return setNeedsPassword(true);
      setNeedsPassword(false);
      setPending(parsed.backup);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be read.');
    }
  };

  return (
    <Card title="Restore from a backup file" headingLevel={3} description="Replaces everything in the app with the contents of the backup. A recovery point is saved first.">
      <div className="stack">
        <div className="file-input">
          <label className="btn btn-secondary btn-md" htmlFor="restore-file">
            Choose backup file…
          </label>
          <input
            ref={fileRef}
            id="restore-file"
            className="visually-hidden"
            type="file"
            accept="application/json,.json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const text = await readFileText(file);
              setFileText(text);
              await readBackup(text);
            }}
          />
        </div>
        {needsPassword && fileText && (
          <form
            className="row"
            style={{ alignItems: 'flex-end' }}
            onSubmit={(e) => {
              e.preventDefault();
              readBackup(fileText, password);
            }}
          >
            <div style={{ flex: '1 1 16rem' }}>
              <TextInput label="This backup is encrypted. Enter its password" type="password" autoComplete="off" required value={password} onChange={setPassword} />
            </div>
            <Button type="submit" variant="primary" disabled={!password}>Unlock backup</Button>
          </form>
        )}
        {error && <Notice tone="danger" actions={<Button size="sm" variant="ghost" onClick={reset}>Start over</Button>}>{error}</Notice>}
      </div>
      <ConfirmDialog
        open={Boolean(pending)}
        title="Restore this backup?"
        confirmLabel="Replace my data"
        typeToConfirm="RESTORE"
        onCancel={reset}
        onConfirm={async () => {
          await restoreBackup(pending!);
          notify('Backup restored. A recovery point of your previous data was saved.');
          reset();
        }}
      >
        {pending && (
          <p>
            This backup is from <strong>{new Date(pending.exportedAt).toLocaleString()}</strong> and contains <strong>{countRecords(pending)} records</strong>. Everything currently in the app will be replaced.
          </p>
        )}
      </ConfirmDialog>
    </Card>
  );
}

function RecoveryPoints() {
  const { settings, update } = useSettings();
  const { notify } = useToast();
  const snapshots = useLiveQuery(() => db.snapshots.orderBy('createdAt').reverse().toArray(), []);
  const [restoring, setRestoring] = useState<string | null>(null);

  return (
    <Card title="Recovery points" headingLevel={3} description="Automatic copies kept on this device: one a day, and before big changes like restoring or importing.">
      <div className="stack">
        <Toggle label="Save recovery points automatically" checked={settings.backup.autoSnapshots} onChange={(autoSnapshots) => update({ backup: { autoSnapshots } })} />
        <Select
          label="How many to keep"
          showOptional={false}
          value={String(settings.backup.keepSnapshots)}
          options={[5, 10, 20, 30].map((n) => ({ value: String(n), label: `${n} most recent` }))}
          onChange={(v) => update({ backup: { keepSnapshots: Number(v) } })}
        />
        <div>
          <Button
            icon="history"
            onClick={async () => {
              await createSnapshot('Saved by you', { force: true });
              notify('Recovery point saved.');
            }}
          >
            Save a recovery point now
          </Button>
        </div>
        {snapshots && snapshots.length === 0 && <p className="muted small">No recovery points yet. One is saved automatically each day once you have data.</p>}
        {snapshots && snapshots.length > 0 && (
          <ul className="snapshot-list">
            {snapshots.map((s) => (
              <li key={s.id} className="snapshot">
                <div>
                  <p className="snapshot-title">{formatTimestamp(s.createdAt, settings.locale)}</p>
                  <p className="muted small">{s.reason} · {s.recordCount} records</p>
                </div>
                <Button size="sm" variant="secondary" icon="restore" onClick={() => setRestoring(s.id)}>
                  Go back to this
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(restoring)}
        title="Go back to this recovery point?"
        confirmLabel="Go back"
        tone="primary"
        onCancel={() => setRestoring(null)}
        onConfirm={async () => {
          await restoreSnapshot(restoring!);
          setRestoring(null);
          notify('Done. Your data now matches the recovery point. The previous state was saved as a new recovery point.');
        }}
      >
        <p>Your data will be replaced with this copy. Your current data is saved as a new recovery point first, so this can be undone.</p>
      </ConfirmDialog>
    </Card>
  );
}

function CsvCard() {
  const { notify } = useToast();
  const [exportTable, setExportTable] = useState<RecordTableName>('transactions');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [importTable, setImportTable] = useState<RecordTableName>('transactions');
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const entity = ENTITIES[importTable];
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const importCount = preview ? preview.validCount - (includeDuplicates ? 0 : preview.duplicateCount) : 0;
  const closePreview = () => {
    setPreview(null);
    setIncludeDuplicates(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <Card title="CSV files (spreadsheets)" headingLevel={3} description="Move records in and out of spreadsheet apps such as Excel, Numbers or Google Sheets.">
      <div className="stack">
        <div className="subsection">
          <h4 className="subsection-title">Export</h4>
          <div className="form-grid">
            <Select label="What to export" showOptional={false} value={exportTable} options={TABLE_OPTIONS} onChange={(v) => setExportTable(v as RecordTableName)} />
          </div>
          <Toggle label="Include archived records" checked={includeArchived} onChange={setIncludeArchived} />
          <div>
            <Button
              icon="download"
              onClick={async () => {
                downloadText(csvFileName(exportTable), await exportTableCsv(exportTable, { includeArchived }), 'text/csv');
                notify(`Downloaded ${ENTITIES[exportTable].plural} as a CSV file.`);
              }}
            >
              Download CSV
            </Button>
          </div>
        </div>

        <div className="subsection">
          <h4 className="subsection-title">Import</h4>
          <p className="muted small">
            The first row should hold column names. Recognised columns for {entity.plural}: {entity.fields.filter((f) => !f.hidden).map((f) => `${f.label}${f.required ? ' (required)' : ''}`).join(', ')}. You will see a preview before anything is saved.
          </p>
          <div className="form-grid">
            <Select label="Import into" showOptional={false} value={importTable} options={IMPORT_OPTIONS} onChange={(v) => setImportTable(v as RecordTableName)} />
          </div>
          <div className="file-input">
            <label className="btn btn-secondary btn-md" htmlFor="csv-file">Choose CSV file…</label>
            <input
              ref={fileRef}
              id="csv-file"
              className="visually-hidden"
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                setError(undefined);
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  setPreview(await previewCsvImport(importTable, await readFileText(file)));
                } catch {
                  setError('This file could not be read as a CSV.');
                }
              }}
            />
          </div>
          {error && <Notice tone="danger">{error}</Notice>}
        </div>
      </div>

      <Modal
        open={Boolean(preview)}
        onClose={closePreview}
        title={`Import ${entity.plural}: preview`}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closePreview}>Cancel</Button>
            <Button
              variant="primary"
              busy={busy}
              disabled={!preview || importCount === 0 || preview.missingRequired.length > 0}
              onClick={async () => {
                setBusy(true);
                try {
                  const count = await commitCsvImport(preview!, { includeDuplicates });
                  notify(`Imported ${count} ${count === 1 ? entity.singular : entity.plural}. A recovery point was saved first.`);
                  closePreview();
                } finally {
                  setBusy(false);
                }
              }}
            >
              Import {importCount} {importCount === 1 ? 'row' : 'rows'}
            </Button>
          </>
        }
      >
        {preview && (
          <div className="stack">
            {preview.missingRequired.length > 0 ? (
              <Notice tone="danger" title="Some required columns are missing">
                Add these columns to the file and try again: {preview.missingRequired.join(', ')}.
              </Notice>
            ) : (
              <Notice tone={preview.invalidCount ? 'warning' : 'success'} title={`${preview.validCount} ready to import${preview.invalidCount ? `, ${preview.invalidCount} will be skipped` : ''}`}>
                {preview.invalidCount ? 'Rows with problems are listed below and will not be imported. You can fix them in the file and import again.' : 'Everything looks good.'}
              </Notice>
            )}
            {preview.duplicateCount > 0 && (
              <div className="stack-sm">
                <Notice tone="info" title={`${preview.duplicateCount} ${preview.duplicateCount === 1 ? 'row looks' : 'rows look'} like ${preview.duplicateCount === 1 ? 'a duplicate' : 'duplicates'}`}>
                  {includeDuplicates ? 'They will be imported as well.' : 'They match something already saved (or an earlier row), so they will be skipped.'}
                  <ul className="plain-list small">
                    {preview.rows.filter((r) => r.duplicateOf).slice(0, 20).map((r) => <li key={r.rowNumber}>Row {r.rowNumber} matches {r.duplicateOf}.</li>)}
                  </ul>
                </Notice>
                <Toggle label="Import these rows anyway" checked={includeDuplicates} onChange={setIncludeDuplicates} help="Only if you are sure they are separate entries, like two identical purchases on the same day." />
              </div>
            )}
            <div>
              <p className="small"><strong>Columns found</strong></p>
              <ul className="plain-list small">
                {Object.entries(preview.mapping).map(([header, key]) => (
                  <li key={header}>
                    “{header}” → {key ? entity.fields.find((f) => f.key === key)?.label : <span className="muted">ignored</span>}
                  </li>
                ))}
              </ul>
            </div>
            {preview.rows.some((r) => r.errors.length) && (
              <div>
                <p className="small"><strong>Row notes</strong></p>
                <ul className="plain-list small import-errors">
                  {preview.rows.filter((r) => r.errors.length).slice(0, 50).map((r) => (
                    <li key={r.rowNumber}>Row {r.rowNumber}: {r.errors.join(' ')}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </Card>
  );
}

export function DemoModeCard() {
  const { settings } = useSettings();
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const demoCount = useLiveQuery(() => countDemoRecords(), [settings.demoMode]);
  return (
    <Card title="Demo mode" headingLevel={3} description="Fills the app with clearly labelled sample records so you can explore. Turning it off removes only the samples.">
      <Toggle
        label="Show sample data"
        help={demoCount ? `${demoCount} sample records are in the app.` : 'No sample data is in the app.'}
        checked={settings.demoMode}
        disabled={busy}
        onChange={async (on) => {
          setBusy(true);
          try {
            if (on) {
              const added = await enableDemoMode();
              notify(`Demo mode is on. Added ${added} sample records marked “Sample”.`);
            } else {
              const removed = await disableDemoMode();
              notify(`Demo mode is off. Removed ${removed} sample records; your own records were kept.`);
            }
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}

function DangerZone() {
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  return (
    <Card title="Erase all data" headingLevel={3} tone="subtle" description="Removes every record and setting from this device. Recovery points are kept, so this can still be undone from above.">
      <div>
        <Button variant="danger" icon="trash" onClick={() => setOpen(true)}>Erase all data…</Button>
      </div>
      <ConfirmDialog
        open={open}
        title="Erase all data?"
        confirmLabel="Erase everything"
        typeToConfirm="ERASE"
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          await clearAllData();
          setOpen(false);
          notify('All data was erased. A recovery point was saved just before.', { tone: 'info' });
        }}
      >
        <p>All accounts, bills, transactions, goals and settings on this device will be removed.</p>
        <p className="muted small">Your app lock passcode stays in place.</p>
      </ConfirmDialog>
    </Card>
  );
}

export function DataSettings() {
  return (
    <div className="stack">
      <Card title="Storage on this device" headingLevel={3}>
        <StorageStatus />
      </Card>
      <BackupCard />
      <RestoreCard />
      <RecoveryPoints />
      <CsvCard />
      <DangerZone />
    </div>
  );
}
