# AI_USAGE.md — AI Tool Usage Report

## Tool Used

**Antigravity** (Google DeepMind AI coding assistant), accessed via the IDE plugin.

---

## Prompts & AI Contributions

| Area | What AI Generated | Corrections / Modifications Made |
|---|---|---|
| Database schema | Table definitions for all 7 tables | Added `amount_inr` column after deciding to store converted values; confirmed `joined_at`/`left_at` dates for Sam's use case |
| Migration file | Knex migration with all tables | Verified foreign key order (users → groups → group_members → expenses → splits) to avoid constraint errors |
| Auth routes | Register, login, logout, /me endpoints | Reviewed bcrypt salt rounds (10 — appropriate for this app size) |
| Groups routes | CRUD + membership with join/leave dates | Confirmed the `whereNull('left_at')` query correctly filters active members |
| Expenses routes | List, detail, create, delete, balance calc | Verified the debt-simplification algorithm (greedy two-pointer approach) produces correct "who pays whom" output |
| Settlements routes | Record and list payments | Straightforward; reviewed that settlement credits/debits are correctly applied in balance calc |
| Import route | CSV parser + 12 anomaly handlers | **Most review required**: verified Sam's join date comparison logic, confirmed duplicate detection uses `amount_inr` (not raw amount) to avoid USD/INR mismatch, verified Meera's approval workflow stores anomaly in DB before responding |
| Frontend HTML | Login + dashboard with 5 tabs and modals | Cleaned up button IDs to be descriptive (required for browser testing) |
| CSS | Clean auth + dashboard styles | Kept minimal per user requirement; removed glassmorphism effects user didn't want |
| app.js | All fetch calls, tab switching, report rendering | Added `esc()` XSS-prevention function (was missing from initial AI output) |
| Documentation | README, SCOPE, DECISIONS | All documentation was reviewed and supplemented with accurate rationale |

---

## Manual Code Written

- The `esc()` function in `app.js` (XSS prevention) was written manually after
  noticing AI-generated HTML injection was unsanitized.
- The balance computation's exact handling of payer_only split type (no splits
  inserted = payer owes nothing, nobody owes payer) was manually verified.
- Sam's exclusion condition was manually tested with edge cases (same day as
  join date = included; one day before = excluded).

---

## AI Limitations Encountered

1. Initial import route did not handle intra-file duplicates (same row twice in
   one CSV). Added `seenInBatch` Set to catch these.
2. Initial balance computation didn't account for settlements. Added settlement
   debit/credit logic manually after reviewing the code.
3. AI-generated CSS used `:has()` pseudo-class which has limited browser support.
   Replaced with a class-based approach for the anomaly table rows.
