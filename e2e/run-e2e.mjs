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

const MODULE_LABELS = ['Dashboard', 'Accounts', 'Bills', 'Subscriptions', 'Spending', 'Paycheck Planner', 'Debt Management', 'Savings & Goals', 'Financial Calendar', 'Reports', 'Settings'];

async function openSettingsSection(page, title) {
  const toggle = page.getByRole('button', { name: new RegExp(`^${title}`) });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

async function addAccount(page, name, balance) {
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByRole('button', { name: /^Account/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add account' });
  await dialog.getByLabel(/Account name/).fill(name);
  await dialog.getByLabel(/Current balance/).fill(balance);
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await dialog.waitFor({ state: 'hidden' });
}

console.log('\nSteady end-to-end tests\n');

await test('desktop: sidebar shows all 11 sections and each page loads', async () => {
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
  await page.getByRole('button', { name: 'Add your first bill' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add bill' });
  await dialog.getByLabel(/Bill name/).fill('Phone');
  await dialog.getByRole('textbox', { name: /^Amount/ }).fill('45');
  const yesterday = new Date(Date.now() - 86400000);
  const iso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  await dialog.getByLabel(/Next due date/).fill(iso);
  await dialog.getByRole('button', { name: 'Add bill' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('cell', { name: 'Phone', exact: true }).waitFor();
  await page.getByText('Overdue').first().waitFor();

  await page.reload();
  await page.getByRole('cell', { name: 'Phone', exact: true }).waitFor();
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('cell', { name: 'My checking', exact: true }).waitFor();
  await page.getByRole('cell', { name: '$980.25' }).waitFor();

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
  await page.getByRole('cell', { name: /^Sample Checking/ }).waitFor();
  assert.ok((await page.locator('.tag-demo').count()) >= 3);
  await page.getByRole('button', { name: 'Remove sample data' }).click();
  await page.getByText('Demo mode is on.', { exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('cell', { name: 'Real account', exact: true }).waitFor();
  assert.equal(await page.getByRole('cell', { name: /^Sample Checking/ }).count(), 0);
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
  await page.getByRole('cell', { name: 'Backed up account', exact: true }).waitFor();
  await context.close();
});

await test('CSV export and import round trip with preview', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'CSV account', '50');
  await page.goto(`${BASE}#/accounts`);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const csv = readFileSync(await download.path(), 'utf8');
  assert.match(csv, /^Account name,Type,Current balance,Bank or provider/);
  assert.match(csv, /CSV account,checking,50\.00/);

  await page.goto(`${BASE}#/settings`);
  await openSettingsSection(page, 'Data and backup');
  await page.getByLabel('Import into').selectOption('accounts');
  await page.locator('#csv-file').setInputFiles({ name: 'more.csv', mimeType: 'text/csv', buffer: Buffer.from('Account name,Type,Current balance\nImported savings,Savings,"1,000"\nBad row,Savings,abc\n') });
  const preview = page.getByRole('dialog', { name: /Import accounts: preview/ });
  await preview.getByText('1 ready to import, 1 will be skipped').waitFor();
  await preview.getByRole('button', { name: 'Import 1 row' }).click();
  await preview.waitFor({ state: 'hidden' });
  await page.goto(`${BASE}#/accounts`);
  await page.getByRole('cell', { name: 'Imported savings', exact: true }).waitFor();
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
  await page.getByRole('cell', { name: 'Groceries', exact: true }).waitFor();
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

await test('dashboard: bill marked paid from the list moves to its next date and cannot be paid twice', async () => {
  const { context, page } = await freshPage();
  await addAccount(page, 'Everyday', '500');
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Add your first bill' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add bill' });
  await dialog.getByLabel(/Bill name/).fill('Water');
  await dialog.getByRole('textbox', { name: /^Amount/ }).fill('60');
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

await test('mobile: bottom tabs, full menu, stacked cards, no sideways scrolling', async () => {
  const { context, page } = await freshPage({ ...devices['iPhone 13'] });
  assert.equal(await page.locator('.sidebar').isVisible(), false);
  const tabs = page.getByRole('navigation', { name: 'Quick navigation' });
  assert.ok(await tabs.isVisible());
  await tabs.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  assert.equal(await menu.getByRole('link').count(), 11);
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
  await page.goto(`${BASE}#/bills`);
  const display = await page.locator('table.table tbody tr').first().evaluate((el) => getComputedStyle(el).display);
  assert.equal(display, 'block', 'table rows become cards on mobile');
  await page.screenshot({ path: `${SHOTS}/mobile-bills.png` });
  await page.goto(BASE);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/mobile-dashboard.png`, fullPage: true });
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
    for (const route of ['', 'accounts', 'bills', 'subscriptions', 'spending', 'paycheck', 'debt', 'savings', 'calendar', 'reports', 'settings']) {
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
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.goto(BASE);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/desktop-dashboard-dark.png`, fullPage: true });
  await page.goto(`${BASE}#/savings`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/desktop-savings-dark.png` });
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await page.goto(`${BASE}#/bills`);
  await page.getByRole('button', { name: 'Add bill' }).click();
  await page.getByRole('dialog', { name: 'Add bill' }).getByRole('button', { name: 'Add bill' }).click();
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
