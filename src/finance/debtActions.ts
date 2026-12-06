import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord } from '../db/repository';
import type {
  Account, Debt, DebtBalance, DebtEntryKind, DebtInstallment, DebtMilestone, DebtPayment, DebtRateChange, DebtSimulation, DebtStrategy, DebtType, Transaction,
} from '../db/types';
import { validateRecord } from '../db/validation';
import { addMonths, today as todayISO, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { actionTables, change, DuplicateError, ensureAmount, type UndoInfo } from './actions';
import { reconcileAccount } from './accounts';
import { EMPTY_FINANCE_DATA, type FinanceData } from './data';
import { buildInstallments, debtViews, installmentStates, isPaymentEntry, milestoneStates, SUGGESTED_MILESTONES, type InstallmentEvery } from './debtMath';
import { ENTRY_LABELS, isBnpl, PAYMENT_KINDS, RAISING_KINDS } from './debtTypes';
import { currentBalance, hasKnownBalance, isLiability, touchesAccount } from './ledger';

/**
 * Debt actions. Each runs in one database transaction, refuses duplicates, writes the activity
 * history and returns what is needed to undo it. Nothing here moves real money: every entry
 * records something that already happened (or is planned in a what-if, which is never saved here).
 *
 * Balances: a debt's balance is what is owed as a statement shows it, so a payment lowers it by
 * the full amount and interest or fees charged raise it. A debt that is a tracked card or loan
 * account takes its balance from that account's ledger, so every entry becomes one transaction
 * there (a payment is a transfer, never a second expense).
 */

type Created = UndoInfo['created'];
type Previous = UndoInfo['previous'];

async function add<T extends { id: string }>(table: string, input: object, created: Created, isDemo: 0 | 1 = 0): Promise<T> {
  const record = buildRecord<T>(input, isDemo);
  await db.table(table).add(record);
  created.push({ table, id: record.id });
  return record;
}

/** The tracked card or loan account a debt is, when its balance comes from the ledger. */
async function ledgerAccount(debt: Debt): Promise<Account | null> {
  if (!debt.accountId) return null;
  const account = await db.accounts.get(debt.accountId);
  return account && !account.archived && isLiability(account) && hasKnownBalance(account) ? account : null;
}

async function ledgerBalance(account: Account): Promise<Cents> {
  const txs = (await db.transactions.toArray()).filter((t) => !t.archived && touchesAccount(t, account.id));
  return Math.max(0, currentBalance(account, txs));
}

async function entriesOf(debtId: string): Promise<DebtPayment[]> {
  return (await db.debtPayments.where('debtId').equals(debtId).toArray()).filter((p) => !p.archived);
}

async function installmentsOf(debtId: string): Promise<DebtInstallment[]> {
  return (await db.debtInstallments.where('debtId').equals(debtId).toArray()).filter((i) => !i.archived);
}

async function snapshot(debt: Debt, date: ISODate, balanceCents: Cents, source: DebtBalance['source'], created: Created, creditLimitCents?: Cents | null) {
  await add<DebtBalance>('debtBalances', { debtId: debt.id, date, balanceCents, creditLimitCents: creditLimitCents ?? debt.creditLimitCents ?? null, source }, created, debt.isDemo);
}

/** Everything the debt calculations read, loaded inside a transaction that covers these tables. */
async function loadDebtData(): Promise<FinanceData> {
  const [accounts, transactions, debts, debtPayments, debtInstallments, debtBalances, debtMilestones] = await Promise.all([
    db.accounts.toArray(), db.transactions.toArray(), db.debts.toArray(), db.debtPayments.toArray(), db.debtInstallments.toArray(), db.debtBalances.toArray(), db.debtMilestones.toArray(),
  ]);
  return { ...EMPTY_FINANCE_DATA, accounts, transactions, debts, debtPayments, debtInstallments, debtBalances, debtMilestones };
}

/** What a payment for a due date must reach for the due date to count as paid. */
function requiredFor(debt: Debt, balanceBefore: Cents): Cents {
  return Math.max(1, Math.min(debt.minimumPaymentCents || 1, balanceBefore || 1));
}

// ---------------------------------------------------------------- entries

export interface DebtEntryInput {
  debtId: string;
  kind: DebtEntryKind;
  date: ISODate;
  /** Always positive. */
  amountCents: Cents;
  /** Adjustments only: up raises what is owed, down lowers it. */
  direction?: 'up' | 'down';
  /** The account a payment came from. Leave empty if it is not tracked in Steady. */
  accountId?: string | null;
  /** Link an entry already in your accounts (for example an imported bank line) instead of creating one. */
  linkTransactionId?: string | null;
  /** Whether a payment counts toward the next due date. Defaults to yes for a minimum payment. */
  coversDueDate?: boolean;
  installmentId?: string | null;
  /** Breakdown of a payment when known; leave empty to classify later. */
  principalCents?: Cents | null;
  interestCents?: Cents | null;
  feeCents?: Cents | null;
  note?: string;
  allowDuplicate?: boolean;
}

function checkBreakdown(input: DebtEntryInput) {
  const parts = [input.principalCents, input.interestCents, input.feeCents];
  for (const p of parts) {
    if (p != null && (!Number.isInteger(p) || p < 0 || p > input.amountCents)) {
      throw new Error(p === input.interestCents ? 'Interest must be between zero and the payment amount.' : 'Each part must be between zero and the payment amount.');
    }
  }
  const given = parts.filter((p): p is number => p != null);
  if (sumCents(given) > input.amountCents) throw new Error('The parts add up to more than the payment.');
  if (given.length === 3 && sumCents(given) !== input.amountCents) throw new Error('The parts must add up to the payment amount.');
}

/** The work of recording one entry, inside an open transaction. */
async function recordEntryIn(input: DebtEntryInput, created: Created, previous: Previous, extra: { reconcileTx?: string | null } = {}): Promise<DebtPayment> {
  ensureAmount(input.amountCents);
  const kind = input.kind;
  if (!ENTRY_LABELS[kind]) throw new Error('Choose what kind of entry this is.');
  const isPayment = PAYMENT_KINDS.has(kind);
  if (isPayment) checkBreakdown(input);
  const debt = await db.debts.get(input.debtId);
  if (!debt || debt.archived) throw new Error('That debt could not be found.');
  const account = await ledgerAccount(debt);
  const balanceBefore = account ? await ledgerBalance(account) : debt.balanceCents;
  const nominal = kind === 'adjustment' ? (input.direction === 'down' ? -input.amountCents : input.amountCents) : RAISING_KINDS.has(kind) ? input.amountCents : -input.amountCents;
  const history = await entriesOf(debt.id);
  const installments = await installmentsOf(debt.id);

  // Which due date (or installment) a payment covers.
  let dueDate: ISODate | null = null;
  let installmentId: string | null = null;
  const covers = input.coversDueDate ?? kind === 'minimum';
  if (isPayment && installments.length) {
    const states = installmentStates(installments, history);
    const chosen = input.installmentId ? states.find((i) => i.id === input.installmentId) : covers ? states.find((i) => !i.paid) : undefined;
    if (input.installmentId && !chosen) throw new Error('That installment could not be found.');
    if (chosen?.paid) throw new DuplicateError(`Installment ${chosen.seq} of ${debt.name} (due ${chosen.dueDate}) is already paid.`);
    if (chosen) { installmentId = chosen.id; dueDate = chosen.dueDate; }
  } else if (isPayment && covers && debt.nextDueDate) {
    dueDate = debt.nextDueDate;
    const forDue = history.filter((p) => p.dueDate === dueDate && isPaymentEntry(p));
    if (forDue.length && sumCents(forDue.map((p) => p.amountCents)) >= requiredFor(debt, balanceBefore + sumCents(forDue.map((p) => p.amountCents)))) {
      throw new DuplicateError(`A payment for ${debt.name} due ${dueDate} is already recorded (${forDue[0].date}). Record this as an extra payment instead?`, false);
    }
  }
  if (!input.allowDuplicate && !input.linkTransactionId && history.some((p) => p.date === input.date && p.amountCents === input.amountCents && (isPayment ? isPaymentEntry(p) : p.kind === kind))) {
    throw new DuplicateError(`A ${debt.name} ${isPayment ? 'payment' : ENTRY_LABELS[kind].toLowerCase()} of this amount on this date is already recorded.`, true);
  }

  // The transaction behind the entry: an existing one linked, or one created (never both).
  let transactionId: string | null = extra.reconcileTx ?? null;
  let createdTransaction = Boolean(extra.reconcileTx);
  let convertedFromExpense = false;
  let accountId = input.accountId ?? null;
  const costParts = (input.interestCents ?? 0) + (input.feeCents ?? 0);
  if (input.linkTransactionId) {
    const tx = await db.transactions.get(input.linkTransactionId);
    if (!tx || tx.archived) throw new Error('That entry could not be found.');
    const already = (await db.debtPayments.where('transactionId').equals(tx.id).toArray()).filter((p) => !p.archived);
    if (already.length) throw new DuplicateError('That entry is already linked to a debt payment.');
    const asBill = (await db.billPayments.where('transactionId').equals(tx.id).toArray()).filter((p) => !p.archived);
    if (asBill.length) throw new DuplicateError('That entry is already counted as a bill payment.');
    if (tx.linkedTable && tx.linkedTable !== 'debts') throw new DuplicateError('That entry is already linked to something else.');
    if (tx.amountCents !== input.amountCents) throw new Error('The entry amount and the payment amount must match.');
    const changes: Partial<Transaction> = { linkedTable: 'debts', linkedId: debt.id, linkedDate: dueDate };
    if (isPayment && costParts) changes.interestCents = costParts;
    if (account && !touchesAccount(tx, account.id)) {
      if (!isPayment || tx.kind !== 'expense') throw new Error(`That entry does not involve ${account.name}.`);
      // A bank line for the card payment: it moved money to the card, so it is a transfer, not spending.
      Object.assign(changes, { kind: 'transfer', transferAccountId: account.id, categoryId: null });
      convertedFromExpense = true;
    }
    await change<Transaction>('transactions', tx, changes, previous);
    transactionId = tx.id;
    accountId = tx.accountId ?? null;
  } else if (!transactionId && account) {
    if (isPayment && accountId === account.id) throw new Error('Choose the account the payment came from.');
    const base = { status: 'cleared' as const, date: input.date, linkedTable: 'debts' as const, linkedId: debt.id, linkedDate: dueDate, categoryId: null, notes: input.note ?? '' };
    let tx: Omit<Transaction, keyof import('../db/types').BaseRecord>;
    if (isPayment) {
      tx = { ...base, description: `${debt.name} payment`, amountCents: input.amountCents, kind: 'transfer', accountId, transferAccountId: account.id, ...(costParts ? { interestCents: costParts } : {}) };
    } else if (kind === 'adjustment') {
      tx = { ...base, description: `${debt.name} balance adjustment`, amountCents: nominal, kind: 'adjustment', accountId: account.id, transferAccountId: null };
    } else {
      const txKind: Transaction['kind'] = kind === 'charge' ? 'expense' : kind === 'refund' ? 'refund' : 'interest';
      tx = { ...base, description: `${debt.name}: ${ENTRY_LABELS[kind].toLowerCase()}`, amountCents: input.amountCents, kind: txKind, accountId: account.id, transferAccountId: null };
    }
    transactionId = (await add<Transaction>('transactions', tx, created, debt.isDemo)).id;
    createdTransaction = true;
    accountId = isPayment ? accountId : account.id;
  } else if (!transactionId && isPayment && accountId) {
    // Money out of an account you track, to a debt that is not an account here.
    const tx = await add<Transaction>('transactions', {
      status: 'cleared', date: input.date, description: `${debt.name} payment`, amountCents: input.amountCents, kind: 'expense', accountId, transferAccountId: null,
      categoryId: null, linkedTable: 'debts', linkedId: debt.id, linkedDate: dueDate, notes: input.note ?? '', ...(costParts ? { interestCents: costParts } : {}),
    }, created, debt.isDemo);
    transactionId = tx.id;
    createdTransaction = true;
  }

  // The new balance: from the ledger for an account, otherwise the stored balance moves.
  const balanceAfter = account ? await ledgerBalance(account) : Math.max(0, debt.balanceCents + nominal);
  const effect = account ? nominal : balanceAfter - debt.balanceCents;
  const entry = await add<DebtPayment>('debtPayments', {
    debtId: debt.id, date: input.date, dueDate, amountCents: input.amountCents, accountId, transactionId, kind, effectCents: effect,
    principalCents: isPayment ? (kind === 'principal' ? input.amountCents : input.principalCents ?? null) : null,
    interestCents: isPayment ? (kind === 'interest_payment' ? input.amountCents : input.interestCents ?? null) : null,
    feeCents: isPayment ? (kind === 'principal' || kind === 'interest_payment' ? 0 : input.feeCents ?? null) : null,
    installmentId, reconciledAt: null, createdTransaction, convertedFromExpense, notes: input.note ?? '',
  }, created, debt.isDemo);

  // The next due date moves on once the due date is fully paid.
  let nextDueDate = debt.nextDueDate ?? null;
  if (installments.length) {
    nextDueDate = installmentStates(installments, [...history, entry]).find((i) => !i.paid)?.dueDate ?? null;
  } else if (dueDate && dueDate === debt.nextDueDate) {
    const paidForDue = sumCents([...history, entry].filter((p) => p.dueDate === dueDate && isPaymentEntry(p)).map((p) => p.amountCents));
    if (paidForDue >= requiredFor(debt, balanceBefore + paidForDue - input.amountCents)) nextDueDate = addMonths(dueDate, 1);
  }
  const status = balanceAfter === 0 && (debt.status ?? 'active') === 'active' ? 'paid_off' : balanceAfter > 0 && debt.status === 'paid_off' ? 'active' : debt.status ?? 'active';
  await change<Debt>('debts', debt, {
    balanceCents: balanceAfter,
    originalBalanceCents: debt.originalBalanceCents ?? balanceBefore,
    nextDueDate, status,
  }, previous);
  await snapshot(debt, input.date, balanceAfter, 'entry', created);
  return entry;
}

export async function recordDebtEntry(input: DebtEntryInput): Promise<UndoInfo & { entry: DebtPayment; milestones: DebtMilestone[] }> {
  return db.transaction('rw', actionTables(), async () => {
    const created: Created = [];
    const previous: Previous = [];
    const entry = await recordEntryIn(input, created, previous);
    const debt = (await db.debts.get(entry.debtId))!;
    const milestones = await checkMilestonesIn(created, previous);
    const what = PAYMENT_KINDS.has(input.kind) ? `Paid ${debt.name}${entry.dueDate ? ` (due ${entry.dueDate})` : ' (extra payment)'}` : `${ENTRY_LABELS[input.kind]} on ${debt.name}`;
    await logActivity({ action: 'create', table: 'debtPayments', recordId: debt.id, label: what, isDemo: debt.isDemo });
    return { label: `Undid the ${debt.name} entry`, created, previous, entry, milestones };
  });
}

/** The quick "Record a debt payment" action: a minimum payment for the next due date, or an extra payment. */
export async function recordDebtPayment(input: { debtId: string; date: ISODate; amountCents: Cents; accountId?: string | null; coversDueDate?: boolean; allowDuplicate?: boolean; interestCents?: Cents | null; linkTransactionId?: string | null }): Promise<UndoInfo> {
  const covers = input.coversDueDate !== false;
  const { label, created, previous } = await recordDebtEntry({ ...input, kind: covers ? 'minimum' : 'extra', coversDueDate: covers });
  return { label, created, previous };
}

/**
 * Reverse an entry (a payment that bounced, or one recorded by mistake). A transaction it created
 * is removed; one it only linked is kept and unlinked. The entry stays in the history as reversed.
 */
export async function reverseDebtEntry(entryId: string): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const created: Created = [];
    const previous: Previous = [];
    const entry = await db.debtPayments.get(entryId);
    if (!entry || entry.archived) throw new Error('That entry could not be found.');
    const viaBill = (await db.billPayments.toArray()).find((b) => !b.archived && b.debtPaymentId === entry.id);
    if (viaBill) {
      const bill = await db.bills.get(viaBill.billId);
      throw new Error(`This payment was recorded with the bill “${bill?.name ?? 'bill'}”. Reverse it from Bills so both stay in step.`);
    }
    const debt = await db.debts.get(entry.debtId);
    if (!debt) throw new Error('That debt could not be found.');
    if (entry.transactionId) {
      const tx = await db.transactions.get(entry.transactionId);
      if (tx && entry.createdTransaction) {
        previous.push({ table: 'transactions', record: { ...tx } });
        await db.transactions.delete(tx.id);
      } else if (tx) {
        await change<Transaction>('transactions', tx, {
          linkedTable: null, linkedId: null, linkedDate: null, interestCents: null,
          ...(entry.convertedFromExpense ? { kind: 'expense' as const, transferAccountId: null } : {}),
        }, previous);
      }
    }
    const now = new Date().toISOString();
    await change<DebtPayment>('debtPayments', entry, { archived: 1, archivedAt: now }, previous);
    const account = await ledgerAccount(debt);
    const balance = account ? await ledgerBalance(account) : Math.max(0, debt.balanceCents - (entry.effectCents ?? -entry.amountCents));
    const history = await entriesOf(debt.id);
    const installments = await installmentsOf(debt.id);
    let nextDueDate = debt.nextDueDate ?? null;
    if (installments.length) nextDueDate = installmentStates(installments, history).find((i) => !i.paid)?.dueDate ?? null;
    else if (entry.dueDate && debt.nextDueDate === addMonths(entry.dueDate, 1)) {
      const stillPaid = sumCents(history.filter((p) => p.dueDate === entry.dueDate && isPaymentEntry(p)).map((p) => p.amountCents));
      if (stillPaid < requiredFor(debt, balance)) nextDueDate = entry.dueDate;
    }
    await change<Debt>('debts', debt, {
      balanceCents: balance,
      nextDueDate,
      status: balance > 0 && debt.status === 'paid_off' ? 'active' : debt.status ?? 'active',
    }, previous);
    await snapshot(debt, todayISO(), balance, 'entry', created);
    await logActivity({ action: 'delete', table: 'debtPayments', recordId: debt.id, label: `Reversed a ${debt.name} ${ENTRY_LABELS[entry.kind ?? 'extra'].toLowerCase()} of ${(entry.amountCents / 100).toFixed(2)} (${entry.date})`, isDemo: debt.isDemo });
    return { label: `Restored the ${debt.name} entry`, created, previous };
  });
}

/** Split a payment into principal, interest and fees once the statement shows them. */
export async function classifyDebtEntry(entryId: string, parts: { principalCents: Cents; interestCents: Cents; feeCents: Cents }): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const previous: Previous = [];
    const entry = await db.debtPayments.get(entryId);
    if (!entry || entry.archived) throw new Error('That entry could not be found.');
    if (!isPaymentEntry(entry)) throw new Error('Only payments are split into principal and interest.');
    checkBreakdown({ ...parts, amountCents: entry.amountCents } as DebtEntryInput);
    if (parts.principalCents + parts.interestCents + parts.feeCents !== entry.amountCents) throw new Error('The parts must add up to the payment amount.');
    await change<DebtPayment>('debtPayments', entry, { ...parts }, previous);
    if (entry.transactionId) {
      const tx = await db.transactions.get(entry.transactionId);
      if (tx && !tx.archived) await change<Transaction>('transactions', tx, { interestCents: parts.interestCents + parts.feeCents }, previous);
    }
    const debt = await db.debts.get(entry.debtId);
    await logActivity({ action: 'update', table: 'debtPayments', recordId: entry.debtId, label: `Split a ${debt?.name ?? 'debt'} payment into principal and interest`, isDemo: entry.isDemo });
    return { label: 'Undid the split', created: [], previous };
  });
}

/**
 * Check a debt against its statement. Any difference is saved as a balance adjustment (so the
 * history explains it), the entries so far are marked reconciled, and the balance date is set.
 */
export async function reconcileDebt(input: { debtId: string; statementBalanceCents: Cents; date?: ISODate; creditLimitCents?: Cents | null; note?: string }): Promise<UndoInfo & { adjustmentCents: Cents }> {
  if (!Number.isInteger(input.statementBalanceCents) || input.statementBalanceCents < 0) throw new Error('Enter the balance on your statement, like 1250.00.');
  const date = input.date ?? todayISO();
  return db.transaction('rw', actionTables(), async () => {
    let created: Created = [];
    let previous: Previous = [];
    const debt = await db.debts.get(input.debtId);
    if (!debt || debt.archived) throw new Error('That debt could not be found.');
    const account = await ledgerAccount(debt);
    let adjustment = 0;
    if (account) {
      const result = await reconcileAccount({ accountId: account.id, statementBalanceCents: input.statementBalanceCents, date, note: input.note });
      created = [...result.undo.created];
      previous = [...result.undo.previous];
      adjustment = result.adjustmentCents;
      if (adjustment !== 0) {
        const txId = created.find((c) => c.table === 'transactions')?.id ?? null;
        await recordEntryIn({ debtId: debt.id, kind: 'adjustment', date, amountCents: Math.abs(adjustment), direction: adjustment > 0 ? 'up' : 'down', note: 'Checked with statement', allowDuplicate: true }, created, previous, { reconcileTx: txId });
      }
      if (input.creditLimitCents != null && input.creditLimitCents !== account.creditLimitCents) {
        const fresh = (await db.accounts.get(account.id))!;
        await change<Account>('accounts', fresh, { creditLimitCents: input.creditLimitCents }, previous);
      }
    } else {
      adjustment = input.statementBalanceCents - debt.balanceCents;
      if (adjustment !== 0) {
        await recordEntryIn({ debtId: debt.id, kind: 'adjustment', date, amountCents: Math.abs(adjustment), direction: adjustment > 0 ? 'up' : 'down', note: 'Checked with statement', allowDuplicate: true }, created, previous);
      }
    }
    const now = new Date().toISOString();
    for (const e of await entriesOf(debt.id)) {
      if (!e.reconciledAt && e.date <= date) await change<DebtPayment>('debtPayments', e, { reconciledAt: now }, previous);
    }
    const fresh = (await db.debts.get(debt.id))!;
    const limit = input.creditLimitCents ?? fresh.creditLimitCents ?? null;
    await change<Debt>('debts', fresh, {
      balanceAsOf: !fresh.balanceAsOf || date >= fresh.balanceAsOf ? date : fresh.balanceAsOf,
      ...(input.creditLimitCents != null ? { creditLimitCents: input.creditLimitCents } : {}),
      status: input.statementBalanceCents === 0 && (fresh.status ?? 'active') === 'active' ? 'paid_off' : input.statementBalanceCents > 0 && fresh.status === 'paid_off' ? 'active' : fresh.status ?? 'active',
    }, previous);
    await snapshot(fresh, date, input.statementBalanceCents, 'reconcile', created, limit);
    await checkMilestonesIn(created, previous);
    await logActivity({ action: 'update', table: 'debts', recordId: debt.id, label: adjustment ? `Checked ${debt.name} with the statement (adjusted by ${(adjustment / 100).toFixed(2)})` : `Checked ${debt.name} with the statement`, isDemo: debt.isDemo });
    return { label: `Undid the statement check for ${debt.name}`, created, previous, adjustmentCents: adjustment };
  });
}

/** Record a rate change (a new standard rate, or a promotional rate and when it ends). The history is kept. */
export async function changeDebtRate(input: { debtId: string; date: ISODate; aprBps: number; promoEndDate?: ISODate | null }): Promise<UndoInfo> {
  if (!Number.isInteger(input.aprBps) || input.aprBps < 0 || input.aprBps > 10_000) throw new Error('Enter a rate between 0% and 100%.');
  return db.transaction('rw', actionTables(), async () => {
    const created: Created = [];
    const previous: Previous = [];
    const debt = await db.debts.get(input.debtId);
    if (!debt) throw new Error('That debt could not be found.');
    const promo = Boolean(input.promoEndDate);
    if (promo && input.promoEndDate! <= input.date) throw new Error('A promotional rate needs an end date after it starts.');
    await add<DebtRateChange>('debtRateChanges', { debtId: debt.id, date: input.date, aprBps: input.aprBps, kind: promo ? 'promo_start' : 'change' }, created, debt.isDemo);
    await change<Debt>('debts', debt, promo ? { promoAprBps: input.aprBps, promoEndDate: input.promoEndDate! } : { aprBps: input.aprBps }, previous);
    await logActivity({ action: 'update', table: 'debts', recordId: debt.id, label: `${promo ? 'Promotional rate' : 'Rate'} for ${debt.name} set to ${(input.aprBps / 100).toFixed(2)}%`, isDemo: debt.isDemo });
    return { label: `Undid the rate change for ${debt.name}`, created, previous };
  });
}

// ---------------------------------------------------------------- debts and payment plans

export interface InstallmentPlan { count: number; firstDate: ISODate; every: InstallmentEvery; interestCents?: Cents }

/**
 * Add or edit a debt from the form. A new debt gets its opening balance and rate on record;
 * an edit keeps the history of balance, limit and rate changes.
 */
export async function saveDebt(values: Record<string, unknown>, existingId?: string | null, plan?: InstallmentPlan | null): Promise<Debt> {
  const result = validateRecord(ENTITIES.debts, values);
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  const v = result.values as unknown as Partial<Debt> & { name: string; debtType: DebtType };
  return db.transaction('rw', actionTables(), async () => {
    const created: Created = [];
    const previous: Previous = [];
    const today = todayISO();
    if (existingId) {
      const debt = await db.debts.get(existingId);
      if (!debt) throw new Error('That debt could not be found.');
      const updated = await change<Debt>('debts', debt, { ...v, notes: (v.notes as string) ?? debt.notes ?? '' }, previous);
      const account = await ledgerAccount(updated);
      if (!account && (updated.balanceCents !== debt.balanceCents || (updated.creditLimitCents ?? null) !== (debt.creditLimitCents ?? null))) {
        await snapshot(updated, today, updated.balanceCents, 'update', created);
        if (updated.balanceCents !== debt.balanceCents) await db.debts.update(updated.id, { balanceAsOf: today });
      }
      if ((updated.aprBps ?? null) !== (debt.aprBps ?? null) && updated.aprBps != null) {
        await add<DebtRateChange>('debtRateChanges', { debtId: debt.id, date: today, aprBps: updated.aprBps, kind: 'change' }, created, debt.isDemo);
      }
      if (updated.promoAprBps != null && updated.promoEndDate && (updated.promoAprBps !== debt.promoAprBps || updated.promoEndDate !== debt.promoEndDate)) {
        await add<DebtRateChange>('debtRateChanges', { debtId: debt.id, date: today, aprBps: updated.promoAprBps, kind: 'promo_start' }, created, debt.isDemo);
      }
      if (plan && !(await installmentsOf(debt.id)).length) await addInstallments(updated, plan, created);
      await logActivity({ action: 'update', table: 'debts', recordId: debt.id, label: `Edited ${updated.name}`, isDemo: debt.isDemo });
      return (await db.debts.get(debt.id))!;
    }
    const isDemo = (values.isDemo as 0 | 1 | undefined) ?? 0;
    const balance = v.balanceCents ?? 0;
    const debt = await add<Debt>('debts', {
      status: 'active', autopay: false, minimumPaymentCents: 0, ...v, balanceCents: balance,
      originalBalanceCents: v.originalBalanceCents ?? balance, balanceAsOf: v.balanceAsOf ?? today, notes: (v.notes as string) ?? '',
    }, created, isDemo);
    await snapshot(debt, debt.balanceAsOf ?? today, balance, 'opening', created);
    if (debt.aprBps != null) await add<DebtRateChange>('debtRateChanges', { debtId: debt.id, date: debt.originationDate ?? today, aprBps: debt.aprBps, kind: 'standard' }, created, isDemo);
    if (debt.promoAprBps != null && debt.promoEndDate) await add<DebtRateChange>('debtRateChanges', { debtId: debt.id, date: today, aprBps: debt.promoAprBps, kind: 'promo_start' }, created, isDemo);
    if (plan) await addInstallments(debt, plan, created);
    await logActivity({ action: 'create', table: 'debts', recordId: debt.id, label: `Added ${debt.name}`, isDemo });
    return debt;
  });
}

async function addInstallments(debt: Debt, plan: InstallmentPlan, created: Created) {
  if (!Number.isInteger(plan.count) || plan.count < 1 || plan.count > 120) throw new Error('Enter between 1 and 120 payments.');
  const total = debt.originalBalanceCents ?? debt.balanceCents;
  const rows = buildInstallments({ totalCents: total, count: plan.count, firstDate: plan.firstDate, every: plan.every, interestCents: plan.interestCents ?? 0 });
  for (const r of rows) await add<DebtInstallment>('debtInstallments', { debtId: debt.id, ...r }, created, debt.isDemo);
  const balance = total + (plan.interestCents ?? 0);
  await db.debts.update(debt.id, { nextDueDate: rows[0].dueDate, minimumPaymentCents: rows[0].amountCents, ...(debt.accountId ? {} : { balanceCents: balance }) });
}

/**
 * A buy now, pay later purchase: the purchase, its installment schedule, and any installments
 * already paid (for example the first one, paid at checkout).
 */
export async function createBnplPurchase(input: {
  name: string; provider: DebtType; merchant?: string; purchaseCents: Cents; interestCents?: Cents; count: number; firstDate: ISODate; every: InstallmentEvery;
  paidCount?: number; paymentAccountId?: string | null; incomeSourceId?: string | null; autopay?: boolean; isDemo?: 0 | 1;
}): Promise<UndoInfo & { debt: Debt }> {
  ensureAmount(input.purchaseCents);
  if (!isBnpl(input.provider)) throw new Error('Choose the payment plan provider.');
  if (!input.name.trim()) throw new Error('Give the purchase a name.');
  const paidCount = Math.max(0, Math.floor(input.paidCount ?? 0));
  if (paidCount >= input.count) throw new Error('Some payments should still be left. If it is all paid, there is nothing to track.');
  return db.transaction('rw', actionTables(), async () => {
    const created: Created = [];
    const previous: Previous = [];
    const isDemo = input.isDemo ?? 0;
    const today = todayISO();
    const debt = await add<Debt>('debts', {
      name: input.name.trim(), debtType: input.provider, lender: '', merchant: input.merchant?.trim() ?? '', balanceCents: input.purchaseCents + (input.interestCents ?? 0),
      originalBalanceCents: input.purchaseCents, aprBps: null, minimumPaymentCents: 0, originationDate: input.firstDate, status: 'active', autopay: input.autopay ?? false,
      paymentAccountId: input.paymentAccountId ?? null, incomeSourceId: input.incomeSourceId ?? null, accountId: null, balanceAsOf: today, notes: '',
    }, created, isDemo);
    await snapshot(debt, input.firstDate < today ? input.firstDate : today, debt.balanceCents, 'opening', created);
    await addInstallments(debt, { count: input.count, firstDate: input.firstDate, every: input.every, interestCents: input.interestCents ?? 0 }, created);
    const installments = (await installmentsOf(debt.id)).sort((a, b) => a.seq - b.seq);
    for (const inst of installments.slice(0, paidCount)) {
      await recordEntryIn({ debtId: debt.id, kind: 'minimum', date: inst.dueDate, amountCents: inst.amountCents, installmentId: inst.id, interestCents: inst.interestCents || null, note: 'Paid before it was added to Steady', allowDuplicate: true }, created, previous);
    }
    await logActivity({ action: 'create', table: 'debts', recordId: debt.id, label: `Added the payment plan ${debt.name}`, isDemo });
    return { label: `Removed ${debt.name}`, created, previous, debt: (await db.debts.get(debt.id))! };
  });
}

/** Mark a debt paid off or closed (history kept), or active again. */
export async function setDebtStatus(debtId: string, status: Debt['status']): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const created: Created = [];
    const previous: Previous = [];
    const debt = await db.debts.get(debtId);
    if (!debt) throw new Error('That debt could not be found.');
    await change<Debt>('debts', debt, { status }, previous);
    await checkMilestonesIn(created, previous);
    await logActivity({ action: 'update', table: 'debts', recordId: debt.id, label: `${debt.name}: ${status === 'paid_off' ? 'paid off' : status}`, isDemo: debt.isDemo });
    return { label: `Undid the change to ${debt.name}`, created, previous };
  });
}

// ---------------------------------------------------------------- plans and what-ifs

/** Save a repayment plan. Making it active turns the others off (only one plan is followed). */
export async function saveStrategy(input: Omit<DebtStrategy, keyof import('../db/types').BaseRecord>, existingId?: string | null): Promise<DebtStrategy> {
  if (!Number.isInteger(input.extraCents) || input.extraCents < 0) throw new Error('Enter an extra amount of zero or more.');
  if (input.method === 'target' && !input.targetDate) throw new Error('Choose the date you want to be debt-free by.');
  return db.transaction('rw', actionTables(), async () => {
    const previous: Previous = [];
    if (input.active) {
      for (const s of await db.debtStrategies.toArray()) if (s.active && s.id !== existingId) await change<DebtStrategy>('debtStrategies', s, { active: false }, previous);
    }
    let saved: DebtStrategy;
    if (existingId) {
      const s = await db.debtStrategies.get(existingId);
      if (!s) throw new Error('That plan could not be found.');
      saved = await change<DebtStrategy>('debtStrategies', s, input, previous);
    } else saved = await add<DebtStrategy>('debtStrategies', input, []);
    await logActivity({ action: existingId ? 'update' : 'create', table: 'debtStrategies', recordId: saved.id, label: `Saved the repayment plan “${saved.name}”${saved.active ? ' (the one you follow)' : ''}`, isDemo: saved.isDemo });
    return saved;
  });
}

/** Set your own order for extra payments (first = paid first). */
export async function setCustomOrder(ids: string[]): Promise<void> {
  await db.transaction('rw', actionTables(), async () => {
    for (const [i, id] of ids.entries()) await db.debts.update(id, { priorityOrder: i + 1, updatedAt: new Date().toISOString() });
    const plan = (await db.debtStrategies.toArray()).find((s) => s.active && !s.archived);
    if (plan) await db.debtStrategies.update(plan.id, { customOrder: ids, updatedAt: new Date().toISOString() });
    await logActivity({ action: 'update', table: 'debts', recordId: null, label: 'Changed the order for extra debt payments' });
  });
}

/** Save a what-if to come back to. It is never applied to your records. */
export async function saveSimulation(input: Omit<DebtSimulation, keyof import('../db/types').BaseRecord>, existingId?: string | null): Promise<DebtSimulation> {
  if (!input.name.trim()) throw new Error('Give the what-if a name.');
  return db.transaction('rw', db.debtSimulations, db.activity, async () => {
    let saved: DebtSimulation;
    if (existingId) {
      const s = await db.debtSimulations.get(existingId);
      if (!s) throw new Error('That what-if could not be found.');
      saved = { ...s, ...input, updatedAt: new Date().toISOString() };
      await db.debtSimulations.put(saved);
    } else {
      saved = buildRecord<DebtSimulation>(input);
      await db.debtSimulations.add(saved);
    }
    await logActivity({ action: existingId ? 'update' : 'create', table: 'debtSimulations', recordId: saved.id, label: `Saved the what-if “${saved.name}”` });
    return saved;
  });
}

export async function deleteSimulation(id: string): Promise<void> {
  await db.transaction('rw', db.debtSimulations, db.activity, async () => {
    const s = await db.debtSimulations.get(id);
    await db.debtSimulations.delete(id);
    await logActivity({ action: 'delete', table: 'debtSimulations', recordId: id, label: `Deleted the what-if “${s?.name ?? ''}”` });
  });
}

// ---------------------------------------------------------------- milestones

/** Add the suggested milestones you do not have yet. */
export async function addSuggestedMilestones(isDemo: 0 | 1 = 0): Promise<number> {
  return db.transaction('rw', actionTables(), async () => {
    const existing = (await db.debtMilestones.toArray()).filter((m) => !m.archived);
    let added = 0;
    for (const s of SUGGESTED_MILESTONES) {
      if (existing.some((m) => m.kind === s.kind && (m.amountCents ?? null) === (s.amountCents ?? null) && (m.percentBps ?? null) === (s.percentBps ?? null))) continue;
      await add<DebtMilestone>('debtMilestones', { ...s, debtId: null, enabled: true, achievedAt: null, celebratedAt: null }, [], isDemo);
      added++;
    }
    if (added) await logActivity({ action: 'create', table: 'debtMilestones', recordId: null, label: `Added ${added} milestones`, isDemo });
    await checkMilestonesIn([], []);
    return added;
  });
}

/**
 * Record milestones reached (once; they are kept even if new debt is added later), and add a
 * "paid off" milestone for each debt that reaches zero.
 */
async function checkMilestonesIn(created: Created, previous: Previous): Promise<DebtMilestone[]> {
  const data = await loadDebtData();
  const today = todayISO();
  const views = debtViews(data, today);
  const fresh: DebtMilestone[] = [];
  for (const v of views) {
    const paidOff = v.balanceCents === 0 && (v.paidCents > 0 || v.debt.status === 'paid_off');
    if (!paidOff || data.debtMilestones.some((m) => m.kind === 'debt_paid' && m.debtId === v.debt.id)) continue;
    const m = await add<DebtMilestone>('debtMilestones', { kind: 'debt_paid', label: `${v.debt.name} paid off`, debtId: v.debt.id, enabled: true, achievedAt: today, celebratedAt: null, amountCents: null, percentBps: null }, created, v.debt.isDemo);
    fresh.push(m);
  }
  for (const s of milestoneStates(data, views)) {
    if (s.milestone.achievedAt || !s.reached) continue;
    fresh.push(await change<DebtMilestone>('debtMilestones', s.milestone, { achievedAt: today }, previous));
  }
  return fresh;
}

export async function checkMilestones(): Promise<DebtMilestone[]> {
  return db.transaction('rw', actionTables(), () => checkMilestonesIn([], []));
}

/** A celebration was shown or dismissed; it is not shown again. */
export async function markCelebrated(ids: string[]): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.debtMilestones, async () => {
    for (const id of ids) await db.debtMilestones.update(id, { celebratedAt: now });
  });
}
