// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../test/resetDb';
import { db } from './database';
import { repo } from './repository';
import { getSettings, updateSettings, DEFAULT_SETTINGS } from './settings';
import { ENTITIES } from './entities';
import { initialValues, validateRecord } from './validation';
import { clearAllData, createBackup, createSnapshot, dailySnapshotIfDue, parseBackup, restoreBackup, restoreSnapshot, serializeBackup } from './backup';
import { commitCsvImport, exportTableCsv, previewCsvImport, safeCell } from './csv';
import { countDemoRecords, disableDemoMode, enableDemoMode } from '../demo/demoMode';

const account = (name: string, openingBalanceCents = 1000) => ({ name, type: 'checking' as const, openingBalanceCents, openingDate: '2026-01-01', includeInNetWorth: true });

beforeEach(resetDb);

describe('database starts empty', () => {
  it('contains no records on first run', async () => {
    for (const table of db.tables) expect(await table.count()).toBe(0);
  });
});

describe('repository', () => {
  it('creates records with system fields and logs activity', async () => {
    const created = await repo('accounts').create(account('Everyday'));
    expect(created.id).toBeTruthy();
    expect(created.archived).toBe(0);
    expect(created.isDemo).toBe(0);
    expect(created.createdAt).toBe(created.updatedAt);
    const log = await db.activity.toArray();
    expect(log).toHaveLength(1);
    expect(log[0].label).toBe('Added Everyday');
  });

  it('edits without letting system fields be overwritten', async () => {
    const created = await repo('accounts').create(account('Everyday'));
    const updated = await repo('accounts').update(created.id, { name: 'Main', id: 'hacked', isDemo: 1 } as never);
    expect(updated.name).toBe('Main');
    expect(updated.id).toBe(created.id);
    expect(updated.isDemo).toBe(0);
  });

  it('archives and restores', async () => {
    const created = await repo('accounts').create(account('Old'));
    await repo('accounts').archive(created.id);
    expect(await repo('accounts').list()).toHaveLength(0);
    expect(await repo('accounts').list({ includeArchived: true })).toHaveLength(1);
    const restored = await repo('accounts').restore(created.id);
    expect(restored.archived).toBe(0);
    expect(restored.archivedAt).toBeNull();
  });

  it('deletes, clears links, and can undo including links', async () => {
    const acct = await repo('accounts').create(account('Card'));
    const bill = await repo('bills').create({ name: 'Phone', amountCents: 4500, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-20', accountId: acct.id, autopay: false, isEssential: true });
    expect(await repo('accounts').findReferences(acct.id)).toEqual([{ table: 'bills', label: 'bills', count: 1 }]);

    const deleted = await repo('accounts').delete(acct.id);
    expect(await repo('accounts').get(acct.id)).toBeUndefined();
    expect((await repo('bills').get(bill.id))?.accountId).toBeNull();

    await repo('accounts').undoDelete(deleted);
    expect(await repo('accounts').get(acct.id)).toBeDefined();
    expect((await repo('bills').get(bill.id))?.accountId).toBe(acct.id);
  });

  it('gives a friendly error for a missing record', async () => {
    await expect(repo('accounts').update('nope', { name: 'x' })).rejects.toThrow(/could not be found/);
  });
});

describe('validation', () => {
  it('builds defaults and validates required fields', () => {
    const values = initialValues(ENTITIES.bills);
    expect(values.frequency).toBe('monthly');
    const result = validateRecord(ENTITIES.bills, values);
    expect(result.ok).toBe(false);
    expect(result.errors.name).toBe('Bill name is required.');
  });

  it('coerces form text into stored types', () => {
    const result = validateRecord(ENTITIES.debts, { name: 'Card', debtType: 'Credit card', balanceCents: '1,200.50', minimumPaymentCents: '35', aprBps: '19.99', nextDueDate: '12/20/2026' });
    expect(result.ok).toBe(true);
    expect(result.values).toMatchObject({ debtType: 'credit_card', balanceCents: 120050, minimumPaymentCents: 3500, aprBps: 1999, nextDueDate: '2026-12-20' });
  });

  it('rejects bad values with plain-language messages', () => {
    const result = validateRecord(ENTITIES.bills, { name: 'x', amountCents: '-5', dueDate: 'soon', frequency: 'sometimes' });
    expect(result.errors.amountCents).toMatch(/positive/);
    expect(result.errors.dueDate).toMatch(/valid date/);
    expect(result.errors.frequency).toMatch(/Choose one of/);
  });

  it('every entity definition is internally consistent', () => {
    for (const entity of Object.values(ENTITIES)) {
      const keys = entity.fields.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).toContain(entity.titleField);
      expect(keys).toContain(entity.defaultSort.field);
      for (const field of entity.fields) {
        if (field.type === 'select') expect(field.options?.length).toBeGreaterThan(0);
        if (field.type === 'reference') expect(field.ref && ENTITIES[field.ref]).toBeTruthy();
      }
    }
  });
});

describe('settings', () => {
  it('returns defaults and deep-merges updates', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
    await updateSettings({ theme: 'dark', reminders: { dueSoonDays: 5 } });
    const s = await getSettings();
    expect(s.theme).toBe('dark');
    expect(s.reminders).toEqual({ ...DEFAULT_SETTINGS.reminders, dueSoonDays: 5 });
  });
});

describe('backup and recovery', () => {
  it('round-trips a plain backup', async () => {
    await repo('accounts').create(account('A', 500));
    await updateSettings({ theme: 'dark' });
    const text = await serializeBackup(await createBackup());
    await clearAllData();
    expect(await db.accounts.count()).toBe(0);
    const parsed = await parseBackup(text);
    if (parsed.status !== 'ok') throw new Error('expected ok');
    await restoreBackup(parsed.backup);
    expect((await db.accounts.toArray())[0].name).toBe('A');
    expect((await getSettings()).theme).toBe('dark');
  });

  it('round-trips an encrypted backup and needs the password', async () => {
    await repo('accounts').create(account('Secret account'));
    const text = await serializeBackup(await createBackup(), 'pw-1234');
    expect(text).not.toContain('Secret account');
    expect(await parseBackup(text)).toEqual({ status: 'needs-password' });
    await expect(parseBackup(text, 'wrong')).rejects.toThrow();
    const parsed = await parseBackup(text, 'pw-1234');
    expect(parsed.status).toBe('ok');
  });

  it('rejects files that are not backups without changing data', async () => {
    await repo('accounts').create(account('Keep me'));
    await expect(parseBackup('not json')).rejects.toThrow(/not a Steady backup/);
    await expect(parseBackup('{"app":"other"}')).rejects.toThrow(/not a valid/);
    expect(await db.accounts.count()).toBe(1);
  });

  it('keeps this device lock when restoring', async () => {
    const backup = await createBackup();
    await updateSettings({ lock: { enabled: true, hash: 'h', salt: 's' } });
    await restoreBackup(backup);
    expect((await getSettings()).lock.enabled).toBe(true);
  });

  it('creates recovery points and can go back to one', async () => {
    const a = await repo('accounts').create(account('Before'));
    const snapId = await createSnapshot('test');
    expect(snapId).toBeTruthy();
    await repo('accounts').delete(a.id);
    await restoreSnapshot(snapId!);
    expect((await db.accounts.toArray()).map((x) => x.name)).toEqual(['Before']);
  });

  it('only makes one daily snapshot, and none when empty', async () => {
    expect(await dailySnapshotIfDue()).toBeNull();
    await repo('accounts').create(account('A'));
    expect(await dailySnapshotIfDue()).toBeTruthy();
    expect(await dailySnapshotIfDue()).toBeNull();
  });

  it('prunes old snapshots', async () => {
    await updateSettings({ backup: { keepSnapshots: 3 } });
    await repo('accounts').create(account('A'));
    for (let i = 0; i < 5; i++) await createSnapshot(`s${i}`);
    expect(await db.snapshots.count()).toBe(3);
  });
});

describe('CSV', () => {
  it('neutralises spreadsheet formulas', () => {
    expect(safeCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(safeCell('Rent')).toBe('Rent');
  });

  it('exports with friendly headers and re-imports', async () => {
    const acct = await repo('accounts').create(account('Checking'));
    await repo('bills').create({ name: '=Rent', amountCents: 120000, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-01', accountId: acct.id, autopay: true, isEssential: true });
    const csv = await exportTableCsv('bills');
    expect(csv.split('\r\n')[0]).toContain('Bill name,Expected amount,Next due date,How often');
    expect(csv).toContain("'=Rent,1200.00,2026-12-01,monthly,,,yes,Checking,no,yes");

    await db.bills.clear();
    const preview = await previewCsvImport('bills', csv);
    expect(preview.missingRequired).toEqual([]);
    expect(preview.validCount).toBe(1);
    expect(await commitCsvImport(preview)).toBe(1);
    const [bill] = await db.bills.toArray();
    expect(bill).toMatchObject({ name: '=Rent', amountCents: 120000, accountId: acct.id, autopay: true });
  });

  it('reports row errors and missing columns without saving bad rows', async () => {
    const csv = 'Date,Description,Amount\n12/01/2026,Groceries,45.10\nnot-a-date,Coffee,abc\n';
    const preview = await previewCsvImport('transactions', csv);
    expect(preview.validCount).toBe(1);
    expect(preview.invalidCount).toBe(1);
    expect(preview.rows[1].rowNumber).toBe(3);
    expect(preview.rows[1].errors.join(' ')).toMatch(/valid date/);
    await commitCsvImport(preview);
    const saved = await db.transactions.toArray();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ date: '2026-12-01', amountCents: 4510, kind: 'expense', status: 'cleared' });

    const missing = await previewCsvImport('transactions', 'Description\nx\n');
    expect(missing.missingRequired).toEqual(['Date', 'Amount']);
  });
});

describe('demo mode', () => {
  it('adds tagged sample data and removes only that', async () => {
    const real = await repo('accounts').create(account('My real account'));
    const added = await enableDemoMode();
    expect(added).toBeGreaterThan(10);
    expect(await countDemoRecords()).toBe(added);
    expect((await getSettings()).demoMode).toBe(true);
    expect(await enableDemoMode()).toBe(0); // no duplicates

    // a real record linked to a sample account
    const demoAccount = (await db.accounts.where('isDemo').equals(1).first())!;
    const realBill = await repo('bills').create({ name: 'Real bill', amountCents: 100, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-10', accountId: demoAccount.id, autopay: false, isEssential: true });

    const removed = await disableDemoMode();
    expect(removed).toBe(added);
    expect(await countDemoRecords()).toBe(0);
    expect(await repo('accounts').get(real.id)).toBeDefined();
    expect((await repo('bills').get(realBill.id))?.accountId).toBeNull();
    expect(await db.activity.where('isDemo').equals(1).count()).toBe(0);
    expect((await getSettings()).demoMode).toBe(false);
  });
});
