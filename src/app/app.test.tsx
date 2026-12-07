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
  it('has exactly the required sections, in order, each with a route', () => {
    expect(MODULES.map((m) => m.label)).toEqual([
      'Dashboard', 'Accounts', 'Bills', 'Subscriptions', 'Spending', 'Paycheck Planner',
      'Debt Management', 'Savings & Goals', 'Financial Calendar', 'Reports',
      'Inbox', 'Routines', 'Guides & Reset', 'Automation', 'Settings',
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
    // Only settings, the automations' own bookkeeping (which automations exist and when they ran) and the daily backup of those.
    const bookkeeping = ['settings', 'automations', 'automationRuns', 'snapshots'];
    for (const table of db.tables) {
      if (!bookkeeping.includes(table.name)) expect([table.name, await table.count()]).toEqual([table.name, 0]);
    }
  });

  it('adds, edits, archives, restores and deletes a record through the generic UI', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/savings';
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Savings & Goals' });
    await user.click(await screen.findByRole('button', { name: /All goals as a table/ }));

    // Add
    await user.click(await screen.findByRole('button', { name: 'Add your first goal' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add goal' }));
    expect(await within(dialog).findByText('Goal name is required.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Goal name/), 'Emergency fund');
    await user.type(within(dialog).getByLabelText(/Target amount/), '1,250.50');
    await user.click(within(dialog).getByRole('button', { name: 'Add goal' }));
    await waitFor(async () => expect(await db.goals.count()).toBe(1));
    expect((await db.goals.toArray())[0]).toMatchObject({ name: 'Emergency fund', targetCents: 125050 });
    expect(await screen.findByRole('cell', { name: /Emergency fund/ })).toBeInTheDocument();

    // Edit
    await user.click(screen.getByRole('button', { name: 'Edit Emergency fund' }));
    const editDialog = await screen.findByRole('dialog', { name: 'Edit goal' });
    const nameInput = within(editDialog).getByLabelText(/Goal name/);
    await user.clear(nameInput);
    await user.type(nameInput, 'Rainy day');
    await user.click(within(editDialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(async () => expect((await db.goals.toArray())[0].name).toBe('Rainy day'));

    // Archive, then view archived and restore
    await user.click(await screen.findByRole('button', { name: 'Archive Rainy day' }));
    await waitFor(async () => expect((await db.goals.toArray())[0].archived).toBe(1));
    await user.click(await screen.findByRole('button', { name: /Archived \(1\)/ }));
    await user.click(await screen.findByRole('button', { name: 'Restore Rainy day' }));
    await waitFor(async () => expect((await db.goals.toArray())[0].archived).toBe(0));

    // Delete with confirmation, then undo
    await user.click(await screen.findByRole('button', { name: 'Back to active' }));
    await user.click(await screen.findByRole('button', { name: 'Delete Rainy day' }));
    const confirm = await screen.findByRole('dialog', { name: /Delete Rainy day/ });
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await db.goals.count()).toBe(0));
    const undoButtons = await screen.findAllByRole('button', { name: 'Undo' });
    await user.click(undoButtons[undoButtons.length - 1]); // newest toast
    await waitFor(async () => expect(await db.goals.count()).toBe(1));
  });

  it('search filters the list', async () => {
    const user = userEvent.setup();
    const { repo } = await import('../db/repository');
    await repo('goals').create({ name: 'Alpha trip', targetCents: 100, savedCents: 0, goalType: 'other', priority: 'medium' } as never);
    await repo('goals').create({ name: 'Beta laptop', targetCents: 100, savedCents: 0, goalType: 'other', priority: 'medium' } as never);
    window.location.hash = '#/savings';
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /All goals as a table/ }));
    await screen.findByRole('cell', { name: /Alpha trip/ });
    await user.type(screen.getByRole('searchbox', { name: 'Search goals' }), 'beta');
    await waitFor(() => expect(screen.queryByRole('cell', { name: /Alpha trip/ })).not.toBeInTheDocument());
    expect(screen.getByRole('cell', { name: /Beta laptop/ })).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 2 goals')).toBeInTheDocument();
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
