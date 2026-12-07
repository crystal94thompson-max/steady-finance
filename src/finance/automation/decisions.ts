import type { AppSettings } from '../../db/settings';
import type { Subscription } from '../../db/types';
import { addDays, daysBetween, type ISODate } from '../../lib/dates';
import { formatMoney, type Cents } from '../../lib/money';
import { obligationFunding } from '../allocations';
import { active, type FinanceData } from '../data';
import { debtViews, optionsFromStrategy, simDebtsFrom, simulatePayoff } from '../debtMath';
import { allPaydays, paycheckViews, paysPerYear } from '../income';
import { computeSafeToSpend } from '../safeToSpend';
import { essentialCosts, goalViews, monthsUntil } from '../savingsMath';
import { isCharging, monthlyCost, priceHistory, priceChanges } from '../subscriptions';
import { suggestAllocations } from '../allocations';

/**
 * Guided decisions. Each one works from your records and says plainly which figures are confirmed
 * (money you have, bills on record), which are expected (scheduled paychecks), and which are
 * "what if" (the change you are trying out). Missing information is listed. Steady never decides
 * for you, and nothing here changes a record or moves money.
 */

export type FigureKind = 'confirmed' | 'expected' | 'what_if';

export const FIGURE_KIND_LABELS: Record<FigureKind, string> = {
  confirmed: 'From your records',
  expected: 'Expected, not certain',
  what_if: 'What if (not real)',
};

export interface GuideLine {
  label: string;
  cents: Cents | null;
  kind: FigureKind;
  note?: string;
}

export interface GuideResult {
  /** One sentence. Never "you should". */
  answer: string;
  tone: 'ok' | 'caution' | 'unknown';
  lines: GuideLine[];
  missing: string[];
  assumptions: string[];
  next?: { label: string; href: string };
  /** Extra rows some guides list (bills in order, subscriptions to look at). */
  items?: Array<{ title: string; detail: string; cents?: Cents | null }>;
}

export type GuideId = 'afford' | 'bills_first' | 'paycheck' | 'income_change' | 'debt_extra' | 'subscriptions' | 'reserve';

export const GUIDES: Array<{ id: GuideId; title: string; question: string }> = [
  { id: 'afford', title: 'Can I afford this?', question: 'Can I afford this purchase?' },
  { id: 'bills_first', title: 'Which bills first?', question: 'Which bills need funding first?' },
  { id: 'paycheck', title: 'Plan a paycheck', question: 'How should I allocate this paycheck?' },
  { id: 'income_change', title: 'If my income changes', question: 'What happens if my income changes?' },
  { id: 'debt_extra', title: 'Pay more on debt?', question: 'Can I increase my debt payments?' },
  { id: 'subscriptions', title: 'Subscriptions to review', question: 'Which subscriptions should I review?' },
  { id: 'reserve', title: 'Save for something coming up', question: 'How much should I reserve for an upcoming expense?' },
];

const fmt = (settings: Pick<AppSettings, 'currency' | 'locale'>) => (c: Cents) => formatMoney(c, { currency: settings.currency, locale: settings.locale });

// ---------------------------------------------------------------- can I afford this purchase?

export function canAfford(data: FinanceData, settings: AppSettings, today: ISODate, input: { amountCents: Cents }): GuideResult {
  const money = fmt(settings);
  const safe = computeSafeToSpend(data, today, { weekStartsOn: settings.weekStartsOn });
  const missing = safe.missing.map((m) => m.message);
  if (safe.status === 'empty' || !safe.lines.find((l) => l.key === 'cash')?.items.length) {
    return { answer: 'There is not enough information yet: add an everyday account with its balance first.', tone: 'unknown', lines: [], missing: missing.length ? missing : ['No everyday account with a balance.'], assumptions: [], next: { label: 'Go to Accounts', href: '/accounts' } };
  }
  const after = safe.amount - input.amountCents;
  const daysLeft = Math.max(1, safe.days);
  const lines: GuideLine[] = [
    { label: `Safe to spend until ${safe.until}`, cents: safe.amount, kind: safe.status === 'complete' ? 'confirmed' : 'expected', note: 'Money in everyday accounts, less bills, payments and money set aside before then.' },
    { label: 'This purchase', cents: -input.amountCents, kind: 'what_if' },
    { label: 'Left after it', cents: after, kind: 'what_if' },
    { label: 'Left for each day after it', cents: after > 0 ? Math.floor(after / daysLeft) : 0, kind: 'what_if' },
  ];
  if (safe.projected) lines.push({ label: `${safe.projected.name} on ${safe.projected.date} (not counted)`, cents: safe.projected.amount, kind: 'expected', note: 'Expected income is never counted until it arrives.' });
  const answer = after >= 0
    ? `Based on your records, ${money(after)} would be left until ${safe.until} after this purchase.`
    : `This is ${money(-after)} more than what is safe to spend before ${safe.until}; the difference would come from money needed for bills or set aside.`;
  return { answer, tone: after >= 0 ? (safe.status === 'complete' ? 'ok' : 'caution') : 'caution', lines, missing, assumptions: safe.warnings };
}

// ---------------------------------------------------------------- which bills need funding first?

export function billsFirst(data: FinanceData, settings: AppSettings, today: ISODate, days = 31): GuideResult {
  const money = fmt(settings);
  const safe = computeSafeToSpend(data, today, { weekStartsOn: settings.weekStartsOn });
  const cash = safe.lines.find((l) => l.key === 'cash')?.amount ?? 0;
  const list = obligationFunding(data, today, addDays(today, -60), addDays(today, days))
    .filter((f) => f.stillNeededCents > 0 || f.item.remainingCents > f.reservedCents)
    .sort((a, b) => a.deadline.localeCompare(b.deadline) || Number(b.item.essential) - Number(a.item.essential));
  let running = 0;
  const items = list.map((f) => {
    const need = Math.max(0, f.item.remainingCents - f.reservedCents);
    running += need;
    const covered = running <= cash;
    const when = f.deadline < today ? `was due ${f.deadline}` : f.deadline === today ? 'due today' : `due ${f.deadline}`;
    return { title: f.item.title, cents: need, detail: `${when}${f.item.essential ? ', essential' : ''}${f.reservedCents ? `, ${money(f.reservedCents)} already set aside` : ''}. ${covered ? 'Covered by the money in your accounts now (counting the ones above it).' : 'Not covered by the money in your accounts now.'}` };
  });
  const missing = [...safe.missing.map((m) => m.message), ...list.filter((f) => f.item.variable && f.totalCents === 0).map((f) => `${f.item.title} has no amount yet.`)];
  if (!items.length) return { answer: `Nothing is due in the next ${days} days that still needs money set aside.`, tone: 'ok', lines: [{ label: 'Money in everyday accounts', cents: cash, kind: 'confirmed' }], missing, assumptions: [], items };
  return {
    answer: `In date order, ${items[0].title} comes first (${items[0].detail.split('.')[0]}).`, tone: running <= cash ? 'ok' : 'caution',
    lines: [{ label: 'Money in everyday accounts', cents: cash, kind: safe.status === 'complete' ? 'confirmed' : 'expected' }, { label: `Still needed for what is due in ${days} days`, cents: running, kind: 'confirmed' }, { label: 'Difference', cents: cash - running, kind: 'confirmed' }],
    missing, assumptions: ['Ordered by due date, essential bills first on the same day. Paid amounts and money already set aside are taken off.'], items, next: { label: 'Set money aside in the Paycheck Planner', href: '/paycheck?view=funding' },
  };
}

// ---------------------------------------------------------------- how should I allocate this paycheck?

export function planPaycheck(data: FinanceData, settings: AppSettings, today: ISODate, input: { paycheckKey?: string; amountCents?: Cents | null }): GuideResult {
  const money = fmt(settings);
  const views = paycheckViews(data, addDays(today, -31), addDays(today, 45));
  const chosen = (input.paycheckKey && views.find((p) => p.key === input.paycheckKey)) || views.find((p) => p.received && !p.finalized && p.unallocatedCents > 0) || views.find((p) => !p.received && p.expectedDate >= today);
  if (!chosen) return { answer: 'Add your income first: there is no paycheck to plan.', tone: 'unknown', lines: [], missing: ['No income source with a schedule.'], assumptions: [], next: { label: 'Go to the Paycheck Planner', href: '/paycheck?view=income' } };
  const amount = input.amountCents && input.amountCents > 0 ? input.amountCents : null;
  const p = amount ? { ...chosen, amountCents: amount, unallocatedCents: amount - chosen.allocatedCents } : chosen;
  const s = suggestAllocations(data, p, today, { priorityOrder: settings.paycheck.priorityOrder, splitLookaheadDays: settings.paycheck.splitLookaheadDays, goalTypeOrder: settings.paycheck.goalTypeOrder, savingsMode: settings.savings.fundingMode });
  const kind: FigureKind = amount ? 'what_if' : chosen.received ? 'confirmed' : 'expected';
  const lines: GuideLine[] = [{ label: amount ? 'Amount you entered' : chosen.received ? `${chosen.name}, received` : `${chosen.name}, expected ${chosen.expectedDate}`, cents: p.amountCents, kind }];
  const items = s.lines.filter((l) => l.amountCents > 0).map((l) => ({ title: l.label, cents: l.amountCents, detail: l.reason }));
  lines.push({ label: 'Suggested for bills, savings and the rest', cents: s.suggestedCents, kind: 'what_if' }, { label: 'Left without a job', cents: s.leftoverCents, kind: 'what_if' });
  const missing = s.shortfallCents > 0 ? [`Required items need ${money(s.shortfallCents)} more than this paycheck has.`] : [];
  return {
    answer: s.shortfallCents > 0 ? `This paycheck is ${money(s.shortfallCents)} short of what is required before the next one; required items are listed first.` : `A suggestion is ready: ${items.length} ${items.length === 1 ? 'item' : 'items'}, ${money(s.leftoverCents)} left over.`,
    tone: s.shortfallCents > 0 ? 'caution' : 'ok', lines, items, missing,
    assumptions: ['Uses your priority order from the Paycheck Planner. Nothing is set aside until you apply a plan there.'], next: { label: 'Review and apply it in the Paycheck Planner', href: '/paycheck' },
  };
}

// ---------------------------------------------------------------- what happens if my income changes?

/** Regular monthly income from income sources (expected, not certain). */
export function monthlyIncome(data: FinanceData): { cents: Cents; irregular: number } {
  let cents = 0;
  let irregular = 0;
  for (const s of active(data.incomeSources)) {
    if (s.irregular) {
      irregular += 1;
      continue;
    }
    cents += Math.round(((s.amountCents ?? 0) * paysPerYear(s)) / 12);
  }
  return { cents, irregular };
}

export function monthlyCommitments(data: FinanceData, today: ISODate): { cents: Cents; lines: GuideLine[] } {
  const essentials = essentialCosts(data, null, today);
  const subs = active(data.subscriptions).filter((s) => isCharging(s)).reduce((sum, s) => sum + monthlyCost(s), 0);
  return {
    cents: essentials.totalCents + subs,
    lines: [
      { label: 'Bills (monthly)', cents: essentials.billsCents, kind: 'confirmed' },
      { label: 'Minimum debt payments', cents: essentials.debtsCents, kind: 'confirmed' },
      { label: 'Essential spending (budgets or recent average)', cents: essentials.categoriesCents, kind: 'confirmed' },
      { label: 'Subscriptions', cents: subs, kind: 'confirmed' },
    ],
  };
}

export function incomeChange(data: FinanceData, settings: AppSettings, today: ISODate, input: { changePercent?: number | null; newMonthlyCents?: Cents | null }): GuideResult {
  const money = fmt(settings);
  const income = monthlyIncome(data);
  const costs = monthlyCommitments(data, today);
  const missing: string[] = [];
  if (!income.cents) missing.push('No regular income is set up.');
  if (income.irregular) missing.push(`${income.irregular} irregular income ${income.irregular === 1 ? 'source is' : 'sources are'} left out because the amount varies.`);
  const next = input.newMonthlyCents != null && input.newMonthlyCents >= 0 ? input.newMonthlyCents : Math.round(income.cents * (1 + (input.changePercent ?? 0) / 100));
  const before = income.cents - costs.cents;
  const after = next - costs.cents;
  return {
    answer: after >= 0 ? `With ${money(next)} a month, regular costs would still be covered, with ${money(after)} left each month.` : `With ${money(next)} a month, regular costs would be ${money(-after)} more than income each month.`,
    tone: !income.cents ? 'unknown' : after >= 0 ? 'ok' : 'caution',
    lines: [
      { label: 'Regular income now', cents: income.cents, kind: 'expected', note: 'From your income schedules.' },
      ...costs.lines,
      { label: 'Left each month now', cents: before, kind: 'expected' },
      { label: 'Income after the change', cents: next, kind: 'what_if' },
      { label: 'Left each month after the change', cents: after, kind: 'what_if' },
    ],
    missing, assumptions: ['Monthly figures: paychecks per year ÷ 12. Costs are bills, minimum debt payments, essential budgets and subscriptions; everyday extras are not included.'],
  };
}

// ---------------------------------------------------------------- can I increase my debt payments?

export function debtExtra(data: FinanceData, settings: AppSettings, today: ISODate, input: { extraMonthlyCents: Cents }): GuideResult {
  const money = fmt(settings);
  const views = debtViews(data, today);
  const debts = simDebtsFrom(views, today);
  if (!debts.length) return { answer: 'There are no open debts with a balance to work with.', tone: 'unknown', lines: [], missing: ['No debts with a balance.'], assumptions: [] };
  const strategy = data.debtStrategies.find((s) => !s.archived && s.active) ?? null;
  const base = optionsFromStrategy(strategy, today);
  const now = simulatePayoff(debts, base);
  const more = simulatePayoff(debts, { ...base, extraCents: base.extraCents + input.extraMonthlyCents });
  const income = monthlyIncome(data);
  const costs = monthlyCommitments(data, today);
  const room = income.cents - costs.cents;
  const missing: string[] = [];
  if (!income.cents) missing.push('No regular income is set up, so it cannot say whether the extra fits.');
  const unknownRate = views.filter((v) => v.debt.aprBps == null).length;
  if (unknownRate) missing.push(`${unknownRate} ${unknownRate === 1 ? 'debt has' : 'debts have'} no interest rate, so interest may be off.`);
  const saved = now.totalInterestCents - more.totalInterestCents;
  const sooner = now.months != null && more.months != null ? now.months - more.months : null;
  return {
    answer: `${money(input.extraMonthlyCents)} more each month would ${more.debtFreeMonth ? `make you debt-free around ${more.debtFreeMonth}` : 'speed things up'}${sooner ? `, ${sooner} ${sooner === 1 ? 'month' : 'months'} sooner` : ''}, and about ${money(Math.max(0, saved))} less interest. ${income.cents ? (room >= input.extraMonthlyCents ? `Your regular income covers regular costs with ${money(room)} a month to spare.` : `Regular costs already use all but ${money(Math.max(0, room))} of regular income.`) : ''}`.trim(),
    tone: !income.cents ? 'unknown' : room >= input.extraMonthlyCents ? 'ok' : 'caution',
    lines: [
      { label: 'Debt-free estimate now', cents: null, kind: 'expected', note: now.debtFreeMonth ?? 'Not within 50 years at current payments' },
      { label: 'Interest at current payments', cents: now.totalInterestCents, kind: 'expected' },
      { label: 'Extra each month', cents: input.extraMonthlyCents, kind: 'what_if' },
      { label: 'Debt-free estimate with the extra', cents: null, kind: 'what_if', note: more.debtFreeMonth ?? 'Not within 50 years' },
      { label: 'Interest with the extra', cents: more.totalInterestCents, kind: 'what_if' },
      { label: 'Room in the monthly budget now', cents: room, kind: 'expected' },
    ],
    missing, assumptions: [`Uses your repayment plan (${base.method}). Rates stay as they are; new charges are not included.`], next: { label: 'Try more options on the Debt page', href: '/debt?view=simulator' },
  };
}

// ---------------------------------------------------------------- which subscriptions should I review?

export function subscriptionsToReview(data: FinanceData, settings: AppSettings, today: ISODate): GuideResult {
  const money = fmt(settings);
  const scored = active(data.subscriptions).filter((s) => isCharging(s)).map((s: Subscription) => {
    const reasons: string[] = [];
    let score = 0;
    if (s.usage === 'rarely' || s.usage === 'not_lately') { score += 3; reasons.push(s.usage === 'rarely' ? 'used rarely' : 'not used lately'); }
    if (s.importance === 'rare' || s.importance === 'occasional') { score += 2; reasons.push(`you marked it ${s.importance === 'rare' ? 'rarely' : 'occasionally'} important`); }
    const increases = priceChanges(priceHistory(s.id, data.subscriptionPrices)).filter((c) => c.date >= addDays(today, -365) && c.toCents > c.fromCents);
    if (increases.length) { score += 2; reasons.push('the price went up this year'); }
    if (s.status === 'trial') { score += 2; reasons.push('a free trial that will start charging'); }
    const lastReview = data.subscriptionReviews.filter((r) => !r.archived && r.subscriptionId === s.id).map((r) => r.month).sort().pop();
    if (!lastReview || daysBetween(`${lastReview}-01`, today) > 90) { score += 1; reasons.push(lastReview ? 'not reviewed in three months' : 'never reviewed'); }
    return { s, score, reasons, monthly: monthlyCost(s) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || b.monthly - a.monthly);
  const items = scored.slice(0, 5).map((x) => ({ title: x.s.name, cents: x.monthly, detail: `${money(x.monthly)} a month: ${x.reasons.join(', ')}.` }));
  const missing = active(data.subscriptions).filter((s) => isCharging(s) && !s.usage).length;
  return {
    answer: items.length ? `${items.length} ${items.length === 1 ? 'subscription is' : 'subscriptions are'} worth a look, starting with ${items[0].title}.` : 'Nothing stands out: no subscription is marked as rarely used, recently more expensive or overdue for a review.',
    tone: items.length ? 'caution' : 'ok', lines: [{ label: 'Monthly cost of those listed', cents: scored.slice(0, 5).reduce((s, x) => s + x.monthly, 0), kind: 'confirmed' }], items,
    missing: missing ? [`${missing} ${missing === 1 ? 'subscription has' : 'subscriptions have'} no usage noted, so they are judged on price and reviews only.`] : [],
    assumptions: ['Looks at usage and importance you noted, price increases in the last year, free trials and when each was last reviewed. Steady cannot cancel anything.'], next: { label: 'Start the subscription review', href: '/subscriptions' },
  };
}

// ---------------------------------------------------------------- how much should I reserve?

export function reserveFor(data: FinanceData, settings: AppSettings, today: ISODate, input: { amountCents: Cents; date: ISODate; goalId?: string | null }): GuideResult {
  const money = fmt(settings);
  if (!input.date || input.date <= today) return { answer: 'Choose a date after today.', tone: 'unknown', lines: [], missing: ['The date of the expense.'], assumptions: [] };
  const goal = input.goalId ? goalViews(data, today).find((g) => g.goal.id === input.goalId) : null;
  const saved = goal ? goal.savedCents : 0;
  const remaining = Math.max(0, input.amountCents - saved);
  const paydays = allPaydays(data, addDays(today, 1), input.date).length;
  const months = Math.max(1, monthsUntil(today, input.date));
  const lines: GuideLine[] = [
    { label: 'The expense', cents: input.amountCents, kind: 'what_if' },
    ...(goal ? [{ label: `Already saved in ${goal.goal.name}`, cents: saved, kind: 'confirmed' as const }] : []),
    { label: 'Still to set aside', cents: remaining, kind: 'what_if' },
    { label: `Each month (${months} ${months === 1 ? 'month' : 'months'})`, cents: Math.ceil(remaining / months), kind: 'what_if' },
  ];
  if (paydays) lines.push({ label: `Each paycheck (${paydays} before then)`, cents: Math.ceil(remaining / paydays), kind: 'what_if', note: 'Paydays are expected, not certain.' });
  return {
    answer: remaining === 0 ? 'It is already covered by what is saved.' : `Setting aside ${paydays ? `${money(Math.ceil(remaining / paydays))} from each of the next ${paydays} paychecks` : `${money(Math.ceil(remaining / months))} a month`} would cover it by ${input.date}.`,
    tone: remaining === 0 ? 'ok' : 'ok', lines, missing: paydays ? [] : ['No paydays before that date (or no income set up), so only a monthly amount is shown.'],
    assumptions: ['Amounts are rounded up so the total is reached.'], next: { label: 'Make it a planned expense in Savings', href: '/savings?view=sinking' },
  };
}
