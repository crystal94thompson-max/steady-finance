import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Amount, Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { NECESSITY_OPTIONS, PLANNED_OPTIONS, TRANSACTION_KIND_OPTIONS } from '../../db/entities';
import type { LinkedTable, Transaction } from '../../db/types';
import { DuplicateError, undoAction, type UndoInfo } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import { merchantSuggestions, refundableCents, splitParts, suggestCategory } from '../../finance/spending';
import {
  addReceipt, createTransaction, deleteCheck, deleteTransaction, MAX_RECEIPT_BYTES, refundTransaction, rememberCategory, removeReceipt, splitTransaction,
  unsplitTransaction, updateTransaction,
} from '../../finance/spendingActions';
import { today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney, sumCents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { accountOptions, defaultAccountId, mainCategoryOptions, readFileAsDataUrl, subcategoryOptions, useSpendingPrefs } from './spendingUi';

/** Shows a toast with an Undo button for an action that returned undo information. */
export function useUndoToast() {
  const { notify } = useToast();
  return (message: string, undo: UndoInfo) => notify(message, { action: { label: 'Undo', onClick: async () => { await undoAction(undo); notify(undo.label, { tone: 'info' }); } } });
}

const LINK_LABELS: Record<string, string> = { bills: 'Bill', subscriptions: 'Subscription', debts: 'Debt' };

// ---------------------------------------------------------------- full form

interface FormState {
  date: string; description: string; amount: string; kind: Transaction['kind']; accountId: string; transferAccountId: string; categoryId: string; subcategoryId: string;
  status: Transaction['status']; necessity: string; planned: string; link: string; interest: string; tags: string; notes: string; needsReview: boolean;
}

function stateFor(tx: Transaction | null, data: FinanceData, preferred: string): FormState {
  return {
    date: tx?.date ?? todayISO(), description: tx?.description ?? '', amount: tx ? centsToDecimalString(tx.amountCents) : '', kind: tx?.kind ?? 'expense',
    accountId: tx?.accountId ?? (tx ? '' : defaultAccountId(data, preferred)), transferAccountId: tx?.transferAccountId ?? '', categoryId: tx?.categoryId ?? '', subcategoryId: tx?.subcategoryId ?? '',
    status: tx?.status ?? 'cleared', necessity: tx?.necessity ?? '', planned: tx?.planned ?? '',
    link: tx?.linkedTable && tx.linkedId && LINK_LABELS[tx.linkedTable] ? `${tx.linkedTable}:${tx.linkedId}` : '',
    interest: tx?.interestCents ? centsToDecimalString(tx.interestCents) : '', tags: (tx?.tags ?? []).join(', '), notes: tx?.notes ?? '', needsReview: Boolean(tx?.needsReview),
  };
}

/** Add or edit one transaction with every detail. The same predictable layout every time. */
export function TransactionDialog({ open, transaction, data, onClose }: { open: boolean; transaction: Transaction | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={transaction ? 'Edit transaction' : 'Add a transaction'} description="Only the date, merchant and amount are required here." size="lg">
      {open && <TransactionForm key={transaction?.id ?? 'new'} transaction={transaction} data={data} onDone={onClose} />}
    </Modal>
  );
}

function TransactionForm({ transaction, data, onDone }: { transaction: Transaction | null; data: FinanceData; onDone: () => void }) {
  const [prefs] = useSpendingPrefs();
  const undoToast = useUndoToast();
  const { notify } = useToast();
  const live = transaction ? data.transactions.find((t) => t.id === transaction.id) ?? transaction : null;
  const [form, setForm] = useState(() => stateFor(transaction, data, prefs.preferredAccountId));
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateError | null>(null);
  const [saving, setSaving] = useState(false);
  const merchants = useMemo(() => merchantSuggestions(data.transactions), [data.transactions]);
  const set = (c: Partial<FormState>) => { setForm((f) => ({ ...f, ...c })); setError(null); setDuplicate(null); };
  const isPurchase = form.kind === 'expense' || form.kind === 'refund';
  const linkTable = form.link.split(':')[0] as LinkedTable | '';
  const isSplit = Boolean(live?.splitGroupId);

  const linkOptions = [
    ...data.bills.filter((b) => !b.archived || form.link === `bills:${b.id}`).map((b) => ({ value: `bills:${b.id}`, label: `Bill: ${b.name}` })),
    ...data.subscriptions.filter((s) => !s.archived || form.link === `subscriptions:${s.id}`).map((s) => ({ value: `subscriptions:${s.id}`, label: `Subscription: ${s.name}` })),
    ...data.debts.filter((d) => !d.archived || form.link === `debts:${d.id}`).map((d) => ({ value: `debts:${d.id}`, label: `Debt: ${d.name}` })),
  ];

  const save = async (allowDuplicate = false) => {
    const amount = parseMoney(form.amount);
    if (!form.description.trim()) return setError('Enter the merchant or a short name.');
    if (amount === null || (form.kind !== 'adjustment' && amount <= 0)) return setError('Enter an amount greater than zero.');
    const interest = form.interest ? parseMoney(form.interest) : null;
    const [table, id] = form.link ? form.link.split(':') : [null, null];
    const keepLink = transaction?.linkedTable && !LINK_LABELS[transaction.linkedTable];
    const values = {
      date: form.date, description: form.description.trim(), amountCents: amount, kind: form.kind, accountId: form.accountId || null,
      transferAccountId: form.kind === 'transfer' ? form.transferAccountId || null : null, categoryId: isPurchase ? form.categoryId || null : null,
      subcategoryId: isPurchase ? form.subcategoryId || null : null, status: form.status, necessity: form.necessity || null, planned: form.planned || null,
      interestCents: interest, tags: form.tags, notes: form.notes, needsReview: form.needsReview,
      ...(keepLink ? {} : { linkedTable: table, linkedId: id, linkedDate: table && transaction?.linkedId === id ? transaction?.linkedDate ?? null : null }),
    };
    setSaving(true);
    try {
      if (transaction) {
        const { undo } = await updateTransaction(transaction.id, values);
        undoToast(`Saved changes to ${values.description}.`, undo);
      } else {
        const { transaction: created, undo } = await createTransaction(values, { allowDuplicate });
        undoToast(`Added ${created.description}.`, undo);
      }
      void rememberCategory(values.categoryId);
      onDone();
    } catch (e) {
      if (e instanceof DuplicateError) setDuplicate(e);
      else setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const attach = async (file: File | undefined) => {
    if (!file || !live) return;
    if (file.size > MAX_RECEIPT_BYTES) return notify('That file is larger than 2 MB. Try a smaller photo or a PDF.', { tone: 'warning' });
    try {
      await addReceipt(live.id, { name: file.name, type: file.type, size: file.size, dataUrl: await readFileAsDataUrl(file) });
      notify(`Attached ${file.name}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That file could not be attached.', { tone: 'danger' });
    }
  };

  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <DateInput label="Date" required value={form.date} onChange={(v) => set({ date: v })} />
        <TextInput label="Merchant or name" required value={form.description} onChange={(v) => set({ description: v })} list="tx-merchants" autoComplete="off"
          onBlur={() => { if (!form.categoryId && isPurchase) { const s = suggestCategory(form.description, data.transactions, data.categoryRules.filter((r) => !r.archived)); if (s) set({ categoryId: s.categoryId, subcategoryId: s.subcategoryId ?? '' }); } }} />
        <datalist id="tx-merchants">{merchants.map((m) => <option key={m} value={m} />)}</datalist>
        <MoneyInput label="Amount" required value={form.amount} onChange={(raw) => set({ amount: raw })} disabled={isSplit} help={isSplit ? 'Part of a split purchase. Use “Split” to change the parts.' : undefined} />
        <Select label="Type" required value={form.kind} onChange={(v) => set({ kind: v as Transaction['kind'] })} options={TRANSACTION_KIND_OPTIONS} disabled={isSplit} />
        <Select label="Account" value={form.accountId} onChange={(v) => set({ accountId: v })} options={accountOptions(data.accounts, form.accountId)} placeholder="Not chosen"
          help={form.kind === 'transfer' ? 'Where the money leaves.' : 'For a card purchase, choose the card.'} />
        {form.kind === 'transfer' && (
          <Select label="To account" value={form.transferAccountId} onChange={(v) => set({ transferAccountId: v })} options={accountOptions(data.accounts, form.transferAccountId)} placeholder="An account I do not track"
            help="Card repayments, loan payments and moves to savings are transfers. They are never counted as purchases." />
        )}
        {isPurchase && (
          <>
            <Select label="Category" value={form.categoryId} onChange={(v) => set({ categoryId: v, subcategoryId: '' })} options={mainCategoryOptions(data.categories, form.categoryId)} placeholder="No category" />
            {subcategoryOptions(data.categories, form.categoryId, form.subcategoryId).length > 0 && (
              <Select label="Subcategory" value={form.subcategoryId} onChange={(v) => set({ subcategoryId: v })} options={subcategoryOptions(data.categories, form.categoryId, form.subcategoryId)} placeholder="None" />
            )}
          </>
        )}
        <Select label="Status" value={form.status} onChange={(v) => set({ status: v as Transaction['status'] })} options={[{ value: 'cleared', label: 'Cleared' }, { value: 'pending', label: 'Pending' }]} help="Pending means it has not left the account yet." />
        {isPurchase && <Select label="Essential or discretionary" value={form.necessity} onChange={(v) => set({ necessity: v })} options={NECESSITY_OPTIONS} placeholder="Not set" />}
        {isPurchase && <Select label="Planned or unplanned" value={form.planned} onChange={(v) => set({ planned: v })} options={PLANNED_OPTIONS} placeholder="Not set" />}
        {(form.kind === 'expense' || form.kind === 'transfer') && (
          <Select label="Pays for (recurring)" value={form.link} onChange={(v) => set({ link: v })} options={linkOptions} placeholder="Nothing recurring"
            help="Links this to a bill, subscription or debt so it is counted once. To mark a bill paid, use the Bills page." />
        )}
        {linkTable === 'debts' && (
          <MoneyInput label="Of which interest and fees" value={form.interest} onChange={(raw) => set({ interest: raw })} help="The rest pays down what you owe and is not counted as spending." />
        )}
        <TextInput label="Tags" value={form.tags} onChange={(v) => set({ tags: v })} help="Separate with commas." />
      </div>
      <TextArea label="Notes" value={form.notes} onChange={(v) => set({ notes: v })} rows={2} />
      <Toggle label="Keep in the review inbox" checked={form.needsReview} onChange={(v) => set({ needsReview: v })} help="Turn on to finish the details later." />

      <section className="stack-sm" aria-labelledby="receipts-heading">
        <h3 id="receipts-heading" className="section-subtitle">Receipts</h3>
        {!live ? <p className="muted small">Save the transaction first, then attach a photo or PDF of the receipt.</p> : (
          <>
            {(live.attachments ?? []).length > 0 && (
              <ul className="occ-payments">
                {(live.attachments ?? []).map((a) => (
                  <li key={a.id}>
                    <a href={a.dataUrl} download={a.name}>{a.name}</a>
                    <Button size="sm" variant="ghost" onClick={() => void removeReceipt(live.id, a.id).then(() => notify(`Removed ${a.name}.`))} aria-label={`Remove receipt ${a.name}`}>Remove</Button>
                  </li>
                ))}
              </ul>
            )}
            <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ''; }} />
            <div><Button size="sm" icon="upload" onClick={() => fileRef.current?.click()}>Attach a receipt</Button> <span className="muted small">Up to 2 MB. Kept only on this device.</span></div>
          </>
        )}
      </section>

      {duplicate && (
        <Notice tone="warning" title="This looks like an entry you already added" actions={<Button size="sm" onClick={() => void save(true)}>Add anyway</Button>}>
          {duplicate.message} If this really is a second one, choose “Add anyway”.
        </Notice>
      )}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>{transaction ? 'Save changes' : 'Add transaction'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- split

export function SplitDialog({ transaction, data, onClose }: { transaction: Transaction | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={transaction !== null} onClose={onClose} title="Split across categories" description="The parts must add up to the total. Account balances do not change." size="md">
      {transaction && <SplitForm key={transaction.id} transaction={transaction} data={data} onDone={onClose} />}
    </Modal>
  );
}

function SplitForm({ transaction, data, onDone }: { transaction: Transaction; data: FinanceData; onDone: () => void }) {
  const { money } = useSettings();
  const undoToast = useUndoToast();
  const parts0 = splitParts(transaction, data.transactions);
  const total = sumCents(parts0.map((p) => p.amountCents));
  const [parts, setParts] = useState(() => (parts0.length > 1
    ? parts0.map((p) => ({ amount: centsToDecimalString(p.amountCents), categoryId: p.categoryId ?? '' }))
    : [{ amount: centsToDecimalString(transaction.amountCents), categoryId: transaction.categoryId ?? '' }, { amount: '', categoryId: '' }]));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const assigned = sumCents(parts.map((p) => parseMoney(p.amount) ?? 0));
  const left = total - assigned;
  const setPart = (i: number, c: Partial<(typeof parts)[number]>) => { setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...c } : p))); setError(null); };

  const save = async () => {
    setSaving(true);
    try {
      const undo = await splitTransaction(transaction.id, parts.map((p) => ({ amountCents: parseMoney(p.amount), categoryId: p.categoryId || null })));
      undoToast(`Split ${transaction.description} into ${parts.length} parts.`, undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  const unsplit = async () => {
    const undo = await unsplitTransaction(transaction.id);
    undoToast(`${transaction.description} is one entry again.`, undo);
    onDone();
  };

  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p><strong>{transaction.description}</strong> · total <Amount cents={total} /></p>
      <ol className="split-list">
        {parts.map((p, i) => (
          <li key={i} className="split-row">
            <MoneyInput label={`Part ${i + 1} amount`} value={p.amount} onChange={(raw) => setPart(i, { amount: raw })} />
            <Select label={`Part ${i + 1} category`} value={p.categoryId} onChange={(v) => setPart(i, { categoryId: v })} options={mainCategoryOptions(data.categories, p.categoryId)} placeholder="No category" />
            {parts.length > 2 && <Button size="sm" variant="ghost" onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))} aria-label={`Remove part ${i + 1}`}>Remove</Button>}
          </li>
        ))}
      </ol>
      <div className="row">
        <Button size="sm" icon="plus" onClick={() => setParts((ps) => [...ps, { amount: left > 0 ? centsToDecimalString(left) : '', categoryId: '' }])}>Add a part</Button>
        <span className={`small ${left === 0 ? 'muted' : ''}`} aria-live="polite">{left === 0 ? 'The parts add up to the total.' : left > 0 ? `${money(left)} still to assign.` : `${money(-left)} more than the total.`}</span>
      </div>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        {parts0.length > 1 && <Button variant="ghost" onClick={() => void unsplit()}>Join back into one</Button>}
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>Save split</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- refund

export function RefundDialog({ transaction, data, onClose }: { transaction: Transaction | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={transaction !== null} onClose={onClose} title="Record a refund" description="The refund goes back to the same category, so it lowers spending there." size="sm">
      {transaction && <RefundForm key={transaction.id} transaction={transaction} data={data} onDone={onClose} />}
    </Modal>
  );
}

function RefundForm({ transaction, data, onDone }: { transaction: Transaction; data: FinanceData; onDone: () => void }) {
  const left = refundableCents(transaction, data.transactions);
  const undoToast = useUndoToast();
  const [amount, setAmount] = useState(centsToDecimalString(left));
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState(transaction.accountId ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const { undo } = await refundTransaction(transaction.id, { amountCents: parseMoney(amount) ?? 0, date, accountId: accountId || null, status: pending ? 'pending' : 'cleared' });
      undoToast(`Recorded a refund for ${transaction.description}.`, undo);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  if (left <= 0) return <div className="stack"><Notice tone="info" title="This purchase has already been refunded in full." /><div className="form-actions"><Button onClick={onDone}>Close</Button></div></div>;
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p><strong>{transaction.description}</strong> · up to <Amount cents={left} /> can be refunded</p>
      <MoneyInput label="Refund amount" required value={amount} onChange={(raw) => { setAmount(raw); setError(null); }} />
      <DateInput label="Date" required value={date} onChange={setDate} />
      <Select label="Refunded to" required value={accountId} onChange={setAccountId} options={accountOptions(data.accounts, accountId)} placeholder="Choose an account" />
      <Toggle label="Still pending" checked={pending} onChange={setPending} />
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>Record refund</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- delete

/** Confirms a delete, explaining what goes with it. Entries owned by a payment point to where they can be undone. */
export function DeleteDialog({ transaction, onClose }: { transaction: Transaction | null; onClose: () => void }) {
  const undoToast = useUndoToast();
  const [check, setCheck] = useState<Awaited<ReturnType<typeof deleteCheck>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setCheck(null);
    setError(null);
    if (transaction) deleteCheck(transaction.id).then(setCheck, (e) => setError(e instanceof Error ? e.message : 'That entry could not be found.'));
  }, [transaction]);
  const confirm = async () => {
    if (!transaction) return;
    setBusy(true);
    try {
      const undo = await deleteTransaction(transaction.id);
      undoToast(`Deleted ${transaction.description}.`, undo);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be deleted.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={transaction !== null} onClose={onClose} title="Delete this transaction?" size="sm">
      {transaction && (
        <div className="stack">
          {check?.blockedBy ? <Notice tone="info" title="This entry is kept">{check.blockedBy}</Notice> : (
            <>
              <p><strong>{transaction.description}</strong> · <Amount cents={transaction.amountCents} /> on {transaction.date}</p>
              {check && check.parts.length > 1 && <p>This is one part of a split purchase. All {check.parts.length} parts will be deleted together, so the total stays correct.</p>}
              {check && check.refunds.length > 0 && <p>{check.refunds.length === 1 ? 'Its refund stays' : `Its ${check.refunds.length} refunds stay`}, in the same category.</p>}
              <p className="muted small">Account balances and budgets update right away. You can undo this from the message that appears.</p>
            </>
          )}
          {error && <Notice tone="warning" title={error} />}
          <div className="form-actions">
            <Button variant="ghost" onClick={onClose}>{check?.blockedBy ? 'Close' : 'Cancel'}</Button>
            {!check?.blockedBy && <Button variant="danger" onClick={() => void confirm()} busy={busy} disabled={!check}>Delete</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}
