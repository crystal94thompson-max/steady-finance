// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { centsToDecimalString, formatBps, formatMoney, parseMoney, parsePercentToBps, sumCents } from './money';
import { addDays, addMonths, daysBetween, isValidISODate, parseFlexibleDate, relativeDays } from './dates';
import { monthlyEquivalent, nextOccurrence, nthOccurrence, occurrencesBetween, yearlyEquivalent } from './recurrence';
import { dueStatus, monthlyInterest, netWorth, progress, totalMonthly } from './calculations';
import { applyQuery } from './query';
import { decryptText, encryptText, hashPasscode, verifyPasscode } from './crypto';

describe('money', () => {
  it('parses common formats into integer cents', () => {
    expect(parseMoney('1,234.56')).toBe(123456);
    expect(parseMoney('$12')).toBe(1200);
    expect(parseMoney('-4.5')).toBe(-450);
    expect(parseMoney('(45.00)')).toBe(-4500);
    expect(parseMoney('.99')).toBe(99);
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney(19.99)).toBe(1999);
  });
  it('rejects invalid input', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('1.234')).toBeNull();
    expect(parseMoney('1.2.3')).toBeNull();
  });
  it('avoids floating point drift', () => {
    expect(sumCents([parseMoney('0.1'), parseMoney('0.2')])).toBe(30);
  });
  it('formats and round-trips', () => {
    expect(formatMoney(123456)).toBe('$1,234.56');
    expect(formatMoney(-500)).toBe('-$5.00');
    expect(formatMoney(null)).toBe('—');
    expect(centsToDecimalString(-123456)).toBe('-1234.56');
    expect(centsToDecimalString(5)).toBe('0.05');
    expect(parseMoney(centsToDecimalString(98765))).toBe(98765);
  });
  it('handles percentages as basis points', () => {
    expect(parsePercentToBps('19.99%')).toBe(1999);
    expect(formatBps(1999)).toBe('19.99%');
    expect(formatBps(500)).toBe('5%');
  });
});

describe('dates', () => {
  it('validates ISO dates strictly', () => {
    expect(isValidISODate('2026-02-28')).toBe(true);
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-2-3')).toBe(false);
  });
  it('does arithmetic across month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(daysBetween('2026-03-01', '2026-03-31')).toBe(30);
  });
  it('parses bank CSV date formats', () => {
    expect(parseFlexibleDate('12/6/2026')).toBe('2026-12-06');
    expect(parseFlexibleDate('1/2/26')).toBe('2026-01-02');
    expect(parseFlexibleDate('2026/03/04')).toBe('2026-03-04');
    expect(parseFlexibleDate('13/45/2026')).toBeNull();
  });
  it('describes relative days in plain words', () => {
    expect(relativeDays('2026-12-06', '2026-12-06')).toBe('today');
    expect(relativeDays('2026-12-07', '2026-12-06')).toBe('tomorrow');
    expect(relativeDays('2026-12-01', '2026-12-06')).toBe('5 days ago');
  });
});

describe('recurrence', () => {
  it('keeps the anchor day for monthly schedules', () => {
    expect(nthOccurrence('2026-01-31', 'monthly', 1)).toBe('2026-02-28');
    expect(nthOccurrence('2026-01-31', 'monthly', 2)).toBe('2026-03-31');
  });
  it('handles twice-monthly schedules', () => {
    expect([0, 1, 2, 3].map((n) => nthOccurrence('2026-01-01', 'semimonthly', n))).toEqual(['2026-01-01', '2026-01-16', '2026-02-01', '2026-02-16']);
    expect([0, 1, 2].map((n) => nthOccurrence('2026-01-20', 'semimonthly', n))).toEqual(['2026-01-20', '2026-02-05', '2026-02-20']);
  });
  it('finds occurrences in a range and the next one', () => {
    expect(occurrencesBetween('2026-01-02', 'biweekly', '2026-01-01', '2026-02-01')).toEqual(['2026-01-02', '2026-01-16', '2026-01-30']);
    expect(nextOccurrence('2026-01-15', 'monthly', '2026-03-16')).toBe('2026-04-15');
    expect(nextOccurrence('2026-01-15', 'once', '2026-03-16')).toBeNull();
  });
  it('converts amounts to monthly and yearly equivalents', () => {
    expect(monthlyEquivalent(1200, 'yearly')).toBe(100);
    expect(monthlyEquivalent(100_000, 'biweekly')).toBe(216_667);
    expect(yearlyEquivalent(1000, 'weekly')).toBe(52_000);
  });
});

describe('calculations', () => {
  it('assigns due statuses', () => {
    expect(dueStatus('2026-12-05', '2026-12-06')).toBe('overdue');
    expect(dueStatus('2026-12-06', '2026-12-06')).toBe('due-today');
    expect(dueStatus('2026-12-08', '2026-12-06')).toBe('due-soon');
    expect(dueStatus('2026-12-20', '2026-12-06')).toBe('upcoming');
    expect(dueStatus('2026-12-05', '2026-12-06', { paid: true })).toBe('paid');
  });
  it('computes net worth excluding archived accounts', () => {
    const result = netWorth([
      { type: 'checking', balanceCents: 100_000 },
      { type: 'credit_card', balanceCents: 30_000 },
      { type: 'savings', balanceCents: 50_000, archived: 1 },
      { type: 'savings', balanceCents: 999, includeInNetWorth: false },
    ]);
    expect(result).toEqual({ assets: 100_000, liabilities: 30_000, net: 70_000 });
  });
  it('totals monthly costs and progress', () => {
    expect(totalMonthly([{ amountCents: 1000, frequency: 'monthly' }, { amountCents: 12_000, frequency: 'yearly' }])).toBe(2000);
    expect(progress(50, 200)).toBe(0.25);
    expect(progress(500, 200)).toBe(1);
    expect(progress(0, 0)).toBe(0);
    expect(monthlyInterest(120_000, 1200)).toBe(1200);
  });
});

describe('query', () => {
  const rows = [
    { id: '1', name: 'Rent', amount: 1000, type: 'housing', archived: 0 },
    { id: '2', name: 'Phone bill', amount: 50, type: 'utilities', archived: 0 },
    { id: '3', name: 'Old gym', amount: 30, type: 'fun', archived: 1 },
    { id: '4', name: 'Internet', amount: null as number | null, type: 'utilities', archived: 0 },
  ];
  it('hides archived by default and can show only archived', () => {
    expect(applyQuery(rows, {}).map((r) => r.id)).toEqual(['1', '2', '4']);
    expect(applyQuery(rows, { onlyArchived: true }).map((r) => r.id)).toEqual(['3']);
  });
  it('searches across fields with all terms', () => {
    expect(applyQuery(rows, { search: 'phone', searchFields: ['name'] }).map((r) => r.id)).toEqual(['2']);
    expect(applyQuery(rows, { search: 'BILL phone', searchFields: ['name'] }).map((r) => r.id)).toEqual(['2']);
  });
  it('filters and sorts with blanks last', () => {
    expect(applyQuery(rows, { filters: { type: 'utilities' } }).map((r) => r.id)).toEqual(['2', '4']);
    expect(applyQuery(rows, { sort: { field: 'amount', direction: 'asc' } }).map((r) => r.id)).toEqual(['2', '1', '4']);
    expect(applyQuery(rows, { sort: { field: 'amount', direction: 'desc' } }).map((r) => r.id)).toEqual(['1', '2', '4']);
  });
});

describe('crypto', () => {
  it('hashes and verifies passcodes', async () => {
    const stored = await hashPasscode('2468', 1000);
    expect(await verifyPasscode('2468', stored)).toBe(true);
    expect(await verifyPasscode('1357', stored)).toBe(false);
  });
  it('encrypts and decrypts text, rejecting a wrong password', async () => {
    const payload = await encryptText('secret data', 'correct horse', 1000);
    expect(payload.data).not.toContain('secret');
    expect(await decryptText(payload, 'correct horse')).toBe('secret data');
    await expect(decryptText(payload, 'wrong')).rejects.toThrow(/did not unlock/);
  });
});
