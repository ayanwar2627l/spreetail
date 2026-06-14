# DECISIONS.md — Engineering & Product Decisions

## 1. Session-Based Auth (not JWT)

**Decision**: Use Express `express-session` with server-side session storage.

**Reason**: The app is a simple server-rendered SPA served from the same origin.
Sessions are simpler to implement, easier to invalidate (just destroy the session),
and don't have the JWT "can't invalidate" problem. JWTs would add complexity with
no benefit for this use case.

---

## 2. Fixed USD → INR Exchange Rate (83 INR/USD)

**Decision**: All USD amounts are converted at a fixed rate of 83 INR/USD.

**Reason**: Priya raised currency conversion as a concern. The alternatives were:
- Live API rate: Adds a network dependency and can change mid-import, making reports inconsistent.
- User-provided rate: Adds UI complexity.

A fixed rate is transparent, reproducible, and documented. Every USD conversion is
logged as a `USD_CONVERSION` anomaly so the converted value is always visible.
The rate can be updated in `server/routes/import.js` (constant `USD_TO_INR`).

---

## 3. Soft Deletes for Expenses

**Decision**: Expenses are never permanently deleted. The `is_deleted` flag is set to `true`.

**Reason**: Hard deletion destroys audit history and breaks balance recalculation for
historical periods. Soft deletes let us show correct history and explain discrepancies.

---

## 4. Sam's Exclusion Is Per-Expense, Not Per-Group

**Decision**: When Sam is excluded from a split (expense before join date), the other
members' shares are recalculated without him. Sam's membership record still exists.

**Reason**: Removing him from the group entirely would break future expenses. The
`joined_at` field in `group_members` is the single source of truth for eligibility.

---

## 5. Duplicate Detection: Content Hash, Not Row ID

**Decision**: Duplicates are detected by matching on `(description, amount_inr, date, payer)`.

**Reason**: The CSV has no unique row IDs. A content-based check catches re-uploaded
rows. Intra-file duplicates (same row twice in one CSV) are also caught using a
`seenInBatch` Set.

---

## 6. Meera's Approval: Flag, Don't Delete

**Decision**: Duplicate rows are NOT auto-deleted. They are flagged as `requires_approval = true`
and shown in the dashboard for Meera to approve or reject.

**Reason**: Auto-deleting duplicates could discard a legitimate expense that merely
looks the same. Meera retains control over every deletion decision.

---

## 7. No Frontend Framework

**Decision**: The dashboard uses vanilla HTML, CSS, and `fetch()` — no React/Vue/Svelte.

**Reason**: The assignment says keep it simple and easy to understand. A single
`app.js` file with explicit, readable function calls is easier to trace during the
live evaluation session. No build step needed.

---

## 8. Balance Computation in Memory (Not Pure SQL)

**Decision**: Balance calculation is done in Node.js, not a complex SQL aggregation.

**Reason**: The debt-simplification algorithm (greedy creditor/debtor matching for
"who pays whom") is clearest when written in plain JS. The dataset is small enough
that in-memory computation is instant.

---

## 9. `amount_inr` Column for All Expenses

**Decision**: Every expense stores both the original `amount + currency` and the
computed `amount_inr`.

**Reason**: We need the original value for display (Priya sees "USD 85") and the
INR value for balance calculation. Computing currency conversion on every balance
query would be fragile.
