import Papa from 'papaparse';
import type { ReportSectionId } from '../../db/settings';
import { safeCell } from '../../db/csv';
import { centsToDecimalString, type Cents } from '../../lib/money';
import type { PdfLine } from '../../lib/pdf';
import { GROUP_LABELS } from '../allocations';
import type { ReportBundle } from './bundle';
import { INSIGHT_KIND_LABELS } from './insights';

export interface ExportRow { label: string; cents?: Cents | null; text?: string }
export interface ExportSection { id: ReportSectionId | 'overview'; heading: string; rows: ExportRow[]; notes?: string[] }
export interface ReportDocument { title: string; period: string; notes: string[]; sections: ExportSection[] }

/**
 * The report as plain rows, in the order and with the sections you chose. The same document feeds
 * the CSV, the PDF and the printed summary, so they always agree with the page.
 */
export function reportDocument(b: ReportBundle, opts: { sections: ReportSectionId[]; hidden: ReportSectionId[]; money: (c: Cents) => string; accountNames?: string[] }): ReportDocument {
  const f = b.current.flows;
  const sections: ExportSection[] = [{
    id: 'overview', heading: 'Overview',
    rows: [
      { label: 'Income received', cents: b.income.receivedCents },
      { label: 'Spending (purchases less refunds)', cents: f.spendingCents },
      { label: 'Money out of cash accounts', cents: f.cashOutflowsCents },
      { label: 'Transfers between your accounts', cents: f.internalTransfersCents },
      { label: 'Debt principal repaid', cents: f.debtPrincipalCents },
      { label: 'Added to savings goals', cents: f.savingsContributionsCents },
    ],
  }];
  const show = (id: ReportSectionId) => opts.sections.includes(id) && !opts.hidden.includes(id);
  for (const id of opts.sections) {
    if (!show(id)) continue;
    if (id === 'income') sections.push({ id, heading: 'Income', rows: [
      { label: 'Expected (from schedules)', cents: b.income.expectedCents },
      { label: 'Received', cents: b.income.receivedCents },
      ...b.income.bySource.map((s) => ({ label: `From ${s.label}`, cents: s.cents })),
      { label: 'Regular income', cents: b.income.regular.cents },
      { label: 'Irregular or unlinked income', cents: b.income.irregular.cents },
      ...b.income.allocation.groups.map((g) => ({ label: `Assigned to ${GROUP_LABELS[g.group]}`, cents: g.cents })),
      { label: 'Not assigned yet', cents: b.income.allocation.unallocatedCents },
      ...b.income.notIncome.filter((n) => n.cents).map((n) => ({ label: `Not income: ${n.label}`, cents: n.cents })),
    ], notes: ['Reimbursements, borrowed money, gifts, refunds and transfers between your accounts are not counted as income.'] });
    if (id === 'spending') sections.push({ id, heading: 'Spending', rows: [
      { label: 'Total spending', cents: b.spending.totalCents },
      { label: 'Refunds (already taken off)', cents: b.spending.refundsCents },
      { label: 'Average a day', cents: b.spending.averageDailyCents },
      ...b.spending.byCategory.map((c) => ({ label: `Category: ${c.label}`, cents: c.cents })),
      ...b.spending.necessity.map((c) => ({ label: c.label, cents: c.cents })),
      ...b.spending.planned.map((c) => ({ label: c.label, cents: c.cents })),
      ...b.spending.largest.map((l) => ({ label: `Largest: ${l.description} (${l.date})`, cents: l.cents })),
    ] });
    if (id === 'budgets') sections.push({ id, heading: 'Budgets', rows: [
      { label: 'Budgeted', cents: b.budgets.budgetedCents },
      { label: 'Spent', cents: b.budgets.actualCents },
      { label: 'Remaining', cents: b.budgets.remainingCents },
      ...b.budgets.lines.map((l) => ({ label: `${l.status.category.name}: spent of budget`, text: `${opts.money(l.status.actualCents + l.status.pendingCents)} of ${opts.money(l.status.budgetedCents)}` })),
    ] });
    if (id === 'subscriptions') sections.push({ id, heading: 'Subscriptions', rows: [
      { label: 'Monthly cost', cents: b.subscriptions.monthlyCents },
      { label: 'Yearly cost', cents: b.subscriptions.yearlyCents },
      { label: 'Charged in this period', cents: b.subscriptions.spentCents },
      { label: 'Verified savings from cancellations', cents: b.subscriptions.verifiedCents },
      { label: 'Possible savings (estimate, not saved)', cents: b.subscriptions.potentialCents },
      { label: 'Renewals in the next 60 days', cents: b.subscriptions.upcomingCents },
    ] });
    if (id === 'debt' && b.debt.count) sections.push({ id, heading: 'Debt', rows: [
      { label: 'Owed now', cents: b.debt.owedCents },
      { label: 'Payments made', cents: b.debt.paymentsCents },
      { label: 'Principal repaid', cents: b.debt.principalCents },
      { label: 'Interest and fees paid', cents: b.debt.interestCents },
      { label: 'New debt', cents: b.debt.newDebtCents },
      { label: 'Change in what is owed', cents: b.debt.balanceChangeCents },
      { label: 'Estimated debt-free', text: b.debt.debtFreeMonth ?? 'No estimate' },
    ], notes: ['Payments and the change in what is owed differ because of interest and new charges.'] });
    if (id === 'savings') sections.push({ id, heading: 'Savings', rows: [
      { label: 'Contributions', cents: b.savings.contributionsCents },
      { label: 'Withdrawals', cents: b.savings.withdrawalsCents },
      { label: 'Net change', cents: b.savings.netCents },
      { label: 'Saved in goals now', cents: b.savings.savedCents },
      ...b.savings.goals.map((g) => ({ label: `Goal: ${g.name}`, text: `${opts.money(g.savedCents)} of ${opts.money(g.targetCents)}` })),
    ], notes: ['Moves between goals and transfers between savings accounts are not counted as new savings.'] });
    if (id === 'netWorth') sections.push({ id, heading: 'Net worth', rows: [
      { label: 'Assets', cents: b.netWorth.assetsCents },
      { label: 'Liabilities', cents: b.netWorth.liabilitiesCents },
      { label: 'Net worth', cents: b.netWorth.netCents },
      { label: 'Liquid assets', cents: b.netWorth.liquidCents },
      { label: 'Retirement', cents: b.netWorth.retirementCents },
      { label: 'Investments', cents: b.netWorth.investmentCents },
    ], notes: [
      ...(b.netWorth.stale.length ? [`May be out of date: ${b.netWorth.stale.map((s) => s.name).join(', ')}.`] : []),
      ...(b.netWorth.unknown.length ? [`No balance entered (left out): ${b.netWorth.unknown.map((s) => s.name).join(', ')}.`] : []),
    ] });
    if (id === 'insights' && b.insights.length) sections.push({ id, heading: 'Insights', rows: b.insights.map((i) => ({ label: `${INSIGHT_KIND_LABELS[i.kind]} (${i.confidence === 'verified' ? 'verified' : 'possible, needs your review'})`, text: `${i.title}. ${i.detail}` })) });
  }
  const notes = [
    ...(b.range.partial ? ['This period has not finished: figures are so far.'] : []),
    ...(b.range.fallback ? [b.range.fallback] : []),
    ...(b.filtered ? [`Filtered${opts.accountNames?.length ? ` to: ${opts.accountNames.join(', ')}` : ''}.`] : []),
  ];
  return { title: `Steady report: ${b.range.label}`, period: `${b.range.from} to ${b.range.to}`, notes, sections };
}

/** CSV with one row per figure. Amounts are plain numbers; text is guarded against spreadsheet formulas. */
export function reportCsv(doc: ReportDocument): string {
  const rows: string[][] = [[safeCell(doc.title), '', ''], ['Period', safeCell(doc.period), ''], ...doc.notes.map((n) => ['Note', safeCell(n), ''])];
  for (const s of doc.sections) {
    for (const r of s.rows) rows.push([safeCell(s.heading), safeCell(r.label), r.cents != null ? centsToDecimalString(r.cents) : safeCell(r.text ?? '')]);
    for (const n of s.notes ?? []) rows.push([safeCell(s.heading), 'Note', safeCell(n)]);
  }
  return Papa.unparse({ fields: ['Section', 'Item', 'Value'], data: rows }, { newline: '\r\n' });
}

export function reportPdfLines(doc: ReportDocument, money: (c: Cents) => string): PdfLine[] {
  const lines: PdfLine[] = [{ text: doc.title, style: 'title' }, { text: doc.period, style: 'muted' }, ...doc.notes.map((n) => ({ text: n, style: 'muted' as const }))];
  for (const s of doc.sections) {
    lines.push({ text: s.heading, style: 'heading' });
    for (const r of s.rows) lines.push({ text: r.label, value: r.cents != null ? money(r.cents) : r.text ?? '' });
    for (const n of s.notes ?? []) lines.push({ text: n, style: 'muted' });
  }
  return lines;
}
