import { isValidISODate, parseFlexibleDate, today } from '../lib/dates';
import { parseMoney, parsePercentToBps } from '../lib/money';
import type { EntityDef, FieldDef } from './entities';

export type FieldErrors = Record<string, string>;

export interface ValidationResult {
  ok: boolean;
  values: Record<string, unknown>;
  errors: FieldErrors;
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1', 'on', 'x']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0', 'off', '']);

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

export function resolveDefault(field: FieldDef): unknown {
  if (field.defaultValue === '@today') return today();
  if (Array.isArray(field.defaultValue)) return [...field.defaultValue];
  return field.defaultValue;
}

/** Blank values for a new form, with defaults applied. */
export function initialValues(entity: EntityDef): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of entity.fields) {
    const fallback = field.type === 'boolean' ? false : null;
    values[field.key] = resolveDefault(field) ?? fallback;
  }
  return values;
}

/**
 * Converts raw input (from a form or a CSV cell) into the stored value.
 * Money and percent arrive as text and are stored as integers.
 */
export function coerceField(field: FieldDef, raw: unknown): { value: unknown; error?: string } {
  if (field.type === 'boolean') {
    if (typeof raw === 'boolean') return { value: raw };
    if (isBlank(raw)) return { value: Boolean(resolveDefault(field) ?? false) };
    const text = String(raw).trim().toLowerCase();
    if (TRUE_WORDS.has(text)) return { value: true };
    if (FALSE_WORDS.has(text)) return { value: false };
    return { value: null, error: 'Use yes or no.' };
  }

  if (isBlank(raw)) {
    if (field.blankIsToday) return { value: today() };
    // Fixed defaults (e.g. "Money out") fill blanks; a date is never guessed.
    const fallback = field.defaultValue === '@today' ? undefined : resolveDefault(field);
    if (fallback !== undefined && fallback !== null) return { value: fallback };
    if (field.required) return { value: null, error: `${field.label} is required.` };
    if (field.hidden) return { value: resolveDefault(field) ?? null };
    return { value: field.type === 'text' || field.type === 'textarea' ? '' : null };
  }

  switch (field.type) {
    case 'text':
    case 'textarea': {
      if (field.hidden && typeof raw !== 'string') return { value: raw };
      const value = String(raw).trim();
      if (value.length > 2000) return { value, error: 'Please keep this under 2,000 characters.' };
      return { value };
    }
    case 'money': {
      const cents = typeof raw === 'number' ? raw : parseMoney(String(raw));
      if (cents === null || !Number.isFinite(cents)) return { value: null, error: 'Enter an amount like 25 or 25.50.' };
      if (field.min !== undefined && cents < field.min * 100) return { value: cents, error: 'Enter a positive amount.' };
      return { value: cents };
    }
    case 'percent': {
      const bps = typeof raw === 'number' ? raw : parsePercentToBps(String(raw));
      if (bps === null) return { value: null, error: 'Enter a percentage like 19.99.' };
      if (field.min !== undefined && bps < field.min * 100) return { value: bps, error: `Must be at least ${field.min}%.` };
      if (field.max !== undefined && bps > field.max * 100) return { value: bps, error: `Must be ${field.max}% or less.` };
      return { value: bps };
    }
    case 'integer': {
      const num = Number(String(raw).trim());
      if (!Number.isInteger(num)) return { value: null, error: 'Enter a whole number.' };
      if (field.min !== undefined && num < field.min) return { value: num, error: `Must be at least ${field.min}.` };
      if (field.max !== undefined && num > field.max) return { value: num, error: `Must be ${field.max} or less.` };
      return { value: num };
    }
    case 'date': {
      const value = isValidISODate(raw) ? raw : parseFlexibleDate(String(raw));
      if (!value) return { value: null, error: 'Enter a valid date (YYYY-MM-DD).' };
      return { value };
    }
    case 'select': {
      const text = String(raw).trim();
      const match = field.options?.find((o) => o.value.toLowerCase() === text.toLowerCase() || o.label.toLowerCase() === text.toLowerCase());
      if (!match) return { value: null, error: `Choose one of: ${field.options?.map((o) => o.label).join(', ')}.` };
      return { value: match.value };
    }
    case 'reference':
      return { value: String(raw).trim() };
  }
}

export function validateRecord(entity: EntityDef, input: Record<string, unknown>): ValidationResult {
  const values: Record<string, unknown> = {};
  const errors: FieldErrors = {};
  for (const field of entity.fields) {
    const { value, error } = coerceField(field, input[field.key]);
    values[field.key] = value;
    if (error) errors[field.key] = error;
  }
  // Fields that do not apply (e.g. a credit limit on a checking account) are cleared, never checked.
  for (const field of entity.fields) {
    if (field.when && !field.when(values)) {
      values[field.key] = field.type === 'boolean' ? false : null;
      delete errors[field.key];
    }
  }
  if (entity.validate) {
    for (const [key, message] of Object.entries(entity.validate(values))) if (!errors[key]) errors[key] = message;
  }
  return { ok: Object.keys(errors).length === 0, values, errors };
}

/** Whether a field applies to the current values (fields without a condition always apply). */
export function fieldIsRelevant(field: FieldDef, values: Record<string, unknown>): boolean {
  return !field.when || field.when(values);
}
