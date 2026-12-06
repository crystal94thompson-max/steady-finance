import { useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { previewCsvImport, type CsvImportPreview } from '../../db/csv';
import type { FinanceData } from '../../finance/data';
import { bulkAddTransactions, importTransactions } from '../../finance/spendingActions';
import { today as todayISO } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { useToast } from '../../state/ToastContext';
import { accountOptions, defaultAccountId, mainCategoryOptions, useSpendingPrefs } from './spendingUi';
import { useUndoToast } from './TransactionDialogs';

interface Row { date: string; merchant: string; amount: string; categoryId: string; accountId: string }

/** Several purchases at once, one row each, for catching up after a few days. */
export function BulkEntryDialog({ open, data, onClose }: { open: boolean; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add several purchases" description="One row per purchase. Empty rows are ignored." size="lg">
      {open && <BulkForm data={data} onDone={onClose} />}
    </Modal>
  );
}

function BulkForm({ data, onDone }: { data: FinanceData; onDone: () => void }) {
  const [prefs] = useSpendingPrefs();
  const undoToast = useUndoToast();
  const account = defaultAccountId(data, prefs.preferredAccountId);
  const blank = (): Row => ({ date: todayISO(), merchant: '', amount: '', categoryId: '', accountId: account });
  const [rows, setRows] = useState<Row[]>(() => [blank(), blank(), blank()]);
  const [problems, setProblems] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<number[] | null>(null);
  const [saving, setSaving] = useState(false);
  const setRow = (i: number, c: Partial<Row>) => { setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...c } : r))); setProblems([]); setDuplicates(null); };
  const filled = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.merchant.trim() || r.amount.trim());

  const save = async (allowDuplicates = false) => {
    const missing = filled.filter(({ r }) => !r.merchant.trim() || !(parseMoney(r.amount)! > 0) || !r.accountId).map(({ i }) => `Row ${i + 1}: needs a merchant, an amount and an account.`);
    if (!filled.length) return setProblems(['Fill in at least one row.']);
    if (missing.length) return setProblems(missing);
    setSaving(true);
    try {
      const result = await bulkAddTransactions(filled.map(({ r }) => ({
        date: r.date || todayISO(), description: r.merchant.trim(), amountCents: parseMoney(r.amount), kind: 'expense', accountId: r.accountId, categoryId: r.categoryId || null,
        needsReview: !r.categoryId,
      })), { allowDuplicates });
      if (result.errors.length) return setProblems(result.errors.map((e) => `Row ${filled[e.row - 1].i + 1}: ${e.message}`));
      if (result.duplicates.length && !result.added.length) return setDuplicates(result.duplicates.map((n) => filled[n - 1].i + 1));
      undoToast(`Added ${result.added.length} ${result.added.length === 1 ? 'purchase' : 'purchases'}.${result.duplicates.length ? ` Skipped ${result.duplicates.length} that looked like duplicates.` : ''}`, result.undo);
      onDone();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <ol className="bulk-list">
        {rows.map((r, i) => (
          <li key={i} className="bulk-row">
            <DateInput label={`Row ${i + 1} date`} value={r.date} onChange={(v) => setRow(i, { date: v })} />
            <TextInput label={`Row ${i + 1} merchant`} value={r.merchant} onChange={(v) => setRow(i, { merchant: v })} autoComplete="off" />
            <MoneyInput label={`Row ${i + 1} amount`} value={r.amount} onChange={(raw) => setRow(i, { amount: raw })} />
            <Select label={`Row ${i + 1} category`} value={r.categoryId} onChange={(v) => setRow(i, { categoryId: v })} options={mainCategoryOptions(data.categories)} placeholder="Sort later" />
            <Select label={`Row ${i + 1} account`} value={r.accountId} onChange={(v) => setRow(i, { accountId: v })} options={accountOptions(data.accounts)} placeholder="Choose" />
          </li>
        ))}
      </ol>
      <div><Button size="sm" icon="plus" onClick={() => setRows((rs) => [...rs, { ...blank(), date: rs[rs.length - 1]?.date ?? todayISO(), accountId: rs[rs.length - 1]?.accountId ?? account }])}>Add a row</Button></div>
      <p className="muted small">Rows without a category wait in the review inbox.</p>
      {problems.length > 0 && <Notice tone="warning" title="Nothing was saved yet">{problems.slice(0, 5).join(' ')}</Notice>}
      {duplicates && (
        <Notice tone="warning" title="These look like entries already added" actions={<Button size="sm" onClick={() => void save(true)}>Add them anyway</Button>}>
          Rows {duplicates.join(', ')} match an existing entry (same merchant, amount, date and account) or an earlier row.
        </Notice>
      )}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>Add {filled.length || ''} {filled.length === 1 ? 'purchase' : 'purchases'}</Button>
      </div>
    </form>
  );
}

/** Import a bank CSV. Nothing is saved until the preview is confirmed; imported entries go to the review inbox. */
export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Import transactions from a CSV file" description="You will see a preview first. Nothing is saved until you confirm." size="lg">
      {open && <ImportForm onDone={onClose} />}
    </Modal>
  );
}

function ImportForm({ onDone }: { onDone: () => void }) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [fileName, setFileName] = useState('');
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setFileName(file.name);
      setPreview(await previewCsvImport('transactions', await file.text()));
    } catch {
      setError('That file could not be read as a CSV.');
    }
  };
  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const { count } = await importTransactions(preview, { includeDuplicates });
      notify(count ? `Imported ${count} ${count === 1 ? 'transaction' : 'transactions'}. They are waiting in the review inbox.` : 'Nothing new to import.');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The import did not finish. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };
  const importable = preview ? preview.validCount - (includeDuplicates ? 0 : preview.duplicateCount) : 0;
  const unmapped = preview ? Object.entries(preview.mapping).filter(([, k]) => !k).map(([h]) => h) : [];

  return (
    <div className="stack">
      <p className="small">The file needs columns for the <strong>date</strong>, <strong>merchant</strong> (or description) and <strong>amount</strong>. Type, account, category and status are used when present. A backup is made before importing.</p>
      <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      <div><Button icon="upload" onClick={() => fileRef.current?.click()}>{preview ? 'Choose a different file' : 'Choose a CSV file'}</Button>{fileName && <span className="muted small"> {fileName}</span>}</div>
      {preview && (
        <>
          {preview.missingRequired.length > 0 && <Notice tone="warning" title={`Missing columns: ${preview.missingRequired.join(', ')}`}>Rename the column headings in the file, then choose it again.</Notice>}
          <dl className="occ-facts">
            <div><dt>Ready to import</dt><dd>{importable}</dd></div>
            <div><dt>Look like duplicates</dt><dd>{preview.duplicateCount}</dd></div>
            <div><dt>Rows with problems</dt><dd>{preview.invalidCount}</dd></div>
          </dl>
          {unmapped.length > 0 && <p className="muted small">Columns not used: {unmapped.join(', ')}.</p>}
          {preview.duplicateCount > 0 && <Toggle label="Import duplicates too" checked={includeDuplicates} onChange={setIncludeDuplicates} help="Rows matching an entry already saved (same date, merchant, amount, type and account) are skipped unless you turn this on." />}
          {preview.invalidCount > 0 && (
            <ul className="small import-problems">
              {preview.rows.filter((r) => r.errors.some((e) => !e.startsWith('Note — '))).slice(0, 5).map((r) => <li key={r.rowNumber}>Row {r.rowNumber}: {r.errors.join(' ')}</li>)}
            </ul>
          )}
        </>
      )}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" onClick={() => void commit()} busy={busy} disabled={!preview || importable <= 0 || preview.missingRequired.length > 0}>Import {importable > 0 ? importable : ''}</Button>
      </div>
    </div>
  );
}
