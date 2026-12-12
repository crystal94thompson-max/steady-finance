# Steady — personal finance, calm and predictable

A private personal-finance web app designed for structure, predictability and low
cognitive load (built with ADHD and autism in mind).

- **Phase 1**: the foundation. Data architecture, navigation, reusable components,
  settings, backup and recovery, CSV import and export, an optional demo mode, and
  record pages for every module.
- **Phase 2**: the main financial dashboard. It has a monthly overview, a safe-to-spend
  calculator, quick actions, upcoming obligations, charts, today's priorities, focus mode,
  reset routines, and a customisable layout.
- **Phase 3**: accounts, reconciliation, groups and net worth.
- **Phase 4**: bills, their due dates and payments, paycheck set-aside and reminders.
- **Phase 5**: subscriptions: costs over a year, price history, a gentle monthly review,
  a cancellation workflow, a "what if" simulator and subscription reminders.
- **Phase 6**: the spending tracker and category budgets: quick entry, splits and refunds,
  CSV import into a review inbox, custom categories, budgets per week, paycheck, month or
  custom period, insights, and two optional tools (a pause before buying, no-spend challenges).
- **Phase 7**: the paycheck planner and zero-based budgeting: expected and received pay,
  a plan for every paycheck, envelopes, split bills, a forecast, templates and a what-if.
- **Phase 8**: debt management and a repayment planner: every kind of debt, payments linked
  to your accounts, payment plans, repayment methods compared, a what-if simulator, credit
  used, milestones and a monthly check-in.
- **Phase 9**: savings, planned expenses (sinking funds) and goals: contributions and
  withdrawals linked to your accounts, an emergency fund measured in months of essential
  costs, savings challenges, rules for the paycheck planner, a what-if and a monthly check-in.
- **Phase 10**: a financial calendar with paydays, due dates, renewals, routines and a cash-flow
  projection.
- **Phase 11**: reports and financial insights in plain language, with a monthly review.
- **Phase 12**: automation, reminders and executive-function support: an automation center,
  a notification inbox, smarter priorities, routines with templates, a focus workspace, a
  financial reset, guided money questions and personalization.
- **Design refresh**: a soft, editorial planner look in blush, cream, taupe, mauve, sage, muted
  gold and burgundy, in light and dark. It adds an "at a glance" strip to the Dashboard. No
  features changed.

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
npm test             # 365 unit + UI tests (Vitest, jsdom, fake IndexedDB)
npm run build && npm run test:e2e   # 24 browser tests in Chromium, incl. axe accessibility
```

The end-to-end suite covers: every section loads, first run is empty, records persist
after reload, overdue bills surface on the Dashboard, demo mode adds/removes only samples,
encrypted backup → erase → restore, CSV export/import with preview, app lock, theme/text-size
persistence, mobile layout (no sideways scrolling, stacked cards, menu), and WCAG 2.2 AA
checks with axe on every page in light and dark mode. Screenshots land in `e2e/screenshots/`.

For Phase 9 savings, the browser test adds a goal with a starting balance in one account,
adds to it by moving money from another account (both balances change once), checks that
the same contribution again is caught, takes money out (only the goal changes), pauses and
resumes it, starts the 100-envelope challenge and checks that selecting an envelope records
nothing until you choose to, adds a planned expense and an emergency fund measured in months,
adds a paycheck rule, tries a what-if that changes nothing, leaves the check-in partway,
reloads and finds everything where it was, then finds the planned expense on the calendar and
a savings card in Reports. Every savings view, a selected envelope, the entry and goal forms
and the check-in pass axe in light and dark mode. Unit tests cover remaining, progress,
required amounts per month and per paycheck, estimates and pace; contributions, transfers,
links and the duplicate check; withdrawals and reopening a reached goal (milestones stay
reached); moves between goals; pausing; the per-paycheck amount for a planned expense and
starting a new yearly round with its history kept; essential costs and months covered;
goals that hold more than their account; rules and one goal at a time in the paycheck
planner; challenge totals, completion, undo and round-ups; the what-if; reminders, calendar
events and the report; persistence, undo and the version 8 → 9 upgrade.

For Phase 8 debt management, the browser test adds a card (the form shows only the fields
for its type), adds a buy now, pay later plan, records a payment from a tracked account and
checks the account goes down once, checks that the same payment again is caught, splits it
into principal and interest later, reverses it, follows a repayment plan, tries a what-if with
a one-time payment, reloads, finds the installments on the calendar, and leaves the monthly
check-in partway and finds it where it was left. Every debt view, the entry form, the
statement check and the check-in pass axe in light and dark mode. Unit tests cover loan
payments and payoff time, promotional rates, every repayment method (required payments
always first), extra and one-time payments, target dates, part payments toward a due date,
installment schedules, charges, fees, refunds and adjustments, reversals of created and
linked entries, statement checks, card debts using the card's ledger, utilization counted
once, milestones that stay reached, reminders, calendar dates, the paycheck planner,
reports, persistence and the version 7 → 8 upgrade.

For the Phase 7 Paycheck Planner, the browser test adds a job and a rent bill split across two
paychecks, plans the first paycheck before it arrives (rent is suggested in half and marked as
planned), covers the rest from the second paycheck, confirms the paycheck arrived for a
different amount, adds envelopes and gives one money, moves part of it (and is refused past
what is in it), checks the account balance counts the paycheck once, turns on the payday
reminder, leaves the payday routine partway and picks it up again, finishes it, saves a
template, tries a what-if without changing anything, and checks the forecast, calendar and
phone layout. Every planner view, the paycheck, the routine, and the envelope, split and template
forms pass axe in light and dark mode. Unit tests cover schedules and irregular income,
received versus expected, the engine, rent splits, shortfalls, a three-paycheck month,
partial funding, no double counting, envelopes, templates adapting to changes, the forecast,
scenarios, saved routines, reports, reminders and the version 6 → 7 upgrade.

For Phase 6 spending, the browser test enters purchases with quick entry, checks that a
repeated purchase is caught, records a refund and a split, imports a CSV (the duplicate row
is skipped and the new one waits in review), checks the account balance, sets budgets,
moves budget between categories (and is refused past what is left), and checks the phone
layout. Every Spending section, the transaction form, bulk entry and focus mode pass axe in
light and dark mode. Unit tests cover periods, rollover, adjustments, insights, refunds,
splits, imports, rules, duplicates, the opt-in reminders and the version 5 → 6 upgrade.

For the Phase 2 dashboard, the tests also check:
- quick actions recalculate the totals straight away
- a duplicate entry is caught (for example, the same bill and due date)
- the layout, collapsed sections, chosen month and focus mode survive a reload
- the dashboard passes axe in light and dark mode, with charts shown as tables, dialogs
  open, and focus mode on
- there is no sideways scrolling on a phone

For Phase 11 (reports), the browser test loads the sample data and opens the short summary
(three cards, one next step), then the detailed report. It opens the transactions behind a
spending bar, marks an income entry as a reimbursement and undoes it, steps through periods,
compares with another period, hides a section and moves another, saves a report and opens it
again, leaves an account out, exports CSV (hidden sections left out) and PDF, resumes the
monthly review saved partway, completes it and checks it stays as it was, marks a habit done
and turns habits off. There is no sideways scrolling on a phone. The summary, detailed report,
a drill-down, the customize dialog, the review and habits pass axe in light and dark mode.

Unit tests cover every reporting period and comparison (a partial period is compared with the
same number of days), the separation of spending, cash outflows, internal transfers, debt
principal and savings contributions, refunds, income that is not income, budget history and
suggestions, potential versus verified savings, debt payments versus balance changes, savings
moved between accounts, stale balances in net worth, every insight kind with its evidence,
duplicates, incomplete data, review save and completion, habits that never reset, exports
(including spreadsheet-formula safety) and persistence.

For Phase 10 (the financial calendar), the browser test loads the sample data and finds
bills and paydays in the upcoming list straight from their records. It opens a bill's details
without leaving the calendar and starts its payment form from there; a bill offers no way to
move its due date. Adding the same rent as a custom event is caught as a duplicate. A custom
task is ticked off and reopened. A routine step is ticked, the routine is moved to another day,
and the tick is still there after a reload. The chosen view and filters survive a reload. The
cash-flow figures are labelled as actual or expected, and the reminders note says nothing is
sent when Steady is closed. The .ics export leaves amounts out by default, and focus mode
steps through one event at a time. Every calendar view, the details, add-event and export
dialogs, the filters and settings, and focus mode pass axe in light and dark mode.

Unit tests cover event generation from every record type, and changes to a bill flowing through.
They check expected pay kept apart from received pay, filters and the daily agenda, and that
duplicates are caught and bill dates never move. Tasks can be moved, given notes and reminders,
and undone, including tasks from the reminders table. Routines are tested on month-end days,
leap years and paydays, with run progress, moves, pauses, turning off, skipping and the latest
missed run. Other tests cover a daylight-saving change, cash flow and shortfalls, why a
projection is not ready yet, and the payday breakdown with allocations. Reminders are tested
with reminder days, the daily limit, summaries, quiet hours, snoozing and dismissing.
The Dashboard items and the once-a-day device notification are tested too. So are .ics
escaping and line folding, focus order, persistence after a reopen, and the version 9 → 10
upgrade.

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

For Phase 4 (bills), the tests also check:
- every schedule (weekly, every 2 weeks, twice a month, every 4 weeks, monthly, quarterly,
  yearly, custom every N days/weeks/months), shorter months, leap years and weekend moves
- due dates are created once however often the sync runs (also enforced by a unique index),
  follow a change of due date or amount without touching paid ones, and pause/resume
- partial payments, overpayment rules, the "same payment twice?" check, linking an existing
  entry instead of adding a second one, and account balances after each step
- reversing a payment (created entry removed, linked entry kept and unlinked) and undo
- a bill linked to a debt lowers the debt once and is counted once everywhere
- the monthly checklist, rolling unpaid bills forward without copying them, paycheck
  set-aside (split rent), reserved money in safe-to-spend, the reminder summary (snooze,
  dismiss, off), reports, and the dashboard totals after a part payment
- the version 3 → 4 upgrade keeps every bill payment
- in the browser: guided setup, part payment, reversal, all views, reports, calendar,
  paycheck plan, phone layout, and axe with every bill view and dialog open

For Phase 5 (subscriptions), the tests also check:
- monthly and yearly costs (with taxes and fees) for weekly, monthly, quarterly, yearly and
  custom schedules, and which statuses still charge (paused, canceled, ended and "does not
  renew" never do; a scheduled cancellation stops after the last expected charge)
- the price history (first price, edits from any form picked up once, percentage changes),
  unexpected increases, and matching spending entries to a subscription by name
- a charge is recorded once per renewal, can link an entry already added, saves a higher
  amount as the new price only when asked, and ends a free trial; undo restores everything
- the cancellation workflow: planning it never marks it canceled; confirming keeps all its
  history, records a fee, and closes the follow-up reminder; it can be started again
- the monthly review saves one entry per month and never cancels anything; projected and
  actual savings are kept apart; the simulator never changes a record
- the reminder summary (combined or one notice each), filters, and that a subscription a
  bill covers is counted once in the recurring list, safe-to-spend and yearly costs
- the version 4 → 5 upgrade keeps every subscription and starts its price history
- in the browser: guided setup, a charge with a price increase, planning and confirming a
  cancellation, the review, the simulator, reload, the phone layout, and axe with every
  subscription view and dialog open

## Simple view and the pink palette

- **Simple view** (the button at the top of every page, or Settings → Personalization → Interface):
  the menu and phone tab bar keep only Dashboard, Bills, Spending, Savings & Goals and Settings, and
  the Dashboard shows the glance numbers, today's priorities, safe to spend, quick actions and what is
  coming up, without the month picker, focus mode or customizing. Every other page still works by
  link, and "Show all pages" (or tapping the button again) brings everything back. Nothing is deleted.
- **Palette:** clean white and blush grounds, signature hot pink buttons (`--burgundy` keeps its token
  name), lilac, matcha and honey accents, and a deep berry dark mode. Button colour choices are Hot pink,
  Bubblegum, Lilac, Matcha and Cherry (saved values keep their old names, so nothing needs migrating).
  Every text pair stays at 4.5:1 or more, and chart colours were re-checked for colour-blind separation.

## Personal setup and configuration (Phase 14)

Steady never ships with anyone's financial details. Personal information comes from a **setup file**
you keep yourself (JSON, format `steady-setup`, version 1) and load in **Settings → Profile and personal
setup**. The file is read on the device only. Setup files are ignored by git (`*personal-setup*.json`),
and nothing from them is written to logs: the activity history records only "Personal setup added N items".

**Review first.** Loading a file shows every item grouped by section (profile, income, accounts, bills,
subscriptions, debts, categories, goals, challenges, paycheck plan, priorities, routines, dashboard),
each marked *Will be added*, *Already in Steady* or *Not added back* (deleted after an earlier setup).
Untick anything; nothing is saved until you press **Add**.

**Add-only, never twice.** Applying works the plan out again inside one transaction. A record is skipped
when one with the same setup key exists (`setupKey`, e.g. `bills:rent`), when you already have one with
the same name, or when an earlier setup added it and you deleted it (`settings.setup.appliedKeys`).
Settings are only filled where they are still blank or at their defaults. Nothing is marked paid; no
transactions or payments are created; account balances are never assumed (accounts start as
"Finish setup").

**Confirmed, estimate, missing, out of date.** Every record can carry `dataStatus`, a per-field map
(`finance/dataStatus.ts`). Setup marks estimates and missing details; editing a field to a new value
marks it confirmed (`Repository.update`); a confirmed balance older than 45 days shows as out of date.
Badges appear on bills, subscriptions, debts and goals, and **Needs confirmation** in Settings lists
everything left, with "It's right" for estimates.

- **Bills without a confirmed due date** create no due dates and no reservations until the date is
  added (`expectedDates`); the Bills page lists them under "needs a due date".
- **Subscriptions without a renewal date** schedule nothing. Cancelled ones are history only.
- **Debts** with a missing balance, rate or minimum stay out of payments, progress and payoff
  projections (`DebtView.balanceUnknown`, `projectable`, `projectionGaps`); the Debt page says what
  to fill in instead of showing an estimate. **Deferred loans** (`repaymentStatus: 'deferred'`,
  `repaymentStartDate`) have nothing due until repayment starts.
- **Monthly spending limits** for usage-based subscriptions (`budgetCapCents`,
  `reservePerPaycheckCents`): budgeted at the limit (subscription totals, yearly cost), reserved from
  each paycheck as `subbudget:<id>:<month>` allocations (never more than the limit a month), used up by
  the month's charges, and trimmed back to what was charged once the month ends
  (`unusedLimitReleases`, `releaseUnusedLimits` on startup), so the rest returns to the paycheck's
  unassigned money. The subscription, its details and the dashboard show charged, left and the limit.
- **Financial priorities** (Settings → Financial priorities): an editable, reorderable list. It sets the
  Paycheck Planner's group order (bills and debt payments first, spending money always last) and which
  goal kinds are funded first (`financialPriorities.ts`, `goalTypeOrder`).
- **Envelope challenges** can be filled gradually: amounts add up to the envelope's amount; "Take back
  the last amount" and "Reopen" undo them.
- **Profile** (Settings): name, time zone (with a notice when the device differs; dates follow the
  device), budget cycle, pay frequency, paycheck and monthly income estimates, work and planning method.
- **Dashboard:** the glance row shows available cash, available to spend, next payday and what is due in
  7 days; a new **Left from your paychecks** section shows unassigned money, what is still held by
  purpose and monthly limits. Setup can choose which sections start open and show one main action.

The setup file format is documented in `src/finance/setup/profile.ts`; a made-up example used by the
tests is in `e2e/fixtures/sample-setup.json`.

## Design system

Steady looks like a calm paper planner, not a banking dashboard. Every colour, size and corner
comes from `src/styles/tokens.css`. The look itself is one stylesheet, `src/styles/design.css`,
loaded last. Structural styles stay in the per-module files.

**Palette.** Each colour has one job:

- Soft cream page (`--bg`) and warm white cards (`--surface`), with taupe lines (`--border`).
- Blush and dusty rose (`--blush-soft`, `--blush-strong`) for "you are here": the current page,
  icons and the main priority.
- Burgundy (`--burgundy`) for the one main button on a screen.
- Sage for done and on (`--sage-strong`); muted gold for "worth a look" (`--warning-*`);
  mauve for information (`--info-*`); a deeper rose for problems (`--danger-*`).
- Dark mode is a warm plum-brown night (`#1c1618`), never pure black. It has its own lighter
  steps of the same hues and a blush main button.
- No neon, no fintech blue.

Every text and background pair keeps at least 4.5:1 contrast. Input and checkbox outlines
(`--control-border`) keep 3:1 against their surface. "Higher contrast" in Settings darkens
secondary text and lines further.

**Type.**

- Headings use Cormorant Garamond, an elegant serif: page titles, card and section titles,
  dialog titles, the focus-mode task and the safe-to-spend figure.
- Everything else uses Inter: body text, labels, buttons and numbers. Numbers use tabular
  figures.
- Small headings stay in the sans so they stay easy to read.
- Both fonts are bundled with the app (`@fontsource`). Nothing is loaded from the internet, so
  the strict Content-Security-Policy is unchanged.

**Components.**

- Buttons are soft pills. Each screen has one filled main action.
- Cards have 20px corners, a hairline border and a very light shadow.
- The page header has the same masthead on every page: a round blush icon, a serif title and a
  fine rule underneath.
- The current view tab is outlined in rose and bold, so colour is never the only cue.
- Tables have small-caps headers. On phones they become stacked cards.
- Dialogs are softly rounded and slide up from the bottom on phones.
- Empty states have a round blush icon and a serif title.
- Checklists use sage ticks, and progress bars sit on a taupe track.

**Charts.**

- Series colours: bills are dusty rose, savings are sage, debt is mauve, spending is muted gold,
  and "not yet assigned" is taupe. They are checked with the data-visualisation palette
  validator against the light and dark surfaces: lightness band, chroma floor, colour-blind
  separation and normal-vision separation.
- Neighbours alternate between dark and light, so they stay apart for colour-blind readers too.
- The light sage and gold sit below 3:1 against the card. Every chart therefore keeps visible
  labels, a legend and a "Show as table" view.

**Accent.** Settings > Personalization offers five main-button colours: Burgundy (default),
Rose, Mauve, Sage and Plum. Each has a light and a dark version. Older saved choices (Charcoal,
Blue, Green, Purple) are read as the nearest new colour.

**Dashboard.**

- An "at a glance" strip sits above the sections. It shows four figures: safe to spend now, due
  in the next 7 days, spent this month and saved this month.
- Each figure links to its page. A figure that needs a look says so in words with an icon, not
  colour alone. On phones the strip is a 2 × 2 grid.
- The main priority (the next best action) stands apart with a filled number and a serif title.

**Unchanged.** Focus mode, privacy blur, simple, standard and detailed modes, reduced motion,
text size, compact spacing, high contrast and forced colours all work through the same tokens.

## Automation, reminders and executive-function support (Phase 12)

Everything here exists to take remembering and repeated decisions off your plate, without ever
acting on your money.

- **Automation center** (*Automation*). Twelve automations: recurring bill due dates,
  subscription renewals and trials, paydays, suggested paycheck plans, savings and debt
  schedules, routines and reviews, bill and personal reminders, budget alerts, possible
  shortfalls, balance check-ins and transaction categories. Each one can be turned on or off,
  has its own settings and a *Run now* button, and shows its status, last run, next run, what
  it does and what it never does. The *History* view lists every run with its result, what it
  made and what it changed. A run that changed records can be undone, and anything you edited
  since is left alone.
- **Safety rules.** No automation marks a bill paid, confirms income, cancels a subscription,
  moves money or contacts a bank. Plans and suggestions wait in the inbox for your approval.
  Filling in categories uses only rules you approved, is off until you turn it on, and can be
  undone. Records an automation makes are labelled as made automatically and are never
  payments.
- **Reliable scheduling.** Automations run when Steady opens and every five minutes while it is
  open.
  - Each record has a unique key, so nothing is made twice, even with two tabs open (a short
    lease stops parallel runs).
  - A failed run is logged and retried after 5, 15 and 60 minutes, then 4 hours, then daily.
    After three failures in a row, a message explains it.
  - After a long closure, Steady catches up once, with one reminder per item instead of a pile.
  - Reminder times follow the device's time zone. A change of zone is noted.
  - History is kept for 90 days.
- **Reminders** for bills, paydays, renewals, trials, debts, savings, routines and your own
  reminders. You choose:
  - which days before each kind of item;
  - the time of day (routines use their own preferred time);
  - quiet hours, a daily limit and daily or weekly summaries;
  - whether overdue items repeat daily, and which device notifications to get.

  Snooze and dismiss are kept. **Reminders only work while Steady is open in a browser tab.**
  Steady has no server and sends nothing while it is closed. Every reminder page says so.
- **Notification inbox** (*Inbox*), grouped into *Requires action*, *Upcoming*, *Needs review*,
  *Informational*, *Completed* and *Dismissed*. Select several messages to mark them done or
  dismiss them, or dismiss a whole group. Each message has its own Open, Done, Snooze and
  Dismiss. A dismissed message is never sent again.
- **Priorities.** The dashboard shows one main priority and at most three more, each with
  *why this matters*. The rules cover:
  - overdue items and required payments coming up;
  - money not yet set aside for what is due;
  - paychecks without a plan and transactions to review;
  - out-of-date balances, renewals and unfinished routines.

  Priorities can be dismissed, snoozed or reordered. In Settings you can change the order of
  the rules, turn rules off, and choose how many priorities to show.
- **Routines** (*Routines*): daily, weekly, payday, monthly, quarterly and yearly, or your own
  schedule.
  - Each routine has a preferred time, an estimated duration, a checklist, reminders on or off,
    and a pause.
  - Reusable templates come ready-made, and you can save your own from any routine.
  - Every tick is kept as checklist history.
  - Missing a routine never piles up: only the latest missed one is shown.
- **Focus mode** (*Work through them in focus mode*, or *Do it in focus mode* on a routine).
  It shows only:
  - the current task, why it matters and about how long it takes;
  - the action it needs;
  - *Complete*, *Skip* and *Save for later*;
  - your progress.

  No navigation, charts or totals. Your place is saved after every task, so leaving and coming
  back resumes at the same task.
- **Financial reset** (*Guides & Reset*), quick (4 steps) or full (7 steps):
  - **Quick and full:** balances, overdue and upcoming items, the money you have to work with,
    and choosing one next step.
  - **Full only:** adding missing transactions, marking payments already made, and paycheck
    plans.

  The dashboard suggests a reset after a week with nothing recorded. Nothing missed has to be
  done first, routines are never owed, and every record is kept. Progress is saved after every
  step.
- **Guided questions:**
  - Can I afford this? Which bills first? How should I plan this paycheck?
  - What if my income changes? Can I pay more on debt? Which subscriptions should I review?
  - How much should I set aside for something coming up?

  Each answer is built from your records. It labels every figure *from your records*,
  *expected, not certain* or *what if (not real)*, lists missing information and assumptions,
  and never decides or changes anything.
- **Transaction help** (*Automation → Transaction inbox*):
  - entries that need a decision, with suggested categories and how sure they are;
  - possible duplicates, merged only after you confirm (the extra entry is archived, not
    deleted);
  - regular charges not tracked yet, which you can track as a subscription after checking the
    details;
  - category rules that can match the merchant, notes, an amount range and an account.
- **Consistency, without pressure.** Counts of:
  - routines done, reviews, transactions categorized and paychecks given a plan;
  - bill payments recorded, savings contributions and debt milestones.

  These totals only go up, and a missed week takes nothing away. Celebrations, weeks-in-a-row
  (off by default) and progress notes can each be turned off.
- **Personalization** (*Settings*):
  - simple, standard or detailed interface, and the dashboard's complexity;
  - which page Steady opens on, higher contrast and the button colour (text contrast checked
    in light and dark);
  - priority rules and focus-mode behaviour.

  Text size, spacing and reduced motion stay under Display. Status is never shown by colour
  alone.
- **Saved records.** Database version 12 adds these tables, and earlier data is untouched:
  - automation rules and execution history;
  - notifications and scheduled reminders;
  - routine templates and checklist history;
  - priority choices and reset sessions.

  Notification, accessibility and focus preferences live in settings, and category rules gain
  their new conditions.
- **Tests.**
  - Unit tests cover recurring generation without duplicates, reminder planning and delivery,
    quiet hours, limits and summaries, missed schedules after a long closure, failures and
    retries, parallel runs, and that dismissed messages stay dismissed.
  - They also cover the safety rules (nothing is paid, confirmed or applied), undo, rule
    conditions, duplicates and regular charges, the priority engine, focus progress, reset
    sessions, the guides, quarterly and yearly routines, templates, checklist history and
    totals that never go down.
  - In the browser, one test walks through all of Phase 12, and axe checks every new page and
    view in light and dark mode.

## Reports and financial insights (Phase 11)

- **Periods.** Week, paycheck period, month, quarter, year, year to date or any custom range.
  Compare with the previous period, the same period last year, or any other range. A period
  that is not over yet is compared with the same number of days.
- **Two ways to read it.** The **summary** has at most three sections — *What went well*,
  *What needs attention*, *What to do next* — with no more than three lines each and one next
  step at a time. The **detailed report** has the same sections in the same order every time,
  each one collapsible.
- **Money kept apart.** Spending, cash leaving your accounts, transfers between your own
  accounts, debt principal repaid and savings contributions are always separate figures.
  Refunds reduce spending; reimbursements, borrowed money, gifts and transfers are shown as
  money in that is not income. Moving money between savings accounts or goals is never new
  savings, and a debt payment is shown apart from how much the balance actually changed.
- **Income, spending, budgets, bills, subscriptions, debt, savings and net worth**, each built
  from the records you already have: nothing is copied, and the existing database stays the
  source of truth.
  - Every bar, column and figure that stands for records opens them in a list, with a total.
  - Budgets show history and patterns (often over, often under). A suggested amount can be
    applied to future budgets; the past six months are saved first and no past record changes.
  - Subscription savings show *possible* and *confirmed* amounts separately.
  - Net worth flags balances not updated in a while and accounts with no balance.
- **Insights** follow fixed rules: rising recurring costs, unusual spending, possible
  duplicates, budgets often exceeded, upcoming shortfalls, steadier saving, less discretionary
  spending, debt milestones and changed bills. Each lists the records behind it and is marked
  *confirmed* or *possible pattern*. No predictions beyond what the records show, and no
  judgement. Insights can be marked done or dismissed.
- **Monthly review** in nine steps: reconcile, income, spending, bills and subscriptions,
  debts, savings, what went well, one thing to improve, next month's budget. Notes on each
  step; save and stop at any point; a completed review is kept exactly as it was.
- **Habits (optional).** Logging, weekly review, payday planning, budget prep, saving,
  recording debt payments and reviewing subscriptions. Most are detected from your records;
  any can be marked by hand. Consistency is shown as a row of periods and a running total that
  a missed week never takes away. Habits can be turned off; nothing is deleted.
- **Customize.** Show or hide sections, figures and charts, change the order, filter by
  account or category, leave accounts out, and save the whole setup as a named report.
- **Export.** CSV and PDF of what is shown (hidden sections stay out), or print.
- **Saved records.** Monthly reviews, insight states, report preferences and saved reports,
  monthly snapshots (used for history; last month's is kept once made) and habit entries.
  Database version 11 adds these tables; earlier data is untouched.

## Financial calendar (Phase 10)

- **One calendar for everything.** Paydays, bills, subscription renewals, debt and installment
  payments, savings contributions, planned-expense deadlines, free trials ending, last days to
  cancel, promotional rates ending, goal dates, routines, tasks and your own events.
  - Each comes from its own record when the calendar is shown, so a change made anywhere in
    Steady shows up straight away and nothing is copied or counted twice.
  - Each kind has its own icon, a written label and a colour you can change.
  - Estimates (such as a payoff date) are marked as estimates.
- **Views.** Month, week, a day agenda, an upcoming list (7 to 90 days), a paycheck timeline and
  any date range. The view you choose to open in is saved.
- **Event details in place.** Clicking an event opens a dialog showing:
  - its name, date, expected and actual amounts, account and category;
  - payment status and funding (set aside, planned or not yet);
  - its reminder days, the related record and its notes.
  From the dialog you can:
  - record a bill payment, subscription charge, debt payment, paycheck or savings
    contribution, using the same forms as the Dashboard;
  - tick off a task or routine, or move it to another day;
  - snooze or dismiss its reminder, change its reminder days, or add a note for that date.
- **Due dates stay put.** Bill, subscription, debt and payday dates are never moved from the
  calendar. Moving a task or routine never moves a due date.
- **Daily agenda.** Fixed sections, always in the same order, each of which can be folded:
  - anything still open from earlier days;
  - income expected, kept apart from income received;
  - payments still to make, kept apart from payments made;
  - savings, tasks and routines, and other dates;
  - the day's totals and its projected end-of-day balance.
- **Cash-flow projection.** A day-by-day projected balance for your everyday accounts over
  2 to 12 weeks:
  - It starts from the balances you entered, adds paychecks on their expected dates, and
    takes away bills and payments still due.
  - It labels what is actual, what is expected and what is a projection. Expected pay is
    never counted as money you have.
  - The first projected shortfall is flagged, per account or in total.
  - The assumptions are listed, and planned savings and custom events can be left out.
  - When there is not enough information yet (no everyday account with a balance), it says
    so instead of guessing.
- **Paydays.** Each payday shows the paycheck amount, what is assigned to it, what is set aside
  or planned, what is short before the next payday and what is not assigned yet. It links to
  the Paycheck Planner.
- **Filters.** Income, bills, subscriptions, debt, savings, routines and tasks, custom events,
  completed, overdue, single accounts and categories. Filters are saved; the projection and
  reminders always use everything.
- **Routines.** Ready-made daily, weekly, payday and monthly routines with the suggested steps,
  or your own. Each can be edited, paused (until a date or until resumed), turned off or
  removed. Ticks are saved step by step, so a routine can be finished later or moved to
  another day without losing progress.
- **Custom events.** One-off or repeating, with or without an amount, optionally counted in the
  projection, optionally a task. Steady warns before adding something that looks like a bill,
  subscription, debt payment or paycheck already on the calendar, and only adds it if you
  confirm.
- **Reminders.** They can be set:
  - on the day, 1, 3 or 7 days before, or any number of days before, for each kind of event
    or for one event;
  - with a daily or weekly summary;
  - with a daily limit, where the rest wait in the list;
  - with quiet hours, snooze until later or tomorrow, and dismiss.

  Calendar routines and custom events also appear in the Dashboard's priorities; bills,
  paydays and other items keep their own Dashboard reminders, so nothing shows twice.
  **Reminders only work while Steady is open.** An optional device notification (at most once
  a day, outside quiet hours) can only appear while Steady is open in a browser tab. Nothing
  is sent when the app is closed, because there is no background delivery.
- **Export.** Download a .ics file for Google Calendar, Apple Calendar or Outlook.
  - You choose the date range and whether to include completed events and alarms.
  - Amounts are left out unless you include them.
  - Event ids stay the same between exports, so a new export updates events instead of
    adding them twice.
  - Connected calendars are planned for later behind a `CalendarProvider` interface
    (`finance/calendarSync.ts`). Steady connects to nothing outside the device today.
- **Calm by design.** The layout is predictable, every icon has text with it, and colour only
  repeats what the words already say. Sections fold away. Focus mode shows one thing at a
  time, with "not now" to move on. Preferences are saved.
- **Dates done carefully.** Month-end days fall on the last day of shorter months, leap years
  are handled, and all dates are local calendar days, so daylight-saving changes do not move
  events.
- **Code.**
  - `finance/calendar.ts`: event generation, filters, the agenda and focus.
  - `calendarForecast.ts`: the cash-flow projection.
  - `calendarPayday.ts`: the payday breakdown.
  - `calendarRoutines.ts`: routine schedules.
  - `calendarReminders.ts`: reminders.
  - `calendarPriorities.ts`: Dashboard items and notifications.
  - `calendarActions.ts`: changes, each with undo.
  - `calendarSync.ts` and `lib/ics.ts`: export.
  - `pages/calendar/`: the page.

## Savings, planned expenses and goals (Phase 9)

- **Goals of every kind.** Emergency fund, vacation, vehicle maintenance, education, home
  purchase, medical, holiday, gifts, annual bills, retirement, large purchases and custom.
  Each has a name, target, amount saved, starting balance, target date, priority, the
  savings account it lives in, a plan (amount and how often, or per paycheck from a chosen
  income), a colour and icon, notes and a status (active, paused, reached; archived goals
  keep their history and can be restored from the goals table).
- **Figures that update themselves.** Remaining, percent complete, what is needed per month
  and per paycheck to reach the date, an estimated finish date (from the plan, or recent
  contributions when there is no plan), the average contribution, totals added and taken
  out, and whether it is on pace for its date. Every figure can be hidden in settings.
- **Planned expenses (sinking funds).** Enter the cost and the date; Steady works out what to
  set aside from each paycheck before then. When the expense is paid, "Expense was paid"
  records what was spent (it still counts as progress) and, for a yearly expense, starts the
  next round with a new date and cost while keeping earlier rounds in the history.
- **Emergency fund.** A fixed target, or 1, 3, 6 or any number of months of essential costs.
  Essential costs come from the bills, required debt payments and essential categories you
  choose (discretionary spending is left out unless you select it), and the fund shows how
  many months it covers.
- **Adding and taking out.** Regular, extra, automatic transfer, bonus and challenge
  contributions; withdrawals, spending on the goal's purpose, and moves between goals. Each
  entry says how the money moved: **already in the account** (an allocation; nothing moves
  and nothing is counted twice), **I moved it** (a transfer is added to your accounts), or
  **it is in my accounts** (link an existing entry). Duplicates are caught before saving, and
  any entry can be reversed. Steady never moves real money.
- **Real money behind goals.** Several goals can share one account. Goals divide what the
  account holds; they are never added to net worth or available cash a second time. When
  goals add up to more than an account holds, it is flagged on the Savings page, the
  Dashboard and the account's details.
- **Priorities and rules.** Reorder goals, then choose whether savings from each paycheck go
  to one goal at a time (in your order) or to several at once. Rules (a percentage or a
  fixed amount from each paycheck, or from one income) feed the Paycheck Planner's
  suggestions. Setting money aside there records an allocation; nothing is transferred.
- **Savings challenges.** 100 envelopes ($2 to $200, $10,100 in all), 50 envelopes, 52 weeks,
  monthly, no-spend days, round-ups and custom, each with its own number of steps, starting
  amount, increase and frequency. In the envelope grid, **selecting an envelope only
  highlights it**: you then record the amount for a goal, or mark it done without recording
  money. Progress is saved; challenges can be paused, resumed and undone a step at a time.
- **What if?** Change the contribution, how often, the starting amount, the target and date,
  add one-time money and breaks from saving. Clearly labelled; nothing is saved or changed.
- **Seeing progress.** Progress bars, a 12-month growth chart (with a table), a contribution
  calendar, milestones (25%, 50%, 75%, reached, and your own amounts), and optional short
  notes when one is reached. Money spent on what a goal was for is not treated as a loss.
- **Calm by design.** One layout for every goal; collapsible groups (safety net, planned
  expenses, bigger plans, trips and gifts); simple forms where a name and a target are
  enough; focus mode that shows one goal; optional reminders (planned expenses coming up,
  a quiet monthly plan after the 20th, the check-in, or one summary line).
- **Monthly check-in.** Five steps, one at a time: review balances, confirm paycheck
  contributions, review upcoming planned expenses, check progress, adjust plans. Stop any
  time; your place is saved for the month, and starting over keeps all history.
- **Everywhere else.** The Dashboard shows goals in your order (or only the focus goal), the
  calendar shows planned expenses, target dates and estimated finish dates (labelled), Reports
  add a savings card (saved, added and taken out over three months, by goal, and months of
  emergency cover), account details list the goals in that account and what is not given to
  a goal, and the Paycheck Planner uses the rules and the one-goal-at-a-time setting.
- **Data.** Schema version 9 adds goal milestones, savings challenges, challenge entries and
  savings rules; goals gain a status, a plan, a starting balance, a colour and icon, the
  planned-expense and emergency-fund settings and the history of earlier rounds; entries gain
  a kind, the change to the goal, how the money moved and links to challenges and paychecks.
  The upgrade keeps every goal and contribution.

## Debt management and repayment planner (Phase 8)

- **Every kind of debt.** Credit cards, lines of credit, personal, car and student loans,
  mortgages, Affirm, Afterpay, Klarna and other payment plans, medical debt, and custom debts.
  The form shows only the fields that apply to the type: a credit limit for cards, a term and
  principal for loans, the merchant for a payment plan, a promotional rate where one can exist.
  Each debt can have a lender, starting and current balance, rate, minimum and planned payment,
  due date, start date, autopay (a note only), the paycheck that covers it, the account
  payments come from, the date the balance was last checked, notes and a status (active,
  paused, paid off, closed).
- **One balance, never two.** A card or loan that is also an account in Steady takes its
  balance from that account's ledger. Recording a payment to it is a **transfer** from the
  paying account (never spending); a charge, fee, interest or refund becomes one entry on
  the card. A debt that is not an account keeps its own balance. A payment can **link** a
  bank entry that is already in your accounts instead of adding a second one (an imported
  "card payment" expense becomes the transfer it really was). A bill marked as the same
  payment as a debt lowers the debt once.
- **Entries and history.** Minimum, extra, principal-only and interest payments, fees,
  interest charged, new charges, refunds and balance adjustments. A part payment counts
  toward the due date until it is fully paid. When you do not know the principal and interest
  split, leave it: the payment is "not split yet" until you split it from your statement.
  Reversing an entry removes the transaction it created (or unlinks one it only linked) and
  keeps the reversed entry visible in the history. **Check statement** saves any difference as
  an adjustment and marks earlier entries as checked. Rate changes and balances are kept as
  history.
- **Overview.** Owed now and at the start, repaid, interest paid, required this month and
  extra in your plan, overall and per-debt progress, an estimated debt-free date, cards and
  credit lines kept apart from loans and payment plans, and **available credit shown apart
  from cash**. Focus mode shows only the one debt extra money goes to first.
- **Repayment plan.** Smallest balance first, highest rate first, your own order, minimums
  only, or by a target date (the extra needed each month is worked out). Every debt always
  gets its required payment first; only extra money (plus payments freed up when a debt is
  paid off) follows the order. Methods are compared side by side (debt-free date, time,
  interest, monthly amount) without changing anything; you choose one to follow.
- **What if?** Clearly labelled hypothetical and never applied: change the extra amount, how
  often you pay (monthly, every two weeks, weekly), the method and order, rates, a target
  date, and add one-time money (bonus, tax refund, military retention bonus, other) to a
  chosen debt or wherever the method puts it. What-ifs can be saved and reopened.
- **Buy now, pay later.** Each purchase with its amount, plan interest, installment schedule,
  payments left, next due date, what is still owed and the last payment date. Installments
  appear in the calendar, on the Dashboard and in the paycheck planner, each counted once.
- **Credit used.** Per card and combined, from revolving balances and limits (a card tracked as
  both an account and a debt counts once), with monthly history. Information only: Steady
  does not predict credit scores or promise changes to them.
- **Milestones.** First $500 and $1,000 repaid, 25%, 50% and 75% paid off, each debt paid
  off and debt-free, plus your own. They are measured on what you have repaid and kept once
  reached, even if new debt is added. A short note when one is reached is optional.
- **Monthly check-in.** Six steps, one at a time: review balances, confirm required payments,
  check last month's payments, extra money this month, put the extra to work, and the updated
  estimate. Your place is saved for the month.
- **Reminders and calendar.** Payment reminders (how many days before, overdue always shown,
  autopay only checked if overdue, or one summary line), promotional rates ending, and the
  monthly check-in, all optional. The calendar also shows promotional rate endings, last
  installments and estimated payoff dates (labelled as estimates). Steady never makes a payment.
- **Estimates are labelled.** Projections use monthly interest (balance × rate ÷ 12), a
  promotional rate until it ends, today's minimum payments, installment schedules, and the
  monthly average of extra paid every two weeks or weekly, with no new charges. These
  assumptions are listed next to every projection.
- **Everywhere else.** Reports add a debt summary (owed, repaid and interest and fees in the
  last three months, by kind, and the debt-free estimate). A card's account details show the
  debt it is tracked as. The paycheck planner's set-aside amounts appear on each debt. The
  check-in mentions your emergency fund when you have one.
- **Data.** Schema version 8 adds rate history, installments, balance history, repayment
  plans, saved what-ifs and milestones; debt entries gain a kind, the change to the balance,
  the principal, interest and fee parts, and whether they were checked. The upgrade keeps
  every debt and payment and records how each earlier payment changed the balance.

## Paycheck Planner and zero-based budgeting (Phase 7)

- **Expected is not received.** Income sources can be a regular job, military pay, a bonus,
  additional work, a household contribution, a reimbursement or anything else. They can be
  paid weekly, every two weeks, twice a month, monthly or on a custom schedule, or have
  **no fixed schedule** (irregular income: you add each payment you expect). A paycheck
  counts as received only when its income entry exists in the ledger. That entry is created
  once when you confirm it arrived, or linked if you already logged it, so it is never
  counted twice. Until then its plan is a **plan**: it is never counted as money you have,
  in safe-to-spend, the forecast or anywhere else.
- **Paycheck records** (`paychecks`) keep the income source, expected and actual date and
  amount, the account it went to, notes, the routine's progress, and its status: upcoming,
  received, partly assigned, fully assigned or reconciled. Scheduled paydays are worked out
  from the income's schedule and only stored once you plan, note or receive them.
- **An allocation is a reservation, not a transaction** (`paycheckAllocations`). Approving a
  plan never moves money between accounts and never creates an entry. Allocations for bills,
  subscriptions and debt payments carry the due date they are for (`dueKey`), so the payment
  you record uses them up: the money is never counted as both set aside and spent. Savings
  allocations are used up when you choose “I moved it”, which records the goal contribution
  once. Allocations on paychecks that have not arrived stay **planned**; they become
  **set aside** when the paycheck arrives.
- **The suggestion engine** (`finance/allocations.ts`) covers, in this order: bills due
  before the next payday (in full), bills split across paychecks (a bill's “Set aside from
  2 paychecks” makes the last two paydays before its due date share it), required debt
  payments, essential envelopes, savings goals (the monthly amount shared by the paydays left
  in the month, which frees money on a third paycheck), then the rest in **your priority
  order** (Planner settings). Bills, debts and essentials are never quietly cut: if a
  paycheck cannot cover them, the full amounts are shown with a **shortfall**. Every line
  can be unticked or changed before anything is saved.
- **Split bills** shows each bill, subscription and debt payment due soon with its total,
  paid, set aside, planned and still needed amounts, the deadline and the paychecks covering
  it. Splits can be equal, by percent, a fixed amount per paycheck, or custom amounts.
- **Zero-based view.** Each paycheck shows every dollar by group (bills, debt, essentials,
  savings and goals, spending money, extra debt repayment, buffer, other), and what is left
  to assign or how much is over. Future pay and credit availability are never treated as
  cash you have.
- **Envelopes** (`envelopes`, `allocationAdjustments`) are labels on money you already have.
  Each shows its target (per paycheck, per month or a total), what it was given, spending in
  its categories, money moved, what is left, its account and progress. Moving money between
  envelopes is kept as history and can never take more than is in one. Envelopes create no
  account balances and no transactions.
- **Payday routine**: eight steps (confirm it arrived, look at what is due, bills, debt
  payments, everyday essentials, savings, spending money and extras, review and finish),
  one step at a time or all in a list. Its place is saved on the paycheck, so you can stop
  and come back.
- **Forecast** for the next paycheck, 30 or 90 days, or until a date you choose. It starts
  from today's **actual** balances in everyday accounts, and every later figure is labelled
  **projected**. It shows paydays, what is due, the projected balance after each item, the
  lowest point, any shortfall and money already set aside. Card charges are left out
  (the card payment is what leaves your account).
- **What if?** Try lower or higher pay, a bonus, unexpected expenses, an extra debt payment,
  more savings or a changed bill. You see the next paycheck's plan and the next 90 days side
  by side with how things are now. It works on an in-memory copy, so nothing is saved.
- **Templates** (`allocationTemplates`) have lines that are filled in order: a fixed amount,
  a percent of the paycheck, “what is needed” (follows what is due and your budgets, so a
  template keeps working when bills or pay change) or “whatever is left”. You can save any
  planned paycheck as a template. Bills that are due but not in a template are pointed out.
- **Everywhere else**: an opt-in dashboard note when a paycheck has arrived and still has
  money without a job, or the day before payday; expected and received paydays on the
  calendar; “Income: expected and received” and “Where received pay went” in Reports; how much
  of an account's balance is set aside, in its details; and “Set aside from pay” on Debt and
  Savings. Safe-to-spend holds back set-aside money, including envelope balances, once.
- **Data**: schema version 7 adds the five tables. The upgrade keeps every income source and
  turns earlier paycheck plans into paychecks with allocations. Nothing financial is
  hard-coded: the suggested envelopes have no targets, and sample data only comes from demo mode.

## Spending and category budgets (Phase 6)

- **One shared ledger.** Spending is read from the same transactions as Accounts, Bills,
  Subscriptions, Debt, Savings, the Dashboard and Reports (`finance/spending.ts`,
  `spendingRows`). Only purchases and refunds count as spending. Card repayments, transfers
  between accounts, savings contributions and income never do. A debt payment counts only
  its interest part (entered on the payment); the principal lowers what you owe. Payments
  already linked to a bill or subscription are counted once, and are labelled as such in insights.
- **Transactions** have a merchant or name, amount, date, account, category and subcategory,
  type, pending or cleared, essential or discretionary, planned or unplanned, tags, notes,
  receipts (images or PDFs up to 2 MB, stored on this device) and an optional link to a bill,
  subscription or debt. You can add, edit, split across categories (the parts must add up;
  balances do not change), copy to today, record a refund (it goes back to the original
  category and account and can never be more than the purchase) and delete. Entries that
  belong to a bill payment, debt payment, savings contribution or balance check cannot be
  deleted here. Their own page reverses them. Every change can be undone.
- **Quick entry** needs only amount, merchant, account and category. The date is today and the
  account is your preferred one (Spending settings). Past merchants are suggested as you
  type. A category is suggested from your rules or your history, and recently used
  categories are one tap away. "Not sure yet" sends the entry to the review inbox. A
  possible duplicate is shown before saving, with "Add anyway". There is also **bulk entry**
  (several rows at once) and **CSV import** with a preview, duplicate detection and a backup
  first. Imported entries wait in review.
- **Categories** start empty. One button adds the editable suggested list (Groceries, Dining
  out, Personal spending, Household supplies, Transportation, Pet care, Entertainment,
  Clothing, Health and wellness, Education, Gifts, Travel, Miscellaneous), with no budgets.
  Create, rename, reorder, colour, nest one level of subcategories, archive and restore.
  Archived categories keep their past entries.
- **Budgets** are optional per category, for a week, each paycheck (following an income
  source's pay dates), a month or a custom number of days. Each shows budgeted, spent,
  pending, left, % used and a projection marked as an estimate. Warning levels can be set
  overall or per category, and wording stays neutral ("More than planned"). Rollover is
  optional and carries only unused money forward, never overspending. **Move budget**
  shifts money between categories for one period, up to what is left, and every move is
  kept in a history.
- **Review inbox**: imported, uncategorised or incomplete entries. Review one at a time
  (with a suggestion and a "Mark as transfer" option for card payments and transfers) or
  several at once. The weekly checklist resets each week. **Rule suggestions** come from
  entries you have already reviewed, and a rule is created only when you approve it. Rules
  only fill in a category when none was chosen.
- **Insights**: totals by day, week or month, category, merchant, essential vs
  discretionary, planned vs unplanned, and everyday vs bills vs subscriptions vs debt
  interest. Also the daily average, largest categories, budget vs actual, the last six
  months, and a comparison with the previous period. Pending amounts are always shown
  apart from cleared ones, and projections are labelled as estimates.
- **Optional tools** (each can be hidden in Spending settings):
  - *Thinking about*: a pause before buying, with an item, price, reason, priority, waiting
    period (24h, 48h, 7 or 30 days, or custom), intended date, link, related savings goal
    and optional reflection questions. It never blocks recording a purchase. "I bought it"
    works at any time.
  - *No-spend challenges*: choose which categories count and which essentials are allowed.
    There is a calendar, a streak and completed days. A missed day never resets past progress.
- **Accessibility**: focus mode (quick entry plus budgets needing a look), collapsible groups,
  recent categories, search and filters, consistent forms, and badges with words and icons.
- **Reminders are off by default.** You can turn on a note to log spending after 3 quiet days,
  a weekly review note late in the week, or budget notes. At most one spending note appears
  among the Dashboard priorities each day.
- **Elsewhere**: safe-to-spend reserves what is left of essential budgets in their own
  periods; the Dashboard budget chart rolls subcategories up; dashboard quick actions start
  with your preferred account; a debt payment can record its interest part.
- **Data**: schema version 6 adds `budgetAdjustments`, `purchaseIdeas`, `spendingChallenges`
  and `categoryRules`, plus category periods, colours, order and parents. The upgrade turns
  each existing monthly budget into a monthly budget period and keeps every transaction.
  Nothing is hardcoded: all amounts and limits come from your records and settings.

## Subscriptions (Phase 5)

- **Each subscription** has a name, price, taxes and fees, how often it renews (weekly,
  every 2 weeks, monthly, every 3 months, yearly, or every N days/weeks/months), the next
  renewal, a status, and optional details: plan, start date, renews by itself, free-trial
  end, last day to cancel, cancellation fee, account page, how much it is used, payment
  account, category, icon, reminder days and notes. Only the name, price, schedule, next
  renewal and status are required.
- **Statuses**: Active, Free trial, Paused, Thinking about canceling, Cancellation scheduled,
  Canceled, Ended. Canceled and ended subscriptions keep their charges, prices and reviews,
  and can be started again.
- **Costs** (`finance/subscriptions.ts`, pure functions): each charge is price plus taxes and
  fees; monthly and yearly equivalents; totals for subscriptions that still charge; the next
  30 days; what was paid (from recorded charges) overall and by month; cost by category.
- **Savings are shown two ways and never mixed**: *saved so far* counts charges that did not
  happen after a confirmed cancellation, less any fee; *could save* is an estimate for the
  next 12 months for ones you are thinking about canceling or have planned to cancel.
- **Price history** (`subscriptionPrices`): every price with the date it started and the
  percentage change. A changed price from any form is added automatically. When a charge
  or a spending entry is higher than expected, Steady says so and offers to save the new
  price; nothing changes unless you choose it.
- **Cancellation** (`finance/subscriptionActions.ts`): mark it as "thinking about
  canceling", plan the cancellation (last day to cancel, fee, last expected charge,
  confirmation number, a follow-up reminder), and compare the fee with the charges it
  avoids. It is marked canceled **only when you confirm** you canceled it with the service.
  Steady never contacts a service, cancels anything or makes a payment.
- **Monthly review**, one subscription at a time: used recently? still valuable? does
  another do the same? would a cheaper plan do? keep, cheaper plan, pause or cancel? Every
  question can be skipped. Steady never suggests canceling based on use; choosing "Cancel"
  only marks it as "thinking about canceling".
- **Views**: list (grouped by category, status or use, with collapsible groups), cards and a
  calendar of renewals, yearly payments, free-trial ends, last days to cancel and end dates.
  Filters: category, status, price range, renewal window, account and use. Quick edit for
  price, renewal, use and account; an optional guided setup; the full form.
- **"What if…" simulator**: stop or switch plans for any set of subscriptions and see the
  monthly, yearly and first-year (after fees) difference. It keeps everything in memory and
  never saves.
- **Reminders**: renewals, free trials ending and last days to cancel, each with its own days
  ahead. Shown as one summary, or as one device notification per subscription if preferred
  (Settings → Reminders).
- **Connected everywhere through the shared recurring list**: the dashboard (coming up,
  priorities for trials and cancellation deadlines, an optional Subscriptions section),
  safe-to-spend, the Financial Calendar, the paycheck plan (renewals before the next
  payday), account details (subscriptions charged there), bill reports (yearly costs) and
  quick actions. A bill marked as the same payment means it is counted once.

## Bills (Phase 4)

- **A bill and its due dates are stored separately.** A bill is the definition (name,
  amount, schedule, account, autopay, paycheck, reminders, website, notes, attachments,
  active or paused). Each time it is due is a *bill occurrence* with its own status, amount
  and payments. Occurrences are created up to 62 days ahead by `ensureBillOccurrences`,
  which is safe to run any time: it runs when the app opens and whenever a bill changes,
  never creates the same date twice, and never changes a due date you acted on.
- **Schedules**: weekly, every 2 weeks, twice a month, every 4 weeks, monthly, every 3
  months, yearly, one time, or custom (every N days, weeks or months). An optional end
  date. A weekend rule can move a due date to the Friday before or the Monday after. A
  31st stays the last day of shorter months, and 29 February is handled. One due date can
  be moved, skipped or given its real amount without changing the schedule.
- **Statuses**: Upcoming, Due today, Overdue, Scheduled, Partly paid, Paid, Skipped.
  Autopay is shown as Scheduled, never as Paid, until you record the payment.
- **Recording a payment** creates one transaction (which updates the account balance), or
  links an entry you already added (matching amounts within a few days are suggested), so
  the same money is never counted twice. Several part payments can go towards one due
  date. A payment can be reversed: an entry it created is removed, one it linked is kept.
  **Steady never sends or schedules real payments**; it only notes what you paid.
- **Views**: list, cards, calendar and a monthly checklist. Filters (all, unpaid,
  upcoming, overdue, done) and grouping (due date, category, account, paycheck, status,
  autopay). The choices are remembered.
- **Monthly checklist**: each month gets its own list with a progress bar; earlier months
  are kept. Unpaid bills can be moved into the next month: the same record moves (nothing is
  copied), so it is never owed twice.
- **Paycheck set-aside**: a bill can be paid from a paycheck, or split evenly across the last
  2–4 paychecks before it is due (for example half the rent from each). Steady shows what is
  set aside now, what is still to set aside, and whether each bill is fully covered. Money
  set aside for later bills is taken out of safe-to-spend.
- **Reminders**: one summary of what is coming up (on the page, and at most one device
  notification a day) instead of one alert per bill. Each bill chooses how many days ahead,
  or turns reminders off; a reminder can be snoozed or dismissed.
- **Focus mode** shows only the next bill to pay. Statuses use calm colours with icons and
  words; overdue is a soft amber, not red. The guided setup asks one question at a time and
  only needs a name, amount and date.
- **One recurring list for the whole app** (`finance/recurring.ts`): bills, subscription
  renewals and debt payments together. A bill marked "same payment as" a subscription or
  debt replaces it, so the dashboard, calendar, reports, safe-to-spend and paycheck plan
  count it once.
- **Reports**: this month's committed, paid and remaining bills; averages and ranges for
  bills that change; changes over time; the yearly cost of everything that repeats; and the
  bill money each upcoming paycheck should set aside.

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
    migrations.ts       Data upgrades (v3: balances → transaction ledger; v4: bill occurrences; v5: subscription details and price history; v6: budget periods; v7: paychecks, allocations, envelopes and templates)
    activity.ts         Change history for accountability
  lib/                  Pure logic: money, dates, recurrence, calculations, query, agenda, crypto
  finance/              Dashboard logic: ledger, overview, safe-to-spend, obligations, charts,
                        priorities, routines, quick actions (one transaction each, with undo);
                        accountTypes, accounts (create/reconcile/archive/groups/snapshots),
                        accountView (sections, card summaries, running ledger), netWorth;
                        billSchedule (pure dates/status), bills (occurrences, payments,
                        reversals, checklist), recurring (shared obligations list),
                        billFunding (paycheck set-aside), billReminders, billReports, billView;
                        subscriptions (pure costs, savings, prices, events, simulator),
                        subscriptionActions (charges, prices, cancellation, reviews),
                        subscriptionReminders;
                        spending (pure budgets, periods, insights, review, rules),
                        spendingActions (entry, splits, refunds, import, budget moves);
                        income (schedules, paycheck views), allocations (reservations, suggestion
                        engine, splits, envelopes, templates, zero-based), forecast (projection and
                        what-if), paycheckActions, paycheckReports;
                        automation/ (definitions, engine with scheduling, retries and undo,
                        reminderPlan, priorityEngine, focus, reset, decisions, assistant,
                        consistency, supportActions)
  demo/                 Optional demo mode (self-contained; delete to remove entirely)
  state/                Settings (theme, text size…), toasts with Undo, app lock
  components/           Reusable UI: Button, Card, CollapsibleSection, Modal, ConfirmDialog,
                        fields (Text/Money/Date/Select/Toggle/Segmented), StatusBadge, Notice,
                        DataTable, RecordForm, RecordManager, Checklist, ProgressBar, StatCard…
  layout/               App shell (sidebar / mobile tab bar + menu), Quick add, demo banner
  pages/                Dashboard, module pages, Calendar, Reports, Settings, lock screen
  styles/               Design tokens (light/dark), base, layout, components, per-module styles,
                        and design.css (the planner look, loaded last)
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
  every 4 weeks, monthly (Jan 31 → Feb 28 → Mar 31), quarterly, yearly, one-time and custom
  intervals, plus weekend rules — used for due dates, paydays, monthly equivalents and the agenda.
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
  (never edit an earlier version; version 2 added debt payments and goal contributions; version 3 added account groups, reconciliations and balance snapshots, and moved balances to a ledger; version 4 added bill occurrences and monthly bill checklists; version 5 added subscription prices and reviews; version 6 added budget adjustments, purchase ideas, spending challenges and category rules; version 7 added paychecks, paycheck allocations, envelopes, allocation adjustments and allocation templates; version 8 added debt rate history, installments, balance history, repayment plans, saved what-ifs and milestones; version 9 added goal milestones, savings challenges, challenge entries and savings rules; version 10 added custom calendar events, calendar event states, financial routines and routine runs; version 11 added report tables; version 12 added automations, automation runs, notifications, scheduled reminders, routine templates, checklist logs, priority states and reset sessions), add the type to `RecordTables`, the table to `RECORD_TABLES`,
  and an entity definition.
- **New module:** add an entry to `MODULES` in `app/modules.tsx`, a page, and a route in `App.tsx`.
- **Module features:** some module pages still use the generic `RecordManager` plus a
  "Coming in the next phase" list. Specialised views (such as payoff plans)
  can be built on the same repository, the shared recurring list and the calculation
  libraries without changing the data layer.

### Removing demo mode

Demo records are tagged `isDemo = 1` and are removed with one switch in Settings or the banner.
To remove the feature from the code: delete `src/demo/`, `layout/DemoBanner.tsx`, and the
`DemoModeCard` in `pages/settings/DataSettings.tsx`.
