# SCOPE.md — Anomaly Log & Database Schema

## Anomaly Handling Policy

The CSV importer detects and logs 12 categories of data problems.
Each anomaly is stored in the `import_anomalies` table with the action taken.
No anomaly causes a silent failure — all are surfaced in the import report.

---

## Anomaly Log (12 Types)

| # | Anomaly Type | Example | Policy / Action Taken |
|---|---|---|---|
| 1 | `MISSING_DESCRIPTION` | Description column blank | Replace with "Unknown expense", import row, log warning |
| 2 | `MISSING_PAYER` | Paid_by column blank | Skip row entirely, log error |
| 3 | `INVALID_AMOUNT` | Amount is "abc" or 0 | Skip row entirely, log error |
| 4 | `NEGATIVE_AMOUNT` | Amount is -600 | Convert to absolute value (600), import, log warning |
| 5 | `INVALID_DATE` | Date is "32-13-2024" or blank | Skip row entirely, log error |
| 6 | `FUTURE_DATE` | Date is 2025-12-31 | Import with warning flag, log warning |
| 7 | `UNKNOWN_CURRENCY` | Currency is "EURO" | Treat as INR (1:1), import, log warning |
| 8 | `USD_CONVERSION` | Currency is "USD" | Convert at fixed rate 83 INR/USD (Priya's concern), log |
| 9 | `SAM_BEFORE_JOINING` | Expense dated before Sam's join date | Exclude Sam from splits for that expense only, import, log |
| 10 | `DUPLICATE` | Same description+amount+date+payer already exists | Flag for Meera's approval, do NOT import until approved |
| 11 | `UNKNOWN_MEMBER` | Payer name not found in users table | Skip row, log error |
| 12 | `PERCENT_SUM_WRONG` | Percentages total 95% | Normalize to 100%, import, log warning |

---

## How Flatmate Concerns Are Addressed

| Flatmate | Concern | Implementation |
|---|---|---|
| **Aisha** | Simple "who pays whom" summary | `GET /api/expenses/groups/:id/balances` returns a `transactions` array with simplified debt settlement |
| **Rohan** | See specific expenses that make up his total | `GET /api/expenses/:id` returns splits per member; dashboard shows per-expense drill-down |
| **Priya** | Correct USD → INR conversion | All USD amounts are converted at 83 INR/USD and stored as `amount_inr`; logged as `USD_CONVERSION` anomaly |
| **Sam** | Not charged before he moved in | Importer checks Sam's `joined_at` date; expense predating it excludes Sam from splits (anomaly `SAM_BEFORE_JOINING`) |
| **Meera** | Approve duplicate cleanup | Duplicates are flagged with `requires_approval = true`; dashboard shows approve/reject UI per flagged row |

---

## Database Schema

```
users
├── id (PK)
├── name
├── email (unique)
├── password_hash
└── created_at

groups
├── id (PK)
├── name
├── created_by → users.id
└── created_at

group_members
├── id (PK)
├── group_id → groups.id
├── user_id  → users.id
├── joined_at (date)      ← key for Sam's exclusion logic
└── left_at   (date, null = still active)

expenses
├── id (PK)
├── group_id   → groups.id
├── paid_by    → users.id
├── description
├── amount     (original amount)
├── currency   (INR / USD)
├── amount_inr (always in INR, after conversion)
├── expense_date
├── split_type (equal / exact / percentage / payer_only)
├── is_deleted (soft delete)
└── created_at

expense_splits
├── id (PK)
├── expense_id → expenses.id
├── user_id    → users.id
└── share_amount

settlements
├── id (PK)
├── group_id  → groups.id
├── paid_by   → users.id
├── paid_to   → users.id
├── amount
├── settlement_date
└── created_at

import_anomalies
├── id (PK)
├── import_id      (UUID per batch)
├── row_number     (1-indexed, row 1 = header)
├── anomaly_type   (one of 12 types above)
├── raw_value      (the offending value from the CSV)
├── action_taken   (human-readable policy applied)
├── requires_approval (boolean — true for duplicates)
├── approval_status   ('n/a' | 'pending' | 'approved' | 'rejected')
├── approved_by    → users.id (null until reviewed)
└── created_at
```
