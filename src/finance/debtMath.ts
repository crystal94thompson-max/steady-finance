import { openFields } from './dataStatus';
import type { Account, Debt, DebtInstallment, DebtMilestone, DebtPayment, DebtStrategy, PaymentFrequency, RepaymentMethod } from '../db/types';
import { addDays, addMonths, daysInMonth, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { isLiabilityAccount } from './accountTypes';
import { active, type FinanceData } from './data';
import { isBnpl, isInstallment, isLoan, isRevolving, PAYMENT_KINDS } from './debtTypes';
import { balanceAt, currentBalance, hasKnownBalance } from './ledger';

/**
 * Debt calculations. Everything here is pure and every projection is an estimate.
 *
 * Assumptions (shown to the user next to every projection):
 *  - Interest is worked out monthly: balance × APR ÷ 12. Card issuers charge daily, so real
 *    interest can differ a little.
 *  - A promotional rate applies until its end date, then the standard rate.
 *  - Minimum payments stay at today's amount. Many card minimums fall as the balance falls,
 *    so paying only the minimum can take longer than shown.
 *  - Payment plans follow their installment schedule; loans follow their fixed payment.
 *  - Extra paid every two weeks or every week is counted as its monthly average (26 or 52 a year).
 *  - No new charges, fees or rate changes are assumed unless you add them in a what-if.
 */
export const PROJECTION_ASSUMPTIONS = [
  'Interest is estimated monthly (balance × rate ÷ 12). Lenders usually charge daily, so real amounts can differ a little.',
  'A promotional rate is used until its end date, then the standard rate.',
  'Minimum payments are assumed to stay at today’s amount. Card minimums often fall as the balance falls, which can make minimum-only payoff slower than shown.',
  'Payment plans follow their installment schedule, and loans their fixed payment.',
  'Extra paid every two weeks or weekly is counted as its monthly average.',
  'No new charges, fees or rate changes are assumed.',
];

// ---------------------------------------------------------------- current state

export type DebtGroup = 'revolving' | 'installment' | 'other';

export interface InstallmentState extends DebtInstallment {
  paidCents: Cents;
  remainingCents: Cents;
  paid: boolean;
}

export interface DebtView {
  debt: Debt;
  group: DebtGroup;
  /** What is owed now. A debt tracked as an account uses the account's ledger balance. */
  balanceCents: Cents;
  linkedAccount: Account | null;
  /** What was owed at the start (for progress). */
  startCents: Cents;
  /** All payments recorded. */
  paidCents: Cents;
  principalPaidCents: Cents;
  interestPaidCents: Cents;
  feesPaidCents: Cents;
  /** Payments not yet split into principal, interest and fees. */
  unclassifiedCents: Cents;
  unclassifiedCount: number;
  /** Rate that applies today (promotional if one is running). */
  aprBps: number;
  promoActive: boolean;
  /** Required payment this month (the minimum, the loan payment or the installments due). */
  requiredCents: Cents;
  /** What you plan to pay each month (scheduled, or the required payment). */
  plannedCents: Cents;
  installments: InstallmentState[];
  nextInstallment: InstallmentState | null;
  finalInstallmentDate: ISODate | null;
  creditLimitCents: Cents | null;
  /** 0–1; null without a limit. */
  utilization: number | null;
  /** 0–1: how much of the starting balance is gone. */
  progress: number;
  active: boolean;
  lastUpdated: ISODate | null;
  /** Details still to fill in (from setup): balance, rate, minimum payment, due date. */
  missing: string[];
  /** The balance is not known yet: no progress, payments or projections are worked out. */
  balanceUnknown: boolean;
  /** Repayment has not started (a deferred student loan): no payments are due. */
  deferred: boolean;
  /** Enough is known to include it in payoff projections. */
  projectable: boolean;
}

const PAYMENT_KIND_SET = PAYMENT_KINDS as ReadonlySet<string>;

export function isPaymentEntry(p: Pick<DebtPayment, 'kind' | 'dueDate'>): boolean {
  return PAYMENT_KIND_SET.has(p.kind ?? (p.dueDate ? 'minimum' : 'extra'));
}

/** Rate on a date: an override (what-if), a promotion still running, or the debt's standard rate. */
export function rateOn(debt: Pick<Debt, 'aprBps' | 'promoAprBps' | 'promoEndDate'>, date: ISODate, override?: number | null): number {
  if (override != null) return override;
  if (debt.promoAprBps != null && debt.promoEndDate && date < debt.promoEndDate) return debt.promoAprBps;
  return debt.aprBps ?? 0;
}

export function installmentStates(installments: DebtInstallment[], entries: DebtPayment[]): InstallmentState[] {
  const paidBy = new Map<string, Cents>();
  for (const e of entries) if (e.installmentId && !e.archived && isPaymentEntry(e)) paidBy.set(e.installmentId, (paidBy.get(e.installmentId) ?? 0) + e.amountCents);
  return installments
    .filter((i) => !i.archived)
    .sort((a, b) => a.seq - b.seq || a.dueDate.localeCompare(b.dueDate))
    .map((i) => {
      const paid = Math.min(i.amountCents, paidBy.get(i.id) ?? 0);
      return { ...i, paidCents: paid, remainingCents: i.amountCents - paid, paid: paid >= i.amountCents };
    });
}

export function debtGroup(debt: Pick<Debt, 'debtType'>): DebtGroup {
  return isRevolving(debt.debtType) ? 'revolving' : isInstallment(debt.debtType) ? 'installment' : 'other';
}

/** A fixed loan payment: principal × r ÷ (1 − (1 + r)^−n), with r the monthly rate. */
export function amortizedPayment(principalCents: Cents, aprBps: number, months: number): Cents {
  if (months <= 0) return principalCents;
  const r = aprBps / 10_000 / 12;
  if (r === 0) return Math.ceil(principalCents / months);
  return Math.ceil((principalCents * r) / (1 - Math.pow(1 + r, -months)));
}

/** Months left at a fixed payment (null if the payment does not cover the interest). */
export function monthsToPayOff(balanceCents: Cents, aprBps: number, paymentCents: Cents): number | null {
  if (balanceCents <= 0) return 0;
  const r = aprBps / 10_000 / 12;
  if (paymentCents <= 0) return null;
  if (r === 0) return Math.ceil(balanceCents / paymentCents);
  if (paymentCents <= balanceCents * r) return null;
  return Math.ceil(-Math.log(1 - (r * balanceCents) / paymentCents) / Math.log(1 + r));
}

export function debtViews(data: FinanceData, today: ISODate): DebtView[] {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const entriesBy = new Map<string, DebtPayment[]>();
  for (const e of data.debtPayments) if (!e.archived) entriesBy.set(e.debtId, [...(entriesBy.get(e.debtId) ?? []), e]);
  const instBy = new Map<string, DebtInstallment[]>();
  for (const i of data.debtInstallments) if (!i.archived) instBy.set(i.debtId, [...(instBy.get(i.debtId) ?? []), i]);
  const lastSnapshot = new Map<string, ISODate>();
  for (const b of data.debtBalances) if (!b.archived && (lastSnapshot.get(b.debtId) ?? '') < b.date) lastSnapshot.set(b.debtId, b.date);
  const transactions = data.transactions.filter((t) => !t.archived);

  return active(data.debts).map((debt) => {
    const account = debt.accountId ? accounts.get(debt.accountId) ?? null : null;
    const linked = account && !account.archived && isLiabilityAccount(account) && hasKnownBalance(account) ? account : null;
    const balance = Math.max(0, linked ? currentBalance(linked, transactions) : debt.balanceCents);
    const entries = entriesBy.get(debt.id) ?? [];
    const payments = entries.filter(isPaymentEntry);
    const paid = sumCents(payments.map((p) => p.amountCents));
    const known = payments.filter((p) => p.principalCents != null || p.interestCents != null || p.kind === 'principal' || p.kind === 'interest_payment');
    const principalOf = (p: DebtPayment) => (p.kind === 'principal' ? p.amountCents : p.kind === 'interest_payment' ? 0 : p.principalCents ?? Math.max(0, p.amountCents - (p.interestCents ?? 0) - (p.feeCents ?? 0)));
    const interestOf = (p: DebtPayment) => (p.kind === 'interest_payment' ? p.amountCents : p.kind === 'principal' ? 0 : p.interestCents ?? 0);
    const unclassified = payments.filter((p) => !known.includes(p));
    const installments = installmentStates(instBy.get(debt.id) ?? [], entries);
    const open = installments.filter((i) => !i.paid);
    const nextInstallment = open[0] ?? null;
    const apr = rateOn(debt, today);
    const monthEnd = `${today.slice(0, 7)}-${String(daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1)).padStart(2, '0')}`;
    const required = installments.length
      ? Math.min(balance, sumCents(open.filter((i) => i.dueDate <= monthEnd).map((i) => i.remainingCents)) || (nextInstallment?.remainingCents ?? 0))
      : Math.min(balance, debt.minimumPaymentCents);
    const start = Math.max(debt.originalBalanceCents ?? 0, balance);
    const limit = isRevolving(debt.debtType) ? (linked?.creditLimitCents ?? debt.creditLimitCents ?? null) : null;
    const status = debt.status ?? 'active';
    const missing = openFields(debt).filter((f) => f.status === 'missing').map((f) => f.field);
    const balanceUnknown = !linked && missing.includes('balanceCents');
    const deferred = debt.repaymentStatus === 'deferred';
    return {
      debt, group: debtGroup(debt), balanceCents: balance, linkedAccount: linked, startCents: start,
      paidCents: paid, principalPaidCents: sumCents(known.map(principalOf)), interestPaidCents: sumCents(known.map(interestOf)), feesPaidCents: sumCents(known.map((p) => p.feeCents ?? 0)),
      unclassifiedCents: sumCents(unclassified.map((p) => p.amountCents)), unclassifiedCount: unclassified.length,
      aprBps: apr, promoActive: debt.promoAprBps != null && Boolean(debt.promoEndDate) && today < debt.promoEndDate!,
      requiredCents: required, plannedCents: Math.min(balance, Math.max(required, debt.scheduledPaymentCents ?? 0)),
      installments, nextInstallment, finalInstallmentDate: installments.length ? installments[installments.length - 1].dueDate : null,
      creditLimitCents: limit, utilization: limit ? balance / limit : null,
      progress: balanceUnknown ? 0 : start > 0 ? Math.min(1, Math.max(0, (start - balance) / start)) : balance === 0 ? 1 : 0,
      active: status === 'active' && balance > 0 && !balanceUnknown && !deferred,
      lastUpdated: linked?.balanceAsOf || debt.balanceAsOf || lastSnapshot.get(debt.id) || null,
      missing, balanceUnknown, deferred,
      projectable: !balanceUnknown && !deferred && !missing.includes('aprBps') && !missing.includes('minimumPaymentCents'),
    };
  });
}

// ---------------------------------------------------------------- overview

export function debtOverview(views: DebtView[], extraMonthlyCents = 0) {
  const live = views.filter((v) => v.debt.status !== 'closed');
  const totals = (list: DebtView[]) => ({
    count: list.length, balanceCents: sumCents(list.map((v) => v.balanceCents)), startCents: sumCents(list.map((v) => v.startCents)),
    requiredCents: sumCents(list.filter((v) => v.active).map((v) => v.requiredCents)),
  });
  const all = totals(live);
  return {
    ...all,
    revolving: totals(live.filter((v) => v.group === 'revolving')),
    installment: totals(live.filter((v) => v.group === 'installment')),
    other: totals(live.filter((v) => v.group === 'other')),
    paidCents: sumCents(views.map((v) => v.paidCents)),
    principalPaidCents: sumCents(views.map((v) => v.principalPaidCents)),
    interestPaidCents: sumCents(views.map((v) => v.interestPaidCents)),
    unclassifiedCents: sumCents(views.map((v) => v.unclassifiedCents)),
    extraMonthlyCents,
    progress: all.startCents > 0 ? Math.min(1, Math.max(0, (all.startCents - all.balanceCents) / all.startCents)) : 0,
  };
}

// ---------------------------------------------------------------- the payoff simulator

export interface SimDebt {
  id: string;
  name: string;
  balanceCents: Cents;
  aprBps: number;
  promoAprBps?: number | null;
  promoEndDate?: ISODate | null;
  /** Required each month (ignored when it has a schedule). */
  minimumCents: Cents;
  schedule?: Array<{ date: ISODate; amountCents: Cents }>;
  /** Custom order position. */
  order?: number;
}

export interface SimOptions {
  method: RepaymentMethod;
  /** Extra per payment period. */
  extraCents: Cents;
  frequency: PaymentFrequency;
  customOrder?: string[];
  targetDate?: ISODate | null;
  lumpSums?: Array<{ date: ISODate; amountCents: Cents; debtId: string | null }>;
  rateOverrides?: Record<string, number>;
  /** First month simulated (any day in it). */
  start: ISODate;
  maxMonths?: number;
}

export interface SimDebtResult { id: string; name: string; payoffMonth: string | null; months: number | null; interestCents: Cents; paidCents: Cents }
export interface SimMonth { month: string; balanceCents: Cents; interestCents: Cents; paidCents: Cents; requiredCents: Cents; extraCents: Cents }

export interface SimResult {
  method: RepaymentMethod;
  /** Months until everything is paid (null = not within the limit). */
  months: number | null;
  debtFreeMonth: string | null;
  totalInterestCents: Cents;
  totalPaidCents: Cents;
  /** Required payments in the first month. */
  requiredMonthlyCents: Cents;
  /** Extra each month (monthly average). */
  extraMonthlyCents: Cents;
  /** For a target date: the extra each month it needs (null = reachable without extra, or not reachable). */
  neededExtraMonthlyCents: Cents | null;
  perDebt: SimDebtResult[];
  timeline: SimMonth[];
  /** Debts whose payment does not cover the interest. */
  neverPaysOff: string[];
  /** The order extra money goes in. */
  order: string[];
}

export const PERIODS_PER_YEAR: Record<PaymentFrequency, number> = { monthly: 12, biweekly: 26, weekly: 52 };
export const monthlyEquivalent = (cents: Cents, frequency: PaymentFrequency) => Math.round((cents * PERIODS_PER_YEAR[frequency]) / 12);
const monthKey = (d: ISODate) => d.slice(0, 7);

/** The order extra payments go in, for a method. */
export function priorityOrder(debts: Array<Pick<SimDebt, 'id' | 'balanceCents' | 'aprBps' | 'order'>>, method: RepaymentMethod, customOrder: string[] = []): string[] {
  const list = [...debts];
  if (method === 'snowball') list.sort((a, b) => a.balanceCents - b.balanceCents || b.aprBps - a.aprBps);
  else if (method === 'custom') {
    const pos = (id: string, order?: number) => { const i = customOrder.indexOf(id); return i >= 0 ? i : 1000 + (order ?? 0); };
    list.sort((a, b) => pos(a.id, a.order) - pos(b.id, b.order));
  } else list.sort((a, b) => b.aprBps - a.aprBps || a.balanceCents - b.balanceCents);
  return list.map((d) => d.id);
}

function runSimulation(debts: SimDebt[], opts: SimOptions, extraMonthly: Cents): SimResult {
  const max = opts.maxMonths ?? 600;
  const state = debts.filter((d) => d.balanceCents > 0).map((d) => ({ ...d, balance: d.balanceCents, interest: 0, paid: 0, payoff: null as string | null, months: null as number | null }));
  const order = priorityOrder(state.map((d) => ({ ...d, balanceCents: d.balance })), opts.method === 'target' ? 'avalanche' : opts.method, opts.customOrder);
  const timeline: SimMonth[] = [];
  const rollOver = opts.method !== 'minimum';
  const lumps = opts.lumpSums ?? [];
  let requiredFirst = 0;
  let m = 0;
  for (; m < max && state.some((d) => d.balance > 0); m++) {
    const monthStart = `${addMonths(`${monthKey(opts.start)}-01`, m).slice(0, 7)}-01`;
    const month = monthKey(monthStart);
    let interestMonth = 0;
    let paidMonth = 0;
    let requiredMonth = 0;
    // 1. Interest on what is owed.
    for (const d of state) {
      if (d.balance <= 0) continue;
      const rate = rateOn(d, monthStart, opts.rateOverrides?.[d.id]);
      const i = Math.round((d.balance * rate) / 10_000 / 12);
      d.balance += i;
      d.interest += i;
      interestMonth += i;
    }
    // 2. Required payments first, for every debt.
    let freed = 0;
    for (const d of state) {
      if (d.balance <= 0) {
        if (rollOver && !d.schedule?.length) freed += d.minimumCents;
        continue;
      }
      const due = d.schedule?.length
        ? sumCents(d.schedule.filter((s) => (m === 0 ? monthKey(s.date) <= month : monthKey(s.date) === month)).map((s) => s.amountCents))
        : d.minimumCents;
      const pay = Math.min(d.balance, due);
      d.balance -= pay;
      d.paid += pay;
      paidMonth += pay;
      requiredMonth += pay;
      if (rollOver && pay < due && !d.schedule?.length) freed += due - pay;
    }
    if (m === 0) requiredFirst = requiredMonth;
    // 3. Extra (and freed-up minimums), then one-time payments, in priority order.
    let pool = (opts.method === 'minimum' ? 0 : extraMonthly) + freed;
    const extraStart = pool;
    for (const l of lumps.filter((x) => monthKey(x.date) === month && x.amountCents > 0)) {
      const target = l.debtId ? state.find((d) => d.id === l.debtId && d.balance > 0) : undefined;
      if (target) {
        const pay = Math.min(target.balance, l.amountCents);
        target.balance -= pay;
        target.paid += pay;
        paidMonth += pay;
        pool += l.amountCents - pay;
      } else pool += l.amountCents;
    }
    const currentOrder = opts.method === 'snowball' ? priorityOrder(state.filter((d) => d.balance > 0).map((d) => ({ ...d, balanceCents: d.balance })), 'snowball') : order;
    for (const id of currentOrder) {
      if (pool <= 0) break;
      const d = state.find((x) => x.id === id)!;
      if (!d || d.balance <= 0) continue;
      const pay = Math.min(d.balance, pool);
      d.balance -= pay;
      d.paid += pay;
      paidMonth += pay;
      pool -= pay;
    }
    for (const d of state) if (d.balance <= 0 && d.payoff === null) { d.payoff = month; d.months = m + 1; }
    timeline.push({ month, balanceCents: sumCents(state.map((d) => Math.max(0, d.balance))), interestCents: interestMonth, paidCents: paidMonth, requiredCents: requiredMonth, extraCents: Math.max(0, extraStart - pool) });
  }
  const done = state.every((d) => d.balance <= 0);
  return {
    method: opts.method, months: done ? timeline.length : null, debtFreeMonth: done ? (timeline[timeline.length - 1]?.month ?? monthKey(opts.start)) : null,
    totalInterestCents: sumCents(state.map((d) => d.interest)), totalPaidCents: sumCents(state.map((d) => d.paid)),
    requiredMonthlyCents: requiredFirst, extraMonthlyCents: opts.method === 'minimum' ? 0 : extraMonthly, neededExtraMonthlyCents: null,
    perDebt: state.map((d) => ({ id: d.id, name: d.name, payoffMonth: d.payoff, months: d.months, interestCents: d.interest, paidCents: d.paid })),
    timeline, neverPaysOff: state.filter((d) => d.balance > 0).map((d) => d.id), order,
  };
}

/** Months between the start month and a target month (inclusive of the target month). */
function monthsUntil(start: ISODate, target: ISODate): number {
  return (Number(target.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + (Number(target.slice(5, 7)) - Number(start.slice(5, 7))) + 1;
}

/**
 * Project a repayment plan. Required payments on every debt always come first; only extra money
 * follows the method's order. For a target date, the extra needed each month is worked out.
 */
export function simulatePayoff(debts: SimDebt[], opts: SimOptions): SimResult {
  const extra = monthlyEquivalent(opts.extraCents, opts.frequency);
  if (opts.method !== 'target' || !opts.targetDate) return runSimulation(debts, opts, extra);
  const limit = Math.max(1, monthsUntil(opts.start, opts.targetDate));
  const within = (x: Cents) => { const r = runSimulation(debts, { ...opts, maxMonths: Math.max(limit, 1) }, x); return r.months !== null && r.months <= limit; };
  if (within(0)) return { ...runSimulation(debts, opts, extra), neededExtraMonthlyCents: 0 };
  const total = sumCents(debts.map((d) => d.balanceCents)) * 2;
  if (!within(total)) return { ...runSimulation(debts, opts, extra), neededExtraMonthlyCents: null };
  let lo = 0;
  let hi = total;
  while (hi - lo > 100) {
    const mid = Math.floor((lo + hi) / 2);
    if (within(mid)) hi = mid; else lo = mid;
  }
  const needed = Math.ceil(hi / 100) * 100;
  return { ...runSimulation(debts, opts, Math.max(needed, extra)), neededExtraMonthlyCents: needed };
}

/** Debts as the simulator sees them, from the current state. */
/**
 * Debts that payoff projections cannot include yet: details still missing. Deferred loans are not
 * listed (they have nothing due yet). Projections wait until this list is empty.
 */
export function projectionGaps(views: DebtView[]): Array<{ view: DebtView; fields: string[] }> {
  return views
    .filter((v) => !v.deferred && (v.debt.status ?? 'active') === 'active' && v.missing.some((f) => f === 'balanceCents' || f === 'aprBps' || f === 'minimumPaymentCents'))
    .map((v) => ({ view: v, fields: v.missing.filter((f) => f === 'balanceCents' || f === 'aprBps' || f === 'minimumPaymentCents') }));
}

export function simDebtsFrom(views: DebtView[], today: ISODate): SimDebt[] {
  return views.filter((v) => v.active && v.projectable).map((v) => {
    const open = v.installments.filter((i) => !i.paid && i.remainingCents > 0);
    const loanPayment = isLoan(v.debt.debtType) && !v.debt.minimumPaymentCents && v.debt.termMonths && v.debt.originationDate
      ? amortizedPayment(v.startCents, v.debt.aprBps ?? 0, v.debt.termMonths) : 0;
    return {
      id: v.debt.id, name: v.debt.name, balanceCents: v.balanceCents, aprBps: v.debt.aprBps ?? 0, promoAprBps: v.debt.promoAprBps ?? null, promoEndDate: v.debt.promoEndDate ?? null,
      minimumCents: Math.max(v.debt.minimumPaymentCents, v.debt.scheduledPaymentCents ?? 0, loanPayment),
      schedule: open.length ? open.map((i) => ({ date: i.dueDate < today ? today : i.dueDate, amountCents: i.remainingCents })) : undefined,
      order: v.debt.priorityOrder ?? undefined,
    };
  });
}

export function optionsFromStrategy(strategy: Pick<DebtStrategy, 'method' | 'extraCents' | 'frequency' | 'customOrder' | 'targetDate'> | null, today: ISODate): SimOptions {
  return strategy
    ? { method: strategy.method, extraCents: strategy.extraCents, frequency: strategy.frequency, customOrder: strategy.customOrder, targetDate: strategy.targetDate ?? null, start: today }
    : { method: 'minimum', extraCents: 0, frequency: 'monthly', start: today };
}

/** Every method side by side with the same money. Nothing is saved. */
export function compareStrategies(debts: SimDebt[], base: Omit<SimOptions, 'method'>): Record<RepaymentMethod, SimResult | null> {
  return {
    minimum: simulatePayoff(debts, { ...base, method: 'minimum' }),
    snowball: simulatePayoff(debts, { ...base, method: 'snowball' }),
    avalanche: simulatePayoff(debts, { ...base, method: 'avalanche' }),
    custom: base.customOrder?.length ? simulatePayoff(debts, { ...base, method: 'custom' }) : null,
    target: base.targetDate ? simulatePayoff(debts, { ...base, method: 'target' }) : null,
  };
}

// ---------------------------------------------------------------- payment plans

export type InstallmentEvery = 'weekly' | 'biweekly' | 'monthly';

/** An installment schedule: equal parts (any odd cents on the last one), the first on `firstDate`. */
export function buildInstallments(input: { totalCents: Cents; count: number; firstDate: ISODate; every: InstallmentEvery; interestCents?: Cents }): Array<{ seq: number; dueDate: ISODate; amountCents: Cents; interestCents: Cents }> {
  const count = Math.max(1, Math.floor(input.count));
  const total = input.totalCents + (input.interestCents ?? 0);
  const part = Math.floor(total / count);
  const interestPart = Math.floor((input.interestCents ?? 0) / count);
  return Array.from({ length: count }, (_, i) => ({
    seq: i + 1,
    dueDate: input.every === 'monthly' ? addMonths(input.firstDate, i) : addDays(input.firstDate, i * (input.every === 'weekly' ? 7 : 14)),
    amountCents: i === count - 1 ? total - part * (count - 1) : part,
    interestCents: i === count - 1 ? (input.interestCents ?? 0) - interestPart * (count - 1) : interestPart,
  }));
}

/** Buy now, pay later purchases: one row each. */
export function bnplPurchases(views: DebtView[]) {
  return views.filter((v) => isBnpl(v.debt.debtType)).map((v) => {
    const left = v.installments.filter((i) => !i.paid);
    return {
      view: v, provider: v.debt.debtType, purchaseCents: v.debt.originalBalanceCents ?? v.startCents,
      interestCents: sumCents(v.installments.map((i) => i.interestCents)), remainingPayments: left.length, totalPayments: v.installments.length,
      nextDue: left[0] ?? null, outstandingCents: v.balanceCents, finalDate: v.finalInstallmentDate,
    };
  });
}

// ---------------------------------------------------------------- credit utilization

export interface UtilizationLine { id: string; name: string; source: 'account' | 'debt'; balanceCents: Cents; limitCents: Cents; availableCents: Cents; utilization: number }

const REVOLVING_ACCOUNT_TYPES = new Set(['credit_card', 'line_of_credit']);

/** Revolving balances against their limits. Accounts and the debts tracked as them are counted once. */
export function creditUtilization(data: FinanceData, today: ISODate) {
  const transactions = data.transactions.filter((t) => !t.archived);
  const lines: UtilizationLine[] = [];
  const linked = new Set<string>();
  for (const a of active(data.accounts)) {
    if (!REVOLVING_ACCOUNT_TYPES.has(a.type) || !a.creditLimitCents || !hasKnownBalance(a)) continue;
    const balance = Math.max(0, currentBalance(a, transactions));
    linked.add(a.id);
    lines.push({ id: a.id, name: a.name, source: 'account', balanceCents: balance, limitCents: a.creditLimitCents, availableCents: Math.max(0, a.creditLimitCents - balance), utilization: balance / a.creditLimitCents });
  }
  for (const v of debtViews(data, today)) {
    if (v.group !== 'revolving' || (v.debt.accountId && linked.has(v.debt.accountId)) || !v.creditLimitCents || v.debt.status === 'closed') continue;
    lines.push({ id: v.debt.id, name: v.debt.name, source: 'debt', balanceCents: v.balanceCents, limitCents: v.creditLimitCents, availableCents: Math.max(0, v.creditLimitCents - v.balanceCents), utilization: v.balanceCents / v.creditLimitCents });
  }
  const balance = sumCents(lines.map((l) => l.balanceCents));
  const limit = sumCents(lines.map((l) => l.limitCents));
  return { lines, balanceCents: balance, limitCents: limit, availableCents: sumCents(lines.map((l) => l.availableCents)), utilization: limit ? balance / limit : null };
}

/** Combined utilization at the end of each of the last `months` months, from recorded balances. */
export function utilizationHistory(data: FinanceData, today: ISODate, months = 12): Array<{ month: string; balanceCents: Cents; limitCents: Cents; utilization: number | null }> {
  const transactions = data.transactions.filter((t) => !t.archived);
  const accounts = active(data.accounts).filter((a) => REVOLVING_ACCOUNT_TYPES.has(a.type) && a.creditLimitCents && hasKnownBalance(a));
  const accountIds = new Set(accounts.map((a) => a.id));
  const debts = active(data.debts).filter((d) => isRevolving(d.debtType) && !(d.accountId && accountIds.has(d.accountId)));
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const first = addMonths(`${today.slice(0, 7)}-01`, -i);
    const end = i === 0 ? today : addDays(addMonths(first, 1), -1);
    let balance = 0;
    let limit = 0;
    for (const a of accounts) {
      if (a.openingDate > end) continue;
      balance += Math.max(0, balanceAt(a, transactions, end));
      limit += a.creditLimitCents!;
    }
    for (const d of debts) {
      const snaps = data.debtBalances.filter((b) => !b.archived && b.debtId === d.id && b.date <= end).sort((x, y) => x.date.localeCompare(y.date) || x.createdAt.localeCompare(y.createdAt));
      const last = snaps[snaps.length - 1];
      const lim = last?.creditLimitCents ?? d.creditLimitCents;
      if (!last || !lim) continue;
      balance += last.balanceCents;
      limit += lim;
    }
    out.push({ month: first.slice(0, 7), balanceCents: balance, limitCents: limit, utilization: limit ? balance / limit : null });
  }
  return out;
}

// ---------------------------------------------------------------- milestones

export const SUGGESTED_MILESTONES: Array<Pick<DebtMilestone, 'kind' | 'label' | 'amountCents' | 'percentBps'>> = [
  { kind: 'repaid_amount', label: 'First $500 repaid', amountCents: 50_000, percentBps: null },
  { kind: 'repaid_amount', label: 'First $1,000 repaid', amountCents: 100_000, percentBps: null },
  { kind: 'percent', label: '25% of debt paid off', amountCents: null, percentBps: 2_500 },
  { kind: 'percent', label: '50% of debt paid off', amountCents: null, percentBps: 5_000 },
  { kind: 'percent', label: '75% of debt paid off', amountCents: null, percentBps: 7_500 },
  { kind: 'debt_free', label: 'Debt-free', amountCents: null, percentBps: null },
];

/**
 * Totals milestones are measured against. Repaid is every payment ever recorded (balances on
 * paid-off debts included), so new debt never takes an accomplishment away.
 */
export function milestoneTotals(data: FinanceData, views: DebtView[]) {
  const repaid = sumCents(data.debtPayments.filter((p) => !p.archived && isPaymentEntry(p)).map((p) => p.amountCents));
  const live = views.filter((v) => v.debt.status !== 'closed');
  const outstanding = sumCents(live.map((v) => v.balanceCents));
  const start = sumCents(live.map((v) => v.startCents));
  // The share paid off: from starting balances, or from payments recorded (whichever shows more).
  const byPayments = repaid + outstanding > 0 ? repaid / (repaid + outstanding) : 0;
  const byStart = start > 0 ? Math.max(0, (start - outstanding) / start) : 0;
  return { repaidCents: repaid, outstandingCents: outstanding, share: Math.min(1, Math.max(byPayments, byStart)), hadDebt: data.debts.length > 0 };
}

export interface MilestoneState { milestone: DebtMilestone; reached: boolean; progress: number; detail: string; repaidCents: Cents; share: number }

export function milestoneStates(data: FinanceData, views: DebtView[]): MilestoneState[] {
  const t = milestoneTotals(data, views);
  return data.debtMilestones.filter((m) => !m.archived && m.enabled).map((m) => {
    let progress = 0;
    let detail = '';
    if (m.kind === 'repaid_amount' || m.kind === 'custom_amount') {
      progress = m.amountCents ? t.repaidCents / m.amountCents : 0;
      detail = 'repaid';
    } else if (m.kind === 'percent') {
      progress = m.percentBps ? t.share / (m.percentBps / 10_000) : 0;
      detail = 'of all debt paid off';
    } else if (m.kind === 'debt_paid') {
      const v = views.find((x) => x.debt.id === m.debtId);
      progress = v ? v.progress : 1;
      detail = 'paid off';
    } else if (m.kind === 'debt_free') {
      progress = t.hadDebt && t.outstandingCents === 0 ? 1 : t.share;
      detail = 'of all debt paid off';
    }
    const reachedNow = progress >= 1 && (m.kind !== 'debt_free' || (t.hadDebt && t.outstandingCents === 0));
    return { milestone: m, reached: Boolean(m.achievedAt) || reachedNow, progress: Math.min(1, progress), detail, repaidCents: t.repaidCents, share: t.share };
  }).sort((a, b) => Number(a.reached) - Number(b.reached) || b.progress - a.progress);
}
