import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Checklist } from '../../components/Checklist';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, StatusBadge } from '../../components/display';
import { SegmentedControl, Select } from '../../components/fields';
import { repo } from '../../db/repository';
import type { Transaction } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { weekStart } from '../../finance/period';
import { looksLikeTransfer, REVIEW_REASON_LABELS, reviewInbox, reviewReasons, suggestCategory, suggestRules, WEEKLY_REVIEW_ITEMS } from '../../finance/spending';
import { approveRule, dismissRuleSuggestion, markAsTransfer, reviewTransactions } from '../../finance/spendingActions';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { accountOptions, categoryName, mainCategoryOptions, subcategoryOptions, useSpendingPrefs } from './spendingUi';
import { useUndoToast } from './TransactionDialogs';
import { TransactionRow, type RowHandlers } from './TransactionList';

export function ReviewView({ data, handlers }: { data: FinanceData; handlers: RowHandlers }) {
  const inbox = reviewInbox(data.transactions);
  const [mode, setMode] = useState<'one' | 'all'>('one');
  return (
    <div className="stack">
      <section className="stack" aria-labelledby="inbox-heading">
        <div className="section-head">
          <h2 id="inbox-heading" className="section-title">Review inbox <span className="count-pill">{inbox.length}</span></h2>
          {inbox.length > 1 && <SegmentedControl label="Review" value={mode} onChange={setMode} options={[{ value: 'one', label: 'One at a time' }, { value: 'all', label: 'Several at once' }]} />}
        </div>
        <p className="muted small">Imported entries and entries missing a category or account wait here. Nothing is lost if you leave them for later.</p>
        {inbox.length === 0 ? (
          <Card><EmptyState icon="check" title="All caught up">Nothing is waiting for review.</EmptyState></Card>
        ) : mode === 'one' || inbox.length === 1 ? <OneAtATime inbox={inbox} data={data} /> : <BulkReview inbox={inbox} data={data} handlers={handlers} />}
      </section>
      <RuleSuggestions data={data} />
      <WeeklyChecklist data={data} inboxCount={inbox.length} />
    </div>
  );
}

function OneAtATime({ inbox, data }: { inbox: Transaction[]; data: FinanceData }) {
  const { date } = useSettings();
  const undoToast = useUndoToast();
  const { notify } = useToast();
  const [index, setIndex] = useState(0);
  const tx = inbox[Math.min(index, inbox.length - 1)];
  const suggestion = suggestCategory(tx.description, data.transactions.filter((t) => t.id !== tx.id), data.categoryRules.filter((r) => !r.archived));
  const [categoryId, setCategoryId] = useState(tx.categoryId ?? suggestion?.categoryId ?? '');
  const [subcategoryId, setSubcategoryId] = useState(tx.subcategoryId ?? '');
  const [accountId, setAccountId] = useState(tx.accountId ?? '');
  const [necessity, setNecessity] = useState(tx.necessity ?? '');
  const [transferTo, setTransferTo] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    setCategoryId(tx.categoryId ?? suggestion?.categoryId ?? '');
    setSubcategoryId(tx.subcategoryId ?? '');
    setAccountId(tx.accountId ?? '');
    setNecessity(tx.necessity ?? '');
    headingRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx.id]);
  const reasons = reviewReasons(tx);
  const transferish = looksLikeTransfer(tx.description);

  const done = async () => {
    try {
      const undo = await reviewTransactions([tx.id], { categoryId: categoryId || null, subcategoryId: subcategoryId || null, accountId: accountId || null, necessity: (necessity || null) as Transaction['necessity'] });
      undoToast(`Reviewed ${tx.description}.`, undo);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };
  const transfer = async () => {
    try {
      const undo = await markAsTransfer(tx.id, transferTo || null);
      undoToast(`${tx.description} is now a transfer, not a purchase.`, undo);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That could not be saved.', { tone: 'danger' });
    }
  };

  return (
    <Card className="review-one">
      <p className="small muted">{Math.min(index, inbox.length - 1) + 1} of {inbox.length}</p>
      <h3 ref={headingRef} tabIndex={-1} className="bill-focus-name">{tx.description}</h3>
      <p><Amount cents={tx.amountCents} /> · {date(tx.date)} · {tx.status === 'pending' ? 'Pending' : 'Cleared'}</p>
      <p className="tx-badges">{reasons.map((r) => <StatusBadge key={r} tone="info">{REVIEW_REASON_LABELS[r]}</StatusBadge>)}</p>
      {(tx.kind === 'expense' || tx.kind === 'refund') && (
        <div className="form-grid">
          <Select label="Category" value={categoryId} onChange={(v) => { setCategoryId(v); setSubcategoryId(''); }} options={mainCategoryOptions(data.categories, categoryId)} placeholder="No category"
            help={suggestion && categoryId === suggestion.categoryId && !tx.categoryId ? `Suggested from ${suggestion.from === 'rule' ? 'your rule' : 'your past entries'}.` : undefined} />
          {subcategoryOptions(data.categories, categoryId).length > 0 && <Select label="Subcategory" value={subcategoryId} onChange={setSubcategoryId} options={subcategoryOptions(data.categories, categoryId, subcategoryId)} placeholder="None" />}
          <Select label="Account" value={accountId} onChange={setAccountId} options={accountOptions(data.accounts, accountId)} placeholder="Not chosen" />
          <Select label="Essential or discretionary" value={necessity} onChange={setNecessity} options={[{ value: 'essential', label: 'Essential' }, { value: 'discretionary', label: 'Discretionary' }]} placeholder="Not set" />
        </div>
      )}
      {transferish && tx.kind === 'expense' && (
        <Notice tone="info" title="Is this a transfer or a card repayment?"
          actions={<Button size="sm" onClick={() => void transfer()} disabled={!tx.accountId}>Mark as transfer</Button>}>
          Moving money between your own accounts is not a purchase, so it should not count as spending.
          {tx.accountId && <Select label="Money went to" value={transferTo} onChange={setTransferTo} options={accountOptions(data.accounts).filter((o) => o.value !== tx.accountId)} placeholder="An account I do not track" />}
        </Notice>
      )}
      <div className="wizard-actions">
        {index > 0 ? <Button variant="ghost" icon="chevronLeft" onClick={() => setIndex(index - 1)}>Back</Button> : <span />}
        <div className="row-actions">
          <Button variant="ghost" onClick={() => setIndex(index + 1 >= inbox.length ? 0 : index + 1)}>Skip for now</Button>
          <Button variant="primary" icon="check" onClick={() => void done()}>Done</Button>
        </div>
      </div>
    </Card>
  );
}

function BulkReview({ inbox, data, handlers }: { inbox: Transaction[]; data: FinanceData; handlers: RowHandlers }) {
  const undoToast = useUndoToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const apply = async (withCategory: boolean) => {
    const undo = await reviewTransactions(selected, withCategory ? { categoryId: categoryId || null } : {});
    undoToast(`Reviewed ${selected.length} ${selected.length === 1 ? 'entry' : 'entries'}.`, undo);
    setSelected([]);
  };
  return (
    <div className="stack">
      <div className="bulk-bar" role="group" aria-label="Selected entries">
        <label className="checkbox-row">
          <input type="checkbox" checked={selected.length === inbox.length} onChange={(e) => setSelected(e.target.checked ? inbox.map((t) => t.id) : [])} />
          Select all ({inbox.length})
        </label>
        <Select label="Category for selected" value={categoryId} onChange={setCategoryId} options={mainCategoryOptions(data.categories)} placeholder="Choose a category" />
        <Button variant="primary" disabled={!selected.length || !categoryId} onClick={() => void apply(true)}>Categorize {selected.length || ''}</Button>
        <Button disabled={!selected.length} onClick={() => void apply(false)}>Mark reviewed</Button>
      </div>
      <ul className="bill-list tx-list review-list">
        {inbox.map((t) => (
          <TransactionRow key={t.id} tx={t} data={data} handlers={handlers} compact
            leading={<input type="checkbox" className="review-check" aria-label={`Select ${t.description}`} checked={selected.includes(t.id)} onChange={() => toggle(t.id)} />} />
        ))}
      </ul>
    </div>
  );
}

function RuleSuggestions({ data }: { data: FinanceData }) {
  const [prefs] = useSpendingPrefs();
  const undoToast = useUndoToast();
  const { notify } = useToast();
  const suggestions = suggestRules(data.transactions, data.categoryRules, prefs.dismissedRules).filter((s) => data.categories.some((c) => c.id === s.categoryId && !c.archived));
  const rules = data.categoryRules.filter((r) => !r.archived);
  if (!suggestions.length && !rules.length) return null;
  return (
    <CollapsibleSection title="Automatic categories" storageId="spending-rules" headingLevel={2} meta={suggestions.length ? `${suggestions.length} suggested` : `${rules.length} on`}>
      <p className="muted small">Steady can suggest a rule after you categorize the same merchant a few times. A rule is only created when you approve it, and you can turn it off at any time.</p>
      {suggestions.length > 0 && (
        <ul className="occ-payments">
          {suggestions.slice(0, 6).map((s) => (
            <li key={s.match}>
              <span>Merchants containing “{s.match}” → <strong>{categoryName(s.categoryId, data.categories)}</strong> <span className="muted small">({s.count} times so far)</span></span>
              <span className="row">
                <Button size="sm" onClick={() => void approveRule(s, { applyToInbox: true }).then(({ applied, undo }) => undoToast(`Rule added.${applied ? ` Sorted ${applied} in the inbox.` : ''}`, undo))} aria-label={`Approve rule for ${s.match}`}>Approve</Button>
                <Button size="sm" variant="ghost" onClick={() => void dismissRuleSuggestion(s.match).then(() => notify('Okay, that will not be suggested again.', { tone: 'info' }))} aria-label={`No thanks: rule for ${s.match}`}>No thanks</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {rules.length > 0 && (
        <table className="report-table">
          <caption className="small muted">Your rules</caption>
          <thead><tr><th scope="col">Merchant</th><th scope="col">Category</th><th scope="col">On</th></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>{r.matchType === 'equals' ? 'is' : 'contains'} “{r.match}”</td>
                <td>{categoryName(r.categoryId, data.categories)}</td>
                <td>
                  <label className="checkbox-row"><input type="checkbox" checked={r.enabled} onChange={(e) => void repo('categoryRules').update(r.id, { enabled: e.target.checked })} />{r.enabled ? 'On' : 'Off'}</label>
                  <Button size="sm" variant="ghost" onClick={() => void repo('categoryRules').archive(r.id)} aria-label={`Remove rule for ${r.match}`}>Remove</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </CollapsibleSection>
  );
}

function WeeklyChecklist({ data, inboxCount }: { data: FinanceData; inboxCount: number }) {
  const { settings } = useSettings();
  const [prefs, setPrefs] = useSpendingPrefs();
  const week = weekStart(todayISO(), settings.weekStartsOn);
  const done = prefs.weeklyReview.week === week ? prefs.weeklyReview.done : [];
  const pending = data.transactions.filter((t) => !t.archived && t.status === 'pending').length;
  const items = WEEKLY_REVIEW_ITEMS.map((i) => ({
    id: i.id, done: done.includes(i.id) || (i.id === 'inbox' && inboxCount === 0),
    label: i.id === 'inbox' ? `${i.label}${inboxCount ? ` (${inboxCount} waiting)` : ''}` : i.id === 'pending' ? `${i.label}${pending ? ` (${pending} pending)` : ''}` : i.label,
  }));
  return (
    <CollapsibleSection title="Weekly spending review" storageId="spending-weekly" headingLevel={2} meta={`${items.filter((i) => i.done).length} of ${items.length}`}>
      <p className="muted small">A short check-in, once a week. It starts fresh each week; skip anything you like.</p>
      <Checklist title="This week" items={items} onToggle={(id, value) => setPrefs({ weeklyReview: { week, done: value ? [...done, id] : done.filter((d) => d !== id) } })} />
    </CollapsibleSection>
  );
}
