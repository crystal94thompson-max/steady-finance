# Steady — personal finance, calm and predictable

A private personal-finance web app designed for structure, predictability and low
cognitive load (built with ADHD and autism in mind).

- **Phase 1**: the foundation. Data architecture, navigation, reusable components,
  settings, backup and recovery, CSV import and export, an optional demo mode, and
  record pages for every module.
- **Phase 2**: the main financial dashboard. It has a monthly overview, a safe-to-spend
  calculator, quick actions, upcoming obligations, charts, today's priorities, focus mode,
  reset routines, and a customisable layout.

## Run it

```bash
npm install
npm run dev          # local development at http://localhost:5173
npm run build        # production build in dist/ (static files, host anywhere)
npm run preview      # serve the production build
```

The build is plain static files using hash routing, so it works on any static host
(or a local web server) with no server-side setup.

## Tests

```bash
npm run typecheck    # TypeScript
npm test             # 123 unit + UI tests (Vitest, jsdom, fake IndexedDB)
npm run build && npm run test:e2e   # 14 browser tests in Chromium, incl. axe accessibility
```

The end-to-end suite covers: all 11 sections load, first run is empty, records persist
after reload, overdue bills surface on the Dashboard, demo mode adds/removes only samples,
encrypted backup → erase → restore, CSV export/import with preview, app lock, theme/text-size
persistence, mobile layout (no sideways scrolling, stacked cards, menu), and WCAG 2.2 AA
checks with axe on every page in light and dark mode. Screenshots land in `e2e/screenshots/`.

For the Phase 2 dashboard, the tests also check:
- quick actions recalculate the totals straight away
- a duplicate entry is caught (for example, the same bill and due date)
- the layout, collapsed sections, chosen month and focus mode survive a reload
- the dashboard passes axe in light and dark mode, with charts shown as tables, dialogs
  open, and focus mode on
- there is no sideways scrolling on a phone

The unit tests cover every calculation:
- ledger and derived balances
- monthly overview
- safe to spend, including the incomplete state
- obligations and priorities
- charts, periods and routines
- quick actions and undo
- the version 1 → 2 → 3 database upgrades

For Phase 3 (accounts), the tests also check:
- balances for every transaction type (purchase, income, transfer, refund, interest,
  adjustment), for both assets and money owed
- transfers and card repayments are never counted as spending
- reconciliation, including undo and the first balance of an unfinished account
- account creation, "save and finish later" and resume, groups and reordering, archiving
  (history kept), daily snapshots, persistence after reopening the database
- net worth and its monthly history, and that the dashboard agrees with the Accounts page
- validation of type-specific fields, and CSV column aliases and duplicate detection
- in the browser: the setup wizard, a card repayment from the dashboard, a balance check,
  account details, groups, archive, reload, and axe with every account dialog open

## Accounts (Phase 3)

- **Twelve account types**: checking, savings, cash, credit card, personal loan, auto loan,
  student loan, line of credit, retirement, investment, buy now pay later, and custom.
  `finance/accountTypes.ts` lists, for each type, its label, family, whether it is money
  owed, which fields apply, how often its balance should be checked, and default icon,
  colour and purpose. Forms only show the fields that apply.
- **Guided setup** asks one question per screen, with sensible defaults: type, nickname,
  bank (can skip), balance today (or "I'll add it later"), type details (can skip), purpose,
  then review. "Save and finish later" is on every screen. Unfinished accounts show a
  "Finish setup" badge, and setup resumes at the first missing answer.
- **Cards that all look the same**: icon, nickname, type and bank, balance (or "Owed"),
  available balance or credit left, when it was last checked (flagged if out of date), and
  the same actions in the same order: Check balance, Edit, Move up/down, Archive.
- **Organisation**: custom groups first, then fixed type families. Sections collapse and
  stay collapsed. A balance can be hidden until you choose to show it. Checking and cash
  accounts can be left out of "available to spend". Each account has a purpose (bills,
  spending, emergency savings, a specific goal…).
- **Ledger**: balance = starting balance + every cleared entry dated on or after the start
  date. Pending entries lower the available balance only. "Check balance" compares with the
  bank; any difference becomes a visible *balance adjustment* entry, plus a reconciliation
  record and a balance snapshot. All of it can be undone.
- **Transfers are one record** with a from-account and a to-account, so a card repayment
  moves money between two accounts and can never be counted as an expense twice.
- **Net worth**: what you own minus what you owe, with cash and savings, investments and
  retirement shown separately. Available credit is shown on its own and is never part of
  net worth or of cash. There is a 12-month trend worked out from the ledger, with a table view.
- **No bank logins**: nothing asks for or stores credentials. Bank syncing can be added later
  as another source of transactions, using the same import and duplicate checks.

## The dashboard (Phase 2)

Every figure is calculated from your saved records each time something changes. No totals
are stored. The logic lives in `src/finance/`, separate from the screens, and is tested on
its own.

- **Balances.** The balance you enter is what your bank shows. The app adds only the
  cleared entries made after that date. Pending entries are kept separate: they are set
  aside in safe-to-spend instead of being taken off the balance. For credit cards and loans,
  the balance is the amount owed.
- **No double counting.**
  - Transfers and credit card payments only move money between your own accounts, so they
    are never counted as spending or income.
  - Bill payments, debt payments and savings contributions each count once, in their own
    total, and never again as everyday spending.
  - Logging a paycheck moves the next payday forward, so that paycheck is not counted as
    both received and still expected.
- **Duplicate prevention.** The app refuses to record a second payment for:
  - the same bill and due date
  - the same debt and due date
  - the same payday
  - the same subscription renewal

  For an entry that looks identical to an earlier one, it asks first and lets you add it
  anyway.
- **Safe to spend.**
  - It starts with the money in checking and cash accounts.
  - It then sets aside, up to the day before your next payday:
    - pending charges
    - bills
    - debt payments
    - this month's planned savings
    - subscription renewals
    - the rest of each essential budget
  - Expected income is shown separately and is never added in.
  - If something essential is missing (for example, no account or a debt with no due
    date), the card says the calculation is incomplete and lists what to add, instead of
    showing a number that could mislead you.
  - It says "Estimate" when it has to assume something, such as a bill whose amount varies.
- **Executive-function support.**
  - Today's priorities shows at most 3 tasks, most urgent first. "Not now" sets a task
    aside until tomorrow.
  - Focus mode shows only the next step.
  - The daily, weekly and monthly reset checklists reset on their own each period. You can
    edit their steps in Settings → Reminders.
- **Customising.**
  - Customize lets you move sections up or down, or show and hide them.
  - Each section can be collapsed.
  - The month selector changes the overview and charts.
  - All of these choices are saved in settings, so they survive a reload and are included
    in backups.
  - Hide amounts also hides the figures in charts and tables.
- **Charts.** Each chart has:
  - a legend
  - a "Show as table" view
  - hover and keyboard tooltips
  - colour-blind-checked colours for light and dark mode (tokens `--series-*` in
    `styles/dashboard.css`)

## Privacy and security

- **Local-first.** All data lives in the browser's IndexedDB on this device. No account,
  no server, no bank connection, no analytics, no external fonts or CDNs.
- **Strict Content-Security-Policy** in production builds (`connect-src 'self'`), so the app
  cannot send data to another site even if a dependency tried to.
- **Encrypted backups**: AES-256-GCM with a PBKDF2-SHA-256 (210k iterations) key from your password.
- **Optional app lock**: passcode stored only as a salted PBKDF2 hash; auto-lock after inactivity.
  This is a privacy screen for shared devices; it does not encrypt the browser database itself.
- **Hide amounts** blurs figures on screen for privacy in public.
- CSV export neutralises spreadsheet formula injection (`=`, `+`, `-`, `@` prefixes in text).
- No account numbers are requested anywhere.

## Architecture

```
src/
  app/modules.tsx       Module registry: drives navigation, routes, titles, mobile tabs
  App.tsx               Providers + routes (a test checks routes match the registry)
  db/
    types.ts            Record types (money = integer cents, dates = "YYYY-MM-DD")
    database.ts         Dexie (IndexedDB) schema with versioned migrations
    entities.ts         Entity definitions — single source of truth for fields
    validation.ts       Converts/validates form + CSV input using entity definitions
    repository.ts       Generic create/edit/archive/restore/delete (+undo, link safety, history)
    settings.ts         Typed settings with defaults and forward-compatible deep merge
    backup.ts           Backup/restore (plain or encrypted), recovery points, erase
    csv.ts              CSV export/import with header mapping, preview, row errors and duplicates
    migrations.ts       Data upgrades (version 3: anchored balances → transaction ledger)
    activity.ts         Change history for accountability
  lib/                  Pure logic: money, dates, recurrence, calculations, query, agenda, crypto
  finance/              Dashboard logic: ledger, overview, safe-to-spend, obligations, charts,
                        priorities, routines, quick actions (one transaction each, with undo);
                        accountTypes, accounts (create/reconcile/archive/groups/snapshots),
                        accountView (sections, card summaries, running ledger), netWorth
  demo/                 Optional demo mode (self-contained; delete to remove entirely)
  state/                Settings (theme, text size…), toasts with Undo, app lock
  components/           Reusable UI: Button, Card, CollapsibleSection, Modal, ConfirmDialog,
                        fields (Text/Money/Date/Select/Toggle/Segmented), StatusBadge, Notice,
                        DataTable, RecordForm, RecordManager, Checklist, ProgressBar, StatCard…
  layout/               App shell (sidebar / mobile tab bar + menu), Quick add, demo banner
  pages/                Dashboard, module pages, Calendar, Reports, Settings, lock screen
  styles/               Design tokens (light/dark), base, layout, components
```

### Key design decisions

- **Entity definitions drive everything.** Each record type is described once in
  `db/entities.ts` (labels, types, required/optional, options, links). Forms, list columns,
  filters, search, validation and CSV import/export are generated from it. Adding a field
  is a one-line change.
- **Generic repository.** Every module uses the same `repo(table)` API, so timestamps,
  archiving, activity history, undo and "linked records are kept, only unlinked" behave
  identically everywhere.
- **Money is integer cents; percentages are basis points.** No floating-point drift.
- **Recurrence engine** (`lib/recurrence.ts`) handles weekly, every 2 weeks, twice a month,
  monthly (Jan 31 → Feb 28 → Mar 31), quarterly, yearly, one-time — used for due dates,
  monthly equivalents and the agenda.
- **Required vs optional is explicit**: form fields are tagged Required/Optional and optional
  ones live in a collapsed "More details" area. On the Dashboard, sections about things that
  need doing (priorities, safe to spend, quick actions, coming up) have a blush edge, and
  informational sections are tagged Optional. Checklists group "Needs doing" and "If you
  have time".
- **Status never relies on colour alone**: badges always pair a muted colour with an icon and words.
- **Safety nets**: undo for archive/delete/reminders, typed confirmation for erase/restore,
  automatic daily recovery points plus one before every big change.

### Extending (future phases)

- **New field:** add it to the entity in `db/entities.ts` (and the type in `db/types.ts`).
  Non-indexed fields need no database migration.
- **New indexed field or table:** add the next `this.version(n).stores({...})` in `db/database.ts`
  (never edit an earlier version; version 2 added debt payments and goal contributions; version 3 added account groups, reconciliations and balance snapshots, and moved balances to a ledger), add the type to `RecordTables`, the table to `RECORD_TABLES`,
  and an entity definition.
- **New module:** add an entry to `MODULES` in `app/modules.tsx`, a page, and a route in `App.tsx`.
- **Module features:** module pages currently use the generic `RecordManager` plus a
  "Coming in the next phase" list. Specialised views (mark bill paid, paycheck allocation,
  payoff plans, calendar grid, reports) can be built on top of the same repository and
  calculation libraries without changing the data layer.

### Removing demo mode

Demo records are tagged `isDemo = 1` and are removed with one switch in Settings or the banner.
To remove the feature from the code: delete `src/demo/`, `layout/DemoBanner.tsx`, and the
`DemoModeCard` in `pages/settings/DataSettings.tsx`.
