import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../App';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { updateAccountBalance } from '../../finance/actions';
import { getSettings } from '../../db/settings';
import { addDays, today } from '../../lib/dates';
import { resetDb } from '../../test/resetDb';
import { normalizeOrder, moveSection, DEFAULT_ORDER } from './sections';

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  window.location.hash = '#/';
});

async function seed() {
  const checking = await repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: 100000, openingDate: today(), includeInNetWorth: true, institution: '', notes: '' } as never);
  await repo('bills').create({ name: 'Rent', amountCents: 40000, dueDate: today(), frequency: 'monthly', autopay: false, isEssential: true, accountId: checking.id, notes: '' } as never);
  await repo('incomeSources').create({ name: 'Job', amountCents: 150000, nextPayDate: addDays(today(), 10), frequency: 'biweekly', accountId: checking.id, notes: '' } as never);
  return checking;
}

const hero = () => section('safeToSpend').querySelector('.hero-figure')?.textContent;

function section(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-section="${id}"]`);
  if (!el) throw new Error(`Section ${id} is not on screen`);
  return el;
}

describe('section order', () => {
  it('keeps saved order, drops unknown ids and inserts new sections in their default place', () => {
    expect(normalizeOrder([])).toEqual(DEFAULT_ORDER);
    const saved = DEFAULT_ORDER.filter((id) => id !== 'routines').reverse();
    const result = normalizeOrder(['bogus', ...saved]);
    expect(result).toHaveLength(DEFAULT_ORDER.length);
    expect(result).not.toContain('bogus');
    expect(moveSection(DEFAULT_ORDER, 'priorities', -1)[0]).toBe('priorities');
    expect(moveSection(DEFAULT_ORDER, 'gettingStarted', -1)).toEqual(DEFAULT_ORDER);
  });
});

describe('dashboard', () => {
  it('shows helpful empty states when there is no data', async () => {
    render(<App />);
    expect(await screen.findByText('Nothing urgent today')).toBeInTheDocument();
    expect(screen.getByText('Not enough information yet')).toBeInTheDocument();
    expect(screen.getByText('Nothing coming up')).toBeInTheDocument();
    expect(screen.getByText('No income for this month yet')).toBeInTheDocument();
    expect(screen.getByText('No debts added')).toBeInTheDocument();
  });

  it('calculates safe to spend from records and recalculates when they change', async () => {
    const checking = await seed();
    render(<App />);
    await waitFor(() => expect(hero()).toBe('$600.00')); // 1,000 − 400 rent due today
    expect(within(section('safeToSpend')).getByText(/Expected, not counted yet/)).toBeInTheDocument();
    await updateAccountBalance(checking.id, 120000);
    await waitFor(() => expect(hero()).toBe('$800.00'));
  });

  it('records a bill payment from the upcoming list and refuses to record it twice', async () => {
    const user = userEvent.setup();
    await seed();
    render(<App />);
    const obligations = await waitFor(() => section('obligations'));
    await user.click(await within(obligations).findByRole('button', { name: 'Mark paid: Rent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a bill payment' });
    expect(within(dialog).getByLabelText(/Amount paid/)).toHaveValue('400.00');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await db.billPayments.count()).toBe(1));
    const [payment] = await db.billPayments.toArray();
    expect(payment.occurrenceId).toBeTruthy(); // counted against that due date; the bill itself is unchanged
    expect(await db.transactions.count()).toBe(1);
    expect(await screen.findByText('Bill marked as paid.')).toBeInTheDocument();
    // The payment comes off the balance and the bill is no longer set aside: safe to spend stays $600.
    await waitFor(() => expect(hero()).toBe('$600.00'));

    // Same due date again → duplicate, nothing saved.
    await user.click(within(section('quickActions')).getByRole('button', { name: /Record bill payment/ }));
    const again = await screen.findByRole('dialog', { name: 'Record a bill payment' });
    await user.selectOptions(within(again).getByLabelText(/^Bill/), 'Rent');
    const due = within(again).getByLabelText(/Due date this covers/);
    await user.clear(due);
    await user.type(due, today());
    await user.click(within(again).getByRole('button', { name: 'Save' }));
    expect(await within(again).findByText('This looks like it is already recorded.')).toBeInTheDocument();
    expect(within(again).queryByRole('button', { name: 'Add anyway' })).not.toBeInTheDocument();
    expect(await db.billPayments.count()).toBe(1);
  });

  it('adds a transaction with a quick action and asks before adding an identical one', async () => {
    const user = userEvent.setup();
    await seed();
    render(<App />);
    const add = async () => {
      await user.click(await waitFor(() => within(section('quickActions')).getByRole('button', { name: /Add transaction/ })));
      const dialog = await screen.findByRole('dialog', { name: 'Add a transaction' });
      await user.type(within(dialog).getByLabelText(/^Amount/), '25');
      await user.type(within(dialog).getByLabelText(/Description/), 'Groceries');
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      return dialog;
    };
    await add();
    await waitFor(async () => expect(await db.transactions.count()).toBe(1));
    await waitFor(() => expect(hero()).toBe('$575.00'));
    const dialog = await add();
    await user.click(await within(dialog).findByRole('button', { name: 'Add anyway' }));
    await waitFor(async () => expect(await db.transactions.count()).toBe(2));
  });

  it('focus mode shows only the next step and is remembered', async () => {
    const user = userEvent.setup();
    await seed();
    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Focus mode' }));
    expect(await screen.findByRole('heading', { name: 'Your next step: Pay Rent' })).toBeInTheDocument();
    expect(document.querySelector('[data-section]')).toBeNull();
    await waitFor(async () => expect((await getSettings()).dashboard.focusMode).toBe(true));
    unmount();
    cleanup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Your next step: Pay Rent' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show the full dashboard' }));
    await waitFor(() => expect(document.querySelector('[data-section="priorities"]')).not.toBeNull());
  });

  it('saves hidden, collapsed and reordered sections', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Customize' }));
    const dialog = await screen.findByRole('dialog', { name: 'Customize the dashboard' });
    await user.click(within(dialog).getByRole('checkbox', { name: /Spending trend/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Move Safe to spend up' }));
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.querySelector('[data-section="trend"]')).toBeNull());
    const ids = [...document.querySelectorAll('[data-section]')].map((el) => el.getAttribute('data-section'));
    expect(ids.indexOf('safeToSpend')).toBeLessThan(ids.indexOf('priorities'));

    await user.click(within(section('overview')).getByRole('button', { name: /Monthly overview/ }));
    await waitFor(async () => {
      const prefs = (await getSettings()).dashboard;
      expect(prefs.hidden).toContain('trend');
      expect(prefs.collapsed).toContain('overview');
    });
    await waitFor(() => expect(within(section('overview')).getByRole('button', { name: /Monthly overview/ })).toHaveAttribute('aria-expanded', 'false'));
  });

  it('shows one main priority and at most three more', async () => {
    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      await repo('bills').create({ name, amountCents: 1000, dueDate: addDays(today(), -1), frequency: 'monthly', autopay: false, isEssential: true, notes: '' } as never);
    }
    render(<App />);
    const priorities = await waitFor(() => section('priorities'));
    await waitFor(() => expect(within(priorities).getAllByRole('listitem')).toHaveLength(4));
    expect(within(priorities).getByText(/\d+ more after these/)).toBeInTheDocument();
    expect(within(priorities).getByText('Main priority')).toBeInTheDocument();
    expect(within(priorities).getAllByText('Why this matters')).toHaveLength(4);
  });

  it('hides amounts in charts and tables when privacy mode is on', async () => {
    const user = userEvent.setup();
    await seed();
    await db.settings.put({ key: 'app', value: { hideAmounts: true } } as never);
    render(<App />);
    const allocation = await waitFor(() => section('allocation'));
    await user.click(within(allocation).getByRole('button', { name: 'Show as table' }));
    expect(within(allocation).getAllByText('Hidden').length).toBeGreaterThan(0);
    expect(within(allocation).queryByText('$400.00')).not.toBeInTheDocument();
  });
});
