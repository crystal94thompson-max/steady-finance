import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../App';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { createAccount } from '../../finance/accounts';
import { ensureBillOccurrences } from '../../finance/bills';
import { loadFinanceData } from '../../finance/data';
import { currentBalance } from '../../finance/ledger';
import { addDays, today } from '../../lib/dates';
import { resetDb } from '../../test/resetDb';

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  window.location.hash = '#/bills';
});

async function openPage() {
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'Bills' });
}

async function seed() {
  const { account } = await createAccount({ name: 'Checking', type: 'checking', openingBalanceCents: 200_000, openingDate: addDays(today(), -30) } as never);
  await repo('bills').create({ name: 'Rent', amountCents: 100_000, isVariableAmount: false, frequency: 'monthly', dueDate: addDays(today(), 3), accountId: account.id, autopay: false, isEssential: true } as never);
  await repo('bills').create({ name: 'Power', amountCents: 8_000, isVariableAmount: true, frequency: 'monthly', dueDate: addDays(today(), 10), accountId: account.id, autopay: true, isEssential: true } as never);
  await ensureBillOccurrences(today());
  return account;
}

describe('Bills page', () => {
  it('guided setup adds a bill and creates its due dates', async () => {
    const user = userEvent.setup();
    await openPage();
    await user.click(await screen.findByRole('button', { name: 'Add your first bill' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a bill' });
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByText(/Give the bill a name/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Bill name/), 'Water');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.type(within(dialog).getByRole('textbox', { name: /^Amount/ }), '40');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await within(dialog).findByRole('heading', { name: 'When is it due?' });
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await within(dialog).findByRole('heading', { name: 'How do you pay it?' });
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Skip' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Save bill' }));
    await waitFor(async () => expect(await db.bills.count()).toBe(1));
    await waitFor(async () => expect(await db.billOccurrences.count()).toBeGreaterThanOrEqual(2));
    expect((await screen.findAllByRole('button', { name: 'Record payment: Water' }, { timeout: 3000 })).length).toBeGreaterThan(0);
  });

  it('records a part payment, then the rest, and reverses one', async () => {
    const user = userEvent.setup();
    await seed();
    await openPage();
    const [first] = await screen.findAllByRole('button', { name: 'Record payment: Rent' });
    await user.click(first);
    let dialog = await screen.findByRole('dialog', { name: 'Record a bill payment' });
    const amount = within(dialog).getByLabelText(/Amount paid/);
    expect(amount).toHaveValue('1000.00');
    await user.clear(amount);
    await user.type(amount, '400');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Part payment recorded.')).toBeInTheDocument();
    expect(await screen.findAllByText('Partly paid')).not.toHaveLength(0);

    await user.click((await screen.findAllByRole('button', { name: 'Record payment: Rent' }))[0]);
    dialog = await screen.findByRole('dialog', { name: 'Record a bill payment' });
    expect(within(dialog).getByLabelText(/Amount paid/)).toHaveValue('600.00');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Bill marked as paid.')).toBeInTheDocument();

    let data = await loadFinanceData();
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(100_000);
    expect(data.transactions).toHaveLength(2);

    // Reverse one payment from the due-date dialog.
    await user.click((await screen.findAllByRole('button', { name: 'Rent' }))[0]);
    const occ = await screen.findByRole('dialog', { name: /^Rent · due/ });
    const reverse = within(occ).getAllByRole('button', { name: 'Reverse' });
    await user.click(reverse[reverse.length - 1]); // the 600 payment, entered second
    expect(await screen.findByText(/Payment reversed/)).toBeInTheDocument();
    data = await loadFinanceData();
    expect(data.billPayments).toHaveLength(1);
    expect(data.transactions).toHaveLength(1);
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(160_000);
  });

  it('focus mode shows only the next unpaid bill, and autopay is not shown as paid', async () => {
    const user = userEvent.setup();
    await seed();
    await openPage();
    expect((await screen.findAllByText('Scheduled')).length).toBeGreaterThan(0); // Power, on autopay
    expect(screen.queryByText('Paid')).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /Focus mode/ }));
    const card = await screen.findByRole('heading', { name: 'Next bill' });
    const section = card.closest('section')!;
    expect(within(section).getByText('Rent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record payment: Power' })).not.toBeInTheDocument();
  });

  it('filters and switches views, remembering the choice', async () => {
    const user = userEvent.setup();
    await seed();
    await openPage();
    await user.click(await screen.findByRole('radio', { name: 'Done' }));
    expect(await screen.findByText(/No bills match/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Checklist' }));
    expect(await screen.findByText(/bills done/)).toBeInTheDocument();
    await waitFor(async () => expect((await db.settings.get('app'))?.value).toBeTruthy());
    await user.click(screen.getByRole('radio', { name: 'Calendar' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });
});
