---
name: marketing-batch
description: Pull Marketing Hub lists and live non-Google connected tool analytics (such as Cloudflare), then prepare post updates or $0 ad drafts in one batch.
---

# Marketing Batch

1. Call `get_plugin_capabilities` and `list_connected_tools` to see which connected tools are enabled (Google/YouTube stay off on `/mcp` while Google review finishes).
2. Read the Marketing Hub lists with `query_company_list` and exact counts with `work_out`.
3. Read live non-Google metrics using `read_connected_tool` (no Allow click required).
4. Draft ad copy directly with `save_ad_draft` ($0 OSMOSIS AI credits) instead of `draft_ad_with_osmo` unless the user explicitly asks OSMO to generate it.
5. Bundle new or updated list records with `prepare_batch` so the user gets one Approve card (or automatic save with undo snapshots when low-risk auto-approve is on).
