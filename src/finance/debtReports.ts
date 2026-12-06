import { addMonths, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import type { FinanceData } from './data';
import { debtOverview, debtViews, isPaymentEntry, optionsFromStrategy, simDebtsFrom, simulatePayoff } from './debtMath';

/** The debt report: owed, repaid and the cost of borrowing over the last three months, by kind. */
export function debtReport(data: FinanceData, today: ISODate) {
  const views = debtViews(data, today);
  const o = debtOverview(views);
  const from = addMonths(`${today.slice(0, 7)}-01`, -2);
  const entries = data.debtPayments.filter((p) => !p.archived && p.date >= from && p.date <= today);
  const repaid = sumCents(entries.filter(isPaymentEntry).map((p) => p.amountCents));
  // Interest and fees: charged to debts, plus the known parts of payments (unsplit payments are not guessed).
  const charged = sumCents(entries.filter((p) => p.kind === 'interest_charge' || p.kind === 'fee').map((p) => p.amountCents));
  const paidParts = sumCents(entries.filter((p) => isPaymentEntry(p) && p.kind !== 'principal').map((p) => (p.kind === 'interest_payment' ? p.amountCents : (p.interestCents ?? 0) + (p.feeCents ?? 0))));
  const strategy = data.debtStrategies.find((s) => s.active && !s.archived) ?? null;
  const projection = simulatePayoff(simDebtsFrom(views, today), optionsFromStrategy(strategy, today));
  const groups: Array<{ label: string; balanceCents: Cents; requiredCents: Cents }> = [
    { label: 'Cards and credit lines', ...o.revolving }, { label: 'Loans and payment plans', ...o.installment }, { label: 'Other debts', ...o.other },
  ].filter((g) => (g as { count: number }).count > 0).map((g) => ({ label: g.label, balanceCents: g.balanceCents, requiredCents: g.requiredCents }));
  return {
    count: views.length, owedCents: o.balanceCents, repaidCents: repaid, costCents: Math.max(charged, 0) + paidParts, progress: o.progress, groups,
    debtFreeMonth: projection.debtFreeMonth, unclassifiedCents: sumCents(entries.filter((p) => isPaymentEntry(p) && p.principalCents == null && p.interestCents == null && (p.kind === 'minimum' || p.kind === 'extra')).map((p) => p.amountCents)),
  };
}
