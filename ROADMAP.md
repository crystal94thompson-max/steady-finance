# Roadmap: My Finance Planner (Steady)

Phases 3-14 are proposed, not fixed; adjust as needs change. Basic add/edit/archive for most record types already exists via the generic `RecordManager`; "planned" below means the specialised views.

| Phase | Focus | Status |
|---|---|---|
| 1 | Application foundation | done |
| 2 | Financial dashboard (safe-to-spend, spending breakdown, goals, quick actions) | done on branch `phase-2-dashboard`, pending merge |
| 3 | Accounts and database (balance history, reconcile, transfers) | planned |
| 4 | Bills and recurring payments (mark paid in one tap, payment history) | next |
| 5 | Subscription management (renewal reminders, "still useful?" review) | planned |
| 6 | Income and paycheck planning (allocation, payday checklist) | planned |
| 7 | Expense tracking (quick entry, bank CSV mapping) | planned |
| 8 | Budget management (category budgets) | planned |
| 9 | Debt repayment center (snowball vs avalanche, payoff dates) | planned |
| 10 | Savings and investment management | planned |
| 11 | Forecasting and analytics (cash flow, scenarios, purchase planner) | planned |
| 12 | Automation, reminders, executive-function support | planned |
| 13 | Integration, security, importing, testing | planned |
| 14 | Personalized financial setup | planned |

## Open decisions
- Apply the shared rose/mauve visual identity (see CLAUDE.md) to match the academic app.
- Stay local-first, or add optional Supabase sync later. Default: stay local-first.

## Future integration
Eventually both apps may connect to a shared command center (tuition budgeting, scholarship tracking, textbook expenses, clinical transportation costs, unified calendar). Keep JSON/CSV export clean so this stays possible.
