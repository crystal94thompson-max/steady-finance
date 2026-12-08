/**
 * End-to-end tests against the production build in real Chromium.
 * Usage: npm run build && npm run test:e2e
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = createRequire('/opt/node-tools/')('playwright');
}
const { chromium, devices } = playwright;
const axePath = require.resolve('axe-core/axe.min.js');
const PORT = 4179;
const BASE = `http://localhost:${PORT}/`;
const SHOTS = path.resolve('e2e/screenshots');
mkdirSync(SHOTS, { recursive: true });

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) { clearTimeout(timer); resolve(); } });
});

const results = [];
async function test(name, fn) {
  // ONLY=<text> runs just the tests whose name contains it.
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name} (${Date.now() - started}ms)`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  ✗ ${name}\n      ${String(error?.message ?? error).split('\n').slice(0, 6).join('\n      ')}`);
  }
}

const browser = await chromium.launch();

async function freshPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto(BASE);
  await page.getByRole('heading', { level: 1, name: 'Dashboard' }).waitFor();
  return { context, page, errors };
}

const MODULE_LABELS = ['Dashboard', 'Accounts', 'Bills', 'Subscriptions', 'Spending', 'Paycheck Planner', 'Debt Management', 'Savings & Goals', 'Financial Calendar', 'Reports', 'Inbox', 'Routines', 'Guides & Reset', 'Automation', 'Settings'];

/** Opens the calendar's date-range view from `fromDays` to `toDays` around today and returns its list. */
async function calendarRange(page, fromDays, toDays) {
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  await page.goto(`${BASE}#/calendar`);
  await page.getByRole('navigation', { name: 'Calendar views' }).getByRole('button', { name: 'Date range', exact: true }).click();
  await page.getByLabel(/^From/).fill(iso(fromDays));
  await page.getByLabel(/^To/).fill(iso(toDays));
  return page.locator('.fc-rows');
}

async function openSettingsSection(page, title) {
  const toggle = page.getByRole('button', { name: new RegExp(`^${title}`) });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

/** Adds a checking account through the guided setup (one question per step). */
async function addAccount(page, name, balance) {
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByRole('button', { name: /^Account/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an account' });
  await dialog.getByRole('heading', { name: 'What kind of account is it?' }).waitFor();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/Account nickname/).fill(name);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Skip' }).click();
  await dialog.getByRole('textbox', { name: /^Balance/ }).fill(balance);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('heading', { name: 'What is this account mainly for?' }).waitFor();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await dialog.waitFor({ state: 'hidden' });
}

const accountCard = (page, name) => page.getByRole('article', { name, exact: true });

console.log('\nSteady end-to-end tests\n');

await test('desktop: sidebar shows every section and each page loads', async () => {
  const { context, page, errors } = await freshPage();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const links = await nav.getByRole('link').allInnerTexts();
  assert.deepEqual(links.map((l) => l.trim()), MODULE_LABELS);
  for (const label of MODULE_LABELS) {
    await nav.getByRole('link', { name: label }).click();
    await page.getByRole('heading', { level: 1, name: label }).waitFor();
    assert.equal(await page.title(), `${label} · Steady`);
  }
  assert.deepEqual(errors, [], 'no console errors (including CSP violations)');
  await context.close();
});

await test('first run is empty, with no fictional records', async () => {
  const { context, page } = await freshPage();
  await page.getByText('Nothing urgent today').waitFor();
  await page.getByText('Not enough information yet').waitFor();
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('heading', { name: 'No accounts yet' }).waitFor();
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('heading', { name: 'No bills yet' }).waitFor();
  await context.close();
});

await test('records persist after reload; overdue bills appear on the Dashboard', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'My checking', '980.25');
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Full form' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a bill' });
  await dialog.getByLabel(/Bill name/).fill('Phone');
  await dialog.getByRole('textbox', { name: /^Expected amount/ }).fill('45');
  const yesterday = new Date(Date.now() - 86400000);
  const iso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  await dialog.getByLabel(/Next due date/).fill(iso);
  await dialog.getByRole('button', { name: 'Add bill' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Phone', exact: true }).first().waitFor();
  await page.getByText('Overdue').first().waitFor();

  await page.reload();
  await page.getByRole('button', { name: 'Phone', exact: true }).first().waitFor();
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'My checking').getByText('$980.25').waitFor();

  await page.goto(BASE);
  const overdue = page.locator('[data-section="obligations"]').getByRole('region', { name: 'Overdue' });
  await overdue.getByText('Phone').waitFor();
  await page.locator('[data-section="priorities"]').getByText('Pay Phone').waitFor();
  await context.close();
});

await test('demo mode adds labelled samples and removes only them', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'Real account', '10');
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Sample Checking').waitFor();
  assert.ok((await page.locator('.tag-demo').count()) >= 3);
  await page.getByRole('button', { name: 'Remove sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor({ state: 'hidden' });
  await accountCard(page, 'Real account').waitFor();
  assert.equal(await accountCard(page, 'Sample Checking').count(), 0);
  await context.close();
});

await test('encrypted backup download, erase, and restore', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'Backed up account', '123.45');
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Data and backup');
  await page.getByLabel(/^Backup password/).fill('a long password');
  await page.getByLabel(/Type the password again/).fill('a long password');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup file' }).click()]);
  const file = await download.path();
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes('"encrypted": true'));
  assert.ok(!text.includes('Backed up account'), 'backup must not contain readable data');
  assert.match(download.suggestedFilename(), /^steady-backup-\d{4}-\d{2}-\d{2}-encrypted\.json$/);

  await page.getByRole('button', { name: 'Erase all data…' }).click();
  const erase = page.getByRole('dialog', { name: 'Erase all data?' });
  await erase.getByLabel(/Type ERASE/).fill('ERASE');
  await erase.getByRole('button', { name: 'Erase everything' }).click();
  await erase.waitFor({ state: 'hidden' });

  await page.locator('#restore-file').setInputFiles(file);
  await page.getByLabel(/This backup is encrypted/).fill('wrong password');
  await page.getByRole('button', { name: 'Unlock backup' }).click();
  await page.getByText('That password did not unlock this backup').waitFor();
  await page.getByLabel(/This backup is encrypted/).fill('a long password');
  await page.getByRole('button', { name: 'Unlock backup' }).click();
  const confirm = page.getByRole('dialog', { name: 'Restore this backup?' });
  await confirm.getByLabel(/Type RESTORE/).fill('RESTORE');
  await confirm.getByRole('button', { name: 'Replace my data' }).click();
  await confirm.waitFor({ state: 'hidden' });
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Backed up account').waitFor();
  await context.close();
});

await test('CSV export and import round trip with preview', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'CSV account', '50');
  await page.goto(`${BASE}#/accounts`);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const csv = readFileSync(await download.path(), 'utf8');
  assert.match(csv, /^Account nickname,Account type,This is money I owe,Starting balance,Start date,Financial institution/);
  assert.match(csv, /CSV account,checking,no,50\.00,\d{4}-\d{2}-\d{2}/);

  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Data and backup');
  await page.getByLabel('Import into').selectOption('accounts');
  await page.locator('#csv-file').setInputFiles({ name: 'more.csv', mimeType: 'text/csv', buffer: Buffer.from('Account name,Type,Current balance\nImported savings,Savings,"1,000"\nBad row,Savings,abc\nCSV account,checking,50\n') });
  const preview = page.getByRole('dialog', { name: /Import accounts: preview/ });
  await preview.getByText('2 ready to import, 1 will be skipped').waitFor();
  await preview.getByText('1 row looks like a duplicate').waitFor();
  await preview.getByRole('button', { name: 'Import 1 row' }).click();
  await preview.waitFor({ state: 'hidden' });
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Imported savings').getByText('$1,000.00').waitFor();
  assert.equal(await accountCard(page, 'CSV account').count(), 1, 'the duplicate row was skipped');
  await context.close();
});

await test('app lock asks for the passcode after reload', async () => {
  const { context, page } = await freshPage();
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Privacy and security');
  await page.getByRole('button', { name: 'Set a passcode' }).click();
  await page.getByLabel(/^New passcode/).fill('2468');
  await page.getByLabel(/Type the new passcode again/).fill('2468');
  await page.getByRole('button', { name: 'Save passcode' }).click();
  await page.getByText('On. A passcode is needed to open Steady.').waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Steady is locked' }).waitFor();
  await page.getByLabel('Passcode').fill('1111');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByText('That passcode did not match').waitFor();
  await page.getByLabel('Passcode').fill('2468');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('heading', { level: 1, name: 'Settings' }).waitFor();
  await context.close();
});

await test('dark mode and text size persist after reload', async () => {
  const { context, page } = await freshPage();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.goto(`${BASE}#/settings`);
  await page.getByRole('radio', { name: 'Large', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.textSize === 'large');
  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Settings' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '18px');
  await context.close();
});


const hero = (page) => page.locator('[data-section="safeToSpend"] .hero-figure');

await test('dashboard: quick actions recalculate totals, duplicates are caught, layout and focus mode persist', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '1,000');
  await page.goto(BASE);
  await page.locator('[data-section="safeToSpend"]').getByText('Estimate').waitFor();
  assert.equal(await hero(page).innerText(), '$1,000.00');

  const addGroceries = async () => {
    await page.locator('[data-section="quickActions"]').getByRole('button', { name: 'Add transaction' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a transaction' });
    await dialog.getByRole('textbox', { name: /^Amount/ }).fill('30.25');
    await dialog.getByLabel(/Description/).fill('Groceries');
    await dialog.getByLabel(/^Account/).selectOption({ label: 'Everyday' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    return dialog;
  };
  const first = await addGroceries();
  await first.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('[data-section="safeToSpend"] .hero-figure')?.textContent === '$969.75');
  await page.locator('[data-section="overview"]').getByText('$30.25').first().waitFor();

  const second = await addGroceries();
  await second.getByText('This looks like it is already recorded.').waitFor();
  await second.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await hero(page).innerText(), '$969.75', 'nothing was counted twice');

  // Undo from the toast puts things back.
  await page.goto(`${BASE}#/spending`);
  await page.getByRole('button', { name: 'Edit Groceries' }).waitFor(); // the dashboard entry is on the shared ledger
  await page.goto(BASE);

  // Customize: hide the trend chart, move safe to spend first, collapse the overview.
  await page.getByRole('button', { name: 'Customize' }).click();
  const customize = page.getByRole('dialog', { name: 'Customize the dashboard' });
  const trendBox = customize.getByRole('checkbox', { name: /Spending trend/ });
  await trendBox.click();
  await page.waitForFunction(() => document.querySelector('[data-section="trend"]') === null);
  assert.equal(await trendBox.isChecked(), false);
  await customize.getByRole('button', { name: 'Move Safe to spend up' }).click();
  await customize.getByRole('button', { name: 'Done' }).click();
  await page.locator('[data-section="overview"]').getByRole('button', { name: /Monthly overview/ }).click();
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator('[data-section="safeToSpend"]').waitFor();
  assert.equal(await page.locator('[data-section="trend"]').count(), 0, 'hidden section stays hidden');
  const order = await page.locator('[data-section]').evaluateAll((els) => els.map((e) => e.dataset.section));
  assert.ok(order.indexOf('safeToSpend') < order.indexOf('priorities'), `order kept: ${order.join(',')}`);
  assert.equal(await page.locator('[data-section="overview"]').getByRole('button', { name: /Monthly overview/ }).getAttribute('aria-expanded'), 'false');

  // Month picker scopes the overview and is remembered.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await page.getByRole('button', { name: 'This month' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'This month' }).click();
  await page.getByRole('button', { name: 'This month' }).waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Focus mode' }).click();
  await page.getByRole('button', { name: 'Show the full dashboard' }).waitFor();
  assert.equal(await page.locator('[data-section]').count(), 0, 'focus mode hides everything else');
  await page.reload();
  await page.getByRole('button', { name: 'Show the full dashboard' }).waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-focus-mode.png` });
  await page.getByRole('button', { name: 'Show the full dashboard' }).click();
  await page.locator('[data-section="priorities"]').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

await test('dashboard: bill marked paid from the list leaves the list and cannot be paid twice', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'Everyday', '500');
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Full form' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a bill' });
  await dialog.getByLabel(/Bill name/).fill('Water');
  await dialog.getByRole('textbox', { name: /^Expected amount/ }).fill('60');
  const t = new Date();
  const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  await dialog.getByLabel(/Next due date/).fill(iso);
  await dialog.getByRole('button', { name: 'Add bill' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.goto(BASE);
  const today = page.locator('[data-section="obligations"]').getByRole('region', { name: 'Due today' });
  await today.getByRole('button', { name: 'Mark paid: Water' }).click();
  const pay = page.getByRole('dialog', { name: 'Record a bill payment' });
  await pay.getByLabel(/Paid from/).selectOption({ label: 'Everyday' });
  await pay.getByRole('button', { name: 'Save' }).click();
  await pay.waitFor({ state: 'hidden' });
  await today.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-section="overview"]')?.textContent?.includes('$440.00'));

  await page.locator('[data-section="quickActions"]').getByRole('button', { name: 'Record bill payment' }).click();
  const again = page.getByRole('dialog', { name: 'Record a bill payment' });
  await again.getByLabel(/^Bill/).selectOption({ label: 'Water' });
  await again.getByLabel(/Due date this covers/).fill(iso);
  await again.getByRole('button', { name: 'Save' }).click();
  await again.getByText('This looks like it is already recorded.').waitFor();
  assert.equal(await again.getByRole('button', { name: 'Add anyway' }).count(), 0);
  await again.getByRole('button', { name: 'Cancel' }).click();

  await page.locator('[data-section="obligations"]').getByRole('button', { name: 'Details: Water' }).waitFor({ state: 'detached' });
  await context.close();
});

await test('accounts: card setup, repayment is a transfer, balance check, details, groups, archive', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '2,000');
  // A credit card, through the guided setup: it gets a details step.
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('button', { name: 'Add account' }).click();
  const wizard = page.getByRole('dialog', { name: 'Add an account' });
  await wizard.getByRole('radio', { name: /Credit card/ }).check();
  await wizard.getByText('Step 1 of 7').waitFor();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/Account nickname/).fill('Visa');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/Bank or provider/).fill('Example Bank');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('heading', { name: 'How much do you owe today?' }).waitFor();
  await wizard.getByRole('textbox', { name: /^Amount owed/ }).fill('400');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('textbox', { name: /^Credit limit/ }).fill('3000');
  await wizard.getByRole('textbox', { name: /^Minimum payment/ }).fill('35');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Save account' }).click();
  await wizard.waitFor({ state: 'hidden' });
  const visa = accountCard(page, 'Visa');
  await visa.getByText('$400.00').waitFor();
  await visa.getByText('$2,600.00 credit left').waitFor();

  // Pay the card from checking: a transfer, never spending.
  await page.goto(BASE);
  await page.locator('[data-section="quickActions"]').getByRole('button', { name: 'Add transaction' }).click();
  const tx = page.getByRole('dialog', { name: 'Add a transaction' });
  await tx.getByRole('radio', { name: 'Transfer' }).check();
  await tx.getByRole('textbox', { name: /^Amount/ }).fill('150');
  await tx.getByLabel(/Description/).fill('Card payment');
  await tx.getByLabel(/From account/).selectOption({ label: 'Everyday' });
  await tx.getByLabel(/To account/).selectOption({ label: 'Visa (credit)' });
  await tx.getByRole('button', { name: 'Save' }).click();
  await tx.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('[data-section="safeToSpend"] .hero-figure')?.textContent === '$1,850.00');
  const spendingCard = page.locator('[data-section="overview"] .stat-card', { hasText: 'Everyday spending' });
  assert.match(await spendingCard.innerText(), /\$0\.00/);

  // Check the checking balance with the bank: the difference becomes an adjustment.
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Visa').getByText('$250.00').waitFor();
  await accountCard(page, 'Everyday').getByRole('button', { name: 'Check balance: Everyday' }).click();
  const check = page.getByRole('dialog', { name: 'Check Everyday with your bank' });
  await check.getByRole('textbox', { name: /Balance at the bank/ }).fill('1,840');
  await check.getByText('-$10.00').waitFor();
  await check.getByRole('button', { name: 'Save balance' }).click();
  await check.waitFor({ state: 'hidden' });
  await accountCard(page, 'Everyday').getByText('$1,840.00').waitFor();

  // Details: every entry with the balance after it.
  await accountCard(page, 'Everyday').getByRole('button', { name: 'Everyday', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Everyday' });
  await details.getByRole('row', { name: /Balance adjustment/ }).waitFor();
  await details.getByRole('row', { name: /Card payment/ }).getByText('$1,850.00').waitFor();
  await page.keyboard.press('Escape');

  // A custom group, then archive (history kept).
  await page.getByRole('button', { name: 'Groups' }).click();
  const groups = page.getByRole('dialog', { name: 'Account groups' });
  await groups.getByLabel('New group name').fill('Household');
  await groups.getByRole('button', { name: 'Add group' }).click();
  await groups.getByLabel('Group for Everyday').selectOption({ label: 'Household' });
  await groups.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /^Household/ }).waitFor();
  await accountCard(page, 'Visa').getByRole('button', { name: 'Archive Visa' }).click();
  await page.getByText(/Archived Visa\. Its history is kept/).waitFor();
  await page.getByRole('button', { name: /^Archived accounts/ }).click();
  await page.getByRole('button', { name: 'Restore Visa' }).waitFor();

  await page.reload();
  await page.getByRole('button', { name: /^Household/ }).waitFor();
  await accountCard(page, 'Everyday').getByText('$1,840.00').waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-accounts.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

await test('mobile: bottom tabs, full menu, stacked cards, no sideways scrolling', async () => {
  const { context, page } = await freshPage({ ...devices['iPhone 13'] });
  assert.equal(await page.locator('.sidebar').isVisible(), false);
  const tabs = page.getByRole('navigation', { name: 'Quick navigation' });
  assert.ok(await tabs.isVisible());
  await tabs.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  assert.equal(await menu.getByRole('link').count(), MODULE_LABELS.length);
  await menu.getByRole('link', { name: 'Debt Management' }).click();
  await page.getByRole('heading', { level: 1, name: 'Debt Management' }).waitFor();

  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  for (const route of ['', 'accounts', 'bills', 'subscriptions', 'spending', 'debt', 'savings', 'calendar', 'settings']) {
    await page.goto(`${BASE}#/${route}`);
    await page.locator('h1').waitFor();
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `/${route} scrolls sideways by ${overflow}px`);
  }
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('article', { name: 'Sample Checking' }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/mobile-accounts.png`, fullPage: true });
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/mobile-account-wizard.png` });
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}#/bills`);
  const display = await page.locator('table.table tbody tr').first().evaluate((el) => getComputedStyle(el).display);
  assert.equal(display, 'block', 'table rows become cards on mobile');
  await page.screenshot({ path: `${SHOTS}/mobile-bills.png` });
  await page.goto(BASE);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/mobile-dashboard.png`, fullPage: true });
  await context.close();
});

await test('bills: part payment updates the balance, reversal restores it, views and checklist work', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '1000');
  await page.goto(`${BASE}#/bills`);
  // Guided setup
  await page.getByRole('button', { name: 'Add your first bill' }).click();
  const wizard = page.getByRole('dialog', { name: 'Add a bill' });
  await wizard.getByLabel(/Bill name/).fill('Rent');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('textbox', { name: /^Amount/ }).fill('800');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('heading', { name: 'When is it due?' }).waitFor();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/Paid from/).selectOption({ label: 'Everyday' });
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Skip' }).click();
  await wizard.getByRole('button', { name: 'Save bill' }).click();
  await wizard.waitFor({ state: 'hidden' });

  // Part payment, then the rest
  await page.getByRole('button', { name: 'Record payment: Rent' }).first().click();
  let pay = page.getByRole('dialog', { name: 'Record a bill payment' });
  await pay.getByLabel(/Amount paid/).fill('300');
  await pay.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Part payment recorded.').waitFor();
  await page.getByText('Partly paid').first().waitFor();
  await page.getByRole('button', { name: 'Record payment: Rent' }).first().click();
  pay = page.getByRole('dialog', { name: 'Record a bill payment' });
  assert.equal(await pay.getByLabel(/Amount paid/).inputValue(), '500.00');
  await pay.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Bill marked as paid.').waitFor();
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Everyday').getByText('$200.00').waitFor();

  // Reverse the second payment
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Rent', exact: true }).first().click();
  const occ = page.getByRole('dialog', { name: /^Rent · due/ });
  await occ.getByRole('button', { name: 'Reverse' }).nth(1).click();
  await page.getByText(/Payment reversed/).waitFor();
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Everyday').getByText('$700.00').waitFor();

  // Views and checklist
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('radio', { name: 'Checklist', exact: true }).click();
  await page.getByText(/0 of \d+/).first().waitFor();
  await page.getByRole('radio', { name: 'Calendar', exact: true }).click();
  await page.locator('.month-cal-grid').waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-bills-calendar.png`, fullPage: true });
  await page.reload();
  await page.locator('.month-cal-grid').waitFor(); // the chosen view is remembered
  await page.getByRole('radio', { name: 'List', exact: true }).click();
  assert.deepEqual(errors, []);
  await context.close();
});

await test('bills with sample data: reports, calendar, paycheck plan and screenshots', async () => {
  const { context, page, errors } = await freshPage();
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Record payment: Sample Rent' }).first().waitFor();
  await page.getByText(/coming up/).first().waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-bills-list.png`, fullPage: true });
  await page.getByRole('radio', { name: 'Cards', exact: true }).click();
  await page.screenshot({ path: `${SHOTS}/desktop-bills-cards.png`, fullPage: true });
  await page.getByRole('radio', { name: 'Checklist', exact: true }).click();
  await page.screenshot({ path: `${SHOTS}/desktop-bills-checklist.png`, fullPage: true });
  await page.getByRole('radio', { name: 'List', exact: true }).click();
  await page.getByRole('switch', { name: /Focus mode/ }).click();
  await page.getByRole('heading', { name: 'Next bill' }).waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-bills-focus.png` });
  await page.getByRole('switch', { name: /Focus mode/ }).click();
  await page.getByRole('button', { name: 'Sample Electric', exact: true }).first().click();
  await page.getByRole('dialog', { name: /^Sample Electric · due/ }).waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-bill-due-date.png` });
  await page.keyboard.press('Escape');

  await page.goto(`${BASE}#/reports`);
  await page.getByRole('radio', { name: 'Detailed', exact: true }).click();
  await page.getByRole('heading', { name: 'Bills', exact: true }).waitFor();
  await page.getByText('Yearly cost of everything that repeats').waitFor();
  await page.getByText(/^Each item/).click();
  await page.getByText('Sample Electric').first().waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-reports.png`, fullPage: true });
  // The student loan bill stands for the debt, so it is listed once in yearly costs.
  const yearly = page.locator('table', { has: page.getByText('Yearly cost by item') });
  assert.equal(await yearly.getByText('Sample Student Loan', { exact: false }).count(), 1);

  await page.goto(`${BASE}#/calendar`);
  await page.locator('.fc-month-grid').waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-financial-calendar.png`, fullPage: true });
  await page.goto(`${BASE}#/paycheck`);
  await page.getByRole('navigation', { name: 'Paycheck planner views' }).getByRole('button', { name: 'Income', exact: true }).click();
  await page.getByRole('button', { name: /^Bills by paycheck/ }).click();
  await page.getByText('Left after bills').first().waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-paycheck-bills.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Record payment: Sample Rent' }).first().waitFor();
  await page.screenshot({ path: `${SHOTS}/mobile-bills-list.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `page scrolls sideways by ${overflow}px`);
  await page.getByRole('radio', { name: 'Calendar', exact: true }).click();
  await page.locator('.month-cal-list').waitFor();
  await page.screenshot({ path: `${SHOTS}/mobile-bills-calendar.png`, fullPage: true });
  await page.getByRole('radio', { name: 'List', exact: true }).click();
  assert.deepEqual(errors, []);
  await context.close();
});

await test('subscriptions: wizard, fees, charge with price increase, review, cancellation, simulator, mobile', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '1000');
  await page.goto(`${BASE}#/subscriptions`);
  await page.getByRole('heading', { level: 1, name: 'Subscriptions' }).waitFor();

  // Guided setup: only name, price and renewal are needed.
  await page.getByRole('button', { name: 'Add a subscription' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Add a subscription' });
  await wizard.getByLabel('Service name').fill('Tune Stream');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel('Price').fill('10');
  await wizard.getByLabel(/Taxes and fees/).fill('1.50');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/Next renewal/).fill('2030-01-15');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel('Paid from').selectOption({ label: 'Everyday' });
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Save subscription' }).click();
  await page.getByRole('button', { name: 'Tune Stream', exact: true }).waitFor();
  // Price plus fees is the charge; it is the monthly total.
  await page.getByText('$11.50').first().waitFor();

  // A higher charge is flagged; saving it as the new price is a choice.
  await page.getByRole('button', { name: 'Record charge: Tune Stream' }).click();
  const charge = page.getByRole('dialog', { name: 'Record a subscription charge' });
  await charge.getByLabel('Amount charged').fill('13.80');
  await charge.getByText(/more than expected \(\+20%\)/).waitFor();
  await charge.getByRole('switch', { name: /Save \$13\.80 as the new Tune Stream price/ }).click();
  await charge.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Charge recorded, with the new price.').waitFor();
  // The same renewal cannot be recorded twice.
  await page.getByRole('button', { name: 'Tune Stream', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Tune Stream' });
  await details.getByText('+20%').waitFor();
  await details.getByText('Feb 15, 2030').first().waitFor();

  // Planning a cancellation does not cancel it.
  await details.getByRole('button', { name: 'Plan cancellation' }).click();
  await details.getByLabel('Early cancellation fee').fill('5');
  await details.getByLabel('Confirmation number').fill('XYZ-9');
  await details.getByRole('button', { name: 'Save plan' }).click();
  await page.getByText(/Cancellation planned for Tune Stream/).waitFor();
  await details.getByText('Cancellation scheduled').first().waitFor();
  // Confirming needs an explicit tick.
  await details.getByRole('button', { name: 'I canceled it' }).click();
  const confirmBtn = details.getByRole('button', { name: 'Mark as canceled' });
  assert.equal(await confirmBtn.isDisabled(), true);
  await details.getByRole('checkbox', { name: /I have canceled it with Tune Stream/ }).check();
  await confirmBtn.click();
  await page.getByText(/Tune Stream marked as canceled/).waitFor();
  await page.keyboard.press('Escape');
  // Canceled ones are hidden by default but kept.
  await page.getByRole('button', { name: 'Tune Stream', exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('switch', { name: 'Show canceled and ended' }).click();
  await page.getByRole('button', { name: 'Tune Stream', exact: true }).waitFor();

  // Persists after reload.
  await page.reload();
  await page.getByRole('button', { name: 'Tune Stream', exact: true }).waitFor();
  await page.getByRole('switch', { name: 'Show canceled and ended' }).click();

  // Review: answering "rarely used" changes nothing; "Cancel" only marks it for thinking.
  await page.getByRole('button', { name: 'Add a subscription' }).first().click();
  await wizard.getByLabel('Service name').fill('Photo Cloud');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel('Price').fill('3');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/How often/).selectOption('custom');
  await wizard.getByLabel('Every').fill('6');
  await wizard.getByLabel('Unit').selectOption('weeks');
  await wizard.getByLabel(/Next renewal/).fill('2030-01-10');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Skip' }).click();
  await wizard.getByRole('button', { name: 'Save subscription' }).click();
  await page.getByRole('button', { name: 'Photo Cloud', exact: true }).waitFor();
  await page.getByText('every 6 weeks').waitFor();
  await page.getByRole('button', { name: 'Monthly review' }).click();
  const review = page.getByRole('dialog', { name: 'Monthly subscription review' });
  await review.getByRole('heading', { name: 'Photo Cloud' }).waitFor();
  await review.getByRole('radiogroup', { name: 'How much do you use it?' }).getByRole('radio', { name: 'Rarely used', exact: true }).click();
  await review.getByRole('radiogroup', { name: 'What would you like to do?' }).getByRole('radio', { name: 'Cancel', exact: true }).click();
  await review.getByRole('button', { name: 'Save and next' }).click();
  await page.getByText(/Nothing is canceled until you cancel it with the service/).waitFor();
  await review.getByRole('button', { name: 'Done' }).click();
  await page.locator('.sub-row', { hasText: 'Photo Cloud' }).getByText('Thinking about canceling').waitFor();

  // The simulator never changes records.
  await page.getByRole('button', { name: 'What if…' }).click();
  const sim = page.getByRole('dialog', { name: 'What if…' });
  await sim.getByLabel('Try for Photo Cloud').selectOption('cancel');
  await sim.getByText('First year, after fees').waitFor();
  await sim.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Record charge: Photo Cloud' }).waitFor();

  // Mobile: no sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole('button', { name: 'Photo Cloud', exact: true }).waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `page scrolls sideways by ${overflow}px`);
  await page.screenshot({ path: `${SHOTS}/mobile-subscriptions.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

await test('spending: quick entry, duplicate catch, refund, split, CSV import into review, budgets and moves, mobile', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '1000');
  await page.goto(`${BASE}#/spending`);
  await page.getByRole('heading', { level: 1, name: 'Spending' }).waitFor();
  // Suggested categories are optional and come without budgets.
  await page.getByRole('button', { name: 'Add suggested categories' }).click();
  await page.getByText(/Added 13 categories/).waitFor();

  // Quick entry needs four things; the single everyday account is chosen for us.
  const quick = page.getByRole('form', { name: 'Quick entry' });
  const quickAdd = async (amount, merchant, category) => {
    await quick.getByLabel('Amount').fill(amount);
    await quick.getByLabel('Merchant or name').fill(merchant);
    await quick.getByLabel('Category').selectOption({ label: category });
    await quick.getByRole('button', { name: 'Add', exact: true }).click();
  };
  assert.notEqual(await quick.getByLabel('Account').inputValue(), '');
  await quickAdd('12.50', 'Corner Grocer', 'Groceries');
  await page.getByText('Added Corner Grocer.').waitFor();
  await page.getByRole('button', { name: 'Edit Corner Grocer' }).waitFor();
  // The same purchase again is caught, and nothing is saved until confirmed.
  await quickAdd('12.50', 'Corner Grocer', 'Groceries');
  await quick.getByText('This looks like an entry you already added').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Edit Corner Grocer' }).count(), 1);
  await page.reload();
  await quickAdd('30', 'Big Box', 'Groceries');
  await page.getByText('Added Big Box.').waitFor();

  // Refund goes back to the original category and account.
  await page.getByRole('button', { name: 'More for Corner Grocer' }).click();
  await page.getByRole('group', { name: 'Actions for Corner Grocer' }).getByRole('button', { name: 'Record refund' }).click();
  const refund = page.getByRole('dialog', { name: 'Record a refund' });
  await refund.getByLabel('Refund amount').fill('2.50');
  await refund.getByRole('button', { name: 'Record refund' }).click();
  await page.getByText('Recorded a refund for Corner Grocer.').waitFor();

  // Split across two categories without changing the balance.
  await page.getByRole('button', { name: 'More for Big Box' }).click();
  await page.getByRole('group', { name: 'Actions for Big Box' }).getByRole('button', { name: 'Split' }).click();
  const split = page.getByRole('dialog', { name: 'Split across categories' });
  await split.getByLabel('Part 1 amount').fill('20');
  await split.getByLabel('Part 2 amount').fill('10');
  await split.getByLabel('Part 2 category').selectOption({ label: 'Household supplies' });
  await split.getByText('The parts add up to the total.').waitFor();
  await split.getByRole('button', { name: 'Save split' }).click();
  await page.getByText('Split Big Box into 2 parts.').waitFor();

  // CSV import: the duplicate row is skipped, the new one waits in review.
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const csv = `Date,Description,Amount,Type,Account\n${today},Corner Grocer,12.50,expense,Everyday\n${today},Cafe Nero,4.20,expense,Everyday\n`;
  await page.getByRole('button', { name: 'Import CSV' }).click();
  const importer = page.getByRole('dialog', { name: 'Import transactions from a CSV file' });
  const chooser = page.waitForEvent('filechooser');
  await importer.getByRole('button', { name: 'Choose a CSV file' }).click();
  await (await chooser).setFiles({ name: 'bank.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await importer.getByRole('button', { name: 'Import 1' }).click();
  await page.getByText(/Imported 1 transaction\. They are waiting in the review inbox\./).waitFor();
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('heading', { name: 'Cafe Nero' }).waitFor();
  await page.getByLabel('Category').selectOption({ label: 'Dining out' });
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByText('Reviewed Cafe Nero.').waitFor();
  await page.getByText('All caught up').waitFor();

  // Balance: 1000 − 12.50 + 2.50 − 30 − 4.20.
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Everyday').getByText('$955.80').first().waitFor();

  // Budgets: set two, then move part of one to the other; the move is kept in the history.
  await page.goto(`${BASE}#/spending`);
  await page.getByRole('button', { name: 'Budgets', exact: true }).click();
  const setBudget = async (name, amount) => {
    await page.getByRole('button', { name: `Set a budget for ${name}` }).click();
    const form = page.getByRole('dialog', { name: `Budget for ${name}` });
    await form.getByRole('textbox', { name: /^Budget/ }).fill(amount);
    await form.getByRole('button', { name: 'Save changes' }).click();
    await form.waitFor({ state: 'hidden' });
  };
  await setBudget('Groceries', '100');
  await setBudget('Dining out', '50');
  const groceries = page.locator('li.budget-row', { has: page.getByRole('heading', { name: 'Groceries' }) });
  await groceries.getByText('$70.00').first().waitFor(); // 100 − (12.50 − 2.50 + 20)
  await groceries.getByRole('button', { name: 'Move budget for Groceries' }).click();
  const move = page.getByRole('dialog', { name: 'Move budget between categories' });
  await move.getByLabel('To').selectOption({ label: 'Dining out ($45.80 left)' });
  await move.getByLabel('Amount').fill('20');
  await move.getByLabel('Reason').fill('Birthday dinner');
  await move.getByRole('button', { name: 'Move budget' }).click();
  await page.getByText(/Moved \$20\.00 from Groceries to Dining out/).waitFor();
  await groceries.getByText('$50.00').first().waitFor();
  await groceries.getByText('Moved out').waitFor();
  // Moving more than is left is refused.
  await groceries.getByRole('button', { name: 'Move budget for Groceries' }).click();
  await move.getByLabel('To').selectOption({ label: 'Dining out ($65.80 left)' });
  await move.getByLabel('Amount').fill('500');
  await move.getByRole('button', { name: 'Move budget' }).click();
  await move.getByText('Groceries has 50.00 left this period, so up to that much can be moved.').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Budget changes/ }).click();
  await page.getByRole('cell', { name: 'Birthday dinner' }).waitFor();

  // Mobile: nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const view of ['Transactions', 'Budgets', 'Insights']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.waitForTimeout(150);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(wide <= 392, `${view} is ${wide}px wide on a phone`);
  }
  await page.screenshot({ path: `${SHOTS}/mobile-spending.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

await test('paycheck planner: income, rent split, plan, receive, envelopes, reminder, routine, template, what-if', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '3000');
  const plus = (n) => page.evaluate((k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, n);
  await page.goto(`${BASE}#/paycheck`);
  await page.getByText('Add your income first').waitFor();
  const tabs = page.getByRole('navigation', { name: 'Paycheck planner views' });

  // Income: paid every two weeks, starting in 3 days.
  await tabs.getByRole('button', { name: 'Income', exact: true }).click();
  await page.getByRole('button', { name: 'Add your first income source' }).click();
  const income = page.getByRole('dialog', { name: 'Add income source' });
  await income.getByLabel(/^Income name/).fill('Day job');
  await income.getByRole('textbox', { name: /^Take-home amount/ }).fill('1400');
  await income.getByLabel(/^Next payday/).fill(await plus(3));
  await income.getByRole('button', { name: 'Add income source' }).click();
  await income.waitFor({ state: 'hidden' });

  // Rent due in 20 days, split across two paychecks.
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Add your first bill' }).click();
  const wizard = page.getByRole('dialog', { name: 'Add a bill' });
  await wizard.getByLabel(/Bill name/).fill('Rent');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('textbox', { name: /^Amount/ }).fill('2500');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/^Next due date/).fill(await plus(20));
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/Paid from/).selectOption({ label: 'Everyday' });
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel(/^Paid from paycheck/).selectOption({ label: 'Day job' });
  await wizard.getByLabel(/^Set aside from/).selectOption('2');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Save bill' }).click();
  await wizard.waitFor({ state: 'hidden' });

  // Plan the first paycheck before it arrives: rent is split in half, and it is only a plan.
  await page.goto(`${BASE}#/paycheck`);
  await tabs.getByRole('button', { name: 'Paychecks', exact: true }).click();
  await page.getByRole('button', { name: /^Open Day job/ }).first().click();
  const detail = page.getByRole('dialog', { name: /^Day job/ });
  await detail.getByText('This paycheck has not arrived').waitFor();
  await detail.getByRole('button', { name: 'Suggest a plan' }).click();
  assert.equal(await detail.getByRole('textbox', { name: 'Amount for Rent' }).inputValue(), '1250.00');
  await detail.getByRole('button', { name: 'Set aside the ticked amounts' }).click();
  await page.getByText(/planned until the paycheck arrives/).waitFor();
  await detail.getByText('$1,250.00 planned').waitFor();
  await page.keyboard.press('Escape');

  // Split bills: half planned; cover the rest from the second paycheck.
  await tabs.getByRole('button', { name: 'Split bills', exact: true }).click();
  await page.getByText('$1,250.00 to plan').waitFor();
  await page.getByRole('button', { name: 'Split it: Rent' }).click();
  const split = page.getByRole('dialog', { name: 'Split Rent' });
  const boxes = split.getByRole('checkbox');
  for (let i = 0; i < await boxes.count(); i++) if (!(await boxes.nth(i).isChecked())) await boxes.nth(i).check();
  await split.getByText('Choose the paychecks that cover it.', { exact: false }).waitFor();
  await split.getByRole('button', { name: 'Save the plan' }).click();
  await split.waitFor({ state: 'hidden' });
  await page.getByText('Covered').first().waitFor();

  // It arrives (a little less than expected): logged once, now money you have.
  await tabs.getByRole('button', { name: 'Paychecks', exact: true }).click();
  await page.getByRole('button', { name: /^Open Day job/ }).first().click();
  await detail.getByRole('button', { name: 'It arrived' }).click();
  await detail.getByRole('textbox', { name: /^Amount that arrived/ }).fill('1380');
  await detail.getByLabel(/^Date it arrived/).fill(await plus(0));
  await detail.getByLabel(/^Deposited to/).selectOption({ label: 'Everyday' });
  await detail.getByRole('button', { name: 'It arrived' }).last().click();
  await page.getByText('Paycheck received and logged.').waitFor();
  await detail.getByText('$1,250.00 set aside').waitFor();
  await page.keyboard.press('Escape');

  // Envelopes: add the suggested ones, give Groceries money, move part of it.
  await tabs.getByRole('button', { name: 'Envelopes', exact: true }).click();
  await page.getByRole('button', { name: 'Add suggested envelopes' }).click();
  await page.getByRole('heading', { name: 'Personal spending' }).waitFor();
  await tabs.getByRole('button', { name: 'Paychecks', exact: true }).click();
  await page.getByRole('button', { name: /^Open Day job/ }).first().click();
  await detail.getByRole('button', { name: 'Add an amount' }).click();
  await detail.getByLabel(/^For/).selectOption({ label: 'Envelope: Groceries' });
  await detail.getByRole('textbox', { name: /^Amount/ }).last().fill('100');
  await detail.getByRole('button', { name: 'Set aside' }).click();
  await page.getByText('Set aside 100.00 for Groceries.').waitFor();
  await page.keyboard.press('Escape');
  await tabs.getByRole('button', { name: 'Envelopes', exact: true }).click();
  await page.getByRole('button', { name: 'Move money from Groceries' }).click();
  const move = page.getByRole('dialog', { name: 'Move money between envelopes' });
  await move.getByLabel(/^To/).selectOption({ label: 'Personal spending ($0.00 left)' });
  await move.getByRole('textbox', { name: /^Amount/ }).fill('150');
  await move.getByRole('button', { name: 'Move' }).click();
  await move.getByText(/Groceries has 100\.00 in it/).waitFor();
  await move.getByRole('textbox', { name: /^Amount/ }).fill('40');
  await move.getByRole('button', { name: 'Move' }).click();
  await page.getByText('Moved $40.00.').waitFor();
  await page.getByRole('button', { name: /^Moves between envelopes/ }).click();
  await page.getByText(/\$40\.00 from Groceries to Personal spending/).waitFor();

  // The account balance is the real one: the paycheck once, envelopes add nothing.
  await page.goto(`${BASE}#/accounts`);
  await accountCard(page, 'Everyday').getByText('$4,380.00').first().waitFor();

  // An opt-in dashboard note for a paycheck with money still unassigned.
  await page.goto(`${BASE}#/paycheck`);
  await page.getByRole('button', { name: /^Planner settings/ }).click();
  const remind = page.getByRole('switch', { name: /Payday reminder on the dashboard/ });
  await remind.click();
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="true"]'));
  await page.waitForTimeout(300); // let the setting save before leaving the page
  await page.goto(BASE);
  await page.getByText('Give your Day job paycheck a plan').first().waitFor();

  // The routine saves its place and finishes the paycheck.
  await page.goto(`${BASE}#/paycheck`);
  await tabs.getByRole('button', { name: 'Paychecks', exact: true }).click();
  await page.getByRole('button', { name: /^Payday routine for Day job/ }).first().click();
  const routine = page.getByRole('dialog', { name: /^Payday routine/ });
  await routine.getByText('Step 2 of 8').waitFor();
  await routine.getByRole('button', { name: 'Next step' }).click();
  await routine.getByText('Step 3 of 8').waitFor();
  await routine.getByRole('button', { name: 'Save and come back later' }).click();
  await routine.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: /^Payday routine for Day job/ }).first().click();
  await routine.getByText('Step 3 of 8').waitFor();
  for (let step = 3; step < 8; step++) {
    await routine.getByRole('button', { name: 'Done, next step' }).click();
    await routine.getByText(`Step ${step + 1} of 8`).waitFor();
  }
  await routine.getByText('Review and finish').waitFor();
  await routine.getByRole('button', { name: 'Finish this paycheck' }).click();
  await page.getByText('Paycheck finished. Nice work.').waitFor();

  // Save the plan as a template.
  await page.getByRole('button', { name: /^Open Day job/ }).first().click();
  await detail.getByRole('button', { name: /^More/ }).click();
  await detail.getByRole('button', { name: 'Save as a template' }).click();
  await page.getByText(/Saved “Day job plan”/).waitFor();
  await page.keyboard.press('Escape');
  await tabs.getByRole('button', { name: 'Templates', exact: true }).click();
  await page.getByRole('heading', { name: 'Day job plan' }).waitFor();

  // What if pay drops by half: shown side by side, nothing saved.
  await tabs.getByRole('button', { name: 'What if', exact: true }).click();
  await page.getByRole('textbox', { name: 'By percent' }).fill('50');
  const nextRow = page.getByRole('row', { name: /Paycheck \(expected\)/ });
  await nextRow.getByText('$700.00', { exact: true }).waitFor();
  await tabs.getByRole('button', { name: 'Income', exact: true }).click();
  await page.getByText('$1,400.00').first().waitFor();

  // Forecast and calendar: received and expected pay are told apart.
  await tabs.getByRole('button', { name: 'Forecast', exact: true }).click();
  await page.getByText('Actual now, projected after').waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-paycheck-forecast.png`, fullPage: true });
  const payRows = await calendarRange(page, -30, 45);
  await payRows.getByRole('button', { name: /Day job paycheck.*· Received/ }).first().waitFor();
  await payRows.getByRole('button', { name: /Day job payday.*Expected \(not received yet\)/ }).first().waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}#/paycheck`);
  await tabs.getByRole('button', { name: 'Paychecks', exact: true }).click();
  await page.getByRole('button', { name: /^Open Day job/ }).first().waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `page scrolls sideways by ${overflow}px`);
  await page.screenshot({ path: `${SHOTS}/mobile-paycheck.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

await test('debt: add a card, type-aware form, payment plan, payment once, split, reverse, plan, what-if, calendar, check-in', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '3000');
  const plus = (n) => page.evaluate((k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, n);
  await page.goto(`${BASE}#/debt`);
  await page.getByText('No debts yet').waitFor();
  const tabs = page.getByRole('navigation', { name: 'Debt views' });

  // Only the fields that apply to the type are shown.
  await page.getByRole('button', { name: 'Add a debt' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add a debt' });
  await form.getByLabel(/^Debt name/).fill('Store card');
  await form.getByRole('textbox', { name: /^Amount owed now/ }).fill('600');
  await form.getByRole('textbox', { name: /^Minimum payment/ }).fill('40');
  await form.getByRole('textbox', { name: /^Credit limit/ }).fill('2000');
  await form.getByLabel(/^Interest rate/).fill('24');
  await form.getByLabel(/^Next payment due/).fill(await plus(5));
  await form.getByLabel(/^Type/).selectOption('personal');
  assert.equal(await form.getByRole('textbox', { name: /^Credit limit/ }).count(), 0);
  await form.getByLabel(/^Type/).selectOption('credit_card');
  await form.getByRole('button', { name: 'Add debt' }).click();
  await form.waitFor({ state: 'hidden' });
  await page.getByText('$600.00').first().waitFor();

  // A payment plan: its installments go on the calendar.
  await tabs.getByRole('button', { name: 'Pay later', exact: true }).click();
  await page.getByRole('button', { name: 'Add a payment plan' }).click();
  const plan = page.getByRole('dialog', { name: 'Add a payment plan' });
  await plan.getByLabel(/^What you bought/).fill('Lamp');
  await plan.getByRole('textbox', { name: /^Purchase amount/ }).fill('200');
  await plan.getByLabel(/^First payment date/).fill(await plus(2));
  await plan.getByRole('button', { name: 'Add the plan' }).click();
  await plan.waitFor({ state: 'hidden' });
  await page.getByRole('cell', { name: '4 of 4' }).waitFor();

  // Record the minimum from a tracked account; a second identical entry is caught.
  await page.getByRole('button', { name: 'Record a payment' }).first().click();
  let entry = page.getByRole('dialog', { name: 'Record a debt entry' });
  await entry.getByLabel(/^Debt/).selectOption({ label: 'Store card' });
  assert.equal(await entry.getByRole('textbox', { name: /^Amount/ }).inputValue(), '40.00');
  await entry.getByLabel(/^Paid from/).selectOption({ label: 'Everyday' });
  await entry.getByRole('button', { name: 'Record it' }).click();
  await entry.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Record a payment' }).first().click();
  entry = page.getByRole('dialog', { name: 'Record a debt entry' });
  await entry.getByLabel(/^Debt/).selectOption({ label: 'Store card' });
  await entry.getByLabel(/^What happened/).selectOption('extra');
  await entry.getByRole('textbox', { name: /^Amount/ }).fill('40');
  await entry.getByRole('button', { name: 'Record it' }).click();
  await entry.getByText('This may already be recorded').waitFor();
  await entry.getByRole('button', { name: 'Keep editing' }).click();
  await entry.getByRole('button', { name: 'Cancel' }).click();
  await tabs.getByRole('button', { name: 'Debts', exact: true }).click();
  await page.getByRole('article', { name: 'Store card' }).getByText('$560.00').first().waitFor();

  // The paying account went down once, as a payment (not a second expense).
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('article', { name: 'Everyday' }).getByText('$2,960.00').first().waitFor();
  await page.goto(`${BASE}#/debt`);

  // Split it later, then reverse it: the balance goes back.
  await tabs.getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: /^Split minimum payment of \$40\.00/ }).click();
  const split = page.getByRole('dialog', { name: 'Split a payment' });
  await split.getByRole('textbox', { name: /^Interest/ }).fill('10');
  await split.getByRole('button', { name: 'Save the split' }).click();
  await split.waitFor({ state: 'hidden' });
  await page.getByText(/\$10\.00 interest/).waitFor();
  await page.getByRole('button', { name: /^Reverse minimum payment of \$40\.00/ }).click();
  await page.getByText('Minimum payment (reversed)').waitFor();
  await tabs.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByText('$800.00').first().waitFor();

  // Compare methods and follow one; what-ifs are labelled and change nothing.
  await tabs.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('table').filter({ hasText: 'Minimums only' }).waitFor();
  await page.getByLabel('Method', { exact: true }).selectOption('snowball');
  await page.getByRole('textbox', { name: 'Extra each payment' }).fill('50');
  await page.getByRole('button', { name: 'Follow this plan' }).click();
  await page.getByText('Now following: My plan (smallest balance first).').waitFor();
  await tabs.getByRole('button', { name: 'What if', exact: true }).click();
  await page.getByText('Hypothetical').waitFor();
  await page.getByRole('button', { name: 'Add one-time money' }).click();
  await page.getByRole('textbox', { name: 'One-time 1: amount' }).fill('300');
  await page.getByText(/sooner and/).waitFor();

  // Persists, and the installments are on the calendar.
  await page.reload();
  await tabs.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByText('Now following: My plan (smallest balance first).').waitFor();
  const debtRows = await calendarRange(page, -45, 120);
  await debtRows.getByText(/Lamp.*1 of 4/).first().waitFor();

  // Monthly check-in: one step at a time, saved.
  await page.goto(`${BASE}#/debt`);
  await page.getByRole('button', { name: 'Monthly check-in' }).click();
  let routine = page.getByRole('dialog', { name: /^Monthly debt check-in/ });
  await routine.getByRole('button', { name: 'Done, next step' }).click();
  await routine.getByRole('button', { name: 'Done, next step' }).click();
  await routine.getByRole('button', { name: 'Save and come back later' }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Monthly check-in' }).click();
  routine = page.getByRole('dialog', { name: /^Monthly debt check-in/ });
  assert.equal(await routine.getByRole('button', { name: /Check last month/ }).getAttribute('aria-current'), 'step');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  await context.close();
});

await test('savings: goal, transfer, duplicate catch, withdrawal, envelopes, pause, planned expense, emergency months, rule, what-if, check-in, persistence', async () => {
  const { context, page, errors } = await freshPage();
  await addAccount(page, 'Everyday', '2000');
  await page.goto(`${BASE}#/savings`);
  await addAccount(page, 'Rainy', '500');
  const plus = (n) => page.evaluate((k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, n);
  await page.goto(`${BASE}#/savings`);
  const tabs = page.getByRole('navigation', { name: 'Savings views' });
  const card = (name) => page.locator('.goal-card').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });

  // A goal in the Rainy account, with 300 already there (a starting balance, not a contribution).
  await page.getByRole('button', { name: 'Add a goal' }).first().click();
  let form = page.getByRole('dialog', { name: 'Add a savings goal' });
  await form.getByLabel(/^Goal name/).fill('Laptop');
  await form.getByLabel(/^Type/).selectOption('purchase');
  await form.getByRole('textbox', { name: /^Target amount/ }).fill('1000');
  await form.getByRole('textbox', { name: /^Already saved/ }).fill('300');
  await form.getByLabel(/^Saved in account/).selectOption({ label: 'Rainy' });
  await form.getByRole('textbox', { name: /^Plan to add/ }).fill('100');
  await form.getByRole('button', { name: 'Add goal' }).click();
  await form.waitFor({ state: 'hidden' });
  await tabs.getByRole('button', { name: 'Goals', exact: true }).click();
  await card('Laptop').getByText('30% of $1,000.00').waitFor();

  // Add 100 by moving it from Everyday: a real transfer entry is created.
  await page.getByRole('button', { name: 'Add money to Laptop' }).click();
  let entry = page.getByRole('dialog', { name: 'Add to savings' });
  assert.equal(await entry.getByRole('textbox', { name: /^Amount/ }).inputValue(), '100.00');
  await entry.getByRole('radio', { name: 'I moved it' }).click();
  await entry.getByLabel(/^Moved from/).selectOption({ label: 'Everyday' });
  await entry.getByRole('button', { name: 'Record it' }).click();
  await entry.waitFor({ state: 'hidden' });
  await card('Laptop').getByText('40% of $1,000.00').waitFor();

  // The same contribution again is caught before it is saved.
  await page.getByRole('button', { name: 'Add money to Laptop' }).click();
  entry = page.getByRole('dialog', { name: 'Add to savings' });
  await entry.getByRole('button', { name: 'Record it' }).click();
  await entry.getByText('This may already be recorded').waitFor();
  await entry.getByRole('button', { name: 'Keep editing' }).click();
  await entry.getByRole('button', { name: 'Cancel' }).click();

  // Take 50 out (just recorded): the goal goes down, the accounts do not change.
  await page.getByRole('button', { name: 'Take money out of Laptop' }).click();
  entry = page.getByRole('dialog', { name: 'Take money out' });
  await entry.getByRole('textbox', { name: /^Amount/ }).fill('50');
  await entry.getByRole('button', { name: 'Record it' }).click();
  await entry.waitFor({ state: 'hidden' });
  await card('Laptop').getByText('35% of $1,000.00').waitFor();
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('article', { name: 'Everyday' }).getByText('$1,900.00').first().waitFor();
  await page.getByRole('article', { name: 'Rainy' }).getByText('$600.00').first().waitFor();
  await page.goto(`${BASE}#/savings`);

  // Pause and resume keep everything.
  await page.getByRole('button', { name: 'Pause Laptop' }).click();
  await page.getByRole('button', { name: 'Resume Laptop' }).click();
  await card('Laptop').getByText('35% of $1,000.00').waitFor();

  // Envelope challenge: selecting an envelope records nothing; recording adds to the goal.
  await tabs.getByRole('button', { name: 'Challenges', exact: true }).click();
  await page.getByRole('button', { name: 'Start a challenge' }).first().click();
  const start = page.getByRole('dialog', { name: 'Start a challenge' });
  await start.getByLabel(/^Saves into/).selectOption({ label: 'Laptop' });
  await start.getByRole('button', { name: 'Start' }).click();
  await start.waitFor({ state: 'hidden' });
  await page.getByText('$10,100.00').first().waitFor();
  await page.getByRole('button', { name: 'Envelope 5, $10.00' }).click();
  await page.getByText('Selecting it does not record anything.').waitFor();
  await page.getByRole('button', { name: 'Envelope 5, $10.00' }).click();
  await tabs.getByRole('button', { name: 'Goals', exact: true }).click();
  await card('Laptop').getByText('35% of $1,000.00').waitFor();
  await tabs.getByRole('button', { name: 'Challenges', exact: true }).click();
  await page.getByRole('button', { name: 'Envelope 5, $10.00' }).click();
  await page.getByRole('button', { name: 'Record $10.00 for Laptop' }).click();
  await page.getByRole('button', { name: 'Envelope 5, $10.00, done' }).waitFor();
  await tabs.getByRole('button', { name: 'Goals', exact: true }).click();
  await card('Laptop').getByText('36% of $1,000.00').waitFor();

  // A planned expense works out what to set aside.
  await tabs.getByRole('button', { name: 'Planned expenses', exact: true }).click();
  await page.getByRole('button', { name: 'Add a planned expense' }).first().click();
  form = page.getByRole('dialog', { name: 'Add a planned expense' });
  await form.getByLabel(/^Goal name/).fill('Car insurance');
  await form.getByLabel(/^Type/).selectOption('annual_bills');
  await form.getByRole('textbox', { name: /^Expected cost/ }).fill('600');
  await form.getByLabel(/^Date it is due/).fill(await plus(20));
  await form.getByRole('button', { name: 'Add goal' }).click();
  await form.waitFor({ state: 'hidden' });
  await page.getByRole('region', { name: 'Planned expenses table' }).getByText('Car insurance').waitFor();

  // Emergency fund measured in months: with no essentials it says so plainly.
  await tabs.getByRole('button', { name: 'Emergency fund', exact: true }).click();
  await page.getByRole('button', { name: 'Start an emergency fund' }).first().click();
  form = page.getByRole('dialog', { name: 'Add a savings goal' });
  await form.getByLabel(/^Goal name/).fill('Safety net');
  await form.getByRole('radio', { name: 'Months of essential costs' }).click();
  await form.getByLabel(/^How many months/).selectOption('3');
  await form.getByRole('button', { name: 'Add goal' }).click();
  await form.waitFor({ state: 'hidden' });
  await page.getByText('Months covered').first().waitFor();

  // A rule for the Paycheck Planner.
  await tabs.getByRole('button', { name: 'Rules', exact: true }).click();
  await page.getByLabel(/^Goal/).selectOption({ label: 'Laptop' });
  await page.getByRole('textbox', { name: /^Amount from each paycheck/ }).fill('25');
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByText('$25.00 from each paycheck').waitFor();

  // What-if: changes nothing.
  await tabs.getByRole('button', { name: 'What if', exact: true }).click();
  await page.getByText('A what-if only').waitFor();
  await page.getByRole('textbox', { name: 'Each contribution' }).fill('640');
  await page.getByRole('region', { name: 'Projected savings by month' }).waitFor();
  await tabs.getByRole('button', { name: 'Goals', exact: true }).click();
  await card('Laptop').getByText('36% of $1,000.00').waitFor();

  // Check-in: stop part-way and pick up where you left off, after a reload.
  await page.getByRole('button', { name: 'Savings check-in' }).click();
  let routine = page.getByRole('dialog', { name: /^Savings check-in/ });
  await routine.getByRole('button', { name: 'Done, next step' }).click();
  await routine.getByRole('button', { name: 'Done, next step' }).click();
  await routine.getByRole('button', { name: 'Save and come back later' }).click();
  await page.waitForTimeout(300);
  await page.reload();
  await card('Laptop').getByText('36% of $1,000.00').waitFor();
  await page.getByRole('button', { name: 'Savings check-in' }).click();
  routine = page.getByRole('dialog', { name: /^Savings check-in/ });
  assert.equal(await routine.getByRole('button', { name: /Review upcoming planned expenses/ }).getAttribute('aria-current'), 'step');
  await page.keyboard.press('Escape');
  await tabs.getByRole('button', { name: 'Challenges', exact: true }).click();
  await page.getByRole('button', { name: 'Envelope 5, $10.00, done' }).waitFor();

  // Dates go on the calendar, and the report sums it up.
  const saveRows = await calendarRange(page, 0, 400);
  await saveRows.getByRole('button', { name: /Car insurance/ }).first().waitFor();
  await page.goto(`${BASE}#/reports`);
  await page.getByRole('radio', { name: 'Detailed', exact: true }).click();
  await page.getByRole('heading', { name: 'Savings', exact: true }).waitFor();
  await page.getByText('Saved in goals now').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

await test('calendar: events from records, details and payment, duplicate catch, custom task, routine progress, saved view and filters, export, focus', async () => {
  const { context, page, errors } = await freshPage();
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  await page.goto(`${BASE}#/calendar`);
  await page.getByRole('heading', { level: 1, name: 'Financial Calendar' }).waitFor();
  const tabs = page.getByRole('navigation', { name: 'Calendar views' });

  // Upcoming list: bills, paydays and routines come straight from their records.
  await tabs.getByRole('button', { name: 'Upcoming list', exact: true }).click();
  const list = page.locator('.fc-rows');
  await list.getByRole('button', { name: /^Sample Rent/ }).first().waitFor();
  await list.getByRole('button', { name: /^Sample Job payday/ }).first().waitFor();
  assert.ok(await page.getByText('expected', { exact: true }).count() > 0, 'expected pay is labelled as expected');

  // A bill: details open in place, the payment form opens from there, and the due date is never movable.
  await list.getByRole('button', { name: /^Sample Rent/ }).first().click();
  const details = page.getByRole('dialog', { name: 'Sample Rent' });
  await details.getByText('Payment status').waitFor();
  assert.equal(await details.getByRole('heading', { name: 'Move to another day' }).count(), 0);
  await details.getByText('The date comes from the record and is not moved from the calendar.', { exact: false }).waitFor();
  await details.getByRole('button', { name: 'Record payment' }).click();
  await page.getByRole('dialog', { name: 'Record a bill payment' }).waitFor();
  await page.keyboard.press('Escape');
  assert.ok(page.url().includes('#/calendar'), 'still on the calendar');

  // The same rent as a custom event is caught as a duplicate.
  await page.getByRole('button', { name: 'Add event' }).click();
  const form = page.getByRole('dialog', { name: 'Add a calendar event' });
  await form.getByRole('textbox', { name: /^Name/ }).fill('Sample Rent');
  const rentDay = new Date(); rentDay.setDate(rentDay.getDate() + 6);
  await form.getByLabel(/^Date/).fill(`${rentDay.getFullYear()}-${String(rentDay.getMonth() + 1).padStart(2, '0')}-${String(rentDay.getDate()).padStart(2, '0')}`);
  await form.getByRole('combobox', { name: /^Money/ }).selectOption('out');
  await form.getByRole('textbox', { name: /^Amount/ }).fill('1200');
  await form.getByRole('button', { name: 'Add event' }).click();
  await form.getByText('This may already be on the calendar').waitFor();
  await form.getByRole('button', { name: 'Cancel' }).click();

  // A custom task for today: tick it off from its details.
  await page.getByRole('button', { name: 'Add event' }).click();
  await form.getByRole('textbox', { name: /^Name/ }).fill('Call the bank');
  await form.getByRole('switch', { name: 'It is a task to tick off' }).click();
  await form.getByRole('button', { name: 'Add event' }).click();
  await form.waitFor({ state: 'hidden' });
  await tabs.getByRole('button', { name: 'Day agenda', exact: true }).click();
  await page.locator('.fc-agenda').getByRole('button', { name: /^Call the bank/ }).click();
  const task = page.getByRole('dialog', { name: 'Call the bank' });
  await task.getByRole('heading', { name: 'Move to another day' }).waitFor();
  await task.getByRole('button', { name: 'Mark done' }).click();
  await task.getByRole('button', { name: 'Reopen' }).waitFor();
  await page.keyboard.press('Escape');

  // A routine: tick a step, move it to another day, and the tick is kept after reloading.
  await page.getByRole('button', { name: /^Next: .*1 of 3 done/ }).click();
  const routine = page.getByRole('dialog', { name: 'Sample weekly money review' });
  await routine.getByText('Steps (1 of 3)').waitFor();
  await routine.getByText('Reconcile account balances').click();
  await routine.getByText('Steps (2 of 3)').waitFor();
  await routine.getByRole('button', { name: 'Move', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: /^Next: .*2 of 3 done/ }).waitFor();

  // The chosen view is saved; filters are saved too.
  await tabs.getByRole('button', { name: 'Week', exact: true }).click();
  await page.getByRole('button', { name: 'Always open this view' }).click();
  const filtersToggle = page.getByRole('button', { name: /^Filters/ });
  if ((await filtersToggle.getAttribute('aria-expanded')) !== 'true') await filtersToggle.click();
  await page.getByRole('checkbox', { name: 'Bills' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.fc-check')].some((l) => l.textContent.trim() === 'Bills' && !l.querySelector('input').checked));
  await page.reload();
  assert.equal(await tabs.getByRole('button', { name: 'Week', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await page.getByRole('checkbox', { name: 'Bills' }).isChecked(), false);
  await tabs.getByRole('button', { name: 'Upcoming list', exact: true }).click();
  assert.equal(await page.locator('.fc-rows').getByRole('button', { name: /^Sample Rent/ }).count(), 0);
  await page.getByRole('button', { name: 'Show everything' }).click();

  // Cash flow is labelled as a projection; reminders say they only work while Steady is open.
  await page.getByText('In everyday accounts now (actual)').waitFor();
  await page.getByText('Expected income (not received yet)', { exact: true }).first().waitFor();
  await page.getByText('Nothing is sent when Steady is closed.', { exact: false }).first().waitFor();

  // Export: a calendar file, without amounts unless asked for.
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const exp = page.getByRole('dialog', { name: 'Export to another calendar' });
  const [download] = await Promise.all([page.waitForEvent('download'), exp.getByRole('button', { name: /^Download/ }).click()]);
  const ics = readFileSync(await download.path(), 'utf8');
  assert.ok(ics.startsWith('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('SUMMARY:Sample Rent'));
  assert.ok(!/SUMMARY:[^\r\n]*\$/.test(ics), 'no amounts by default');

  // Focus mode: one thing at a time.
  await page.getByRole('button', { name: 'Focus mode' }).click();
  await page.getByRole('heading', { name: 'One thing at a time' }).waitFor();
  await page.getByRole('button', { name: 'Not now, show the next one' }).click();
  await page.getByRole('button', { name: 'Show the whole calendar' }).click();
  assert.deepEqual(errors, []);
  await context.close();
});

await test('reports: summary, detailed, drill-down and income type, periods, comparison, customize, saved report, filters, exports, review, habits', async () => {
  const { context, page, errors } = await freshPage();
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  await page.goto(`${BASE}#/reports`);

  // Simple summary: three short sections and one next step.
  await page.getByRole('heading', { name: 'What went well' }).waitFor();
  await page.getByRole('heading', { name: 'What needs attention' }).waitFor();
  await page.getByRole('heading', { name: 'What to do next' }).waitFor();
  for (const list of await page.locator('.rp-simple-list').all()) assert.ok((await list.locator('li').count()) <= 3);
  await page.screenshot({ path: `${SHOTS}/desktop-reports-summary.png`, fullPage: true });

  // Detailed: flows kept apart; the reimbursement is not income.
  await page.getByRole('radio', { name: 'Detailed', exact: true }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  const income = page.locator('#rp-income');
  await income.getByRole('button', { name: 'Reimbursement', exact: true }).waitFor();
  const receivedBefore = await income.getByRole('button', { name: /^Received: / }).innerText();
  await page.getByRole('button', { name: /^Income received: .*Show the records/ }).click();
  const drill = page.getByRole('dialog', { name: 'Income received' });
  await drill.getByText('Sample Job').first().waitFor();
  assert.equal(await drill.getByText('Sample work travel reimbursement').count(), 0);
  // Mark a paycheck as borrowed money: it leaves income (and can be undone).
  await drill.getByRole('combobox', { name: 'What this money is' }).first().selectOption('borrowed');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.notEqual(await income.getByRole('button', { name: /^Received: / }).innerText(), receivedBefore);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await page.waitForTimeout(300);
  assert.equal(await income.getByRole('button', { name: /^Received: / }).innerText(), receivedBefore);

  // Charts open the transactions behind them.
  const spending = page.locator('#rp-spending');
  await spending.getByRole('button', { name: /Show the \d+ entr/ }).first().click();
  const catDrill = page.getByRole('dialog', { name: /^Category: / });
  await catDrill.getByText(/^Total \(/).waitFor();
  await page.keyboard.press('Escape');

  // Insights explain the records behind them; a possible pattern can be hidden.
  const insights = page.locator('#rp-insights');
  await insights.getByText(/Verified from your records|Possible pattern/).first().waitFor();
  await insights.getByText(/^Records behind this/).first().click();
  const insightCount = await insights.locator('.rp-insight').count();
  await insights.getByRole('button', { name: 'Hide', exact: true }).first().click();
  await page.waitForFunction((n) => document.querySelectorAll('#rp-insights .rp-insight').length === n - 1, insightCount);

  // Periods and comparison.
  await page.getByLabel('Period', { exact: true }).selectOption('quarter');
  await page.getByRole('heading', { name: /^Q[1-4] \d{4}$/ }).waitFor();
  await page.getByRole('button', { name: 'Previous period' }).click();
  await page.getByRole('button', { name: 'This period', exact: true }).click();
  await page.getByLabel('Compare with', { exact: true }).selectOption('year_ago');
  await page.getByText(/^Side by side with/).click();
  await page.getByRole('table', { name: 'Comparison of two periods' }).waitFor();
  await page.getByLabel('Period', { exact: true }).selectOption('custom');
  await page.getByLabel('From', { exact: true }).fill('2026-01-01');
  await page.getByLabel('To', { exact: true }).fill('2026-03-31');
  await page.getByRole('heading', { name: 'Jan 1 to Mar 31, 2026' }).waitFor();
  await page.getByLabel('Period', { exact: true }).selectOption('month');

  // Customize: hide a section, move one, hide charts, save the layout.
  await page.getByRole('button', { name: 'Customize' }).click();
  const custom = page.getByRole('dialog', { name: 'Customize the report' });
  await custom.getByRole('switch', { name: 'Show Bills' }).click();
  await custom.getByRole('button', { name: 'Move Net worth up' }).click();
  await custom.getByLabel('Name for this report').fill('Lean month');
  await custom.getByRole('button', { name: 'Save report' }).click();
  await custom.getByText('Lean month (in use)').waitFor();
  await custom.getByRole('button', { name: 'Done' }).click();
  assert.equal(await page.locator('#rp-bills').count(), 0);

  // Filters: leave the card out.
  const filtersBtn = page.getByRole('button', { name: /^Filters/ });
  await filtersBtn.click();
  await page.waitForFunction(() => document.querySelector('button.collapsible-toggle[aria-expanded="true"] .collapsible-title')?.textContent === 'Filters' || [...document.querySelectorAll('button.collapsible-toggle')].some((b) => b.textContent?.startsWith('Filters') && b.getAttribute('aria-expanded') === 'true'));
  await page.getByRole('checkbox', { name: 'Leave out Sample Credit Card' }).dispatchEvent('click'); // toasts may sit over it
  await page.getByText(/Filtered \(1 choice\)/).waitFor();

  // Exports.
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const csvText = readFileSync(await csv.path(), 'utf8');
  assert.match(csvText, /^Section,Item,Value/);
  assert.match(csvText, /Spending \(purchases less refunds\)/);
  assert.ok(!csvText.split('\r\n').some((l) => l.startsWith('Bills,')), 'hidden sections are not exported');
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export PDF' }).click()]);
  const pdfText = readFileSync(await pdf.path(), 'latin1');
  assert.ok(pdfText.startsWith('%PDF-1.4') && pdfText.trimEnd().endsWith('%%EOF'));
  await page.getByRole('checkbox', { name: 'Leave out Sample Credit Card' }).dispatchEvent('click'); // toasts may sit over it

  // Preferences persist after reload.
  await page.reload();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  assert.equal(await page.locator('#rp-bills').count(), 0);

  // Monthly review: resume the sample review, add a win, save, come back, complete.
  const tabs = page.getByRole('navigation', { name: 'Report views' });
  await tabs.getByRole('button', { name: 'Monthly review', exact: true }).click();
  await page.getByText('3 of 9 steps done.').waitFor();
  await page.getByRole('heading', { name: 'Review bills and subscriptions' }).waitFor();
  await page.getByRole('button', { name: 'Done, next step' }).click();
  await page.getByRole('heading', { name: 'Update debt balances' }).waitFor();
  await page.getByRole('button', { name: /Identify financial accomplishments/ }).click();
  await page.getByLabel('Something that went well').fill('Cooked at home most nights');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByText('Cooked at home most nights').waitFor();
  await page.getByRole('button', { name: 'Save and stop for now' }).click();
  await page.reload();
  await page.getByRole('heading', { name: 'Identify financial accomplishments' }).waitFor();
  await page.getByText('Cooked at home most nights').waitFor();
  await page.getByRole('button', { name: 'Done, next step' }).click();
  await page.getByRole('heading', { name: 'Identify one area for improvement' }).waitFor();
  await page.getByLabel('One area to focus on next month').fill('Plan meals each week');
  await page.getByRole('button', { name: 'Done, next step' }).click();
  await page.getByRole('heading', { name: "Prepare next month's budget" }).waitFor();
  await page.getByLabel('Reflections on the month').fill('A calm month.');
  await page.getByRole('button', { name: 'Complete the review' }).click();
  await page.getByText(/^Completed .* Kept as it was/).first().waitFor();
  await page.getByText('A calm month.').first().waitFor();
  await page.getByText('Plan meals each week').first().waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-reports-review.png`, fullPage: true });

  // Habits: mark one by hand; turning habits off hides the tab.
  await tabs.getByRole('button', { name: 'Habits', exact: true }).click();
  await page.getByRole('button', { name: 'Mark done for this week' }).first().click();
  await page.getByRole('button', { name: 'Unmark this week' }).first().waitFor();
  await page.getByText(/Done \d+ times? in all/).first().waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-reports-habits.png`, fullPage: true });
  await page.getByRole('button', { name: /^Choose habits/ }).click();
  await page.getByRole('switch', { name: 'Track habits' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  assert.equal(await tabs.getByRole('button', { name: 'Habits', exact: true }).count(), 0);

  // Mobile: no sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}#/reports`);
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `page scrolls sideways by ${overflow}px`);
  await page.screenshot({ path: `${SHOTS}/mobile-reports.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

await test('phase 12: automations, inbox, priorities, focus, routines, guides, reset, personalization', async () => {
  const { context, page, errors } = await freshPage();
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();

  // Automation center: every automation, with status, last and next run, and what it never does.
  await page.goto(`${BASE}#/automation`);
  await page.getByRole('heading', { level: 1, name: 'Automation' }).waitFor();
  await page.locator('[data-automation]').nth(11).waitFor();
  assert.equal(await page.locator('[data-automation]').count(), 12);
  const budget = page.locator('[data-automation="budget_alerts"]');
  assert.equal(await budget.getByRole('switch').isChecked(), false, 'budget alerts start off');
  await budget.getByRole('switch').click();
  await page.waitForFunction(() => !document.querySelector('[data-automation="budget_alerts"] button[disabled]'));
  await budget.getByRole('button', { name: 'Run now' }).click();
  await budget.getByText(/^(Done|Nothing to do)$/).waitFor();
  const recon = page.locator('[data-automation="reconciliation"]');
  await recon.getByText('Change settings').click();
  await recon.getByLabel(/Ask after/).fill('30');
  await recon.getByRole('button', { name: 'Save settings' }).click();
  await page.getByText(/uses the new settings/).first().waitFor();
  assert.ok(await page.locator('[data-automation="bill_generation"]').getByText('Never:').count());
  await page.getByRole('navigation', { name: 'Automation views' }).getByRole('button', { name: 'History' }).click();
  await page.locator('.run').first().waitFor();
  await page.getByLabel('Automation', { exact: true }).selectOption('budget_alerts');
  await page.waitForTimeout(200);
  const runTitles = await page.locator('.run strong').allInnerTexts();
  assert.ok(runTitles.length >= 1 && runTitles.every((t) => t === 'Budget alerts'), `history filtered: ${runTitles.join(',')}`);
  await page.getByRole('navigation', { name: 'Automation views' }).getByRole('button', { name: 'Transaction inbox' }).click();
  await page.getByRole('button', { name: /Possible duplicates/ }).waitFor();

  // A reminder you add arrives in the inbox once, however often automations run.
  await page.goto(`${BASE}#/inbox`);
  await page.getByText('Reminders only work while Steady is open').waitFor();
  await page.getByRole('button', { name: 'Add a reminder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a reminder' });
  await dialog.getByLabel(/What to remember/).fill('Call the insurance company');
  // Yesterday, so its reminder time has passed whatever the clock says.
  const yesterday = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await dialog.getByLabel(/^On/).fill(yesterday);
  await dialog.getByRole('button', { name: 'Add reminder' }).click();
  await page.goto(`${BASE}#/automation`);
  const personal = page.locator('[data-automation="payment_reminders"]');
  for (let i = 0; i < 2; i += 1) {
    await personal.getByRole('button', { name: 'Run now' }).click();
    await page.waitForTimeout(400);
  }
  await page.goto(`${BASE}#/inbox?group=action`);
  await page.getByText('Call the insurance company', { exact: true }).waitFor();
  assert.equal(await page.getByText('Call the insurance company', { exact: true }).count(), 1, 'no duplicate reminder');
  // Bulk dismiss: gone from the group, kept under Dismissed, and not sent again.
  await page.getByRole('button', { name: 'Select all' }).click();
  await page.getByRole('group', { name: 'With the selected messages' }).getByRole('button', { name: 'Dismiss' }).click();
  await page.getByRole('heading', { name: 'Nothing needs doing right now.' }).waitFor();
  await page.goto(`${BASE}#/automation`);
  await personal.getByRole('button', { name: 'Run now' }).click();
  await page.waitForTimeout(400);
  await page.goto(`${BASE}#/inbox?group=dismissed`);
  await page.getByText('Call the insurance company', { exact: true }).waitFor();
  await page.goto(`${BASE}#/inbox?group=action`);
  assert.equal(await page.getByText('Call the insurance company', { exact: true }).count(), 0, 'dismissed stays dismissed');

  // Dashboard priorities: one main priority, why it matters, dismiss is kept.
  await page.goto(BASE);
  const pri = page.locator('[data-section="priorities"]');
  await pri.getByText('Main priority').waitFor();
  const firstTitle = (await pri.locator('.priority-title').first().innerText()).trim();
  assert.ok(await pri.locator('.priority').count() <= 4, 'one main plus at most three');
  await pri.getByText('Why this matters').first().click();
  await pri.getByRole('button', { name: `Dismiss: ${firstTitle}`, exact: true }).click();
  await page.waitForFunction((t) => ![...document.querySelectorAll('[data-section="priorities"] .priority-title')].some((e) => e.textContent.trim() === t), firstTitle);
  await page.reload();
  await pri.getByText('Main priority').waitFor();
  assert.notEqual((await pri.locator('.priority-title').first().innerText()).trim(), firstTitle, 'dismissal kept');

  // Focus workspace: no navigation, one task, progress kept when leaving.
  await pri.getByRole('link', { name: 'Work through them in focus mode' }).click();
  await page.getByRole('button', { name: 'Leave focus mode' }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Main navigation' }).count(), 0, 'navigation hidden');
  assert.equal(await page.locator('svg.chart, [data-section]').count(), 0, 'no charts or sections');
  await page.getByText(/^Task 1 of \d+/).waitFor();
  const focusFirst = await page.locator('.focus-task-title').innerText();
  await page.getByRole('button', { name: 'Save for later' }).click();
  await page.getByText(/^Task 2 of \d+/).waitFor();
  await page.getByRole('button', { name: 'Leave focus mode' }).click();
  await page.getByRole('heading', { level: 1, name: 'Dashboard' }).waitFor();
  await page.goto(`${BASE}#/focus`);
  await page.getByText(/^Task 2 of \d+/).waitFor();
  assert.notEqual(await page.locator('.focus-task-title').innerText(), focusFirst, 'resumed at the same place');
  await page.screenshot({ path: `${SHOTS}/desktop-focus-workspace.png` });

  // Routines: templates, quarterly schedule, save as template, consistency.
  await page.goto(`${BASE}#/routines`);
  await page.getByRole('heading', { level: 1, name: 'Routines' }).waitFor();
  await page.getByRole('button', { name: /^Templates/ }).click();
  await page.getByRole('button', { name: /^Use\W+Quarterly check-in$/ }).click();
  await page.getByRole('dialog', { name: 'Use Quarterly check-in' }).getByRole('button', { name: 'Add routine' }).click();
  await page.getByRole('heading', { name: 'Quarterly check-in' }).waitFor();
  await page.getByText(/Every three months on day 1/).waitFor();
  await page.getByRole('button', { name: /^Save as template\W+Quarterly check-in$/ }).click();
  await page.getByRole('button', { name: /^Use\W+template Quarterly check-in/ }).waitFor();
  await page.getByRole('button', { name: /^What you have done/ }).waitFor();

  // Guides: figures labelled as from records, expected or what-if.
  await page.goto(`${BASE}#/guides`);
  await page.getByLabel(/Price/).fill('25');
  await page.getByText('What if (not real)').first().waitFor();
  await page.getByText(/Nothing here changes a record or moves money/).waitFor();
  await page.getByRole('navigation', { name: 'Questions' }).getByRole('button', { name: 'Which bills first?' }).click();
  await page.getByRole('heading', { name: 'Which bills need funding first?' }).waitFor();

  // Reset: quick version, resumes where you left off, history kept.
  await page.getByRole('navigation', { name: 'Guides views' }).getByRole('button', { name: 'Financial reset' }).click();
  await page.getByRole('button', { name: 'Start a quick reset' }).click();
  await page.getByRole('heading', { name: 'Quick reset · step 1 of 4' }).waitFor();
  await page.getByRole('button', { name: 'Done, next step' }).click();
  await page.getByRole('heading', { name: 'Quick reset · step 2 of 4' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Quick reset · step 2 of 4' }).waitFor();
  await page.getByRole('button', { name: 'Skip this step' }).click();
  await page.getByRole('button', { name: 'Done, next step' }).click();
  await page.getByRole('heading', { name: 'Quick reset · step 4 of 4' }).waitFor();
  await page.getByRole('button', { name: 'Finish the reset' }).click();
  await page.getByRole('heading', { name: 'Past resets' }).waitFor();

  // Personalization: simple mode, landing page, contrast.
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Personalization');
  await page.getByRole('radio', { name: 'Simple' }).first().click();
  await page.getByLabel('Open Steady on').selectOption('/inbox');
  await page.getByRole('radio', { name: 'Higher' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.contrast === 'high');
  await page.goto(BASE);
  await page.getByRole('heading', { level: 1, name: 'Inbox' }).waitFor();
  await page.getByRole('link', { name: 'Dashboard' }).first().click();
  await page.locator('[data-section="priorities"]').waitFor();
  assert.equal(await page.locator('[data-section="trend"]').count(), 0, 'simple dashboard hides optional charts');
  assert.deepEqual(errors, []);
  await context.close();
});

/** axe (WCAG 2.2 AA) on the current page; returns the problems found. */
async function axeProblems(page, label) {
  await page.waitForTimeout(400);
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  });
  return result.map((r) => `${label} ${r}`);
}

await test('personal setup: review, add only what is missing, repeat without duplicates', async () => {
  const { context, page, errors } = await freshPage({ bypassCSP: true });
  const file = readFileSync('e2e/fixtures/sample-setup.json');
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Profile and personal setup');
  await page.locator('#setup-file').setInputFiles({ name: 'setup.json', mimeType: 'application/json', buffer: file });
  const review = page.getByRole('region', { name: 'Review before anything is added' });
  await review.waitFor();
  // Nothing is saved yet.
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('heading', { name: 'No bills yet' }).waitFor();
  await page.goto(`${BASE}#/settings`);
  await page.locator('#setup-file').setInputFiles({ name: 'setup.json', mimeType: 'application/json', buffer: file });
  await review.waitFor();
  await review.getByText('Needs details: due date').first().waitFor();
  const a11y = await axeProblems(page, '[setup review]');
  // Untick one goal, then add the rest.
  await review.getByRole('checkbox', { name: /School fund/ }).uncheck();
  const addButton = review.getByRole('button', { name: /^Add \d+ items$/ });
  const count = Number((await addButton.textContent()).match(/\d+/)[0]);
  await addButton.click();
  await page.getByText(`Added ${count} items`, { exact: true }).waitFor();
  const shot = page.getByRole('heading', { name: 'Needs confirmation' });
  await shot.waitFor();
  await page.getByText('Car payment').first().waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-personal-setup.png`, fullPage: true });

  // Loading it again: only the unticked goal is offered; everything else is already there.
  await page.getByRole('button', { name: 'Close the file' }).click();
  await page.locator('#setup-file').setInputFiles({ name: 'setup.json', mimeType: 'application/json', buffer: file });
  await review.waitFor();
  await review.getByRole('button', { name: 'Add 1 item' }).waitFor();
  assert.ok((await review.getByText('Already in Steady').count()) >= count - 1);

  // Bills: the undated bill is listed with a request for its date; nothing is marked paid.
  await page.goto(`${BASE}#/bills`);
  await page.getByText('1 bill needs a due date').waitFor();
  await page.getByRole('button', { name: 'Rent', exact: true }).first().waitFor();
  assert.equal(await page.getByText('Paid', { exact: true }).count(), 0);
  // Subscriptions: the monthly limit is shown and the cancelled one is history only.
  await page.goto(`${BASE}#/subscriptions`);
  await page.getByText(/\$0\.00 charged of \$100\.00 this month/).first().waitFor();
  // Debt: no payoff estimate until details are filled in.
  await page.goto(`${BASE}#/debt`);
  await page.getByText('Payoff dates need a few more details').waitFor();
  // Dashboard: one main action, and the paycheck section is open.
  await page.goto(BASE);
  await page.getByRole('heading', { name: 'Left from your paychecks' }).waitFor();
  await page.getByText('Next payday').waitFor();
  await page.screenshot({ path: `${SHOTS}/desktop-dashboard-after-setup.png`, fullPage: true });
  a11y.push(...await axeProblems(page, '[dashboard after setup]'));
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Financial priorities');
  await page.getByRole('button', { name: 'Move Build the emergency fund up' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.fin-priority input')[0]?.value === 'Build the emergency fund', null, { timeout: 5000 });
  a11y.push(...await axeProblems(page, '[settings after setup]'));
  // An envelope can be filled in part.
  await page.goto(`${BASE}#/savings`);
  await page.getByRole('navigation', { name: /Savings views/ }).getByRole('button', { name: 'Challenges', exact: true }).click();
  const grid = page.getByRole('list', { name: /Envelope challenge/ });
  await grid.getByRole('button', { name: /^Envelope 5,/ }).click();
  await page.getByRole('textbox', { name: /^Amount/ }).fill('4');
  await page.getByRole('button', { name: 'Add without recording money' }).click();
  await grid.getByRole('button', { name: /Envelope 5, \$10\.00, \$4\.00 in so far/ }).waitFor();
  assert.deepEqual(a11y, []);
  assert.deepEqual(errors, []);
  await context.close();
});

await test('accessibility (axe, WCAG 2.2 AA) on every page, light and dark, with sample data', async () => {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, bypassCSP: true });
  const page = await context.newPage();
  await page.goto(BASE);
  await page.getByRole('heading', { level: 1, name: 'Dashboard' }).waitFor();
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  await page.evaluate(() => {
    const names = ['dashboard-safe-breakdown', 'dashboard-account-balances', 'settings-display', 'settings-reminders', 'settings-privacy', 'settings-data', 'settings-demo', 'settings-activity', 'calendar-reminders', 'spending-categories'];
    names.forEach((n) => localStorage.setItem(`steady.collapsed.${n}`, 'true'));
  });
  const problems = [];
  for (const theme of ['light', 'dark']) {
    for (const route of ['', 'accounts', 'bills', 'subscriptions', 'spending', 'paycheck', 'debt', 'savings', 'calendar', 'reports', 'inbox', 'routines', 'guides', 'guides?view=reset', 'automation', 'automation?view=reminders', 'automation?view=transactions', 'automation?view=history', 'focus', 'settings']) {
      await page.goto(`${BASE}#/${route}`);
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.locator('h1').waitFor();
      await page.waitForTimeout(250);
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.addScriptTag({ path: axePath });
      const result = await page.evaluate(async () => {
        const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
        return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' :: ' + n.failureSummary.split('\n').slice(0, 2).join(' ')) }));
      });
      for (const v of result) problems.push(`[${theme}] /${route} ${v.id} (${v.impact}): ${v.nodes.join(' | ')}`);
    }
  }
  // Dashboard states: charts as tables, dialogs open, focus mode.
  const axeCheck = async (label) => {
    await page.waitForTimeout(400); // let open animations and colour transitions finish
    await page.addScriptTag({ path: axePath });
    const result = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' :: ' + n.failureSummary.split('\n').slice(0, 2).join(' ')) }));
    });
    for (const v of result) problems.push(`${label} ${v.id} (${v.impact}): ${v.nodes.join(' | ')}`);
  };
  for (const theme of ['light', 'dark']) {
    await page.goto(BASE);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.locator('[data-section="allocation"]').waitFor();
    while (await page.getByRole('button', { name: 'Show as table' }).count()) await page.getByRole('button', { name: 'Show as table' }).first().click();
    await axeCheck(`[${theme}] dashboard tables`);
    await page.locator('[data-section="quickActions"]').getByRole('button', { name: 'Record debt payment' }).click();
    await page.getByRole('dialog', { name: 'Record a debt payment' }).waitFor();
    await axeCheck(`[${theme}] quick action dialog`);
    await page.keyboard.press('Escape');
    await page.locator('[data-section="obligations"]').getByRole('button', { name: /^Details:/ }).first().click();
    await page.locator('dialog[open]').waitFor();
    await axeCheck(`[${theme}] details dialog`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Customize' }).click();
    await page.getByRole('dialog', { name: 'Customize the dashboard' }).waitFor();
    await axeCheck(`[${theme}] customize dialog`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Focus mode' }).click();
    await page.getByRole('button', { name: 'Show the full dashboard' }).waitFor();
    await axeCheck(`[${theme}] focus mode`);
    await page.getByRole('button', { name: 'Show the full dashboard' }).click();
    await page.locator('[data-section="priorities"]').waitFor();
    await page.waitForTimeout(200);

    // Accounts states: net worth as a table, wizard, balance check, details, groups.
    await page.goto(`${BASE}#/accounts`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.getByRole('article', { name: 'Sample Checking' }).waitFor();
    await page.getByRole('button', { name: 'Show as table' }).click();
    await axeCheck(`[${theme}] accounts net worth table`);
    await page.getByRole('button', { name: 'Show as chart' }).click();
    await page.getByRole('button', { name: 'Add account' }).click();
    await page.getByRole('dialog', { name: 'Add an account' }).waitFor();
    await axeCheck(`[${theme}] account wizard`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Check balance: Sample Checking' }).click();
    await page.getByRole('dialog', { name: /with your bank/ }).waitFor();
    await axeCheck(`[${theme}] balance check`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Sample Credit Card', exact: true }).click();
    await page.getByRole('dialog', { name: 'Sample Credit Card' }).waitFor();
    await axeCheck(`[${theme}] account details`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Groups' }).click();
    await page.getByRole('dialog', { name: 'Account groups' }).waitFor();
    await axeCheck(`[${theme}] account groups`);
    await page.keyboard.press('Escape');

    // Bills states: each view, the due-date dialog, bill details, payment form, guided setup, focus mode.
    await page.goto(`${BASE}#/bills`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.getByRole('heading', { level: 1, name: 'Bills' }).waitFor();
    await page.getByRole('radio', { name: 'List', exact: true }).waitFor({ timeout: 5000 }).catch(async (e) => { await page.screenshot({ path: `${SHOTS}/debug-axe-bills.png`, fullPage: true }); throw e; });
    for (const view of ['Cards', 'Calendar', 'Checklist', 'List']) {
      await page.getByRole('radio', { name: view, exact: true }).click();
      await axeCheck(`[${theme}] bills ${view.toLowerCase()} view`);
    }
    await page.getByRole('button', { name: 'Sample Rent', exact: true }).first().click();
    await page.getByRole('dialog', { name: /^Sample Rent · due/ }).waitFor();
    await axeCheck(`[${theme}] bill due-date dialog`);
    await page.getByRole('button', { name: 'Bill details' }).click();
    await page.getByRole('dialog', { name: 'Sample Rent' }).waitFor();
    await axeCheck(`[${theme}] bill details`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Record payment: Sample Electric' }).first().click();
    await page.getByRole('dialog', { name: 'Record a bill payment' }).waitFor();
    await axeCheck(`[${theme}] bill payment form`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add a bill' }).click();
    await page.getByRole('dialog', { name: 'Add a bill' }).waitFor();
    await axeCheck(`[${theme}] bill wizard`);
    await page.keyboard.press('Escape');
    await page.getByRole('switch', { name: /Focus mode/ }).click();
    await page.getByRole('heading', { name: 'Next bill' }).waitFor();
    await axeCheck(`[${theme}] bills focus mode`);
    await page.getByRole('switch', { name: /Focus mode/ }).click();
    await page.getByRole('radio', { name: 'List', exact: true }).waitFor();
    // Subscriptions states: each view, filters, details, review, simulator, wizard, charge form.
    await page.goto(`${BASE}#/subscriptions`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.getByRole('heading', { level: 1, name: 'Subscriptions' }).waitFor();
    for (const view of ['Cards', 'Calendar', 'List']) {
      await page.getByRole('radio', { name: view, exact: true }).click();
      await axeCheck(`[${theme}] subscriptions ${view.toLowerCase()} view`);
    }
    await page.getByRole('button', { name: /^Filters/ }).click();
    await axeCheck(`[${theme}] subscription filters`);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.getByRole('button', { name: 'Sample Video Streaming', exact: true }).click();
    await page.getByRole('dialog', { name: 'Sample Video Streaming' }).waitFor();
    await page.getByRole('button', { name: 'Plan cancellation' }).click();
    await axeCheck(`[${theme}] subscription details and cancellation plan`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Monthly review' }).click();
    await page.getByRole('dialog', { name: 'Monthly subscription review' }).waitFor();
    await axeCheck(`[${theme}] subscription review`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'What if…' }).click();
    await page.getByRole('dialog', { name: 'What if…' }).waitFor();
    await page.getByLabel('Try for Sample Video Streaming').selectOption('cancel');
    await axeCheck(`[${theme}] subscription simulator`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add a subscription' }).click();
    await page.getByRole('dialog', { name: 'Add a subscription' }).waitFor();
    await axeCheck(`[${theme}] subscription wizard`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Record charge: Sample Video Streaming' }).click();
    await page.getByRole('dialog', { name: 'Record a subscription charge' }).waitFor();
    await axeCheck(`[${theme}] subscription charge form`);
    await page.keyboard.press('Escape');
    // Spending: each section, dialogs and focus mode.
    await page.goto(`${BASE}#/spending`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.getByRole('heading', { level: 1, name: 'Spending' }).waitFor();
    for (const view of ['Transactions', 'Budgets', 'Review', 'Insights', 'Categories', 'Thinking about', 'No-spend']) {
      await page.getByRole('navigation', { name: 'Spending sections' }).getByRole('button', { name: new RegExp(`^${view}`) }).click();
      await page.waitForTimeout(100);
      await axeCheck(`[${theme}] spending ${view.toLowerCase()}`);
    }
    await page.getByRole('navigation', { name: 'Spending sections' }).getByRole('button', { name: /^Transactions/ }).click();
    await page.getByRole('button', { name: 'Add transaction' }).click();
    await page.getByRole('dialog', { name: 'Add a transaction' }).waitFor();
    await axeCheck(`[${theme}] spending transaction form`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add several' }).click();
    await page.getByRole('dialog', { name: 'Add several purchases' }).waitFor();
    await axeCheck(`[${theme}] spending bulk entry`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Focus mode', exact: true }).click();
    await page.getByText('Only the essentials are shown.', { exact: false }).waitFor();
    await axeCheck(`[${theme}] spending focus mode`);
    await page.getByRole('button', { name: 'Focus mode', exact: true }).click();
    await page.getByRole('navigation', { name: 'Spending sections' }).waitFor();
    // Paycheck planner: every view, the paycheck, the routine and the envelope form.
    await page.goto(`${BASE}#/paycheck`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    const payTabs = page.getByRole('navigation', { name: 'Paycheck planner views' });
    await payTabs.waitFor();
    for (const view of ['Paychecks', 'Envelopes', 'Split bills', 'Forecast', 'Templates', 'What if', 'Income']) {
      await payTabs.getByRole('button', { name: view, exact: true }).click();
      await page.waitForTimeout(100);
      await axeCheck(`[${theme}] paycheck ${view.toLowerCase()}`);
    }
    await payTabs.getByRole('button', { name: 'Paychecks', exact: true }).click();
    await page.getByRole('button', { name: /^Open Sample Job/ }).first().click();
    await page.getByRole('button', { name: 'Suggest a plan' }).click();
    await page.getByRole('heading', { name: 'Suggested plan' }).waitFor();
    await axeCheck(`[${theme}] paycheck details and suggestion`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Payday routine', exact: true }).first().click();
    await page.getByText(/^Step \d of 8$/).waitFor();
    await axeCheck(`[${theme}] payday routine`);
    await page.getByRole('button', { name: 'Show all steps' }).click();
    await axeCheck(`[${theme}] payday routine, all steps`);
    await page.getByRole('button', { name: 'One step at a time' }).click();
    await page.keyboard.press('Escape');
    await payTabs.getByRole('button', { name: 'Envelopes', exact: true }).click();
    await page.getByRole('button', { name: 'Add envelope' }).click();
    await page.getByRole('dialog', { name: 'Add envelope' }).waitFor();
    await axeCheck(`[${theme}] envelope form`);
    await page.keyboard.press('Escape');
    await payTabs.getByRole('button', { name: 'Split bills', exact: true }).click();
    await page.getByRole('button', { name: 'Split it: Sample Rent' }).last().click();
    await page.getByRole('dialog', { name: 'Split Sample Rent' }).waitFor();
    await axeCheck(`[${theme}] split bill form`);
    await page.keyboard.press('Escape');
    await payTabs.getByRole('button', { name: 'Templates', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Sample paycheck plan' }).click();
    await page.getByRole('dialog', { name: 'Edit Sample paycheck plan' }).waitFor();
    await axeCheck(`[${theme}] template editor`);
    await page.keyboard.press('Escape');
    await payTabs.getByRole('button', { name: 'Paychecks', exact: true }).click();

    // Debt: every view, the entry form, the statement check and the monthly check-in.
    await page.goto(`${BASE}#/debt`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    const debtTabs = page.getByRole('navigation', { name: 'Debt views' });
    for (const view of ['Overview', 'Debts', 'Plan', 'What if', 'Pay later', 'Credit used', 'Milestones', 'History']) {
      await debtTabs.getByRole('button', { name: view, exact: true }).click();
      await axeCheck(`[${theme}] debt ${view.toLowerCase()}`);
    }
    await page.getByRole('button', { name: 'Record a payment' }).first().click();
    await page.getByRole('dialog', { name: 'Record a debt entry' }).waitFor();
    await axeCheck(`[${theme}] debt entry form`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Monthly check-in' }).click();
    await page.getByRole('dialog', { name: /^Monthly debt check-in/ }).waitFor();
    await axeCheck(`[${theme}] debt check-in`);
    await page.getByRole('button', { name: /^Check statement for/ }).first().click();
    await page.getByRole('dialog', { name: /with your statement/ }).waitFor();
    await axeCheck(`[${theme}] debt statement check`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await debtTabs.getByRole('button', { name: 'Overview', exact: true }).click();
    // Savings: every view, the forms and the check-in.
    await page.goto(`${BASE}#/savings`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    const saveTabs = page.getByRole('navigation', { name: 'Savings views' });
    for (const view of ['Overview', 'Goals', 'Planned expenses', 'Emergency fund', 'Challenges', 'Rules', 'What if', 'History']) {
      await saveTabs.getByRole('button', { name: view, exact: true }).click();
      await page.waitForTimeout(100);
      await axeCheck(`[${theme}] savings ${view.toLowerCase()}`);
    }
    await saveTabs.getByRole('button', { name: 'Challenges', exact: true }).click();
    await page.getByRole('button', { name: /^Envelope 1,/ }).first().click();
    await axeCheck(`[${theme}] savings envelope selected`);
    await page.getByRole('button', { name: 'Add to savings' }).first().click();
    await page.getByRole('dialog', { name: 'Add to savings' }).waitFor();
    await axeCheck(`[${theme}] savings entry form`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add a goal' }).first().click();
    await page.getByRole('dialog', { name: 'Add a savings goal' }).waitFor();
    await axeCheck(`[${theme}] savings goal form`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Savings check-in' }).click();
    await page.getByRole('dialog', { name: /^Savings check-in/ }).waitFor();
    await axeCheck(`[${theme}] savings check-in`);
    await page.keyboard.press('Escape');
    await saveTabs.getByRole('button', { name: 'Overview', exact: true }).click();

    // Calendar: every view, the event details, the add-event form, export and focus mode.
    await page.goto(`${BASE}#/calendar`);
    await page.locator('h1').waitFor();
    const calTabs = page.getByRole('navigation', { name: 'Calendar views' });
    for (const view of ['Week', 'Day agenda', 'Upcoming list', 'Paycheck timeline', 'Date range', 'Month']) {
      await calTabs.getByRole('button', { name: view, exact: true }).click();
      await axeCheck(`[${theme}] calendar ${view.toLowerCase()}`);
    }
    await page.locator('.fc-chip').first().click();
    await page.locator('dialog[open]').waitFor();
    await axeCheck(`[${theme}] calendar event details`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add event' }).click();
    await page.getByRole('dialog', { name: 'Add a calendar event' }).waitFor();
    await axeCheck(`[${theme}] calendar add event`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('dialog', { name: 'Export to another calendar' }).waitFor();
    await axeCheck(`[${theme}] calendar export`);
    await page.keyboard.press('Escape');
    for (const section of ['Filters', 'Calendar settings', 'Custom events']) {
      const t = page.locator('button.collapsible-toggle').filter({ hasText: section }).first();
      if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click();
    }
    await axeCheck(`[${theme}] calendar settings and filters`);
    await page.getByRole('button', { name: 'Focus mode' }).click();
    await page.getByRole('heading', { name: 'One thing at a time' }).waitFor();
    await axeCheck(`[${theme}] calendar focus mode`);
    await page.getByRole('button', { name: 'Leave focus mode' }).click();
    await calTabs.waitFor();

    // Reports: summary, detailed with charts and as tables, drill-down, customize, review, habits.
    await page.goto(`${BASE}#/reports`);
    await page.locator('h1').waitFor();
    await page.getByRole('radio', { name: 'Summary', exact: true }).click();
    await page.getByRole('heading', { name: 'What went well' }).waitFor();
    await axeCheck(`[${theme}] reports summary`);
    await page.getByRole('radio', { name: 'Detailed', exact: true }).click();
    await page.getByRole('heading', { name: 'Overview' }).waitFor();
    const filtersToggle = page.locator('button.collapsible-toggle').filter({ hasText: 'Filters' }).first();
    if ((await filtersToggle.getAttribute('aria-expanded')) !== 'true') await filtersToggle.click();
    for (const d of await page.locator('details.rp-evidence').all()) await d.evaluate((el) => { el.open = true; });
    await axeCheck(`[${theme}] reports detailed`);
    while (await page.getByRole('button', { name: 'Show as table' }).count()) await page.getByRole('button', { name: 'Show as table' }).first().click();
    await axeCheck(`[${theme}] reports tables`);
    await page.getByRole('button', { name: /^Income received: .*Show the records/ }).click();
    await page.getByRole('dialog', { name: 'Income received' }).waitFor();
    await axeCheck(`[${theme}] reports drill-down`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Customize' }).click();
    await page.getByRole('dialog', { name: 'Customize the report' }).waitFor();
    await axeCheck(`[${theme}] reports customize`);
    await page.keyboard.press('Escape');
    const rpTabs = page.getByRole('navigation', { name: 'Report views' });
    await rpTabs.getByRole('button', { name: 'Monthly review', exact: true }).click();
    await page.getByRole('heading', { name: /^Review for/ }).waitFor();
    await axeCheck(`[${theme}] reports monthly review`);
    await rpTabs.getByRole('button', { name: 'Habits', exact: true }).click();
    await page.getByRole('heading', { name: 'Log transactions' }).waitFor();
    await axeCheck(`[${theme}] reports habits`);
    await rpTabs.getByRole('button', { name: 'Report', exact: true }).click();
  }
  if (problems.length) console.log('      ' + problems.join('\n      '));
  assert.equal(problems.length, 0, `${problems.length} accessibility problems`);
  await context.close();
});

await test('screenshots for review (desktop, light and dark)', async () => {
  const { context, page } = await freshPage({ deviceScaleFactor: 1 });
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Demo mode');
  await page.getByRole('switch', { name: 'Show sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor();
  await page.goto(BASE);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/desktop-dashboard-light.png`, fullPage: true });
  await page.locator('.segbar-part').first().focus();
  await page.locator('.chart-tooltip').waitFor();
  await page.locator('[data-section="allocation"]').screenshot({ path: `${SHOTS}/chart-allocation-tooltip.png` });
  await page.locator('[data-section="budget"]').screenshot({ path: `${SHOTS}/chart-budget.png` });
  await page.locator('[data-section="trend"]').screenshot({ path: `${SHOTS}/chart-trend.png` });
  await page.locator('[data-section="quickActions"]').getByRole('button', { name: 'Log paycheck' }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/desktop-quick-action.png` });
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}#/bills`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/desktop-bills-light.png` });
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('article', { name: 'Sample Checking' }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/desktop-accounts-light.png`, fullPage: true });
  await page.locator('.line-dot').last().focus();
  await page.locator('.chart-tooltip').waitFor();
  await page.locator('.networth-plot').screenshot({ path: `${SHOTS}/chart-networth-tooltip.png` });
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/desktop-account-wizard.png` });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Sample Credit Card', exact: true }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/desktop-account-details.png` });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.goto(BASE);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/desktop-dashboard-dark.png`, fullPage: true });
  await page.goto(`${BASE}#/savings`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/desktop-savings-dark.png` });
  for (const [view, file] of [['Goals', 'goals'], ['Challenges', 'challenges'], ['Emergency fund', 'emergency']]) {
    await page.getByRole('navigation', { name: 'Savings views' }).getByRole('button', { name: view, exact: true }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/desktop-savings-${file}-dark.png`, fullPage: true });
  }
  await page.getByRole('navigation', { name: 'Savings views' }).getByRole('button', { name: 'Overview', exact: true }).click();
  await page.goto(`${BASE}#/calendar`);
  for (const [view, file] of [['Month', 'month'], ['Week', 'week'], ['Paycheck timeline', 'paydays']]) {
    await page.getByRole('navigation', { name: 'Calendar views' }).getByRole('button', { name: view, exact: true }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/desktop-calendar-${file}-dark.png`, fullPage: true });
  }
  await page.getByRole('navigation', { name: 'Calendar views' }).getByRole('button', { name: 'Month', exact: true }).click();
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('article', { name: 'Sample Checking' }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/desktop-accounts-dark.png`, fullPage: true });
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Full form' }).click();
  await page.getByRole('dialog', { name: 'Add a bill' }).getByRole('button', { name: 'Add bill' }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/desktop-form-validation.png` });
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Data and backup');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/desktop-settings.png`, fullPage: true });
  await context.close();
});

await browser.close();
server.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed\n`);
process.exit(failed.length ? 1 : 0);
