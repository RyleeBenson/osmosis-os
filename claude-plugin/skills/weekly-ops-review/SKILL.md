---
name: weekly-ops-review
description: Run a concise weekly operations review covering open jobs, board schedule, overdue invoices, unbilled work orders, rentals due back, and upcoming expiries.
---

# Weekly Ops Review

1. Call `about_this_workspace` to confirm company name, role, and today's date.
2. Call in parallel: `board`, `receivables`, `unbilled`, `due_back`, `expiry_dates` (days: 60), and `open_jobs` (days: 7).
3. If the company tracks projects or custom hubs, call `get_workspace_schemas` and run `work_out` for exact counts rather than estimating.
4. Present a crisp executive summary grouped by: Needs action today, Money owed & unbilled, Fleet/rentals, Expiries in 60 days. Include direct links back into OSMOSIS.
5. Do not prepare changes until the user picks which follow-ups or reminders to create.
