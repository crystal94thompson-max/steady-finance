import { useId, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { NECESSITY_OPTIONS, PLANNED_OPTIONS } from '../../db/entities';
import { DuplicateError, undoAction } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import { merchantSuggestions, suggestCategory } from '../../finance/spending';
import { createTransaction, rememberCategory } from '../../finance/spendingActions';
import { today as todayISO } from '../../lib/dates';
import { parseMoney } from '../../lib/money';
import { useToast } from '../../state/ToastContext';
import { accountOptions, CategoryDot, defaultAccountId, mainCategoryOptions, subcategoryOptions, useSpendingPrefs } from './spendingUi';

const LATER = '__later';

/**
 * Quick entry: amount, merchant, account and category. Everything else is optional and can be
 * added later. The account starts as the preferred spending account and the date as today.
 */
export function QuickEntry({ data, headingLevel = 2 }: { data: FinanceData; headingLevel?: 2 | 3 }) {
  const [prefs] = useSpendingPrefs();
  const { notify } = useToast();
  const listId = useId();
  const headingId = useId();
  const amountRef = useRef<HTMLDivElement>(null);
  const merchants = useMemo(() => merchantSuggestions(data.transactions), [data.transactions]);
  const rules = data.categoryRules.filter((r) => !r.archived);

  const blank = () => ({
    amount: '', merchant: '', accountId: defaultAccountId(data, prefs.preferredAccountId), categoryId: '', subcategoryId: '',
    date: todayISO(), pending: false, necessity: '', planned: '', tags: '', notes: '',
  });
  const [form, setForm] = useState(blank);
  const [more, setMore] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [suggested, setSuggested] = useState<'rule' | 'history' | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateError | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (changes: Partial<ReturnType<typeof blank>>) => { setForm((f) => ({ ...f, ...changes })); setDuplicate(null); };

  const categories = mainCategoryOptions(data.categories);
  const recent = prefs.recentCategoryIds.map((id) => data.categories.find((c) => c.id === id && !c.archived && !c.parentId)).filter(Boolean).slice(0, 5);
  const subs = subcategoryOptions(data.categories, form.categoryId && form.categoryId !== LATER ? form.categoryId : null);

  const suggest = () => {
    if (form.categoryId || !form.merchant.trim()) return;
    const s = suggestCategory(form.merchant, data.transactions, rules);
    if (s && data.categories.some((c) => c.id === s.categoryId && !c.archived)) {
      set({ categoryId: s.categoryId, subcategoryId: s.subcategoryId ?? '', necessity: form.necessity || s.necessity || '' });
      setSuggested(s.from);
    }
  };

  const submit = async (allowDuplicate = false) => {
    const problems: Record<string, string> = {};
    const cents = parseMoney(form.amount);
    if (cents === null || cents <= 0) problems.amount = 'Enter an amount, like 12.50.';
    if (!form.merchant.trim()) problems.merchant = 'Enter where you spent it, like “Grocery store”.';
    if (!form.accountId) problems.accountId = 'Choose the account or card you paid with.';
    if (!form.categoryId) problems.categoryId = 'Choose a category, or “Not sure yet” to sort it later.';
    setErrors(problems);
    if (Object.keys(problems).length) {
      window.setTimeout(() => amountRef.current?.closest('form')?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setSaving(true);
    try {
      const later = form.categoryId === LATER;
      const { transaction, undo } = await createTransaction({
        date: form.date || todayISO(), description: form.merchant.trim(), amountCents: cents, kind: 'expense', accountId: form.accountId,
        categoryId: later ? null : form.categoryId, subcategoryId: later ? null : form.subcategoryId || null, status: form.pending ? 'pending' : 'cleared',
        necessity: form.necessity || null, planned: form.planned || null, tags: form.tags, notes: form.notes, needsReview: later,
      }, { allowDuplicate });
      if (!later) void rememberCategory(transaction.categoryId);
      notify(`Added ${transaction.description}.${later ? ' It is waiting in the review inbox.' : ''}`, {
        action: { label: 'Undo', onClick: async () => { await undoAction(undo); notify(undo.label, { tone: 'info' }); } },
      });
      setForm({ ...blank(), accountId: form.accountId, date: form.date });
      setSuggested(null);
      setDuplicate(null);
      amountRef.current?.querySelector('input')?.focus();
    } catch (e) {
      if (e instanceof DuplicateError) setDuplicate(e);
      else notify(e instanceof Error ? e.message : 'That could not be saved. Please try again.', { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <form className="card quick-entry" aria-labelledby={headingId} noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Heading id={headingId} className="card-title">Quick entry</Heading>
      <p className="muted small">Four things are needed. Everything else can be added later.</p>
      <div className="quick-entry-grid">
        <div ref={amountRef}>
          <MoneyInput label="Amount" required value={form.amount} onChange={(raw) => set({ amount: raw })} error={errors.amount} />
        </div>
        <TextInput label="Merchant or name" required value={form.merchant} list={listId} onChange={(v) => { set({ merchant: v }); if (suggested) setSuggested(null); }} onBlur={suggest}
          error={errors.merchant} placeholder="e.g. Grocery store" autoComplete="off" />
        <datalist id={listId}>{merchants.map((m) => <option key={m} value={m} />)}</datalist>
        <Select label="Account" required value={form.accountId} onChange={(v) => set({ accountId: v })} options={accountOptions(data.accounts)} placeholder="Choose an account"
          error={errors.accountId} help={data.accounts.length === 0 ? 'Add an account on the Accounts page first.' : undefined} />
        <Select label="Category" required value={form.categoryId} onChange={(v) => { set({ categoryId: v, subcategoryId: '' }); setSuggested(null); }}
          options={[...categories, { value: LATER, label: 'Not sure yet (review later)' }]} placeholder="Choose a category" error={errors.categoryId}
          help={suggested === 'rule' ? 'Filled in by one of your rules. You can change it.' : suggested === 'history' ? 'Suggested from your past entries. You can change it.' : undefined} />
      </div>
      {recent.length > 0 && (
        <div className="chip-row" role="group" aria-label="Recently used categories">
          <span className="small muted">Recent:</span>
          {recent.map((c) => (
            <button key={c!.id} type="button" className="chip" aria-pressed={form.categoryId === c!.id} onClick={() => { set({ categoryId: c!.id, subcategoryId: '' }); setSuggested(null); }}>
              <CategoryDot category={c} />{c!.name}
            </button>
          ))}
        </div>
      )}
      <Button variant="ghost" size="sm" icon={more ? 'chevronUp' : 'chevronDown'} aria-expanded={more} onClick={() => setMore((m) => !m)}>
        {more ? 'Fewer details' : 'More details (optional)'}
      </Button>
      {more && (
        <div className="form-grid">
          <DateInput label="Date" value={form.date} onChange={(v) => set({ date: v })} help="Today unless you change it." />
          {subs.length > 0 && <Select label="Subcategory" value={form.subcategoryId} onChange={(v) => set({ subcategoryId: v })} options={subs} placeholder="None" />}
          <Select label="Essential or discretionary" value={form.necessity} onChange={(v) => set({ necessity: v })} options={NECESSITY_OPTIONS} placeholder="Not set" />
          <Select label="Planned or unplanned" value={form.planned} onChange={(v) => set({ planned: v })} options={PLANNED_OPTIONS} placeholder="Not set" />
          <TextInput label="Tags" value={form.tags} onChange={(v) => set({ tags: v })} help="Separate with commas, like “holiday, gift”." />
          <TextArea label="Notes" value={form.notes} onChange={(v) => set({ notes: v })} rows={2} />
          <Toggle label="Still pending" checked={form.pending} onChange={(v) => set({ pending: v })} help="Not taken out of the account yet." />
        </div>
      )}
      {duplicate && (
        <Notice tone="warning" title="This looks like an entry you already added"
          actions={<Button size="sm" onClick={() => void submit(true)}>Add anyway</Button>}>
          {duplicate.message} If this really is a second one, choose “Add anyway”.
        </Notice>
      )}
      <div className="form-actions">
        <Button variant="primary" type="submit" icon="plus" busy={saving}>Add</Button>
      </div>
    </form>
  );
}
