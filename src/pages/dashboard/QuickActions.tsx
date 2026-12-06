import { recordSubscriptionCharge } from '../../finance/subscriptionActions';
import { chargeAmount, formatChangeBps, subscriptionForTransaction, unexpectedIncrease } from '../../finance/subscriptions';
import { createContext, useCallback, useContext, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { DateInput, MoneyInput, Select, TextInput, Toggle, SegmentedControl } from '../../components/fields';
import { Modal } from '../../components/Modal';
import {
  addSavingsContribution, addTransaction, DuplicateError, logPaycheck, recordDebtPayment,
  undoAction, updateAccountBalance, type UndoInfo,
} from '../../finance/actions';
import { matchingTransactions } from '../../finance/billSchedule';
import { recordBillPayment } from '../../finance/bills';
import { openBillsThrough, recurringItems } from '../../finance/recurring';
import { active, type FinanceData } from '../../finance/data';
import { currentBalance, isLiability, SPENDABLE_ACCOUNT_TYPES } from '../../finance/ledger';
import type { ActionRequest, QuickActionType } from '../../finance/priorities';
import { addDays, today } from '../../lib/dates';
import { centsToDecimalString, parseMoney, sumCents, type Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { RecordDetails, type DetailsTarget } from './RecordDetails';

export const QUICK_ACTIONS: Array<{ type: QuickActionType; label: string; title: string; icon: 'cart' | 'receipt' | 'paycheck' | 'wallet' | 'scale' | 'sprout' }> = [
  { type: 'transaction', label: 'Add transaction', title: 'Add a transaction', icon: 'cart' },
  { type: 'billPayment', label: 'Record bill payment', title: 'Record a bill payment', icon: 'receipt' },
  { type: 'paycheck', label: 'Log paycheck', title: 'Log a paycheck', icon: 'paycheck' },
  { type: 'balance', label: 'Update balance', title: 'Update an account balance', icon: 'wallet' },
  { type: 'debtPayment', label: 'Record debt payment', title: 'Record a debt payment', icon: 'scale' },
  { type: 'savings', label: 'Add to savings', title: 'Add a savings contribution', icon: 'sprout' },
];

const TITLES: Record<QuickActionType, string> = {
  ...Object.fromEntries(QUICK_ACTIONS.map((a) => [a.type, a.title])) as Record<QuickActionType, string>,
  subscriptionCharge: 'Record a subscription charge',
};

interface DashboardActionsValue {
  run: (request: ActionRequest) => void;
  showDetails: (target: DetailsTarget) => void;
}

const ActionsContext = createContext<DashboardActionsValue | null>(null);

export function useDashboardActions(): DashboardActionsValue {
  const value = useContext(ActionsContext);
  if (!value) throw new Error('useDashboardActions must be used inside DashboardActionsProvider');
  return value;
}

/** Opens quick-action forms and record details as dialogs, so the dashboard never has to be left. */
export function DashboardActionsProvider({ data, children }: { data: FinanceData; children: ReactNode }) {
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const [details, setDetails] = useState<DetailsTarget | null>(null);
  const run = useCallback((r: ActionRequest) => { setDetails(null); setRequest(r); }, []);
  const showDetails = useCallback((t: DetailsTarget) => setDetails(t), []);
  const value = useMemo(() => ({ run, showDetails }), [run, showDetails]);
  return (
    <ActionsContext.Provider value={value}>
      {children}
      <Modal open={request !== null} title={request ? TITLES[request.type] : ''} onClose={() => setRequest(null)}>
        {request && <QuickActionForm key={`${request.type}-${JSON.stringify(request.prefill ?? {})}`} request={request} data={data} onDone={() => setRequest(null)} />}
      </Modal>
      <RecordDetails target={details} data={data} onClose={() => setDetails(null)} onAction={run} />
    </ActionsContext.Provider>
  );
}

type Values = Record<string, string | boolean>;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
function moneyStr(cents: Cents | null | undefined): string {
  return typeof cents === 'number' ? centsToDecimalString(cents) : '';
}

/** The due date a bill payment is for: the one asked for, or the earliest still open. */
function billPaymentValues(data: FinanceData, billId: string, occurrenceId = '', dueDate = ''): Values {
  if (!billId) return { billId: '', occurrenceId: '', dueDate: '', amount: '' };
  const open = openBillsThrough(data, addDays(today(), 400), today()).filter((i) => i.sourceId === billId);
  const all = recurringItems(data, addDays(today(), -400), addDays(today(), 400), today(), { sources: ['bill'] }).filter((i) => i.sourceId === billId);
  const item = (occurrenceId && all.find((i) => i.occurrence?.id === occurrenceId)) || (dueDate && all.find((i) => i.date === dueDate)) || open[0];
  const bill = data.bills.find((b) => b.id === billId);
  if (!item) return { billId, occurrenceId: '', dueDate: dueDate || bill?.dueDate || '', amount: moneyStr(bill?.amountCents) };
  return { billId, occurrenceId: item.occurrence?.id ?? '', dueDate: item.date, amount: moneyStr(item.remainingCents || item.amountDueCents) };
}

/** Starting values, so the usual case needs no typing at all. */
function initialFor(request: ActionRequest, data: FinanceData, preferredAccountId = ''): Values {
  const p = request.prefill ?? {};
  const now = today();
  const spendable = active(data.accounts).filter((a) => SPENDABLE_ACCOUNT_TYPES.has(a.type));
  const preferred = spendable.find((a) => a.id === preferredAccountId);
  const defaultAccount = preferred ? preferred.id : spendable.length === 1 ? spendable[0].id : '';
  switch (request.type) {
    case 'transaction':
      return { date: now, description: '', amount: '', kind: str(p.kind) || 'expense', categoryId: '', accountId: defaultAccount, transferAccountId: '', pending: false, linkSubscription: false, updatePrice: false };
    case 'billPayment': {
      const bill = data.bills.find((b) => b.id === p.billId);
      return { ...billPaymentValues(data, bill?.id ?? '', str(p.occurrenceId), str(p.dueDate)), ...(str(p.amount) ? { amount: str(p.amount) } : {}), paidDate: now, accountId: bill?.accountId || defaultAccount, actualAmount: '', linkTransactionId: '' };
    }
    case 'paycheck': {
      const source = data.incomeSources.find((s) => s.id === p.incomeSourceId) ?? (active(data.incomeSources).length === 1 ? active(data.incomeSources)[0] : undefined);
      return { incomeSourceId: source?.id ?? '', scheduledDate: str(p.scheduledDate) || source?.nextPayDate || '', date: now, amount: moneyStr(source?.amountCents), accountId: source?.accountId || defaultAccount, description: '' };
    }
    case 'balance': {
      const account = data.accounts.find((a) => a.id === p.accountId) ?? (active(data.accounts).length === 1 ? active(data.accounts)[0] : undefined);
      return { accountId: account?.id ?? '', amount: account ? moneyStr(currentBalance(account, data.transactions)) : '' };
    }
    case 'debtPayment': {
      const debt = data.debts.find((d) => d.id === p.debtId);
      return { debtId: debt?.id ?? '', date: now, amount: moneyStr(debt ? Math.min(debt.minimumPaymentCents, debt.balanceCents) : null), accountId: defaultAccount, coversDueDate: Boolean(debt?.nextDueDate), interest: '' };
    }
    case 'savings': {
      const goal = data.goals.find((g) => g.id === p.goalId);
      return { goalId: goal?.id ?? '', date: now, amount: moneyStr(goal?.monthlyContributionCents), accountId: '' };
    }
    case 'subscriptionCharge': {
      const sub = data.subscriptions.find((s) => s.id === p.subscriptionId);
      return { subscriptionId: sub?.id ?? '', renewalDate: str(p.renewalDate) || sub?.nextRenewalDate || '', date: now, amount: str(p.amount) || moneyStr(sub ? chargeAmount(sub) : null), accountId: sub?.accountId ?? '', linkTransactionId: '', updatePrice: false };
    }
  }
}

export function QuickActionForm({ request, data, onDone }: { request: ActionRequest; data: FinanceData; onDone: () => void }) {
  const { notify } = useToast();
  const { money, settings } = useSettings();
  const [values, setValues] = useState<Values>(() => initialFor(request, data, settings.spending.preferredAccountId));
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateError | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: string, value: string | boolean) => {
    setValues((v) => ({ ...v, [key]: value }));
    setError(null);
    setDuplicate(null);
  };
  const v = (key: string) => str(values[key]);
  const amount = parseMoney(v('amount'));

  const accounts = active(data.accounts);
  const accountOptions = (filter: (a: (typeof accounts)[number]) => boolean = () => true) =>
    accounts.filter(filter).map((a) => ({ value: a.id, label: `${a.name}${isLiability(a) ? ' (credit)' : ''}` }));
  const nameOptions = (rows: Array<{ id: string; name: string; archived: number }>) => active(rows).map((r) => ({ value: r.id, label: r.name }));

  const submit = async (allowDuplicate = false) => {
    if (amount === null && request.type !== 'balance') return setError('Enter an amount, like 45.00.');
    if (request.type === 'balance' && amount === null) return setError('Enter the balance, like 1250.00.');
    setSaving(true);
    try {
      let undo: UndoInfo;
      let message: string;
      switch (request.type) {
        case 'transaction': {
          if (!v('description').trim()) throw new Error('Add a short description, like “Groceries”.');
          if (!v('accountId') && (accounts.length > 0 || ['transfer', 'refund', 'interest'].includes(v('kind')))) throw new Error('Choose the account this happened in, so its balance stays right.');
          const result = await addTransaction({
            date: v('date'), description: v('description'), amountCents: amount, kind: v('kind'), categoryId: v('categoryId') || null,
            accountId: v('accountId') || null, transferAccountId: v('kind') === 'transfer' ? v('transferAccountId') || null : null,
            status: values.pending ? 'pending' : 'cleared', notes: '',
          }, { allowDuplicate });
          undo = result.undo;
          message = `Added “${result.transaction.description}”.`;
          // Linked to a subscription it matches, if the person chose to.
          const sub = v('kind') === 'expense' ? subscriptionForTransaction(data.subscriptions, { description: v('description'), linkedTable: null, linkedId: null }) : null;
          if (sub && values.linkSubscription) {
            try {
              const charge = await recordSubscriptionCharge({ subscriptionId: sub.id, date: v('date'), amountCents: amount!, linkTransactionId: result.transaction.id, updatePrice: Boolean(values.updatePrice) });
              undo = { label: undo.label, created: [...undo.created, ...charge.created], previous: [...charge.previous, ...undo.previous] };
              message = `Added “${result.transaction.description}” as a ${sub.name} charge${values.updatePrice ? ', with the new price' : ''}.`;
            } catch (linkError) {
              // The entry is saved either way; it just is not linked when that renewal is already recorded.
              if (!(linkError instanceof DuplicateError)) throw linkError;
              message = `Added “${result.transaction.description}”. The next ${sub.name} charge was already recorded, so it was not linked.`;
            }
          }
          break;
        }
        case 'billPayment':
        {
          if (!v('billId')) throw new Error('Choose which bill you paid.');
          const actual = v('actualAmount') ? parseMoney(v('actualAmount')) : null;
          if (v('actualAmount') && actual === null) throw new Error('Enter the bill amount like 84.20, or leave it empty.');
          const occurrence = data.billOccurrences.find((o) => o.id === v('occurrenceId'));
          undo = await recordBillPayment({
            billId: v('billId'), occurrenceId: occurrence && occurrence.dueDate === v('dueDate') ? occurrence.id : null, dueDate: v('dueDate') || undefined,
            paidDate: v('paidDate'), amountCents: amount!, accountId: v('linkTransactionId') ? null : v('accountId') || null,
            actualAmountCents: actual, linkTransactionId: v('linkTransactionId') || null, allowDuplicate,
          });
          const due = actual ?? occurrence?.amountDueCents ?? data.bills.find((b) => b.id === v('billId'))?.amountCents ?? 0;
          const before = occurrence ? sumCents(data.billPayments.filter((bp) => !bp.archived && bp.occurrenceId === occurrence.id).map((bp) => bp.amountCents)) : 0;
          message = before + amount! < due ? 'Part payment recorded.' : 'Bill marked as paid.';
          break;
        }
        case 'paycheck':
          if (!v('incomeSourceId') && !v('description').trim()) throw new Error('Choose the income source, or describe the income.');
          undo = await logPaycheck({ incomeSourceId: v('incomeSourceId') || null, scheduledDate: v('scheduledDate') || null, date: v('date'), amountCents: amount!, accountId: v('accountId') || null, description: v('description'), allowDuplicate });
          message = 'Paycheck logged.';
          break;
        case 'balance':
          if (!v('accountId')) throw new Error('Choose the account.');
          undo = await updateAccountBalance(v('accountId'), amount!);
          message = 'Balance checked and saved.';
          break;
        case 'debtPayment':
          if (!v('debtId')) throw new Error('Choose which debt you paid.');
          {
            const interest = v('interest').trim() ? parseMoney(v('interest')) : null;
            if (v('interest').trim() && interest === null) throw new Error('Enter the interest as an amount, like 12.50, or leave it blank.');
            undo = await recordDebtPayment({ debtId: v('debtId'), date: v('date'), amountCents: amount!, accountId: v('accountId') || null, coversDueDate: Boolean(values.coversDueDate), allowDuplicate, interestCents: interest });
          }
          message = 'Debt payment recorded.';
          break;
        case 'savings':
          if (!v('goalId')) throw new Error('Choose the goal.');
          undo = await addSavingsContribution({ goalId: v('goalId'), date: v('date'), amountCents: amount!, fromAccountId: v('accountId') || null, allowDuplicate });
          message = 'Savings added.';
          break;
        case 'subscriptionCharge':
          if (!v('subscriptionId')) throw new Error('Choose the subscription.');
          undo = await recordSubscriptionCharge({
            subscriptionId: v('subscriptionId'), renewalDate: v('renewalDate') || undefined, date: v('date'), amountCents: amount!,
            accountId: v('linkTransactionId') ? null : v('accountId') || null, linkTransactionId: v('linkTransactionId') || null, updatePrice: Boolean(values.updatePrice),
          });
          message = values.updatePrice ? 'Charge recorded, with the new price.' : 'Charge recorded.';
          break;
      }
      onDone();
      notify(message, { action: { label: 'Undo', onClick: async () => { await undoAction(undo); notify(undo.label, { tone: 'info' }); } } });
    } catch (e) {
      if (e instanceof DuplicateError) setDuplicate(e);
      else setError(e instanceof Error ? e.message : 'That could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(false);
  };

  const accountField = (key: string, label: string, help: string, filter?: (a: (typeof accounts)[number]) => boolean, required = false) => (
    <Select label={label} required={required} value={v(key)} onChange={(x) => set(key, x)} options={accountOptions(filter)} placeholder={required ? 'Choose an account' : 'Not linked to an account'} help={help} />
  );
  const noneYet = (what: string, to: string) => (
    <Notice tone="info" title={`You have no ${what} yet.`}>
      Add one on the <a href={`#${to}`}>{what} page</a> first, then come back here.
    </Notice>
  );

  let body: ReactNode;
  switch (request.type) {
    case 'transaction': {
      const kind = v('kind');
      const categories = active(data.categories).filter((c) => (kind === 'income' ? c.kind === 'income' : kind === 'transfer' ? c.kind === 'transfer' : c.kind === 'expense'));
      const needsAccount = kind === 'transfer' || kind === 'refund' || kind === 'interest';
      body = (
        <>
          <SegmentedControl label="Type" value={kind as 'expense' | 'income' | 'transfer' | 'refund' | 'interest'} onChange={(x) => set('kind', x)} options={[{ value: 'expense', label: 'Money out' }, { value: 'income', label: 'Money in' }, { value: 'transfer', label: 'Transfer' }, { value: 'refund', label: 'Refund' }, { value: 'interest', label: 'Interest or fee' }]} />
          <div className="form-grid">
            <MoneyInput label="Amount" required value={v('amount')} onChange={(raw) => set('amount', raw)} />
            <TextInput label="Description" required value={v('description')} onChange={(x) => set('description', x)} placeholder="e.g. Grocery store" />
            <DateInput label="Date" required value={v('date')} onChange={(x) => set('date', x)} />
             {kind !== 'transfer' && kind !== 'interest' && <Select label="Category" value={v('categoryId')} onChange={(x) => set('categoryId', x)} options={categories.map((c) => ({ value: c.id, label: c.name }))} placeholder="No category" />}
            {accountField('accountId', kind === 'transfer' ? 'From account' : kind === 'refund' ? 'Refunded to' : kind === 'interest' ? 'Charged to' : 'Account', kind === 'transfer' ? 'Where the money leaves.' : kind === 'refund' ? 'The card or account the refund goes back to.' : kind === 'interest' ? 'The card, loan or account that charged it.' : 'Linking an account keeps its balance up to date.', undefined, needsAccount || accounts.length > 0)}
            {kind === 'transfer' && accountField('transferAccountId', 'To account', 'Where the money goes. Paying a credit card? Choose the card here.')}
          </div>
          {kind === 'transfer' && <p className="muted small">Transfers and card payments move money you already have. They are never counted as spending or income.</p>}
          {kind === 'refund' && <p className="muted small">A refund lowers your spending for its category and goes back on the account.</p>}
          {kind === 'interest' && <p className="muted small">Interest and fees raise what you owe (or lower the balance). They are not counted as everyday spending.</p>}
          {kind === 'expense' && <Toggle checked={Boolean(values.pending)} onChange={(x) => set('pending', x)} label="Still pending" help="Pending money is set aside in safe-to-spend until it clears." />}
          {kind === 'expense' && <SubscriptionMatch data={data} description={v('description')} amount={amount} linked={Boolean(values.linkSubscription)} updatePrice={Boolean(values.updatePrice)} onLinked={(x) => set('linkSubscription', x)} onUpdatePrice={(x) => set('updatePrice', x)} />}
        </>
      );
      break;
    }
    case 'billPayment': {
      const bill = data.bills.find((b) => b.id === v('billId'));
      const item = bill ? recurringItems(data, addDays(today(), -400), addDays(today(), 400), today(), { sources: ['bill'] }).find((i) => i.sourceId === bill.id && i.date === v('dueDate')) : undefined;
      const used = new Set(data.billPayments.filter((bp) => !bp.archived && bp.transactionId).map((bp) => bp.transactionId!));
      const matches = bill && amount ? matchingTransactions(data.transactions, { amountCents: amount, date: v('paidDate') || today() }, used).slice(0, 3) : [];
      body = active(data.bills).length === 0 ? noneYet('bills', '/bills') : (
        <>
          <div className="form-grid">
            <Select label="Bill" required value={v('billId')} onChange={(x) => { const b = data.bills.find((bb) => bb.id === x); setValues((s) => ({ ...s, ...billPaymentValues(data, x), accountId: b?.accountId || str(s.accountId), linkTransactionId: '' })); setDuplicate(null); setError(null); }} options={nameOptions(data.bills)} placeholder="Choose a bill" />
            <MoneyInput label="Amount paid" required value={v('amount')} onChange={(raw) => { set('amount', raw); set('linkTransactionId', ''); }} help="Paid part of it? Enter what you paid. The rest stays open." />
            <DateInput label="Due date this covers" required value={v('dueDate')} onChange={(x) => set('dueDate', x)}
              help={item ? `${item.paidCents > 0 ? `${money(item.paidCents)} paid so far, ${money(item.remainingCents)} left.` : `${money(item.amountDueCents)} due.`}` : bill ? 'No due date on file for that day. It will be added as an extra one.' : undefined} />
            <DateInput label="Date paid" required value={v('paidDate')} onChange={(x) => set('paidDate', x)} />
            {!v('linkTransactionId') && accountField('accountId', 'Paid from', 'Takes it off this account’s balance. Leave empty if the balance already shows it.')}
            {bill?.isVariableAmount && <MoneyInput label="This time the bill was" value={v('actualAmount')} onChange={(raw) => set('actualAmount', raw)} help="Optional. The real amount on this bill, if it differs from the usual one." />}
          </div>
          {matches.length > 0 && (
            <fieldset className="bill-match">
              <legend>Already entered?</legend>
              <p className="muted small">This entry looks like the same payment. Linking it avoids counting it twice.</p>
              <Select label="Use an existing entry" value={v('linkTransactionId')} onChange={(x) => set('linkTransactionId', x)} placeholder="No, add a new entry"
                options={matches.map((t) => ({ value: t.id, label: `${t.description} · ${t.date} · ${money(t.amountCents)}` }))} />
            </fieldset>
          )}
          <p className="muted small">This only notes a payment you made. Steady never sends money.</p>
        </>
      );
      break;
    }
    case 'paycheck': {
      body = (
        <div className="form-grid">
          <Select label="Income source" value={v('incomeSourceId')} onChange={(x) => { const s = data.incomeSources.find((ss) => ss.id === x); setValues((st) => ({ ...st, incomeSourceId: x, scheduledDate: s?.nextPayDate ?? '', amount: moneyStr(s?.amountCents) || str(st.amount), accountId: s?.accountId || str(st.accountId) })); setDuplicate(null); }} options={nameOptions(data.incomeSources)} placeholder="Other income" help="Choosing a source moves its next payday forward." />
          <MoneyInput label="Amount received" required value={v('amount')} onChange={(raw) => set('amount', raw)} help="What actually arrived (after tax)." />
          {v('incomeSourceId') ? <DateInput label="Scheduled payday" required value={v('scheduledDate')} onChange={(x) => set('scheduledDate', x)} /> : <TextInput label="Description" required value={v('description')} onChange={(x) => set('description', x)} placeholder="e.g. Side job" />}
          <DateInput label="Date received" required value={v('date')} onChange={(x) => set('date', x)} />
          {accountField('accountId', 'Deposited to', 'Adds to this account’s balance.', (a) => !isLiability(a))}
        </div>
      );
      break;
    }
    case 'balance': {
      const account = accounts.find((a) => a.id === v('accountId'));
      body = accounts.length === 0 ? noneYet('accounts', '/accounts') : (
        <>
          <div className="form-grid">
            <Select label="Account" required value={v('accountId')} onChange={(x) => { const a = accounts.find((aa) => aa.id === x); setValues((s) => ({ ...s, accountId: x, amount: a ? moneyStr(currentBalance(a, data.transactions)) : '' })); }} options={accountOptions()} placeholder="Choose an account" />
            <MoneyInput label={account && isLiability(account) ? 'Amount owed now' : 'Balance now'} required value={v('amount')} onChange={(raw) => set('amount', raw)} help="Copy it from your bank app or statement." />
          </div>
          {account && <p className="muted small">Steady shows {money(currentBalance(account, data.transactions))}. If your bank shows something different, the difference is saved as a balance adjustment entry (not spending), and the account is marked as checked today.</p>}
        </>
      );
      break;
    }
    case 'debtPayment': {
      const debt = data.debts.find((d) => d.id === v('debtId'));
      body = active(data.debts).length === 0 ? noneYet('debts', '/debt') : (
        <>
          <div className="form-grid">
            <Select label="Debt" required value={v('debtId')} onChange={(x) => { const d = data.debts.find((dd) => dd.id === x); setValues((s) => ({ ...s, debtId: x, amount: moneyStr(d ? Math.min(d.minimumPaymentCents, d.balanceCents) : null), coversDueDate: Boolean(d?.nextDueDate) })); setDuplicate(null); }} options={nameOptions(data.debts)} placeholder="Choose a debt" />
            <MoneyInput label="Amount paid" required value={v('amount')} onChange={(raw) => set('amount', raw)} />
            <DateInput label="Date paid" required value={v('date')} onChange={(x) => set('date', x)} />
            {accountField('accountId', 'Paid from', 'Takes it off this account’s balance.', (a) => !isLiability(a))}
            <MoneyInput label="Of which interest" value={v('interest')} onChange={(raw) => set('interest', raw)} help="Optional, from your statement. Interest counts as a cost in spending; the rest pays down what you owe." />
          </div>
          {debt?.nextDueDate && <Toggle checked={Boolean(values.coversDueDate)} onChange={(x) => set('coversDueDate', x)} label={`This is the payment due ${debt.nextDueDate}`} help="Turn off for an extra payment. It still lowers the balance." />}
        </>
      );
      break;
    }
    case 'savings': {
      body = active(data.goals).length === 0 ? noneYet('goals', '/savings') : (
        <div className="form-grid">
          <Select label="Goal" required value={v('goalId')} onChange={(x) => { const g = data.goals.find((gg) => gg.id === x); setValues((s) => ({ ...s, goalId: x, amount: moneyStr(g?.monthlyContributionCents) || str(s.amount) })); setDuplicate(null); }} options={nameOptions(data.goals)} placeholder="Choose a goal" />
          <MoneyInput label="Amount" required value={v('amount')} onChange={(raw) => set('amount', raw)} />
          <DateInput label="Date" required value={v('date')} onChange={(x) => set('date', x)} />
          {accountField('accountId', 'Moved from', 'Optional. Takes it off this account (for example, checking).', (a) => !isLiability(a))}
        </div>
      );
      break;
    }
    case 'subscriptionCharge': {
      const sub = data.subscriptions.find((s) => s.id === v('subscriptionId'));
      const increase = sub && amount ? unexpectedIncrease(sub, amount) : null;
      const used = new Set(data.transactions.filter((t) => !t.archived && t.linkedTable).map((t) => t.id));
      const matches = sub && amount ? matchingTransactions(data.transactions, { amountCents: amount, date: v('date') || today() }, used).slice(0, 3) : [];
      body = active(data.subscriptions).length === 0 ? noneYet('subscriptions', '/subscriptions') : (
        <>
          <div className="form-grid">
            <Select label="Subscription" required value={v('subscriptionId')} onChange={(x) => { const s = data.subscriptions.find((ss) => ss.id === x); setValues((st) => ({ ...st, subscriptionId: x, renewalDate: s?.nextRenewalDate ?? '', amount: moneyStr(s ? chargeAmount(s) : null), accountId: s?.accountId ?? '', linkTransactionId: '', updatePrice: false })); setDuplicate(null); }} options={nameOptions(data.subscriptions)} placeholder="Choose a subscription" />
            <MoneyInput label="Amount charged" required value={v('amount')} onChange={(raw) => { set('amount', raw); set('linkTransactionId', ''); }} help={sub ? `Expected ${money(chargeAmount(sub))}, including taxes and fees.` : undefined} />
            <DateInput label="Renewal this covers" required value={v('renewalDate')} onChange={(x) => set('renewalDate', x)} />
            <DateInput label="Date charged" required value={v('date')} onChange={(x) => set('date', x)} />
            {!v('linkTransactionId') && accountField('accountId', 'Charged to', 'Takes it off this account (or adds it to the card balance).')}
          </div>
          {increase && sub && (
            <Notice tone="warning" title={`This is ${money(increase.increaseCents)} more than expected (${formatChangeBps(increase.changeBps)}).`}>
              <Toggle checked={Boolean(values.updatePrice)} onChange={(x) => set('updatePrice', x)} label={`Save ${money(amount)} as the new ${sub.name} price`} help="Adds it to the price history. Leave off if this was a one-time difference." />
            </Notice>
          )}
          {matches.length > 0 && (
            <fieldset className="bill-match">
              <legend>Already entered?</legend>
              <p className="muted small">This entry looks like the same charge. Linking it avoids counting it twice.</p>
              <Select label="Use an existing entry" value={v('linkTransactionId')} onChange={(x) => set('linkTransactionId', x)} placeholder="No, add a new entry"
                options={matches.map((t) => ({ value: t.id, label: `${t.description} · ${t.date} · ${money(t.amountCents)}` }))} />
            </fieldset>
          )}
          <p className="muted small">This only notes a charge that happened. Steady never pays or cancels anything.</p>
        </>
      );
      break;
    }
  }

  return (
    <form className="stack" onSubmit={onSubmit} noValidate aria-label={TITLES[request.type]}>
      {body}
      {error && <Notice tone="danger" title={error} />}
      {duplicate && (
        <Notice
          tone="warning"
          title="This looks like it is already recorded."
          actions={duplicate.canOverride ? <Button size="sm" onClick={() => void submit(true)}>Add anyway</Button> : undefined}
        >
          {duplicate.message} {duplicate.canOverride ? 'If this really is a second one, choose “Add anyway”.' : 'Nothing was saved, so nothing is counted twice.'}
        </Notice>
      )}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" busy={saving}>Save</Button>
      </div>
    </form>
  );
}

/** On a new spending entry: notes when it looks like a subscription charge, and when the amount is higher than usual. */
function SubscriptionMatch({ data, description, amount, linked, updatePrice, onLinked, onUpdatePrice }: {
  data: FinanceData; description: string; amount: Cents | null; linked: boolean; updatePrice: boolean; onLinked: (v: boolean) => void; onUpdatePrice: (v: boolean) => void;
}) {
  const { money } = useSettings();
  const sub = description.trim() ? subscriptionForTransaction(data.subscriptions, { description, linkedTable: null, linkedId: null }) : null;
  if (!sub) return null;
  const increase = amount ? unexpectedIncrease(sub, amount) : null;
  return (
    <Notice tone={increase ? 'warning' : 'info'} title={increase ? `Higher than the usual ${sub.name} charge` : `Looks like your ${sub.name} subscription`}>
      {increase && <p>Expected {money(increase.expectedCents)}; this is {money(increase.increaseCents)} more ({formatChangeBps(increase.changeBps)}).</p>}
      <Toggle checked={linked} onChange={onLinked} label={`Count this as the ${sub.name} charge`} help="Moves its next renewal date forward and keeps it out of the list twice." />
      {linked && increase && <Toggle checked={updatePrice} onChange={onUpdatePrice} label={`Save ${money(amount)} as the new price`} help="Adds it to the price history." />}
    </Notice>
  );
}
