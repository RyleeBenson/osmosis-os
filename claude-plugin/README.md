# OSMOSIS Plugin for Claude

OSMOSIS is the only custom self-building workspace. It sets itself up from your website, files and computer, adapts to how your company works, and builds custom software: full apps, live dashboards, websites, calculators and alerts on your own records.

This plugin connects Claude to `https://app.serviceroad.ca/mcp` using OAuth. You sign in as yourself in OSMOSIS, Claude sees only what your role allows, and a person checks every change before the team gets it.

## What this plugin includes

- Full workspace reads, paged custom-list browsing (`query_company_list`), exact server-side math (`work_out`), and file reading (`read_files`).
- Single and batch changes (`prepare_addition`, `prepare_change`, `prepare_removal`, `prepare_batch`) with inline Approve cards inside Claude when supported, plus `/confirm` and `/confirm-batch` links as fallback.
- Opt-in auto-approve for low-risk reversible edits with automatic undo snapshots (`undo_batch`). Deletes, money papers, external publishing, and paid custom app builds always wait for Allow.
- File uploads and short-lived download links (`prepare_file_upload`, `upload_small_file`, `finalize_file_upload`, `get_file_download_link`).
- Connected outside tools proxy (`list_connected_tools`, `describe_connected_tool_parts`, `read_connected_tool`, `run_connected_tool_action`) for linked non-Google services such as Cloudflare, GitHub, Linear, and Notion. Google Drive, Sheets, Calendar, and YouTube remain paused on `/mcp` until Google review finishes.
- Direct $0 spec creation for dashboards (`save_view_spec`), calculators (`save_calculator_spec`), outside page drafts (`save_page_draft`), alerts (`prepare_alert`), and ad drafts (`save_ad_draft`).
- Owner-approved custom app, website, and film builds (`plan_custom_app`, `change_custom_app`, `publish_custom_app`). The AI model works with any OpenAI or Anthropic API key, and builds run inside either a self-hosted local Docker container (`BUILDER_DOCKER_IMAGE`, `--network=none`) or Service Road's managed cloud sandbox on hosted plans. Direct dashboards, calculators, page drafts, alerts, and ad drafts need no build container at all.

## Included workflow skills

- `weekly-ops-review`: Board, overdue invoices, unbilled work, and expiring documents summary.
- `project-hub-audit`: Paged audit and exact totals across large custom lists such as Project Hub.
- `marketing-batch`: Read marketing lists and connected non-Google analytics, then draft posts or ads in one batch.
- `quote-builder`: Look up customer history and price book rates, then prepare a draft quote.
- `custom-app-builder`: Inspect schemas, save $0 direct dashboards/calculators/pages, or queue an approved full custom app build.

## Directory note

The live Claude Directory listing remains on `https://app.serviceroad.ca/mcp/v1` (24 focused tools). This plugin targets the full `/mcp` endpoint.
