import { logActivity } from '../db/activity';
import { createSnapshot } from '../db/backup';
import type { CsvImportPreview } from '../db/csv';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord, repo } from '../db/repository';
import { getSettings, updateSettings } from '../db/settings';
import type { Attachment, BudgetAdjustment, Category, CategoryRule, PurchaseIdea, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { today as todayISO, type ISODate } from '../lib/dates';
import { createId, nowISO } from '../lib/ids';
import type { Cents } from '../lib/money';
import { actionTables, change, DuplicateError, ensureAmount, findDuplicateTransaction, insert, type UndoInfo } from './actions';
import { loadFinanceData } from './data';
import {
  budgetStatus, DEFAULT_SPENDING_CATEGORIES, refundableCents, reviewReasons, ruleFor, ruleHasConditions, splitProblem, type RuleSuggestion,
} from './spending';

/**
 * Spending actions. Each runs in one database transaction, writes the activity history and
 * returns what is needed to undo it. Nothing here moves real money.
 */

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;

type TxInput = Record<string, unknown>;

/** Fill in a category from an approved rule when the entry has none. Never overrides a choice. */
async function withRules(values: TxInput): Promise<TxInput> {
  if (values.categoryId || !values.description || (values.kind !== 'expense' && values.kind !== undefined)) return values;
  const rules = (await db.categoryRules.toArray()).filter((r) => !r.archived);
  const rule = ruleFor(String(values.description), rules, { amountCents: values.amountCents as number | null, accountId: values.accountId as string | null, notes: values.notes as string | null });
  if (!rule) return values;
  return { ...values, categoryId: rule.categoryId, subcategoryId: values.subcategoryId ?? rule.subcategoryId ?? null, necessity: values.necessity ?? rule.necessity ?? null };
}

function cleanTags(tags: unknown): string[] {
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[,;]/) : [];
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))].slice(0, 20);
}

function validated(input: TxInput): Transaction {
  const result = validateRecord(ENTITIES.transactions, input);
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  // Hidden fields are not part of the generic form: keep what was passed in.
  const keep = ['tags', 'attachments', 'linkedTable', 'linkedId', 'linkedDate', 'splitGroupId', 'refundOfId', 'importBatchId', 'needsReview'];
  const extra = Object.fromEntries(keep.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));
  return { ...(result.values as unknown as Transaction), ...extra, tags: cleanTags(input.tags), notes: String(input.notes ?? '') } as Transaction;
}

/** Remember the categories used most recently (for the quick-entry shortcuts). */
export async function rememberCategory(categoryId: string | null | undefined): Promise<void> {
  if (!categoryId) return;
  const settings = await getSettings();
  const recent = [categoryId, ...settings.spending.recentCategoryIds.filter((id) => id !== categoryId)].slice(0, 6);
  await updateSettings({ spending: { recentCategoryIds: recent } });
}

/** Add a transaction (quick entry or the full form). Duplicates are caught unless the person confirms. */
export async function createTransaction(input: TxInput, options: { allowDuplicate?: boolean } = {}): Promise<{ transaction: Transaction; undo: UndoInfo }> {
  const values = validated(await withRules(input));
  if (values.subcategoryId && !values.categoryId) values.subcategoryId = null;
  if (!options.allowDuplicate && (await findDuplicateTransaction(values))) {
    throw new DuplicateError(`An identical entry (“${values.description}”, same amount and date) is already recorded.`, true);
  }
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const transaction = await insert<Transaction>('transactions', values, created);
    await logActivity({ action: 'create', table: 'transactions', recordId: transaction.id, label: `Added ${transaction.description}`, isDemo: 0 });
    return { transaction, undo: { label: `Removed “${transaction.description}”`, created, previous: [] } };
  });
}

/** Edit a transaction. A part of a split keeps the purchase total: change the split instead. */
export async function updateTransaction(id: string, input: TxInput): Promise<{ transaction: Transaction; undo: UndoInfo }> {
  return db.transaction('rw', actionTables(), async () => {
    const existing = await db.transactions.get(id);
    if (!existing) throw new Error('That entry could not be found.');
    const values = validated({ ...existing, ...input });
    if (existing.splitGroupId && values.amountCents !== existing.amountCents) {
      throw new Error('This is part of a split purchase. Use “Split” to change how the total is divided.');
    }
    if (existing.kind === 'refund' && existing.refundOfId) {
      const original = await db.transactions.get(existing.refundOfId);
      if (original && values.amountCents > refundableCents(original, (await db.transactions.where('refundOfId').equals(original.id).toArray()).filter((t) => t.id !== id))) {
        throw new Error('A refund cannot be more than what is left of the purchase.');
      }
    }
    const previous: UndoInfo['previous'] = [];
    const transaction = await change<Transaction>('transactions', existing, { ...values, id: existing.id }, previous);
    await logActivity({ action: 'update', table: 'transactions', recordId: id, label: `Edited ${transaction.description}`, isDemo: existing.isDemo });
    return { transaction, undo: { label: `Undid changes to “${existing.description}”`, created: [], previous } };
  });
}

/** What deleting would affect, or a reason it should be undone elsewhere instead. */
export async function deleteCheck(id: string): Promise<{ blockedBy?: string; parts: Transaction[]; refunds: Transaction[] }> {
  const tx = await db.transactions.get(id);
  if (!tx) throw new Error('That entry could not be found.');
  const billPayment = (await db.billPayments.where('transactionId').equals(id).toArray()).find((p) => !p.archived);
  if (billPayment) return { blockedBy: 'This entry is a bill payment. To remove it, undo the payment from Bills so the bill shows as unpaid again.', parts: [], refunds: [] };
  const debtPayment = (await db.debtPayments.where('transactionId').equals(id).toArray()).find((p) => !p.archived);
  if (debtPayment) return { blockedBy: 'This entry is a debt payment. Undo it right after recording, or edit the debt’s balance.', parts: [], refunds: [] };
  const contribution = (await db.goalContributions.where('transactionId').equals(id).toArray()).find((p) => !p.archived);
  if (contribution) return { blockedBy: 'This entry is a savings contribution. Remove it from the goal instead.', parts: [], refunds: [] };
  const recon = (await db.reconciliations.where('adjustmentTransactionId').equals(id).toArray()).find((r) => !r.archived);
  if (recon) return { blockedBy: 'This entry is a balance correction from checking an account. It stays so the history matches the bank.', parts: [], refunds: [] };
  const parts = tx.splitGroupId ? (await db.transactions.where('splitGroupId').equals(tx.splitGroupId).toArray()).filter((t) => !t.archived) : [tx];
  const ids = new Set(parts.map((p) => p.id));
  const refunds = (await db.transactions.toArray()).filter((t) => !t.archived && t.refundOfId && ids.has(t.refundOfId));
  return { parts, refunds };
}

/**
 * Delete a transaction (every part, for a split purchase). Refunds of it stay, keeping the
 * category they were given. Entries that belong to a bill, debt or savings payment are refused.
 */
export async function deleteTransaction(id: string): Promise<UndoInfo> {
  const check = await deleteCheck(id);
  if (check.blockedBy) throw new Error(check.blockedBy);
  return db.transaction('rw', actionTables(), async () => {
    const previous: UndoInfo['previous'] = [];
    for (const refund of check.refunds) await change<Transaction>('transactions', refund, { refundOfId: null, categoryId: refund.categoryId ?? null }, previous);
    for (const part of check.parts) {
      previous.push({ table: 'transactions', record: { ...part } });
      await db.transactions.delete(part.id);
    }
    // Subscription charges and purchases from the wait list stay, without the link.
    for (const idea of (await db.purchaseIdeas.toArray()).filter((i) => i.transactionId && check.parts.some((p) => p.id === i.transactionId))) {
      await change<PurchaseIdea>('purchaseIdeas', idea, { transactionId: null }, previous);
    }
    const label = check.parts[0]?.description ?? 'entry';
    await logActivity({ action: 'delete', table: 'transactions', recordId: id, label: `Deleted ${label}${check.parts.length > 1 ? ` (${check.parts.length} parts)` : ''}`, isDemo: check.parts[0]?.isDemo ?? 0 });
    return { label: `Brought back “${label}”`, created: [], previous };
  });
}

export interface SplitPart {
  amountCents: Cents | null;
  categoryId?: string | null;
  subcategoryId?: string | null;
  necessity?: Transaction['necessity'];
  notes?: string;
}

/**
 * Split one purchase across categories. The parts share a split id and always add up to the
 * original amount, so account balances do not change. Splitting a split again replaces its parts.
 */
export async function splitTransaction(id: string, parts: SplitPart[]): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const tx = await db.transactions.get(id);
    if (!tx) throw new Error('That entry could not be found.');
    if (tx.kind !== 'expense') throw new Error('Only purchases can be split.');
    const existing = tx.splitGroupId ? (await db.transactions.where('splitGroupId').equals(tx.splitGroupId).toArray()).filter((t) => !t.archived) : [tx];
    const total = existing.reduce((sum, t) => sum + t.amountCents, 0);
    const problem = splitProblem(total, parts);
    if (problem) throw new Error(problem);
    const groupId = tx.splitGroupId ?? tx.id;
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const first = existing[0];
    const base = { ...first };
    for (const extra of existing.slice(1)) {
      previous.push({ table: 'transactions', record: { ...extra } });
      await db.transactions.delete(extra.id);
    }
    const [head, ...rest] = parts;
    await change<Transaction>('transactions', first, {
      amountCents: head.amountCents!, categoryId: head.categoryId ?? null, subcategoryId: head.subcategoryId ?? null, necessity: head.necessity ?? first.necessity ?? null,
      notes: head.notes ?? first.notes ?? '', splitGroupId: groupId,
    }, previous);
    for (const part of rest) {
      const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = base;
      await insert<Transaction>('transactions', {
        ...copy, amountCents: part.amountCents!, categoryId: part.categoryId ?? null, subcategoryId: part.subcategoryId ?? null, necessity: part.necessity ?? base.necessity ?? null,
        notes: part.notes ?? '', splitGroupId: groupId, attachments: [], refundOfId: null,
      }, created);
    }
    await logActivity({ action: 'update', table: 'transactions', recordId: first.id, label: `Split ${first.description} into ${parts.length} parts`, isDemo: first.isDemo });
    return { label: `Undid split of “${first.description}”`, created, previous };
  });
}

/** Put a split purchase back together as one entry (in the first part's category). */
export async function unsplitTransaction(id: string): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const tx = await db.transactions.get(id);
    if (!tx?.splitGroupId) throw new Error('This entry is not split.');
    const parts = (await db.transactions.where('splitGroupId').equals(tx.splitGroupId).toArray()).filter((t) => !t.archived).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const previous: UndoInfo['previous'] = [];
    const total = parts.reduce((s, p) => s + p.amountCents, 0);
    for (const p of parts.slice(1)) {
      previous.push({ table: 'transactions', record: { ...p } });
      await db.transactions.delete(p.id);
    }
    await change<Transaction>('transactions', parts[0], { amountCents: total, splitGroupId: null }, previous);
    await logActivity({ action: 'update', table: 'transactions', recordId: parts[0].id, label: `Joined ${parts[0].description} back into one entry`, isDemo: parts[0].isDemo });
    return { label: `Split “${parts[0].description}” again`, created: [], previous };
  });
}

/** Copy a transaction to a new date (today by default). Links to bills, splits and imports are not copied. */
export async function duplicateTransaction(id: string, options: { date?: ISODate; allowDuplicate?: boolean } = {}): Promise<{ transaction: Transaction; undo: UndoInfo }> {
  const tx = await db.transactions.get(id);
  if (!tx) throw new Error('That entry could not be found.');
  const { id: _i, createdAt: _c, updatedAt: _u, archived: _a, archivedAt: _aa, isDemo: _d, ...copy } = tx;
  return createTransaction({
    ...copy, date: options.date ?? todayISO(), status: 'cleared', splitGroupId: null, refundOfId: null, importBatchId: null, needsReview: false,
    linkedTable: null, linkedId: null, linkedDate: null, attachments: [],
  }, { allowDuplicate: options.allowDuplicate });
}

/**
 * Record a refund for a purchase. The refund goes to the purchase's category (and subcategory),
 * so it reduces spending there, and back to the same account unless another is chosen.
 */
export async function refundTransaction(id: string, input: { amountCents: Cents; date?: ISODate; accountId?: string | null; status?: Transaction['status']; notes?: string }): Promise<{ transaction: Transaction; undo: UndoInfo }> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', actionTables(), async () => {
    const original = await db.transactions.get(id);
    if (!original) throw new Error('That purchase could not be found.');
    if (original.kind !== 'expense') throw new Error('Refunds can only be recorded for purchases.');
    const left = refundableCents(original, await db.transactions.where('refundOfId').equals(original.id).toArray());
    if (left <= 0) throw new Error('This purchase has already been refunded in full.');
    if (input.amountCents > left) throw new Error(`A refund cannot be more than what is left of the purchase (${(left / 100).toFixed(2)}).`);
    const accountId = input.accountId ?? original.accountId ?? null;
    if (!accountId) throw new Error('Choose the account the refund goes to.');
    const created: UndoInfo['created'] = [];
    const transaction = await insert<Transaction>('transactions', {
      date: input.date ?? todayISO(), description: `Refund: ${original.description}`, amountCents: input.amountCents, kind: 'refund', accountId, transferAccountId: null,
      categoryId: original.categoryId ?? null, subcategoryId: original.subcategoryId ?? null, status: input.status ?? 'cleared', refundOfId: original.id,
      necessity: original.necessity ?? null, planned: original.planned ?? null, tags: original.tags ?? [], notes: input.notes ?? '',
    }, created);
    await logActivity({ action: 'create', table: 'transactions', recordId: transaction.id, label: `Refund for ${original.description}`, isDemo: original.isDemo });
    return { transaction, undo: { label: `Removed refund for “${original.description}”`, created, previous: [] } };
  });
}

// ---------------------------------------------------------------- bulk entry and import

export interface BulkResult {
  added: Transaction[];
  /** Row numbers (1-based) skipped as duplicates. */
  duplicates: number[];
  errors: Array<{ row: number; message: string }>;
  undo: UndoInfo;
}

/**
 * Add several transactions at once. Rows with problems are reported and nothing is saved until
 * they are fixed. Rows that match an existing entry, or an earlier row, are skipped unless allowed.
 */
export async function bulkAddTransactions(rows: TxInput[], options: { allowDuplicates?: boolean } = {}): Promise<BulkResult> {
  const errors: BulkResult['errors'] = [];
  const values: Array<{ row: number; tx: Transaction }> = [];
  for (const [i, row] of rows.entries()) {
    try {
      values.push({ row: i + 1, tx: validated(await withRules(row)) });
    } catch (e) {
      errors.push({ row: i + 1, message: e instanceof Error ? e.message : 'This row could not be read.' });
    }
  }
  if (errors.length) return { added: [], duplicates: [], errors, undo: { label: '', created: [], previous: [] } };
  const duplicates: number[] = [];
  const seen = new Set<string>();
  const key = (t: Transaction) => [t.date, t.amountCents, t.kind, t.accountId ?? '', t.description.trim().toLowerCase()].join('|');
  const toAdd: Transaction[] = [];
  for (const { row, tx } of values) {
    const k = key(tx);
    if (!options.allowDuplicates && (seen.has(k) || (await findDuplicateTransaction(tx)))) duplicates.push(row);
    else toAdd.push(tx);
    seen.add(k);
  }
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const added: Transaction[] = [];
    for (const tx of toAdd) added.push(await insert<Transaction>('transactions', tx, created));
    if (added.length) await logActivity({ action: 'create', table: 'transactions', recordId: null, label: `Added ${added.length} transactions`, isDemo: 0 });
    return { added, duplicates, errors, undo: { label: `Removed ${added.length} transactions`, created, previous: [] } };
  });
}

/**
 * Save the rows of a transaction CSV preview. Imported entries go to the review inbox, approved
 * rules fill in missing categories, and rows that look like saved entries are skipped unless chosen.
 */
export async function importTransactions(preview: CsvImportPreview, options: { includeDuplicates?: boolean } = {}): Promise<{ count: number; batchId: string }> {
  if (preview.table !== 'transactions') throw new Error('This file is not a transaction file.');
  const rows = preview.rows.filter((r) => r.errors.every((e) => e.startsWith('Note — ')) && (options.includeDuplicates || !r.duplicateOf));
  const batchId = createId();
  if (!rows.length) return { count: 0, batchId };
  await createSnapshot('Before importing transactions from CSV', { force: true });
  const rules = (await db.categoryRules.toArray()).filter((r) => !r.archived);
  await db.transaction('rw', db.transactions, db.activity, async () => {
    const records = rows.map((r) => {
      const values = { ...r.values } as Record<string, unknown>;
      const rule = !values.categoryId && values.kind === 'expense' ? ruleFor(String(values.description ?? ''), rules, { amountCents: values.amountCents as number | null, accountId: values.accountId as string | null, notes: values.notes as string | null }) : undefined;
      if (rule) Object.assign(values, { categoryId: rule.categoryId, subcategoryId: rule.subcategoryId ?? null, necessity: values.necessity ?? rule.necessity ?? null });
      return buildRecord<Transaction>({ ...values, tags: [], notes: String(values.notes ?? ''), importBatchId: batchId, needsReview: true });
    });
    await db.transactions.bulkAdd(records);
    await logActivity({ action: 'import', table: 'transactions', recordId: null, label: `Imported ${records.length} transactions to review`, isDemo: 0 });
  });
  return { count: rows.length, batchId };
}

// ---------------------------------------------------------------- review

/** Mark entries as reviewed, optionally setting their category (bulk categorize). */
export async function reviewTransactions(ids: string[], changes: Partial<Pick<Transaction, 'categoryId' | 'subcategoryId' | 'necessity' | 'planned' | 'accountId'>> = {}): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const previous: UndoInfo['previous'] = [];
    for (const id of ids) {
      const tx = await db.transactions.get(id);
      if (!tx) continue;
      const set = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      if ('categoryId' in set && !('subcategoryId' in set)) set.subcategoryId = null;
      await change<Transaction>('transactions', tx, { ...set, needsReview: false }, previous);
    }
    await logActivity({ action: 'update', table: 'transactions', recordId: null, label: `Reviewed ${ids.length} ${ids.length === 1 ? 'entry' : 'entries'}`, isDemo: 0 });
    return { label: `Undid review of ${ids.length} ${ids.length === 1 ? 'entry' : 'entries'}`, created: [], previous };
  });
}

/** An imported entry that is really a transfer or card repayment: it stops counting as a purchase. */
export async function markAsTransfer(id: string, transferAccountId: string | null): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const tx = await db.transactions.get(id);
    if (!tx) throw new Error('That entry could not be found.');
    if (!tx.accountId) throw new Error('Choose the account the money left first.');
    if (transferAccountId === tx.accountId) throw new Error('Choose a different account.');
    const previous: UndoInfo['previous'] = [];
    await change<Transaction>('transactions', tx, { kind: 'transfer', transferAccountId, categoryId: null, subcategoryId: null, needsReview: false }, previous);
    await logActivity({ action: 'update', table: 'transactions', recordId: id, label: `Marked ${tx.description} as a transfer`, isDemo: tx.isDemo });
    return { label: `Undid transfer for “${tx.description}”`, created: [], previous };
  });
}

/** Flag an entry to finish later (it waits in the review inbox). */
export async function flagForReview(id: string): Promise<void> {
  await repo('transactions').update(id, { needsReview: true } as never);
}

/**
 * Create an automatic rule — only ever called when the person approves one. Optionally applies
 * it to entries in the inbox that have no category yet.
 */
export async function approveRule(input: RuleSuggestion & { matchType?: CategoryRule['matchType']; subcategoryId?: string | null; necessity?: CategoryRule['necessity']; descriptionMatch?: string | null; minAmountCents?: number | null; maxAmountCents?: number | null; accountId?: string | null }, options: { applyToInbox?: boolean } = {}): Promise<{ rule: CategoryRule; applied: number; undo: UndoInfo }> {
  const conditions = { descriptionMatch: input.descriptionMatch?.trim() || null, minAmountCents: input.minAmountCents ?? null, maxAmountCents: input.maxAmountCents ?? null, accountId: input.accountId || null };
  if (!input.match.trim() && !ruleHasConditions(conditions)) throw new Error('Enter the text to look for in the merchant name, or another condition.');
  if (conditions.minAmountCents != null && conditions.maxAmountCents != null && conditions.minAmountCents > conditions.maxAmountCents) throw new Error('The lowest amount is more than the highest amount.');
  if (!input.categoryId) throw new Error('Choose a category for the rule.');
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const rule = await insert<CategoryRule>('categoryRules', {
      match: input.match.trim(), matchType: input.matchType ?? 'contains', ...conditions, appliedCount: 0, categoryId: input.categoryId, subcategoryId: input.subcategoryId ?? null, necessity: input.necessity ?? null, enabled: true, notes: '',
    }, created);
    let applied = 0;
    if (options.applyToInbox) {
      for (const tx of await db.transactions.toArray()) {
        if (tx.archived || tx.categoryId || tx.kind !== 'expense' || !reviewReasons(tx).length || ruleFor(tx.description, [rule], tx) === undefined) continue;
        await change<Transaction>('transactions', tx, { categoryId: rule.categoryId, subcategoryId: rule.subcategoryId ?? null }, previous);
        applied += 1;
      }
    }
    const name = rule.match || rule.descriptionMatch || 'entries';
    await logActivity({ action: 'create', table: 'categoryRules', recordId: rule.id, label: `Added a rule for “${name}”`, isDemo: 0 });
    return { rule, applied, undo: { label: `Removed the rule for “${name}”`, created, previous } };
  });
}

export async function dismissRuleSuggestion(match: string): Promise<void> {
  const settings = await getSettings();
  await updateSettings({ spending: { dismissedRules: [...new Set([...settings.spending.dismissedRules, match.toLowerCase()])] } });
}

// ---------------------------------------------------------------- receipts

export async function addReceipt(transactionId: string, file: { name: string; type: string; size: number; dataUrl: string }): Promise<Attachment> {
  if (file.size > MAX_RECEIPT_BYTES) throw new Error('That file is larger than 2 MB. Try a smaller photo or a PDF.');
  const tx = await db.transactions.get(transactionId);
  if (!tx) throw new Error('That entry could not be found.');
  const attachment: Attachment = { id: createId(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUrl: file.dataUrl, addedAt: nowISO() };
  await repo('transactions').update(transactionId, { attachments: [...(tx.attachments ?? []), attachment] } as never);
  return attachment;
}

export async function removeReceipt(transactionId: string, attachmentId: string): Promise<void> {
  const tx = await db.transactions.get(transactionId);
  if (!tx) throw new Error('That entry could not be found.');
  await repo('transactions').update(transactionId, { attachments: (tx.attachments ?? []).filter((a) => a.id !== attachmentId) } as never);
}

// ---------------------------------------------------------------- categories

/** Add any of the suggested starting categories that do not exist yet. No budgets are set. */
export async function addDefaultCategories(): Promise<number> {
  const existing = await db.categories.toArray();
  const names = new Set(existing.filter((c) => c.kind === 'expense').map((c) => c.name.trim().toLowerCase()));
  const order = existing.reduce((max, c) => Math.max(max, c.sortOrder ?? 0), 0);
  const missing = DEFAULT_SPENDING_CATEGORIES.filter((d) => !names.has(d.name.toLowerCase()));
  if (!missing.length) return 0;
  await repo('categories').bulkCreate(missing.map((d, i) => ({
    name: d.name, kind: 'expense', color: d.color, isEssential: d.isEssential, sortOrder: order + i + 1, budgetCents: null, budgetPeriod: 'monthly', rollover: false, parentId: null, notes: '',
  })) as never, { label: `Added ${missing.length} suggested categories` });
  return missing.length;
}

export async function createCategory(input: Partial<Category> & { name: string }): Promise<Category> {
  const name = input.name.trim();
  if (!name) throw new Error('Give the category a name.');
  const all = await db.categories.toArray();
  const siblings = all.filter((c) => !c.archived && (c.parentId ?? null) === (input.parentId ?? null) && c.kind === (input.kind ?? 'expense'));
  if (siblings.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())) throw new Error(`There is already a category called “${name}” here.`);
  return repo('categories').create({
    kind: 'expense', budgetPeriod: 'monthly', rollover: false, budgetCents: null, color: null, isEssential: false, notes: '', ...input, name, parentId: input.parentId ?? null,
    sortOrder: Math.max(0, ...siblings.map((c) => c.sortOrder ?? 0)) + 1,
  } as never);
}

/** Move a category up or down among its siblings. */
export async function moveCategory(id: string, direction: -1 | 1): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    const cat = await db.categories.get(id);
    if (!cat) return;
    const siblings = (await db.categories.toArray())
      .filter((c) => !c.archived && c.kind === cat.kind && (c.parentId ?? null) === (cat.parentId ?? null))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
    const index = siblings.findIndex((c) => c.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    [siblings[index], siblings[target]] = [siblings[target], siblings[index]];
    const now = nowISO();
    for (const [i, c] of siblings.entries()) if (c.sortOrder !== i) await db.categories.put({ ...c, sortOrder: i, updatedAt: now });
  });
}

/** Archive a category and its subcategories. Past transactions keep their category. */
export async function archiveCategory(id: string): Promise<UndoInfo> {
  return db.transaction('rw', actionTables(), async () => {
    const cat = await db.categories.get(id);
    if (!cat) throw new Error('That category could not be found.');
    const previous: UndoInfo['previous'] = [];
    const now = nowISO();
    const family = [cat, ...(await db.categories.where('parentId').equals(id).toArray()).filter((c) => !c.archived)];
    for (const c of family) await change<Category>('categories', c, { archived: 1, archivedAt: now }, previous);
    for (const r of (await db.categoryRules.toArray()).filter((r) => !r.archived && family.some((c) => c.id === r.categoryId))) {
      await change<CategoryRule>('categoryRules', r, { enabled: false }, previous);
    }
    await logActivity({ action: 'archive', table: 'categories', recordId: id, label: `Archived ${cat.name}`, isDemo: cat.isDemo });
    return { label: `Brought back ${cat.name}`, created: [], previous };
  });
}

// ---------------------------------------------------------------- budgets

/**
 * Move budget from one category to another for the period containing `date`. With no "from"
 * category, it adds to the budget; with no "to" category, it lowers it. Every move is kept.
 */
export async function moveBudget(input: { fromCategoryId?: string | null; toCategoryId?: string | null; amountCents: Cents; date?: ISODate; reason?: string; weekStartsOn?: 0 | 1 }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  if (!input.fromCategoryId && !input.toCategoryId) throw new Error('Choose where the budget moves from or to.');
  if (input.fromCategoryId && input.fromCategoryId === input.toCategoryId) throw new Error('Choose two different categories.');
  const date = input.date ?? todayISO();
  if (input.fromCategoryId) {
    const data = await loadFinanceData();
    const from = data.categories.find((c) => c.id === input.fromCategoryId);
    if (!from) throw new Error('That category could not be found.');
    const settings = await getSettings();
    const status = budgetStatus(from, data, { today: todayISO(), weekStartsOn: input.weekStartsOn ?? settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps }, date);
    if (input.amountCents > Math.max(0, status.remainingCents)) {
      throw new Error(`${from.name} has ${(Math.max(0, status.remainingCents) / 100).toFixed(2)} left this period, so up to that much can be moved.`);
    }
  }
  return db.transaction('rw', actionTables(), async () => {
    const created: UndoInfo['created'] = [];
    const adj = await insert<BudgetAdjustment>('budgetAdjustments', {
      date: todayISO(), periodDate: date, fromCategoryId: input.fromCategoryId ?? null, toCategoryId: input.toCategoryId ?? null, amountCents: input.amountCents, reason: input.reason?.trim() ?? '', notes: '',
    }, created);
    await logActivity({ action: 'create', table: 'budgetAdjustments', recordId: adj.id, label: 'Moved budget between categories', isDemo: 0 });
    return { label: 'Undid budget move', created, previous: [] };
  });
}

// ---------------------------------------------------------------- purchases to think about

export async function savePurchaseIdea(input: Omit<Partial<PurchaseIdea>, 'priceCents'> & { item: string; priceCents: Cents | null; waitHours: number }, id?: string): Promise<PurchaseIdea> {
  if (!input.item.trim()) throw new Error('What are you thinking of buying?');
  if (input.priceCents === null || input.priceCents < 0) throw new Error('Enter the price, like 49.99.');
  if (!Number.isFinite(input.waitHours) || input.waitHours < 0) throw new Error('Choose a waiting period.');
  if (id) return repo('purchaseIdeas').update(id, { ...input, item: input.item.trim() } as never);
  return repo('purchaseIdeas').create({
    status: 'waiting', waitStartedAt: nowISO(), answers: {}, reason: '', link: '', notes: '', ...input, item: input.item.trim(), priceCents: input.priceCents,
  } as never);
}

export async function decidePurchase(id: string, status: 'skipped' | 'waiting'): Promise<PurchaseIdea> {
  return repo('purchaseIdeas').update(id, { status, decidedOn: status === 'waiting' ? null : todayISO() } as never);
}

/**
 * Record the purchase as a transaction. Always allowed, at any point in the waiting period:
 * the wait list is a tool to think with, never a block.
 */
export async function buyPurchaseIdea(id: string, input: { amountCents: Cents; accountId: string | null; date?: ISODate; categoryId?: string | null; allowDuplicate?: boolean }): Promise<{ transaction: Transaction; undo: UndoInfo }> {
  const idea = await db.purchaseIdeas.get(id);
  if (!idea) throw new Error('That item could not be found.');
  const { transaction, undo } = await createTransaction({
    date: input.date ?? todayISO(), description: idea.item, amountCents: input.amountCents, kind: 'expense', accountId: input.accountId, categoryId: input.categoryId ?? idea.categoryId ?? null,
    status: 'cleared', planned: idea.waitHours > 0 ? 'planned' : null, notes: idea.reason ?? '',
  }, { allowDuplicate: input.allowDuplicate });
  await db.transaction('rw', actionTables(), async () => {
    const fresh = await db.purchaseIdeas.get(id);
    if (fresh) await change<PurchaseIdea>('purchaseIdeas', fresh, { status: 'bought', decidedOn: transaction.date, transactionId: transaction.id }, undo.previous);
  });
  return { transaction, undo };
}
