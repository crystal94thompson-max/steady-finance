import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App, ROUTES } from '../App';
import { MODULES } from './modules';
import { resetDb } from '../test/resetDb';
import { db } from '../db/database';

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  window.location.hash = '#/';
});

describe('module registry', () => {
  it('has exactly the 11 required sections, in order, each with a route', () => {
    expect(MODULES.map((m) => m.label)).toEqual([
      'Dashboard', 'Accounts', 'Bills', 'Subscriptions', 'Spending', 'Paycheck Planner',
      'Debt Management', 'Savings & Goals', 'Financial Calendar', 'Reports', 'Settings',
    ]);
    expect(ROUTES.map((r) => r.path)).toEqual(MODULES.map((m) => m.path));
    expect(MODULES.filter((m) => m.mobileTab).length).toBeLessThanOrEqual(4);
  });
});

describe('app', () => {
  it('renders every page with its heading', async () => {
    render(<App />);
    for (const module of MODULES) {
      window.location.hash = `#${module.path}`;
      await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: module.label })).toBeInTheDocument());
    }
  });

  it('starts empty, with no fictional data', async () => {
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    expect(await screen.findByText('Nothing urgent today')).toBeInTheDocument();
    expect(screen.getByText('Not enough information yet')).toBeInTheDocument();
    for (const table of db.tables) {
      if (table.name !== 'settings') expect(await table.count()).toBe(0);
    }
  });

  it('adds, edits, archives, restores and deletes a record through the UI', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/accounts';
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Accounts' });

    // Add
    await user.click(await screen.findByRole('button', { name: 'Add your first account' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add account' }));
    expect(await within(dialog).findByText('Account name is required.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Account name/), 'Everyday checking');
    await user.type(within(dialog).getByLabelText(/Current balance/), '1,250.50');
    await user.click(within(dialog).getByRole('button', { name: 'Add account' }));
    await waitFor(async () => expect(await db.accounts.count()).toBe(1));
    expect((await db.accounts.toArray())[0]).toMatchObject({ name: 'Everyday checking', balanceCents: 125050, type: 'checking' });
    expect(await screen.findByRole('cell', { name: /Everyday checking/ })).toBeInTheDocument();

    // Edit
    await user.click(screen.getByRole('button', { name: 'Edit Everyday checking' }));
    const editDialog = await screen.findByRole('dialog', { name: 'Edit account' });
    const nameInput = within(editDialog).getByLabelText(/Account name/);
    await user.clear(nameInput);
    await user.type(nameInput, 'Main checking');
    await user.click(within(editDialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(async () => expect((await db.accounts.toArray())[0].name).toBe('Main checking'));

    // Archive, then view archived and restore
    await user.click(await screen.findByRole('button', { name: 'Archive Main checking' }));
    await waitFor(async () => expect((await db.accounts.toArray())[0].archived).toBe(1));
    await user.click(await screen.findByRole('button', { name: /Archived \(1\)/ }));
    await user.click(await screen.findByRole('button', { name: 'Restore Main checking' }));
    await waitFor(async () => expect((await db.accounts.toArray())[0].archived).toBe(0));

    // Delete with confirmation, then undo
    await user.click(await screen.findByRole('button', { name: 'Back to active' }));
    await user.click(await screen.findByRole('button', { name: 'Delete Main checking' }));
    const confirm = await screen.findByRole('dialog', { name: /Delete Main checking/ });
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await db.accounts.count()).toBe(0));
    const undoButtons = await screen.findAllByRole('button', { name: 'Undo' });
    await user.click(undoButtons[undoButtons.length - 1]); // newest toast
    await waitFor(async () => expect(await db.accounts.count()).toBe(1));
  });

  it('search filters the list', async () => {
    const user = userEvent.setup();
    const { repo } = await import('../db/repository');
    await repo('accounts').create({ name: 'Alpha savings', type: 'savings', balanceCents: 1, includeInNetWorth: true });
    await repo('accounts').create({ name: 'Beta card', type: 'credit_card', balanceCents: 1, includeInNetWorth: true });
    window.location.hash = '#/accounts';
    render(<App />);
    await screen.findByRole('cell', { name: /Alpha savings/ });
    await user.type(screen.getByRole('searchbox', { name: 'Search accounts' }), 'beta');
    await waitFor(() => expect(screen.queryByRole('cell', { name: /Alpha savings/ })).not.toBeInTheDocument());
    expect(screen.getByRole('cell', { name: /Beta card/ })).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 2 accounts')).toBeInTheDocument();
  });

  it('applies and saves the theme and text size settings', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/settings';
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    await user.click(screen.getByRole('radio', { name: 'Larger' }));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(document.documentElement.dataset.textSize).toBe('larger');
    });
    const stored = await db.settings.get('app');
    expect(stored?.value).toMatchObject({ theme: 'dark', textSize: 'larger' });
  });
});
