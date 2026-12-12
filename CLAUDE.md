# Steady ("My Finance Planner")

Part of a two-app personal system with `academic-command-center` (The Academic Edit). Read `ROADMAP.md` for phase status before starting work, and update it when a phase lands.

## Purpose
A private personal-finance app: budgeting, bills, debt payoff, savings. Calm, predictable, low cognitive load, and nonjudgmental about spending.

## Commands
- `npm run dev` / `npm run build` / `npm run typecheck`
- `npm test` (unit), `npm run build && npm run test:e2e` (browser + axe accessibility)
- Before pushing: typecheck, unit tests and e2e must pass.

## Rules for this repo
- **Local-first.** Data lives in IndexedDB (Dexie). No servers, analytics or external CDNs; the production CSP blocks outside connections. Do not add network calls without asking.
- **This repo is public.** Never commit real financial data, account numbers or personal details. Use clearly labelled sample data (demo mode) only. Never ask for account numbers in the app.
- Money is integer cents; percentages are basis points. Never use floats for money.
- Entity definitions in `src/db/entities.ts` drive forms, validation, lists and CSV. Add fields there, not in each form. Never edit Dexie `version(1)`; add a new version for schema changes.
- Pure logic goes in `src/lib` with unit tests. UI stays thin.
- **Design principles:** predictable layouts, progressive disclosure, required vs optional made explicit, status never by colour alone, nonjudgmental wording, privacy mode, subtle optional motion.
- **Visual identity (shared with the academic app, not yet applied here):** Warm Ivory #FAF6F0, Soft Blush #F2DCE3, Dusty Rose #C58D9D, Muted Mauve #9D7B91, Warm Taupe #B8A89B, Soft Sage #A7B5A0, Burgundy #75475B, Muted Gold #C4AA78. Headings Playfair Display or Cormorant Garamond, body Inter. Fonts must be bundled locally (for example via @fontsource), never loaded from a CDN. Keep WCAG 2.2 AA contrast.
- Work on a branch per phase (`phase-N-short-name`) and open a PR; do not push to `main` directly.
