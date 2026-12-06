import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../App';
import { db } from '../../db/database';
import { createAccount } from '../../finance/accounts';
import { addTransaction } from '../../finance/actions';
import { currentBalance } from '../../finance/ledger';
import { resetDb } from '../../test/resetDb';

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  window.location.hash = '#/accounts';
});

async function openPage() {
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'Accounts' });
}

describe('Accounts page', () => {
  it('guided setup asks one question at a time and saves a complete account', async () => {
    const user = userEvent.setup();
    await openPage();
    await user.click(await screen.findByRole('button', { name: 'Add your first account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an account' });

    // 1. Type (checking is pre-selected)
    expect(within(dialog).getByRole('heading', { name: 'What kind of account is it?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /Checking/ })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));

    // 2. Name is required
    await within(dialog).findByRole('heading', { name: 'What do you call this account?' });
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByText(/Give the account a name/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Account nickname/), 'Everyday checking');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));

    // 3. Institution can be skipped
    await within(dialog).findByRole('heading', { name: 'Which bank or provider is it with?' });
    await user.click(within(dialog).getByRole('button', { name: 'Skip' }));

    // 4. Balance
    await within(dialog).findByRole('heading', { name: 'What is the balance today?' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Balance/ }), '1,250.50');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));

    // 5. Purpose (defaults to everyday spending), 6. Review
    await within(dialog).findByRole('heading', { name: 'What is this account mainly for?' });
    expect(within(dialog).getByRole('radio', { name: 'Everyday spending' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await within(dialog).findByRole('heading', { name: 'Check and save' });
    expect(within(dialog).getByText('Everyday checking')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save account' }));

    await waitFor(async () => expect(await db.accounts.count()).toBe(1));
    const [account] = await db.accounts.toArray();
    expect(account).toMatchObject({ name: 'Everyday checking', type: 'checking', openingBalanceCents: 125_050, draft: false, purpose: 'spending' });
    expect(await screen.findByRole('article', { name: 'Everyday checking' })).toBeInTheDocument();
    expect(await db.balanceSnapshots.count()).toBe(1);
  });

  it('only shows the questions that apply: a credit card gets a details step', async () => {
    const user = userEvent.setup();
    await openPage();
    await user.click(await screen.findByRole('button', { name: 'Add your first account' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /Credit card/ }));
    expect(within(dialog).getByText('Step 1 of 7')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: /^Cash/ }));
    expect(within(dialog).getByText('Step 1 of 5')).toBeInTheDocument(); // no institution or details for cash
  });

  it('saves an unfinished account to finish later, then resumes where it left off', async () => {
    const user = userEvent.setup();
    await openPage();
    await user.click(await screen.findByRole('button', { name: 'Add your first account' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.type(within(dialog).getByLabelText(/Account nickname/), 'Joint account');
    await user.click(within(dialog).getByRole('button', { name: 'Save and finish later' }));
    await waitFor(async () => expect((await db.accounts.toArray())[0]?.draft).toBe(true));

    const card = await screen.findByRole('article', { name: 'Joint account' });
    expect(within(card).getAllByText('Finish setup').length).toBeGreaterThan(0);
    expect(within(card).getByText('Not added')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Finish setup for Joint account' }));
    dialog = await screen.findByRole('dialog', { name: 'Finish setting up Joint account' });
    expect(within(dialog).getByRole('heading', { name: 'What is the balance today?' })).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /^Balance/ }), '300');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save account' }));
    await waitFor(async () => expect((await db.accounts.toArray())[0]).toMatchObject({ draft: false, openingBalanceCents: 30_000 }));
    expect(await db.accounts.count()).toBe(1);
  });

  it('checks a balance with the bank and shows the difference before saving', async () => {
    const user = userEvent.setup();
    const { account } = await createAccount({ name: 'Main', type: 'checking', openingBalanceCents: 100_000 });
    await openPage();
    const card = await screen.findByRole('article', { name: 'Main' });
    await user.click(within(card).getByRole('button', { name: 'Check balance: Main' }));
    const dialog = await screen.findByRole('dialog', { name: 'Check Main with your bank' });
    await user.type(within(dialog).getByLabelText(/Balance at the bank/), '987.65');
    expect(within(dialog).getByText('-$12.35')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save balance' }));
    await waitFor(async () => expect(await db.reconciliations.count()).toBe(1));
    const fresh = (await db.accounts.get(account.id))!;
    expect(currentBalance(fresh, await db.transactions.toArray())).toBe(98_765);
    expect(await screen.findByText(/A balance adjustment of -\$12.35 was added/)).toBeInTheDocument();
  });

  it('opens account details with a running balance, and archives without losing history', async () => {
    const user = userEvent.setup();
    const { account } = await createAccount({ name: 'Main', type: 'checking', openingBalanceCents: 10_000 });
    await addTransaction({ date: new Date().toISOString().slice(0, 10), description: 'Bookshop', amountCents: '25', kind: 'expense', accountId: account.id });
    await openPage();
    const card = await screen.findByRole('article', { name: 'Main' });
    await user.click(within(card).getByRole('button', { name: 'Main' }));
    const details = await screen.findByRole('dialog', { name: 'Main' });
    const row = within(details).getByRole('row', { name: /Bookshop/ });
    expect(within(row).getByText('$75.00')).toBeInTheDocument();
    await user.click(within(details).getByRole('button', { name: 'Close' }));

    await user.click(within(card).getByRole('button', { name: 'Archive Main' }));
    await waitFor(async () => expect((await db.accounts.get(account.id))!.archived).toBe(1));
    expect(await db.transactions.count()).toBe(1);
    await user.click(await screen.findByRole('button', { name: /Archived accounts/ }));
    await user.click(await screen.findByRole('button', { name: 'Delete Main' }));
    expect(await screen.findByText(/has entries, so it stays archived/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore Main' }));
    await waitFor(async () => expect((await db.accounts.get(account.id))!.archived).toBe(0));
  });

  it('hides a balance until asked, and remembers collapsed sections', async () => {
    const user = userEvent.setup();
    await createAccount({ name: 'Private', type: 'savings', openingBalanceCents: 777_00, hideBalance: true });
    await openPage();
    const card = await screen.findByRole('article', { name: 'Private' });
    expect(within(card).queryByText('$777.00')).not.toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Show Private balance' }));
    expect(within(card).getByText('$777.00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Savings/, expanded: true }));
    await waitFor(async () => expect((await db.settings.get('app'))?.value).toMatchObject({ accounts: { collapsed: ['family:savings'] } }));
  });

  it('shows net worth with cash, credit and debt kept apart', async () => {
    await createAccount({ name: 'Main', type: 'checking', openingBalanceCents: 200_000 });
    await createAccount({ name: 'Visa', type: 'credit_card', openingBalanceCents: 50_000, creditLimitCents: 300_000 });
    await openPage();
    const panel = (await screen.findByText('Net worth', { selector: '.networth-hero span' })).closest('.networth-hero') as HTMLElement;
    expect(within(panel).getByText('$1,500.00')).toBeInTheDocument();
    expect(screen.getByText('Available credit').closest('.stat-card')).toHaveTextContent('$2,500.00');
  });
});
