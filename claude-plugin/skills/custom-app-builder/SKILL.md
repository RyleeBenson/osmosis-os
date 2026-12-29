---
name: custom-app-builder
description: Check workspace schemas, build dashboards/calculators/pages/alerts directly at $0 OSMOSIS AI credits, or queue an approved full custom app or website build.
---

# Custom App Builder

1. Call `get_plugin_capabilities` and `get_workspace_schemas` first so you know exact field keys and whether the full build computer is available for this account.
2. Whenever the request fits a dashboard view, calculator, outside page draft, alert, or ad draft, author the spec directly and call `save_view_spec`, `save_calculator_spec`, `save_page_draft`, `prepare_alert`, or `save_ad_draft` ($0 OSMOSIS AI credits).
3. For a full custom app, website, or film, call `plan_custom_app` (or `change_custom_app` / `publish_custom_app`) so the owner sees the approval card and cost notice before the build computer starts.
4. Track active builds with `get_build_status` and remind the owner to check the app before publishing it to the team.
