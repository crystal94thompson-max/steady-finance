import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord, repo } from '../db/repository';
import type { Reminder, ReviewAnswer, ReviewDecision, Subscription, SubscriptionImportance, SubscriptionPrice, SubscriptionReview, SubscriptionStatus, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { addDays, today as todayISO, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import { actionTables, change, DuplicateError, ensureAmount, insert, linkedTransaction, type UndoInfo } from './actions';
import { CHARGING_STATUSES, chargeAmount, followingRenewal, priceHistory } from './subscriptions';

/**
 * Subscription actions. Steady only keeps records: it never contacts a service, never cancels
 * anything for you, and never sends a payment. A subscription is only marked "canceled" when
 * you confirm that you canceled it yourself.
 *
 * Each action runs in one database transaction and returns what is needed to undo it.
 */

function createdOnDate(sub: Pick<Subscription, 'createdAt'>): ISODate {
  return (sub.createdAt ?? new Date().toISOString()).slice(0, 10);
}

// ---------------------------------------------------------------- create

/** Adds a subscription and its first price entry. */
export async function createSubscription(input: Record<string, unknown>, today: ISODate = todayISO()): Promise<Subscription> {
  const result = validateRecord(ENTITIES.subscriptions, input);
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  return db.transaction('rw', db.subscriptions, db.subscriptionPrices, db.activity, async () => {
    const sub = await repo('subscriptions').create({ ...result.values } as never);
    await repo('subscriptionPrices').create(
      { subscriptionId: sub.id, effectiveDate: sub.startDate && sub.startDate <= today ? sub.startDate : today, amountCents: chargeAmount(sub), source: 'setup', isDemo: sub.isDemo } as never,
      { log: false },
    );
    return sub;
  });
}

// ---------------------------------------------------------------- price history

/**
 * Keeps the price history in step with each subscription's current price. A subscription with
 * no history gets its first entry; one whose price was edited gets a new entry dated today.
 * Safe to run any number of times.
 */
export async function ensureSubscriptionPrices(today: ISODate = todayISO()): Promise<number> {
  return db.transaction('rw', db.subscriptions, db.subscriptionPrices, async () => {
    const [subs, prices] = await Promise.all([db.subscriptions.toArray(), db.subscriptionPrices.toArray()]);
    let added = 0;
    for (const sub of subs) {
      if (sub.archived) continue;
      const history = priceHistory(sub.id, prices);
      const latest = history[history.length - 1];
      const amount = chargeAmount(sub);
      if (latest && latest.amountCents === amount) continue;
      const effectiveDate = latest ? (today > latest.effectiveDate ? today : latest.effectiveDate) : sub.startDate && sub.startDate <= today ? sub.startDate : createdOnDate(sub);
      await db.subscriptionPrices.add(buildRecord<SubscriptionPrice>({ subscriptionId: sub.id, effectiveDate, amountCents: amount, source: latest ? 'edit' : 'setup' }, sub.isDemo));
      added++;
    }
    return added;
  });
}

/**
 * Records a new price from a given date. `amountCents` is the base price; taxes and fees are
 * kept unless new ones are given.
 */
export async function changeSubscriptionPrice(input: { subscriptionId: string; amountCents: Cents; feesCents?: Cents | null; effectiveDate: ISODate; source?: SubscriptionPrice['source'] }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const sub = await db.subscriptions.get(input.subscriptionId);
    if (!sub) throw new Error('That subscription could not be found.');
    const feesCents = input.feesCents === undefined ? sub.feesCents ?? null : input.feesCents;
    if (feesCents != null && feesCents < 0) throw new Error('Taxes and fees cannot be below zero.');
    const updated = await change<Subscription>('subscriptions', sub, { amountCents: input.amountCents, feesCents }, previous);
    await insert<SubscriptionPrice>('subscriptionPrices', { subscriptionId: sub.id, effectiveDate: input.effectiveDate, amountCents: chargeAmount(updated), source: input.source ?? 'manual', isDemo: sub.isDemo }, created);
    await logActivity({ action: 'update', table: 'subscriptions', recordId: sub.id, label: `New price for ${sub.name}`, isDemo: sub.isDemo });
    return { label: `Restored the earlier ${sub.name} price`, created, previous };
  });
}

// ---------------------------------------------------------------- charges

export interface SubscriptionChargeInput {
  subscriptionId: string;
  /** The renewal this charge is for (defaults to the next renewal). */
  renewalDate?: ISODate;
  date: ISODate;
  amountCents: Cents;
  accountId?: string | null;
  /** Link a transaction that is already recorded instead of adding a new one. */
  linkTransactionId?: string | null;
  /** When the amount is higher than expected, also record it as the new price. */
  updatePrice?: boolean;
}

/**
 * Records a subscription charge (or links one already recorded) and moves the next renewal date
 * forward. A renewal is never recorded twice. Steady does not make the payment.
 */
export async function recordSubscriptionCharge(input: SubscriptionChargeInput): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const sub = await db.subscriptions.get(input.subscriptionId);
    if (!sub) throw new Error('That subscription could not be found.');
    const renewal = input.renewalDate ?? sub.nextRenewalDate;
    const linked = (await db.transactions.where('linkedId').equals(sub.id).toArray()).filter((t) => !t.archived && t.linkedTable === 'subscriptions');
    if (linked.some((t) => t.linkedDate === renewal)) throw new DuplicateError(`The ${sub.name} charge for ${renewal} is already recorded.`);

    let transactionId: string;
    if (input.linkTransactionId) {
      const tx = await db.transactions.get(input.linkTransactionId);
      if (!tx || tx.archived) throw new Error('That entry could not be found.');
      if (tx.linkedTable && !(tx.linkedTable === 'subscriptions' && tx.linkedId === sub.id && !tx.linkedDate)) {
        throw new DuplicateError('That entry is already linked to something else.');
      }
      await change<Transaction>('transactions', tx, { linkedTable: 'subscriptions', linkedId: sub.id, linkedDate: renewal, categoryId: tx.categoryId ?? sub.categoryId ?? null }, previous);
      transactionId = tx.id;
    } else {
      const tx = await insert<Transaction>('transactions', linkedTransaction({
        date: input.date, description: sub.name, amountCents: input.amountCents, kind: 'expense', accountId: input.accountId ?? sub.accountId ?? null,
        categoryId: sub.categoryId ?? null, linkedTable: 'subscriptions', linkedId: sub.id, linkedDate: renewal,
      }), created);
      transactionId = tx.id;
    }

    const changes: Partial<Subscription> = {};
    if (renewal >= sub.nextRenewalDate) changes.nextRenewalDate = followingRenewal(sub, renewal);
    // The first paid charge after a free trial means it is now a paid subscription.
    if (sub.status === 'trial') changes.status = 'active';
    if (input.updatePrice && input.amountCents !== chargeAmount(sub)) {
      const base = Math.max(0, input.amountCents - Math.max(0, sub.feesCents ?? 0));
      changes.amountCents = base;
      await insert<SubscriptionPrice>('subscriptionPrices', { subscriptionId: sub.id, effectiveDate: input.date, amountCents: input.amountCents, source: 'charge', isDemo: sub.isDemo }, created);
    }
    if (Object.keys(changes).length) await change<Subscription>('subscriptions', sub, changes, previous);
    await logActivity({ action: 'create', table: 'transactions', recordId: transactionId, label: `Recorded ${sub.name} charge`, isDemo: sub.isDemo });
    return { label: `Removed ${sub.name} charge`, created, previous };
  });
}

/** Spending entries that could be a given subscription charge (same amount, close date, not linked yet). */
export async function findSubscriptionCharges(subscriptionId: string, around: ISODate, days = 5): Promise<Transaction[]> {
  const sub = await db.subscriptions.get(subscriptionId);
  if (!sub) return [];
  const rows = await db.transactions.where('date').between(addDays(around, -days), addDays(around, days), true, true).toArray();
  const name = sub.name.toLowerCase();
  return rows
    .filter((t) => !t.archived && t.kind === 'expense' && !t.linkedTable && (t.amountCents === chargeAmount(sub) || t.description.toLowerCase().includes(name)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- status and cancellation

async function updateSub(subscriptionId: string, build: (sub: Subscription) => Partial<Subscription>, label: (sub: Subscription) => string, extra?: (sub: Subscription, created: UndoInfo['created'], previous: UndoInfo['previous']) => Promise<void>): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const sub = await db.subscriptions.get(subscriptionId);
    if (!sub) throw new Error('That subscription could not be found.');
    await change<Subscription>('subscriptions', sub, build(sub), previous);
    if (extra) await extra(sub, created, previous);
    await logActivity({ action: 'update', table: 'subscriptions', recordId: sub.id, label: label(sub), isDemo: sub.isDemo });
    return { label: `Undid: ${label(sub)}`, created, previous };
  });
}

/**
 * Sets a status that needs no extra details. Canceled is not allowed here: use
 * confirmCancellation once you have canceled the service yourself.
 */
export async function setSubscriptionStatus(subscriptionId: string, status: Exclude<SubscriptionStatus, 'cancelled' | 'cancel_scheduled'>): Promise<UndoInfo> {
  return updateSub(subscriptionId, () => ({ status }), (sub) => `${sub.name} marked as ${status === 'considering' ? 'thinking about canceling' : status === 'expired' ? 'ended' : status === 'trial' ? 'free trial' : status}`);
}

async function addFollowUp(sub: Subscription, title: string, dueDate: ISODate, created: UndoInfo['created']): Promise<void> {
  await insert<Reminder>('reminders', { title, dueDate, frequency: 'once', isRequired: true, done: false, linkedTable: 'subscriptions', linkedId: sub.id, notes: '', isDemo: sub.isDemo }, created);
}

export interface ScheduleCancellationInput {
  subscriptionId: string;
  /** When you asked the service to cancel (or plan to). */
  requestedOn?: ISODate | null;
  cancelDeadline?: ISODate | null;
  cancelFeeCents?: Cents | null;
  /** The last charge you expect before it stops. */
  lastChargeDate?: ISODate | null;
  confirmation?: string;
  /** Adds a reminder on this date to check that the cancellation went through. */
  followUpDate?: ISODate | null;
}

/**
 * Notes that a cancellation is planned or requested. The subscription keeps charging until the
 * last expected charge, and is not marked canceled until you confirm it.
 */
export async function scheduleCancellation(input: ScheduleCancellationInput): Promise<UndoInfo> {
  if (input.cancelFeeCents != null && input.cancelFeeCents < 0) throw new Error('The cancellation fee cannot be below zero.');
  return updateSub(
    input.subscriptionId,
    (sub) => ({
      status: 'cancel_scheduled',
      cancelRequestedOn: input.requestedOn ?? sub.cancelRequestedOn ?? null,
      cancelDeadline: input.cancelDeadline !== undefined ? input.cancelDeadline : sub.cancelDeadline ?? null,
      cancelFeeCents: input.cancelFeeCents !== undefined ? input.cancelFeeCents : sub.cancelFeeCents ?? null,
      lastChargeDate: input.lastChargeDate !== undefined ? input.lastChargeDate : sub.lastChargeDate ?? null,
      cancelConfirmation: input.confirmation?.trim() || sub.cancelConfirmation || '',
    }),
    (sub) => `Cancellation scheduled for ${sub.name}`,
    async (sub, created) => {
      if (input.followUpDate) await addFollowUp(sub, `Check that ${sub.name} was canceled`, input.followUpDate, created);
    },
  );
}

export interface ConfirmCancellationInput {
  subscriptionId: string;
  cancelledOn: ISODate;
  confirmation?: string;
  /** Record a cancellation fee you were charged, as a spending entry. */
  feeCents?: Cents | null;
  feeDate?: ISODate | null;
  feeAccountId?: string | null;
}

/**
 * Marks a subscription canceled, only after you confirm you canceled it with the service. Its
 * history (charges, prices, reviews) is kept. Follow-up reminders for it are marked done.
 */
export async function confirmCancellation(input: ConfirmCancellationInput): Promise<UndoInfo> {
  if (input.feeCents != null && input.feeCents < 0) throw new Error('The fee cannot be below zero.');
  return updateSub(
    input.subscriptionId,
    (sub) => ({
      status: 'cancelled', cancelledOn: input.cancelledOn, autoRenew: false,
      cancelConfirmation: input.confirmation?.trim() || sub.cancelConfirmation || '',
      cancelFeeCents: input.feeCents != null ? input.feeCents : sub.cancelFeeCents ?? null,
    }),
    (sub) => `${sub.name} marked as canceled`,
    async (sub, created, previous) => {
      const reminders = (await db.reminders.toArray()).filter((r) => !r.archived && !r.done && r.linkedTable === 'subscriptions' && r.linkedId === sub.id);
      for (const r of reminders) await change<Reminder>('reminders', r, { done: true }, previous);
      if (input.feeCents && input.feeCents > 0) {
        const existing = (await db.transactions.where('linkedId').equals(sub.id).toArray()).find((t) => !t.archived && t.linkedTable === 'subscriptions' && t.description === `${sub.name} cancellation fee`);
        if (!existing) {
          await insert<Transaction>('transactions', linkedTransaction({
            date: input.feeDate ?? input.cancelledOn, description: `${sub.name} cancellation fee`, amountCents: input.feeCents, kind: 'expense',
            accountId: input.feeAccountId ?? sub.accountId ?? null, categoryId: sub.categoryId ?? null, linkedTable: 'subscriptions', linkedId: sub.id, linkedDate: null,
          }), created);
        }
      }
    },
  );
}

/** Starts a paused, canceled or ended subscription again (or stops a planned cancellation). */
export async function reactivateSubscription(subscriptionId: string, nextRenewalDate?: ISODate | null): Promise<UndoInfo> {
  return updateSub(
    subscriptionId,
    () => ({
      status: 'active', autoRenew: true, cancelledOn: null, lastChargeDate: null, cancelRequestedOn: null,
      ...(nextRenewalDate ? { nextRenewalDate } : {}),
    }),
    (sub) => `${sub.name} is active again`,
  );
}

// ---------------------------------------------------------------- monthly review

export interface ReviewInput {
  subscriptionId: string;
  month: string;
  usedRecently?: ReviewAnswer | null;
  meaningfulValue?: ReviewAnswer | null;
  overlaps?: ReviewAnswer | null;
  cheaperPlanFits?: ReviewAnswer | null;
  decision?: ReviewDecision | null;
  importance?: SubscriptionImportance | null;
}

/**
 * Saves a monthly review (one per subscription per month; saving again updates it). Every
 * answer is optional. Choosing "cancel" only marks the subscription as "thinking about
 * canceling"; nothing is canceled. Choosing "keep" clears that again.
 */
export async function saveReview(input: ReviewInput, today: ISODate = todayISO()): Promise<{ review: SubscriptionReview; undo: UndoInfo }> {
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const sub = await db.subscriptions.get(input.subscriptionId);
    if (!sub) throw new Error('That subscription could not be found.');
    const values = {
      usedRecently: input.usedRecently ?? null, meaningfulValue: input.meaningfulValue ?? null, overlaps: input.overlaps ?? null,
      cheaperPlanFits: input.cheaperPlanFits ?? null, decision: input.decision ?? null, importance: input.importance ?? null, reviewedOn: today,
    };
    const existing = await db.subscriptionReviews.where('[subscriptionId+month]').equals([sub.id, input.month]).first();
    const review = existing
      ? await change<SubscriptionReview>('subscriptionReviews', existing, values, previous)
      : await insert<SubscriptionReview>('subscriptionReviews', { subscriptionId: sub.id, month: input.month, ...values, isDemo: sub.isDemo }, created);

    const subChanges: Partial<Subscription> = {};
    if (input.importance && input.importance !== sub.importance) subChanges.importance = input.importance;
    if (input.decision === 'cancel' && CHARGING_STATUSES.includes(sub.status) && sub.status !== 'cancel_scheduled') subChanges.status = 'considering';
    if (input.decision === 'keep' && sub.status === 'considering') subChanges.status = 'active';
    if (Object.keys(subChanges).length) await change<Subscription>('subscriptions', sub, subChanges, previous);
    await logActivity({ action: existing ? 'update' : 'create', table: 'subscriptionReviews', recordId: review.id, label: `Reviewed ${sub.name}`, isDemo: sub.isDemo });
    return { review, undo: { label: `Undid the ${sub.name} review`, created, previous } };
  });
}
