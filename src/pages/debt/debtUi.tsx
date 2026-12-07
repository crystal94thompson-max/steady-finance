import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Notice, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, SegmentedControl, Select, TextArea, TextInput, Toggle } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { RecordFormModal } from '../../components/RecordForm';
import { ENTITIES } from '../../db/entities';
import type { DebtPrefs } from '../../db/settings';
import type { AnyRecord, Debt, DebtEntryKind, DebtStatus, DebtType, LumpSumSource, RepaymentMethod } from '../../db/types';
import { DuplicateError } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import {
  changeDebtRate, classifyDebtEntry, createBnplPurchase, reconcileDebt, recordDebtEntry, saveDebt,
} from '../../finance/debtActions';
import {
  debtOverview, debtViews, optionsFromStrategy, projectionGaps, simDebtsFrom, simulatePayoff, type DebtView, type InstallmentEvery, type SimResult,
} from '../../finance/debtMath';
import { BNPL_TYPES, DEBT_TYPE_LABELS, ENTRY_LABELS, isBnpl, isRevolving, PAYMENT_KINDS } from '../../finance/debtTypes';
import { currentBalance, hasKnownBalance, isLiability, isSpendable } from '../../finance/ledger';
import { addDays, daysBetween, today as todayISO, type ISODate } from '../../lib/dates';
import { centsToDecimalString, parseMoney, parsePercentToBps, sumCents, type Cents } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';

import { useUndoToast } from '../spending/TransactionDialogs';

export { useUndoToast };

/** Debt preferences and a setter that sends only what changed. */
export function useDebtPrefs(): [DebtPrefs, (changes: Partial<DebtPrefs>) => void] {
  const { settings, update } = useSettings();
  return [settings.debt, (changes) => void update({ debt: changes })];
}

export const METHOD_LABELS: Record<RepaymentMethod, string> = {
  snowball: 'Smallest balance first', avalanche: 'Highest rate first', custom: 'Your own order', minimum: 'Minimums only', target: 'By a target date',
};
export const METHOD_HINTS: Record<RepaymentMethod, string> = {
  snowball: 'Quick wins: each debt paid off frees its payment for the next one.',
  avalanche: 'Usually the least interest overall.',
  custom: 'You choose which debt gets extra money first.',
  minimum: 'Only the required payments. Shown for comparison.',
  target: 'Works out the extra needed each month to be done by a date you choose.',
};
export const LUMP_SOURCE_LABELS: Record<LumpSumSource, string> = { bonus: 'Bonus', tax_refund: 'Tax refund', retention_bonus: 'Military retention bonus', other: 'Other one-time money' };
export const GROUP_TITLES = { revolving: 'Cards and credit lines', installment: 'Loans and payment plans', other: 'Other debts' } as const;
const STATUS_LABELS: Record<DebtStatus, string> = { active: 'Active', paused: 'Paused', paid_off: 'Paid off', closed: 'Closed' };

export function monthLabel(ym: string | null | undefined): string {
  if (!ym) return '—';
  return new Date(`${ym.slice(0, 7)}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function durationLabel(months: number | null | undefined): string {
  if (months == null) return 'Not within 50 years';
  if (months <= 0) return 'Done';
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} year${y === 1 ? '' : 's'}` : '', m ? `${m} month${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
}

export function pct(share: number | null | undefined): string {
  return share == null ? '—' : `${Math.round(share * 100)}%`;
}

export function DebtStatusBadge({ debt }: { debt: Debt }) {
  const s = debt.status ?? 'active';
  if (s === 'active') return null;
  return <StatusBadge tone={s === 'paid_off' ? 'success' : 'neutral'} icon={s === 'paid_off' ? 'check' : 'clock'}>{STATUS_LABELS[s]}</StatusBadge>;
}

/** Everything the debt views share: current state, totals, the plan you follow and its projection. */
export interface DebtModel {
  today: ISODate;
  views: DebtView[];
  activeViews: DebtView[];
  overview: ReturnType<typeof debtOverview>;
  strategy: FinanceData['debtStrategies'][number] | null;
  projection: SimResult;
  /** Debts missing details that projections need: no payoff dates are shown until they are filled in. */
  gaps: ReturnType<typeof projectionGaps>;
  /** The debt extra money goes to first under your plan. */
  priority: DebtView | null;
  cashCents: Cents;
}

export function useDebtModel(data: FinanceData): DebtModel {
  const today = todayISO();
  return useMemo(() => {
    const views = debtViews(data, today);
    const strategy = data.debtStrategies.find((s) => s.active && !s.archived) ?? null;
    const projection = simulatePayoff(simDebtsFrom(views, today), optionsFromStrategy(strategy, today));
    const overview = debtOverview(views, projection.extraMonthlyCents);
    const activeViews = views.filter((v) => v.active);
    const firstId = projection.order.find((id) => activeViews.some((v) => v.debt.id === id));
    const txs = data.transactions.filter((t) => !t.archived);
    const cash = sumCents(data.accounts.filter((a) => isSpendable(a) && hasKnownBalance(a) && !isLiability(a)).map((a) => currentBalance(a, txs)));
    return { today, views, activeViews, overview, strategy, projection, gaps: projectionGaps(views), priority: activeViews.find((v) => v.debt.id === firstId) ?? activeViews[0] ?? null, cashCents: cash };
  }, [data, today]);
}

// ---------------------------------------------------------------- add and edit

export function DebtFormModal({ open, debt, onClose, initial }: { open: boolean; debt?: Debt | null; onClose: () => void; initial?: Record<string, unknown> }) {
  return (
    <RecordFormModal
      entity={ENTITIES.debts} record={debt as AnyRecord | null | undefined} open={open} onClose={onClose} initial={initial}
      title={debt ? `Edit ${debt.name}` : 'Add a debt'}
      description="The amount owed and the minimum payment are enough to start. Only the details that apply to the type you choose are shown."
      onSubmit={(values, record) => saveDebt(values, record?.id ?? null) as Promise<AnyRecord>}
    />
  );
}

function money0(raw: string): Cents | null {
  return raw.trim() ? parseMoney(raw) : null;
}

const PAYMENT_ENTRY_OPTIONS = (['minimum', 'extra', 'principal', 'interest_payment'] as DebtEntryKind[]).map((k) => ({ value: k, label: ENTRY_LABELS[k] }));
const OTHER_ENTRY_OPTIONS = (['charge', 'fee', 'interest_charge', 'refund', 'adjustment'] as DebtEntryKind[]).map((k) => ({ value: k, label: ENTRY_LABELS[k] }));

/**
 * Record something that happened to a debt: a payment you made, a charge, a fee or a correction.
 * It never sends money anywhere.
 */
export function DebtEntryDialog({ open, data, debtId, kind: initialKind, amountCents, onClose }: {
  open: boolean; data: FinanceData; debtId?: string | null; kind?: DebtEntryKind; amountCents?: Cents | null; onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Record a debt entry" description="Record a payment you already made, or a charge, fee or correction. Steady never sends money.">
      {open && <EntryForm data={data} debtId={debtId ?? ''} initialKind={initialKind ?? 'minimum'} amountCents={amountCents ?? null} onDone={onClose} />}
    </Modal>
  );
}

function EntryForm({ data, debtId: initialDebt, initialKind, amountCents, onDone }: { data: FinanceData; debtId: string; initialKind: DebtEntryKind; amountCents: Cents | null; onDone: () => void }) {
  const { money, date: fmtDate } = useSettings();
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const today = todayISO();
  const views = useMemo(() => debtViews(data, today), [data, today]);
  const choices = views.filter((v) => v.debt.status !== 'closed');
  const [debtId, setDebtId] = useState(initialDebt || choices[0]?.debt.id || '');
  const view = views.find((v) => v.debt.id === debtId);
  const [kind, setKind] = useState<DebtEntryKind>(initialKind);
  const isPayment = PAYMENT_KINDS.has(kind);
  const suggestFor = (v: DebtView | undefined, k: DebtEntryKind) => (k === 'minimum' && v ? (v.nextInstallment?.remainingCents ?? v.requiredCents) : null);
  const suggested = amountCents ?? suggestFor(view, kind);
  const [amount, setAmount] = useState(suggested ? centsToDecimalString(suggested) : '');
  // The amount follows the debt and entry type until you type your own.
  const [amountTyped, setAmountTyped] = useState(false);
  const refill = (nextDebt: string, nextKind: DebtEntryKind) => {
    if (amountTyped) return;
    const s = suggestFor(views.find((x) => x.debt.id === nextDebt), nextKind);
    setAmount(s ? centsToDecimalString(s) : '');
  };
  const [when, setWhen] = useState(today);
  const [direction, setDirection] = useState<'up' | 'down'>('down');
  const [accountId, setAccountId] = useState(view?.debt.paymentAccountId ?? '');
  const [link, setLink] = useState<string>('auto');
  const [principal, setPrincipal] = useState('');
  const [interest, setInterest] = useState('');
  const [fee, setFee] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cents = money0(amount);
  const linkedIds = new Set([...data.debtPayments.filter((p) => !p.archived && p.transactionId).map((p) => p.transactionId), ...data.billPayments.filter((p) => !p.archived && p.transactionId).map((p) => p.transactionId)]);
  // Entries already in your accounts that look like this payment: same amount, within a week, not linked to anything.
  const candidates = isPayment && cents ? data.transactions.filter((t) => !t.archived && !t.linkedTable && !linkedIds.has(t.id) && t.amountCents === cents
    && (t.kind === 'expense' || (t.kind === 'transfer' && t.transferAccountId === view?.debt.accountId)) && Math.abs(daysBetween(t.date, when)) <= 7) : [];
  const linkId = link === 'auto' ? (candidates.length === 1 ? candidates[0].id : '') : link === 'new' ? '' : link;
  const accounts = data.accounts.filter((a) => !a.archived && !isLiability(a));
  const openInstallments = view?.installments.filter((i) => !i.paid) ?? [];
  const [installmentId, setInstallmentId] = useState('');

  const save = async (allowDuplicate = false) => {
    setError(null);
    setBusy(true);
    try {
      if (!view) throw new Error('Choose the debt.');
      if (!cents || cents <= 0) throw new Error('Enter the amount, like 125.00.');
      const parts = [money0(principal), money0(interest), money0(fee)];
      const res = await recordDebtEntry({
        debtId, kind, date: when, amountCents: cents, direction, accountId: isPayment && !linkId ? accountId || null : null, linkTransactionId: linkId || null,
        installmentId: installmentId || null, principalCents: parts[0], interestCents: parts[1], feeCents: parts[2], note, allowDuplicate,
      });
      undoToast(`${ENTRY_LABELS[kind]} recorded for ${view.debt.name}.${linkId ? ' Linked to the entry already in your accounts.' : ''}`, res);
      if (res.milestones.length) notify(`Milestone reached: ${res.milestones.map((m) => m.label).join(', ')}.`, { tone: 'success' });
      onDone();
    } catch (e) {
      if (e instanceof DuplicateError && e.canOverride) setDuplicate(e.message);
      else setError(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  if (!choices.length) return <p className="muted">Add a debt first.</p>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
      {duplicate && (
        <Notice tone="warning" title="This may already be recorded" actions={<><Button size="sm" onClick={() => { setDuplicate(null); void save(true); }}>Record it anyway</Button><Button size="sm" variant="ghost" onClick={() => setDuplicate(null)}>Keep editing</Button></>}>
          {duplicate}
        </Notice>
      )}
      <div className="form-grid">
        <Select label="Debt" required value={debtId} onChange={(v) => { setDebtId(v); setInstallmentId(''); refill(v, kind); const pa = views.find((x) => x.debt.id === v)?.debt.paymentAccountId; if (pa) setAccountId(pa); }} options={choices.map((v) => ({ value: v.debt.id, label: v.debt.name }))} />
        <Select label="What happened" required value={kind} onChange={(v) => { setKind(v as DebtEntryKind); refill(debtId, v as DebtEntryKind); }} options={[...PAYMENT_ENTRY_OPTIONS, ...OTHER_ENTRY_OPTIONS]} />
        <MoneyInput label="Amount" required value={amount} onChange={(v) => { setAmount(v); setAmountTyped(true); }} help={view && kind === 'minimum' ? `Required this month: ${money(view.requiredCents)}.` : undefined} />
        <DateInput label="Date" required value={when} onChange={setWhen} />
        {kind === 'adjustment' && (
          <SegmentedControl label="The balance should go" value={direction} onChange={setDirection} options={[{ value: 'down', label: 'Down' }, { value: 'up', label: 'Up' }]} />
        )}
        {isPayment && openInstallments.length > 0 && (
          <Select label="Installment" value={installmentId} onChange={setInstallmentId} placeholder={kind === 'minimum' ? 'The next one due' : 'None (extra payment)'}
            options={openInstallments.map((i) => ({ value: i.id, label: `Payment ${i.seq}, due ${fmtDate(i.dueDate)} (${money(i.remainingCents)} left)` }))} />
        )}
        {isPayment && !linkId && (
          <Select label="Paid from" value={accountId} onChange={setAccountId} placeholder="An account not tracked here" options={accounts.map((a) => ({ value: a.id, label: a.name }))}
            help={view?.linkedAccount ? `Recorded as a transfer to ${view.linkedAccount.name}, not as spending.` : 'Choose the account so its balance stays right.'} />
        )}
      </div>
      {candidates.length > 0 && (
        <Select label="Already in your accounts?" value={link === 'auto' ? linkId || 'new' : link} onChange={setLink}
          options={[...candidates.map((t) => ({ value: t.id, label: `Link “${t.description}”, ${fmtDate(t.date)}` })), { value: 'new', label: 'No, add a new entry' }]}
          help="Linking uses the entry that is already there, so the payment is not counted twice." />
      )}
      {isPayment && kind !== 'principal' && kind !== 'interest_payment' && (
        <CollapsibleSection title="Principal and interest" optional headingLevel={3} defaultOpen={false} storageId="debt-entry-split">
          <p className="small muted">Leave these blank if you do not know yet. You can split the payment later, when your statement arrives.</p>
          <div className="form-grid">
            <MoneyInput label="Principal" value={principal} onChange={setPrincipal} />
            <MoneyInput label="Interest" value={interest} onChange={setInterest} />
            <MoneyInput label="Fees" value={fee} onChange={setFee} />
          </div>
        </CollapsibleSection>
      )}
      <TextArea label="Note" value={note} onChange={setNote} rows={2} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" icon="check" busy={busy}>Record it</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- statement check, split, rate

export function ReconcileDebtDialog({ view, onClose }: { view: DebtView | null; onClose: () => void }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const [balance, setBalance] = useState('');
  const [when, setWhen] = useState(todayISO());
  const [limit, setLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const cents = parseMoney(balance);
      if (cents === null) throw new Error('Enter the balance on your statement, like 1250.00.');
      const r = await reconcileDebt({ debtId: view!.debt.id, statementBalanceCents: cents, date: when, creditLimitCents: money0(limit) });
      notify(r.adjustmentCents ? `Updated. The ${money(Math.abs(r.adjustmentCents))} difference is saved as a balance adjustment.` : 'Matches your statement.');
      setBalance(''); setLimit('');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <Modal open={Boolean(view)} onClose={onClose} title={view ? `Check ${view.debt.name} with your statement` : 'Check with your statement'}
      description="Enter what your statement or app shows. Any difference is saved as an adjustment, so your history explains it.">
      {view && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
          <p className="small">Steady shows {money(view.balanceCents)} owed now.</p>
          <div className="form-grid">
            <MoneyInput label="Balance on the statement" required value={balance} onChange={setBalance} />
            <DateInput label="Statement date" required value={when} onChange={setWhen} />
            {isRevolving(view.debt.debtType) && <MoneyInput label="Credit limit" value={limit} onChange={setLimit} help={view.creditLimitCents ? `Now ${money(view.creditLimitCents)}. Leave blank to keep it.` : undefined} />}
          </div>
          <div className="form-actions">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" icon="check">Save</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function ClassifyDialog({ entry, onClose }: { entry: FinanceData['debtPayments'][number] | null; onClose: () => void }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const [principal, setPrincipal] = useState('');
  const [interest, setInterest] = useState('');
  const [fee, setFee] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const i = money0(interest) ?? 0;
      const f = money0(fee) ?? 0;
      const p = principal.trim() ? money0(principal) ?? 0 : entry!.amountCents - i - f;
      await classifyDebtEntry(entry!.id, { principalCents: p, interestCents: i, feeCents: f });
      notify('Payment split saved.');
      setPrincipal(''); setInterest(''); setFee('');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <Modal open={Boolean(entry)} onClose={onClose} title="Split a payment" description="From your statement: how much went to principal, interest and fees. Principal is worked out if you leave it blank.">
      {entry && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
          <p className="small">Payment of {money(entry.amountCents)}.</p>
          <div className="form-grid">
            <MoneyInput label="Interest" value={interest} onChange={setInterest} />
            <MoneyInput label="Fees" value={fee} onChange={setFee} />
            <MoneyInput label="Principal" value={principal} onChange={setPrincipal} help={`Blank means ${money(Math.max(0, entry.amountCents - (money0(interest) ?? 0) - (money0(fee) ?? 0)))}.`} />
          </div>
          <div className="form-actions">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" icon="check">Save the split</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function RateDialog({ view, onClose }: { view: DebtView | null; onClose: () => void }) {
  const { notify } = useToast();
  const [rate, setRate] = useState('');
  const [from, setFrom] = useState(todayISO());
  const [promo, setPromo] = useState(false);
  const [ends, setEnds] = useState(addDays(todayISO(), 365));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const bps = parsePercentToBps(rate);
      if (bps === null) throw new Error('Enter the rate, like 19.99.');
      await changeDebtRate({ debtId: view!.debt.id, date: from, aprBps: bps, promoEndDate: promo ? ends : null });
      notify('Rate saved. Projections now use it.');
      setRate('');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <Modal open={Boolean(view)} onClose={onClose} title={view ? `Change the rate for ${view.debt.name}` : 'Change the rate'} description="Earlier rates stay in the rate history.">
      {view && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
          <div className="form-grid">
            <TextInput label="New rate (APR %)" required value={rate} onChange={setRate} inputMode="decimal" />
            <DateInput label="From" required value={from} onChange={setFrom} />
          </div>
          <Toggle label="This is a promotional rate" checked={promo} onChange={setPromo} help="It applies until its end date, then the standard rate returns." />
          {promo && <DateInput label="Promotional rate ends" required value={ends} onChange={setEnds} />}
          <div className="form-actions">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" icon="check">Save the rate</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- buy now, pay later

export function BnplDialog({ open, data, onClose }: { open: boolean; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add a payment plan" description="A buy now, pay later purchase or any plan paid in installments. Its payments appear in your calendar and paycheck plan.">
      {open && <BnplForm data={data} onDone={onClose} />}
    </Modal>
  );
}

function BnplForm({ data, onDone }: { data: FinanceData; onDone: () => void }) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<DebtType>('afterpay');
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [interest, setInterest] = useState('');
  const [count, setCount] = useState('4');
  const [every, setEvery] = useState<InstallmentEvery>('biweekly');
  const [first, setFirst] = useState(todayISO());
  const [paid, setPaid] = useState('0');
  const [accountId, setAccountId] = useState('');
  const [incomeId, setIncomeId] = useState('');
  const [autopay, setAutopay] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const cents = parseMoney(amount);
      if (!cents) throw new Error('Enter the purchase amount, like 240.00.');
      const n = Number.parseInt(count, 10);
      if (!Number.isFinite(n) || n < 1) throw new Error('Enter how many payments there are.');
      const res = await createBnplPurchase({
        name, provider, merchant, purchaseCents: cents, interestCents: money0(interest) ?? 0, count: n, firstDate: first, every,
        paidCount: Number.parseInt(paid, 10) || 0, paymentAccountId: accountId || null, incomeSourceId: incomeId || null, autopay,
      });
      notify(`Added ${res.debt.name}. Its payments are now on your calendar.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {error && <Notice tone="danger" title="Not saved">{error}</Notice>}
      <div className="form-grid">
        <TextInput label="What you bought" required value={name} onChange={setName} placeholder="e.g. Desk" />
        <Select label="Provider" required value={provider} onChange={(v) => setProvider(v as DebtType)} options={[...BNPL_TYPES].map((t) => ({ value: t, label: DEBT_TYPE_LABELS[t as DebtType] }))} />
        <TextInput label="Bought from" value={merchant} onChange={setMerchant} />
        <MoneyInput label="Purchase amount" required value={amount} onChange={setAmount} />
        <MoneyInput label="Interest or fees for the plan" value={interest} onChange={setInterest} help="Leave blank if the plan is interest-free." />
        <TextInput label="Number of payments" required value={count} onChange={setCount} inputMode="numeric" />
        <Select label="Paid every" required value={every} onChange={(v) => setEvery(v as InstallmentEvery)} options={[{ value: 'weekly', label: 'Week' }, { value: 'biweekly', label: 'Two weeks' }, { value: 'monthly', label: 'Month' }]} />
        <DateInput label="First payment date" required value={first} onChange={setFirst} />
        <TextInput label="Payments already made" value={paid} onChange={setPaid} inputMode="numeric" help="For example 1 if the first was paid at checkout." />
        <Select label="Payments come from" value={accountId} onChange={setAccountId} placeholder="Not set" options={data.accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }))} />
        <Select label="Paid from paycheck" value={incomeId} onChange={setIncomeId} placeholder="Not set" options={data.incomeSources.filter((s) => !s.archived).map((s) => ({ value: s.id, label: s.name }))} />
      </div>
      <Toggle label="Paid automatically" checked={autopay} onChange={setAutopay} help="Only a note for you. Steady never makes payments." />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" icon="check">Add the plan</Button>
      </div>
    </form>
  );
}

export function isPlanDebt(view: DebtView): boolean {
  return isBnpl(view.debt.debtType) || view.installments.length > 0;
}
