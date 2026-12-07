import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Amount, EmptyState, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { CategoryRule, Transaction } from '../../db/types';
import { categoryName, duplicatePairs, recurringCandidates, ruleSuggestions, uncertainEntries, type DuplicatePair, type RecurringCandidate } from '../../finance/automation/assistant';
import { dismissRecurring, keepBoth, mergeDuplicate, trackAsSubscription } from '../../finance/automation/supportActions';
import { active, type FinanceData } from '../../finance/data';
import { approveRule, dismissRuleSuggestion, reviewTransactions } from '../../finance/spendingActions';
import { parseMoney } from '../../lib/money';
import { today as todayISO } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { useUndoable } from './shared';

const CERTAINTY_TEXT = { rule: 'From a rule you approved', history: 'From how you categorized it before', none: '' };

/**
 * Transaction help: entries that need a decision, possible duplicates, regular charges that are not
 * tracked yet, and category rules. Nothing is merged, tracked or turned into a rule without you.
 */
export function TransactionAssist({ data }: { data: FinanceData }) {
  const { settings } = useSettings();
  const today = todayISO();
  const entries = useMemo(() => uncertainEntries(data), [data]);
  const pairs = useMemo(() => duplicatePairs(data.transactions, today, 45, data.insightStates), [data, today]);
  const dismissedRecurring = data.insightStates.filter((s) => !s.archived && s.kind === 'recurring_charge' && s.status === 'dismissed').map((s) => s.insightKey);
  const recurring = useMemo(() => recurringCandidates(data, today, dismissedRecurring), [data, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions = useMemo(() => ruleSuggestions(data, settings.spending.dismissedRules), [data, settings.spending.dismissedRules]);
  const rules = active(data.categoryRules);
  const [ruleFor, setRuleFor] = useState<Partial<CategoryRule> | null>(null);
  return (
    <div className="stack">
      <CollapsibleSection title={`Needs a decision (${entries.length})`} storageId="assist-uncertain">
        {entries.length === 0 ? <EmptyState icon="check" title="Every entry is sorted">Entries without a category or account, imported ones and ones you flagged appear here.</EmptyState> : (
          <ul className="assist-list">
            {entries.slice(0, 50).map((u) => <UncertainItem key={u.transaction.id} data={data} entry={u} onRule={(r) => setRuleFor(r)} />)}
          </ul>
        )}
        {entries.length > 50 && <p className="small muted">Showing 50 of {entries.length}. <Link to="/spending?view=review">See them all on the Spending page</Link>.</p>}
      </CollapsibleSection>

      <CollapsibleSection title={`Possible duplicates (${pairs.length})`} storageId="assist-duplicates">
        {pairs.length === 0 ? <p className="muted">No entries look like duplicates (same merchant, amount and account within three days).</p> : (
          <ul className="assist-list">{pairs.map((p) => <DuplicateItem key={p.key} data={data} pair={p} />)}</ul>
        )}
      </CollapsibleSection>

      <CollapsibleSection title={`Regular charges not tracked yet (${recurring.length})`} storageId="assist-recurring">
        {recurring.length === 0 ? <p className="muted">No regular charges found that are not already a bill or subscription. At least three similar charges are needed.</p> : (
          <ul className="assist-list">{recurring.map((c) => <RecurringItem key={c.key} candidate={c} />)}</ul>
        )}
      </CollapsibleSection>

      <CollapsibleSection title={`Category rules (${rules.length})`} storageId="assist-rules">
        <div className="stack">
          <p className="small muted">A rule fills in a category when an entry matches all of its conditions. Rules are only ever made when you approve them.</p>
          {suggestions.length > 0 && (
            <div className="stack-sm">
              <h3 className="h4">Suggested from what you already categorized</h3>
              <ul className="assist-list">
                {suggestions.map((s) => (
                  <li key={s.match} className="assist-item">
                    <p><strong>“{s.match}”</strong> → {categoryName(data.categories, s.categoryId)} <span className="small muted">({s.count} entries so far)</span></p>
                    <div className="row">
                      <Button size="sm" onClick={() => setRuleFor({ match: s.match, categoryId: s.categoryId })}>Review and approve<span className="visually-hidden">: {s.match}</span></Button>
                      <Button size="sm" variant="ghost" onClick={() => void dismissRuleSuggestion(s.match)}>No, thanks<span className="visually-hidden">: {s.match}</span></Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {rules.length > 0 && (
            <ul className="assist-list">
              {rules.map((r) => (
                <li key={r.id} className="assist-item">
                  <p><strong>{ruleText(r, data)}</strong> → {categoryName(data.categories, r.categoryId)}</p>
                  <p className="small muted">{r.enabled ? 'On' : 'Off'}{r.appliedCount ? ` · filled in ${r.appliedCount} ${r.appliedCount === 1 ? 'time' : 'times'} automatically` : ''}</p>
                </li>
              ))}
            </ul>
          )}
          <div className="row">
            <Button size="sm" icon="plus" onClick={() => setRuleFor({})}>Add a rule</Button>
            <Link className="btn btn-ghost btn-sm" to="/spending?view=categories">Manage rules on the Spending page</Link>
          </div>
        </div>
      </CollapsibleSection>
      <RuleModal key={JSON.stringify(ruleFor)} data={data} initial={ruleFor} onClose={() => setRuleFor(null)} />
    </div>
  );
}

function ruleText(r: Partial<CategoryRule>, data: FinanceData): string {
  const parts: string[] = [];
  if (r.match) parts.push(`merchant ${r.matchType === 'equals' ? 'is' : 'contains'} “${r.match}”`);
  if (r.descriptionMatch) parts.push(`notes contain “${r.descriptionMatch}”`);
  if (r.minAmountCents != null) parts.push(`at least ${(r.minAmountCents / 100).toFixed(2)}`);
  if (r.maxAmountCents != null) parts.push(`at most ${(r.maxAmountCents / 100).toFixed(2)}`);
  if (r.accountId) parts.push(`from ${data.accounts.find((a) => a.id === r.accountId)?.name ?? 'an account'}`);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function categoryOptions(data: FinanceData) {
  return active(data.categories).filter((c) => c.kind === 'expense').sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.id, label: c.parentId ? `${categoryName(data.categories, c.parentId)} › ${c.name}` : c.name }));
}

function TxLine({ t, data }: { t: Transaction; data: FinanceData }) {
  const { date } = useSettings();
  return (
    <span className="assist-tx">
      <strong>{t.description}</strong> <Amount cents={t.kind === 'expense' ? -t.amountCents : t.amountCents} /> <span className="small muted">· {date(t.date)} · {data.accounts.find((a) => a.id === t.accountId)?.name ?? 'No account'}</span>
    </span>
  );
}

function UncertainItem({ data, entry, onRule }: { data: FinanceData; entry: ReturnType<typeof uncertainEntries>[number]; onRule: (r: Partial<CategoryRule>) => void }) {
  const run = useUndoable();
  const [choice, setChoice] = useState('');
  const t = entry.transaction;
  const s = entry.suggestion;
  return (
    <li className="assist-item">
      <TxLine t={t} data={data} />
      <p className="small">{entry.reasons.join(' · ')}</p>
      {s && <p className="small">Suggested: <strong>{categoryName(data.categories, s.categoryId)}</strong> <span className="muted">({CERTAINTY_TEXT[s.from]})</span></p>}
      <div className="row assist-actions">
        {s && <Button size="sm" variant="primary" onClick={() => void run(() => reviewTransactions([t.id], { categoryId: s.categoryId, subcategoryId: s.subcategoryId }), `Categorized: ${t.description}`)}>Use suggestion<span className="visually-hidden">: {t.description}</span></Button>}
        {t.kind === 'expense' && (
          <>
            <Select label={`Category for ${t.description}`} showOptional={false} value={choice} onChange={setChoice} options={categoryOptions(data)} placeholder="Choose a category" />
            <Button size="sm" disabled={!choice} onClick={() => void run(() => reviewTransactions([t.id], { categoryId: choice }), `Categorized: ${t.description}`)}>Save<span className="visually-hidden"> category: {t.description}</span></Button>
          </>
        )}
        {!entry.reasons.includes('No category yet') || t.kind !== 'expense' ? (
          <Button size="sm" variant="ghost" onClick={() => void run(() => reviewTransactions([t.id]), `Marked as checked: ${t.description}`)}>Looks right<span className="visually-hidden">: {t.description}</span></Button>
        ) : null}
        {t.kind === 'expense' && <Button size="sm" variant="ghost" onClick={() => onRule({ match: t.description, categoryId: s?.categoryId ?? choice })}>Make a rule<span className="visually-hidden">: {t.description}</span></Button>}
      </div>
    </li>
  );
}

function DuplicateItem({ data, pair }: { data: FinanceData; pair: DuplicatePair }) {
  const run = useUndoable();
  const [confirm, setConfirm] = useState<{ keep: Transaction; remove: Transaction } | null>(null);
  const today = todayISO();
  return (
    <li className="assist-item">
      <p className="small">{pair.reason}</p>
      <ol className="assist-pair">
        <li><TxLine t={pair.first} data={data} /></li>
        <li><TxLine t={pair.second} data={data} /></li>
      </ol>
      <div className="row">
        <Button size="sm" onClick={() => setConfirm({ keep: pair.first, remove: pair.second })}>Same charge: keep the first<span className="visually-hidden"> ({pair.first.description})</span></Button>
        <Button size="sm" onClick={() => setConfirm({ keep: pair.second, remove: pair.first })}>Same charge: keep the second<span className="visually-hidden"> ({pair.second.description})</span></Button>
        <Button size="sm" variant="ghost" onClick={() => void run(() => keepBoth(pair.key, pair.first.description, today), 'Both kept. They will not be suggested again.')}>Both are right<span className="visually-hidden">: {pair.first.description}</span></Button>
      </div>
      <ConfirmDialog
        open={confirm !== null} title="Merge these entries?" confirmLabel="Merge" tone="primary"
        onCancel={() => setConfirm(null)}
        onConfirm={async () => { if (confirm && await run(() => mergeDuplicate(confirm.keep.id, confirm.remove.id, pair.key, today), 'Merged. The extra entry is archived, not deleted.')) setConfirm(null); }}
      >
        {confirm && <p>The {confirm.remove.date} entry for {confirm.remove.description} will be archived with a note (it can be brought back), and the {confirm.keep.date} entry is kept. Balances and budgets will count the charge once.</p>}
      </ConfirmDialog>
    </li>
  );
}

function RecurringItem({ candidate: c }: { candidate: RecurringCandidate }) {
  const { date } = useSettings();
  const run = useUndoable();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(c.merchant);
  const [amount, setAmount] = useState<number | null>(c.amountCents);
  const [next, setNext] = useState(c.nextDate);
  const EVERY = { weekly: 'about every week', monthly: 'about every month', yearly: 'about every year' };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!amount || amount <= 0) return notify('Enter the usual amount.', { tone: 'warning' });
    try {
      const sub = await trackAsSubscription(c, { name, amountCents: amount, nextRenewalDate: next }, todayISO());
      notify(`${sub.name} is now tracked as a subscription. Nothing was charged or changed with the company.`);
      setOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work.', { tone: 'danger' });
    }
  };
  return (
    <li className="assist-item">
      <p><strong>{c.merchant}</strong> · <Amount cents={c.amountCents} /> {EVERY[c.every]} <span className="small muted">({c.count} charges, last on {date(c.lastDate)}{c.steady ? '' : ', amount varies a little'})</span></p>
      <div className="row">
        <Button size="sm" onClick={() => setOpen(true)}>Track as a subscription<span className="visually-hidden">: {c.merchant}</span></Button>
        <Button size="sm" variant="ghost" onClick={() => void run(() => dismissRecurring(c.key, c.merchant, todayISO()), `${c.merchant} will not be suggested again.`)}>Not a subscription<span className="visually-hidden">: {c.merchant}</span></Button>
      </div>
      <Modal open={open} title={`Track ${c.merchant}`} onClose={() => setOpen(false)} size="sm" description="Check the details first. This only adds a record in Steady.">
        <form className="stack" onSubmit={submit} noValidate>
          <TextInput label="Name" value={name} onChange={setName} required />
          <MoneyInput label="Usual amount" value={amount} onChange={(_raw, cents) => setAmount(cents)} required />
          <DateInput label="Next charge" value={next} onChange={setNext} required />
          <div className="row">
            <Button type="submit" variant="primary">Start tracking</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      </Modal>
    </li>
  );
}

function RuleModal({ data, initial, onClose }: { data: FinanceData; initial: Partial<CategoryRule> | null; onClose: () => void }) {
  const run = useUndoable();
  const { notify } = useToast();
  const [match, setMatch] = useState(initial?.match ?? '');
  const [matchType, setMatchType] = useState<CategoryRule['matchType']>(initial?.matchType ?? 'contains');
  const [categoryId, setCategory] = useState(initial?.categoryId ?? '');
  const [notes, setNotes] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [accountId, setAccount] = useState('');
  const [applyNow, setApplyNow] = useState(true);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const minC = min.trim() ? parseMoney(min) : null;
    const maxC = max.trim() ? parseMoney(max) : null;
    let applied = 0;
    const ok = await run(async () => {
      const r = await approveRule({ match, matchType, categoryId, count: 0, descriptionMatch: notes, minAmountCents: minC, maxAmountCents: maxC, accountId }, { applyToInbox: applyNow });
      applied = r.applied;
      return r.undo;
    }, 'Rule added');
    if (ok) {
      if (applied) notify(`It also filled in ${applied} ${applied === 1 ? 'entry' : 'entries'} in the inbox.`);
      onClose();
    }
  };
  return (
    <Modal open={initial !== null} title="Approve a category rule" onClose={onClose} description="An entry must match every condition you fill in.">
      <form className="stack" onSubmit={submit} noValidate>
        <div className="form-grid">
          <TextInput label="Merchant contains" value={match} onChange={setMatch} help="Leave empty to use only the other conditions." />
          <Select label="How to match" showOptional={false} value={matchType} onChange={(v) => setMatchType(v as CategoryRule['matchType'])} options={[{ value: 'contains', label: 'Contains the text' }, { value: 'equals', label: 'Is exactly the text' }]} />
          <TextInput label="Notes contain" value={notes} onChange={setNotes} />
          <TextInput label="Lowest amount" value={min} onChange={setMin} inputMode="decimal" />
          <TextInput label="Highest amount" value={max} onChange={setMax} inputMode="decimal" />
          <Select label="Account" value={accountId} onChange={setAccount} options={active(data.accounts).map((a) => ({ value: a.id, label: a.name }))} placeholder="Any account" />
          <Select label="Category" required value={categoryId} onChange={setCategory} options={categoryOptions(data)} placeholder="Choose a category" />
        </div>
        <label className="check-row"><input type="checkbox" checked={applyNow} onChange={(e) => setApplyNow(e.target.checked)} /> Also fill in matching entries in the inbox now (can be undone)</label>
        {(match || notes || min || max || accountId) && <p className="small">Rule: <strong>{ruleText({ match, matchType, descriptionMatch: notes, minAmountCents: min ? parseMoney(min) : null, maxAmountCents: max ? parseMoney(max) : null, accountId }, data)}</strong> <StatusBadge tone="info">Preview</StatusBadge></p>}
        <div className="row">
          <Button type="submit" variant="primary">Approve rule</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
