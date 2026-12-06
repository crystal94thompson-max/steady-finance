# Steady — personal finance, calm and predictable

A private personal-finance web app designed for structure, predictability and low
cognitive load (built with ADHD and autism in mind). **Phase 1** delivers the
foundation: data architecture, navigation, reusable components, settings,
backup/recovery, CSV import/export, an optional demo mode, and placeholder pages
for every module.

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
npm test             # 51 unit + UI tests (Vitest, jsdom, fake IndexedDB)
npm run build && npm run test:e2e   # 11 browser tests in Chromium, incl. axe accessibility
```

The end-to-end suite covers: all 11 sections load, first run is empty, records persist
after reload, overdue bills surface on the Dashboard, demo mode adds/removes only samples,
encrypted backup → erase → restore, CSV export/import with preview, app lock, theme/text-size
persistence, mobile layout (no sideways scrolling, stacked cards, menu), and WCAG 2.2 AA
checks with axe on every page in light and dark mode. Screenshots land in `e2e/screenshots/`.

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
    csv.ts              CSV export/import with header mapping, preview and row errors
    activity.ts         Change history for accountability
  lib/                  Pure logic: money, dates, recurrence, calculations, query, agenda, crypto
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
  ones live in a collapsed "More details" area; Dashboard separates "Needs your attention"
  (required actions) from "Coming up" (optional information); checklists group "Needs doing"
  and "If you have time".
- **Status never relies on colour alone**: badges always pair a muted colour with an icon and words.
- **Safety nets**: undo for archive/delete/reminders, typed confirmation for erase/restore,
  automatic daily recovery points plus one before every big change.

### Extending (future phases)

- **New field:** add it to the entity in `db/entities.ts` (and the type in `db/types.ts`).
  Non-indexed fields need no database migration.
- **New indexed field or table:** add `this.version(2).stores({...})` in `db/database.ts`
  (never edit version 1), add the type to `RecordTables`, the table to `RECORD_TABLES`,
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
