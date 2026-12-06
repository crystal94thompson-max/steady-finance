import { z } from 'zod';
import { decryptText, encryptText, type EncryptedPayload } from '../lib/crypto';
import { createId, nowISO } from '../lib/ids';
import { logActivity } from './activity';
import { BACKUP_TABLES, db, RECORD_TABLES, SCHEMA_VERSION, type BackupTableName } from './database';
import { getSettings, updateSettings, type AppSettings } from './settings';

export const BACKUP_APP_ID = 'steady-finance';
export const BACKUP_FORMAT = 1;

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  format: number;
  schemaVersion: number;
  exportedAt: string;
  tables: Partial<Record<BackupTableName, unknown[]>>;
}

export interface EncryptedBackupFile extends EncryptedPayload {
  app: typeof BACKUP_APP_ID;
  format: number;
  encrypted: true;
}

const recordShape = z.object({ id: z.string().min(1) }).passthrough();

const backupSchema = z.object({
  app: z.literal(BACKUP_APP_ID),
  format: z.number().int().min(1),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string(),
  tables: z.object({
    ...Object.fromEntries(RECORD_TABLES.map((t) => [t, z.array(recordShape).optional()])),
    activity: z.array(recordShape).optional(),
    settings: z.array(z.object({ key: z.string(), value: z.unknown() })).optional(),
  }),
});

const encryptedSchema = z.object({
  app: z.literal(BACKUP_APP_ID),
  format: z.number(),
  encrypted: z.literal(true),
  kdf: z.object({ name: z.literal('PBKDF2'), hash: z.literal('SHA-256'), iterations: z.number().int().positive(), salt: z.string() }),
  cipher: z.object({ name: z.literal('AES-GCM'), iv: z.string() }),
  data: z.string(),
});

export async function createBackup(): Promise<BackupFile> {
  const tables: BackupFile['tables'] = {};
  await db.transaction('r', BACKUP_TABLES.map((t) => db.table(t)), async () => {
    for (const name of BACKUP_TABLES) tables[name] = await db.table(name).toArray();
  });
  return { app: BACKUP_APP_ID, format: BACKUP_FORMAT, schemaVersion: SCHEMA_VERSION, exportedAt: nowISO(), tables };
}

export function countRecords(backup: BackupFile): number {
  return RECORD_TABLES.reduce((total, t) => total + (backup.tables[t]?.length ?? 0), 0);
}

export async function serializeBackup(backup: BackupFile, password?: string): Promise<string> {
  const json = JSON.stringify(backup);
  if (!password) return JSON.stringify(backup, null, 2);
  const payload = await encryptText(json, password);
  const file: EncryptedBackupFile = { app: BACKUP_APP_ID, format: BACKUP_FORMAT, encrypted: true, ...payload };
  return JSON.stringify(file, null, 2);
}

export type ParsedBackup = { status: 'ok'; backup: BackupFile } | { status: 'needs-password' };

/** Read a backup file's text. Encrypted files need a password. Throws a friendly error for invalid files. */
export async function parseBackup(text: string, password?: string): Promise<ParsedBackup> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Steady backup (it could not be read as JSON).');
  }
  const encrypted = encryptedSchema.safeParse(raw);
  if (encrypted.success) {
    if (!password) return { status: 'needs-password' };
    raw = JSON.parse(await decryptText(encrypted.data, password));
  }
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) throw new Error('This file is not a valid Steady backup. No changes were made.');
  if (parsed.data.schemaVersion > SCHEMA_VERSION) {
    throw new Error('This backup was made by a newer version of Steady. Please update the app first.');
  }
  return { status: 'ok', backup: parsed.data as BackupFile };
}

/**
 * Replace all data with a backup. A recovery point is saved first, and the whole
 * restore happens in one transaction, so it either fully succeeds or changes nothing.
 * The app lock on this device is kept as it is.
 */
export async function restoreBackup(backup: BackupFile, options: { snapshotReason?: string | false } = {}): Promise<void> {
  if (options.snapshotReason !== false) await createSnapshot(options.snapshotReason ?? 'Before restoring a backup', { force: true });
  const currentLock = (await getSettings()).lock;
  await db.transaction('rw', BACKUP_TABLES.map((t) => db.table(t)), async () => {
    for (const name of BACKUP_TABLES) {
      await db.table(name).clear();
      const rows = backup.tables[name];
      if (rows?.length) await db.table(name).bulkPut(rows);
    }
  });
  await updateSettings({ lock: currentLock });
  await logActivity({ action: 'restore-backup', table: 'all', recordId: null, label: `Restored data from a backup made ${backup.exportedAt.slice(0, 10)}` });
}

// ---------- Recovery points (automatic snapshots kept on this device) ----------

export async function createSnapshot(reason: string, options: { force?: boolean } = {}): Promise<string | null> {
  const settings = await getSettings();
  if (!settings.backup.autoSnapshots && !options.force) return null;
  const backup = await createBackup();
  const recordCount = countRecords(backup);
  if (recordCount === 0 && !options.force) return null;
  const id = createId();
  await db.snapshots.add({ id, createdAt: nowISO(), reason, recordCount, data: JSON.stringify(backup) });
  await pruneSnapshots(settings.backup.keepSnapshots);
  await updateSettings({ backup: { lastSnapshotAt: nowISO() } });
  return id;
}

export async function pruneSnapshots(keep: number): Promise<void> {
  const all = await db.snapshots.orderBy('createdAt').reverse().primaryKeys();
  if (all.length > keep) await db.snapshots.bulkDelete(all.slice(keep));
}

/** Called on app start: one automatic recovery point per day, only when there is data. */
export async function dailySnapshotIfDue(settings?: AppSettings): Promise<string | null> {
  const current = settings ?? (await getSettings());
  if (!current.backup.autoSnapshots) return null;
  const last = current.backup.lastSnapshotAt;
  if (last && last.slice(0, 10) === nowISO().slice(0, 10)) return null;
  return createSnapshot('Daily automatic recovery point');
}

export async function restoreSnapshot(id: string): Promise<void> {
  const snapshot = await db.snapshots.get(id);
  if (!snapshot) throw new Error('That recovery point could not be found.');
  const parsed = await parseBackup(snapshot.data);
  if (parsed.status !== 'ok') throw new Error('That recovery point could not be read.');
  await restoreBackup(parsed.backup, { snapshotReason: 'Before going back to a recovery point' });
}

/** Erase everything except recovery points (unless asked) and this device's lock. */
export async function clearAllData(options: { keepSnapshots?: boolean } = {}): Promise<void> {
  await createSnapshot('Before clearing all data', { force: true });
  const lock = (await getSettings()).lock;
  const tables = options.keepSnapshots === false ? [...BACKUP_TABLES, 'snapshots'] : [...BACKUP_TABLES];
  await db.transaction('rw', tables.map((t) => db.table(t)), async () => {
    for (const name of tables) await db.table(name).clear();
  });
  await updateSettings({ lock });
}

export function backupFileName(encrypted: boolean, date = new Date()): string {
  const stamp = date.toISOString().slice(0, 10);
  return `steady-backup-${stamp}${encrypted ? '-encrypted' : ''}.json`;
}
