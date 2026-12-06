import Papa from 'papaparse';
import { centsToDecimalString } from '../lib/money';
import { createSnapshot } from './backup';
import { recordTable } from './database';
import { getEntity, type EntityDef, type FieldDef } from './entities';
import { repo } from './repository';
import type { AnyRecord, RecordTableName } from './types';
import { coerceField } from './validation';

/** Prevent spreadsheet formula injection when a CSV is opened in Excel / Sheets. */
export function safeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function exportValue(field: FieldDef, value: unknown, lookups: Map<string, string>): string {
  if (value === null || value === undefined) return '';
  switch (field.type) {
    case 'money':
      return centsToDecimalString(value as number);
    case 'percent':
      return String((value as number) / 100);
    case 'boolean':
      return value ? 'yes' : 'no';
    case 'reference':
      return safeCell(lookups.get(String(value)) ?? '');
    case 'select':
      return String(value);
    default:
      return typeof value === 'string' ? safeCell(value) : safeCell(JSON.stringify(value));
  }
}

async function referenceNames(entity: EntityDef, direction: 'id-to-name' | 'name-to-id'): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const refTables = new Set(entity.fields.filter((f) => f.type === 'reference' && f.ref).map((f) => f.ref!));
  for (const table of refTables) {
    const titleField = getEntity(table).titleField;
    for (const row of await recordTable(table).toArray()) {
      const name = String((row as unknown as Record<string, unknown>)[titleField] ?? '');
      if (direction === 'id-to-name') map.set(row.id, name);
      else if (!row.archived) map.set(`${table}:${name.trim().toLowerCase()}`, row.id);
    }
  }
  return map;
}

export function exportableFields(entity: EntityDef): FieldDef[] {
  return entity.fields.filter((f) => !f.hidden);
}

/** CSV text for a table. Column headers use the friendly labels so the file is readable. */
export async function exportTableCsv(table: RecordTableName, options: { includeArchived?: boolean } = {}): Promise<string> {
  const entity = getEntity(table);
  const fields = exportableFields(entity);
  const lookups = await referenceNames(entity, 'id-to-name');
  const records = (await recordTable(table).toArray()).filter((r) => options.includeArchived || !r.archived);
  const rows = records.map((record) => {
    const values = fields.map((f) => exportValue(f, (record as unknown as Record<string, unknown>)[f.key], lookups));
    return options.includeArchived ? [...values, record.archived ? 'yes' : 'no'] : values;
  });
  const header = fields.map((f) => f.label);
  if (options.includeArchived) header.push('Archived');
  return Papa.unparse({ fields: header, data: rows }, { newline: '\r\n' });
}

export interface CsvImportRow {
  rowNumber: number;
  values: Record<string, unknown>;
  errors: string[];
  /** Set when the row looks like a record already saved, or an earlier row in the same file. */
  duplicateOf?: string;
}

export interface CsvImportPreview {
  table: RecordTableName;
  /** CSV header -> field key (or null if the column will be ignored). */
  mapping: Record<string, string | null>;
  missingRequired: string[];
  rows: CsvImportRow[];
  validCount: number;
  invalidCount: number;
  /** Valid rows that look like duplicates. They are skipped unless the person chooses to include them. */
  duplicateCount: number;
}

function norm(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * What makes two records "the same" for import. Transactions match on date, amount, description,
 * type and account; accounts on their nickname; everything else on its required fields.
 */
export function duplicateKey(entity: EntityDef, values: Record<string, unknown>): string {
  if (entity.table === 'transactions') return ['date', 'amountCents', 'description', 'kind', 'accountId'].map((k) => norm(values[k])).join('|');
  if (entity.table === 'accounts' || entity.table === 'accountGroups') return norm(values.name);
  return entity.fields.filter((f) => f.required).map((f) => norm(values[f.key])).join('|');
}

function normaliseHeader(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function mapHeaders(entity: EntityDef, headers: string[]): Record<string, string | null> {
  const mapping: Record<string, string | null> = {};
  const fields = exportableFields(entity);
  for (const header of headers) {
    const h = normaliseHeader(header);
    const match = fields.find((f) => normaliseHeader(f.label) === h || normaliseHeader(f.key) === h || f.aliases?.some((a) => normaliseHeader(a) === h));
    mapping[header] = match?.key ?? null;
  }
  return mapping;
}

/** Parse and validate a CSV without saving anything, so the person can review it first. */
export async function previewCsvImport(table: RecordTableName, csvText: string): Promise<CsvImportPreview> {
  const entity = getEntity(table);
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy' });
  const headers = parsed.meta.fields ?? [];
  const mapping = mapHeaders(entity, headers);
  const mappedKeys = new Set(Object.values(mapping).filter(Boolean));
  const missingRequired = entity.fields.filter((f) => f.required && (f.defaultValue === undefined || f.defaultValue === '@today') && !mappedKeys.has(f.key)).map((f) => f.label);
  const nameToId = await referenceNames(entity, 'name-to-id');

  const rows: CsvImportRow[] = parsed.data.map((raw, index) => {
    const input: Record<string, unknown> = {};
    for (const [header, key] of Object.entries(mapping)) {
      if (!key) continue;
      let cell: string = (raw[header] ?? '').trim();
      if (cell.startsWith("'") && /^'[=+\-@]/.test(cell)) cell = cell.slice(1);
      input[key] = cell;
    }
    const values: Record<string, unknown> = {};
    const errors: string[] = [];
    for (const field of entity.fields) {
      let rawValue = input[field.key];
      if (field.type === 'reference' && typeof rawValue === 'string' && rawValue !== '') {
        const id = nameToId.get(`${field.ref}:${rawValue.toLowerCase()}`);
        if (!id) {
          errors.push(`${field.label}: "${rawValue}" was not found, so it will be left blank.`);
          rawValue = '';
        } else rawValue = id;
      }
      const { value, error } = coerceField(field, rawValue);
      values[field.key] = value;
      if (error) errors.push(`${field.label}: ${error}`);
    }
    // A missing link is a note, not a blocker.
    const blocking = errors.filter((e) => !e.includes('was not found'));
    return { rowNumber: index + 2, values, errors: blocking.length ? errors : errors.map((e) => `Note — ${e}`) };
  });

  const isValid = (r: CsvImportRow) => r.errors.every((e) => e.startsWith('Note — '));

  // Flag rows matching saved records or an earlier row in this file.
  const seen = new Map<string, string>();
  for (const record of await recordTable(table).toArray()) {
    if (record.archived) continue;
    seen.set(duplicateKey(entity, record as unknown as Record<string, unknown>), `an existing ${entity.singular}`);
  }
  for (const row of rows) {
    if (!isValid(row)) continue;
    const key = duplicateKey(entity, row.values);
    const match = seen.get(key);
    if (match) row.duplicateOf = match;
    else seen.set(key, `row ${row.rowNumber} of this file`);
  }

  return {
    table,
    mapping,
    missingRequired,
    rows,
    validCount: rows.filter(isValid).length,
    invalidCount: rows.filter((r) => !isValid(r)).length,
    duplicateCount: rows.filter((r) => isValid(r) && r.duplicateOf).length,
  };
}

/** Save the valid rows from a preview. A recovery point is created first. */
export async function commitCsvImport(preview: CsvImportPreview, options: { includeDuplicates?: boolean } = {}): Promise<number> {
  const valid = preview.rows.filter((r) => r.errors.every((e) => e.startsWith('Note — ')) && (options.includeDuplicates || !r.duplicateOf));
  if (valid.length === 0) return 0;
  await createSnapshot(`Before importing ${getEntity(preview.table).plural} from CSV`, { force: true });
  await repo(preview.table).bulkCreate(valid.map((r) => r.values) as never, {
    label: `Imported ${valid.length} ${getEntity(preview.table).plural} from a CSV file`,
  });
  return valid.length;
}

export function csvFileName(table: RecordTableName, date = new Date()): string {
  return `steady-${table}-${date.toISOString().slice(0, 10)}.csv`;
}

export type { AnyRecord };
