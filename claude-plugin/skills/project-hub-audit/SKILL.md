---
name: project-hub-audit
description: Audit large custom lists (such as Project Hub) accurately with exact server-side totals, paging, and cross-list mismatch checks.
---

# Project Hub Audit

1. Call `get_workspace_schemas` to get exact list names, slugs, and field keys.
2. Never count rows from a truncated preview. Use `work_out` for exact totals, counts, averages, and group-by tables across every row.
3. Use `query_company_list` with `offset` and `limit` (up to 200) to inspect matching rows page by page.
4. Call `look_over` to spot duplicates, missing details, or cross-list mismatches.
5. If updates are needed, bundle reversible edits in `prepare_batch` (noting whether auto-approve is on via `get_plugin_capabilities`). Keep removals or money papers separate so the user reviews each Allow card carefully.
