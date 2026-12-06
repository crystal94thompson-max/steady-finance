// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildAgenda } from './agenda';
import type { Bill, Reminder, Subscription } from '../db/types';

const base = { createdAt: '', updatedAt: '', archived: 0 as const, archivedAt: null, isDemo: 0 as const };

describe('agenda', () => {
  const bills: Bill[] = [
    { ...base, id: 'b1', name: 'Rent', amountCents: 100000, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-01', autopay: false, isEssential: true },
    { ...base, id: 'b2', name: 'Water', amountCents: 3000, isVariableAmount: false, frequency: 'weekly', dueDate: '2026-12-08', autopay: true, isEssential: true },
    { ...base, id: 'b3', name: 'Old', amountCents: 1, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-07', autopay: false, isEssential: true, archived: 1 },
  ];
  const subscriptions: Subscription[] = [
    { ...base, id: 's1', name: 'Music', amountCents: 999, frequency: 'monthly', nextRenewalDate: '2026-12-10', status: 'active' },
    { ...base, id: 's2', name: 'Gone', amountCents: 999, frequency: 'monthly', nextRenewalDate: '2026-12-10', status: 'cancelled' },
  ];
  const reminders: Reminder[] = [{ ...base, id: 'r1', title: 'Call bank', dueDate: '2026-12-06', frequency: 'once', isRequired: true, done: false }];

  it('includes overdue bills, upcoming items, and skips archived / cancelled', () => {
    const items = buildAgenda({ bills, subscriptions, reminders }, '2026-12-06', 14);
    expect(items.map((i) => `${i.date} ${i.title} ${i.status}`)).toEqual([
      '2026-12-01 Rent overdue',
      '2026-12-06 Call bank due-today',
      '2026-12-08 Water due-soon',
      '2026-12-10 Music upcoming',
      '2026-12-15 Water upcoming',
    ]);
  });

  it('marks autopay bills as not requiring action', () => {
    const items = buildAgenda({ bills }, '2026-12-06', 14);
    expect(items.find((i) => i.title === 'Water')?.required).toBe(false);
    expect(items.find((i) => i.title === 'Rent')?.required).toBe(true);
  });
});
