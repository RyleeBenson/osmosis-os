# OSMOSIS Cloud-Only Features & Self-Hosted Alternatives

This guide lists every feature that exists in **OSMOSIS Cloud** (managed plans on [serviceroad.ca](https://serviceroad.ca/)) but is **not included** in the open-source **OSMOSIS OS** repository, along with common third-party or self-hosted alternatives you can wire up yourself.

> **Disclaimer — use at your own risk:** Every alternative listed below is an independent third-party project, tool, or paid service. Service Road does **not** operate, audit, endorse, or support them. Check each project's license, security posture, data-residency terms, carrier/legal compliance, and pricing before connecting it to business data.

---

## Summary of What Is Excluded (and Why)

Commercial SaaS features requiring Service Road's cloud sandboxes, API billing, telephony carriers, or regional datasets are replaced by clean stubs during export (`oss-edition/stubs/`):

| # | Unavailable in OSMOSIS OS (Cloud Only) | Why It Is Excluded | Self-Hosted / DIY Alternatives *(use at your own risk)* |
|---|---|---|---|
| **1** | **Hosted frontier AI** (`GPT-6 Luna`, `GPT-6.2 Sol`, `GPT-6.3 Astra` + Claude backup, no key needed) | Billed per token on Service Road's cloud accounts and tied to paid seat tiers | Direct **OpenAI API** key, **Anthropic API** key, or an open model on your own computer through **Ollama** (`OLLAMA_MODEL`, questions only: [what it can and can't do](README.md#a-model-on-your-own-computer-ollama)). Not connected, so you would write it yourself: **Google Gemini API**, **OpenRouter**, **vLLM**, **llama.cpp**, **LM Studio**. *(Note: consumer ChatGPT Plus / Claude Pro plans cannot be used as API keys.)* |
| **2** | **Managed cloud build sandboxes & GPU film rendering** (`worker/src/ops/scenes/*`, `builder/scenes/*`) | Runs ephemeral managed cloud sandboxes and GPU render workers billed to Service Road | Self-hosted servers include the **local Docker custom tool builder runner** (`BUILDER_RUNNER=docker`, `BUILDER_DOCKER_IMAGE`, built from `builder/Dockerfile`, running with `--network=none`, `--cap-drop=ALL`, non-root uid 1001) plus **custom lists, calculators, dashboards & version history**. For separate internal apps: **Appsmith**, **Budibase**, **ToolJet**, **Directus**, or **NocoDB**. For programmatic video: **FFmpeg** scripts or **Remotion** *(check Remotion's commercial license above 3 employees)*. |
| **3** | **Hosted web search** (`web_lookup` / `web_prices` on Service Road's search meter) | Separate per-search carrier/provider fee billed per query + retrieved input tokens | Use your own **OpenAI** or **Anthropic API key** (bills search straight to your provider account), self-host **SearXNG**, or plug in **Brave Search API**, **Tavily**, **Exa**, or **Serper** via a custom API/MCP connector. Raw local Ollama skips hosted `web_search`. |
| **4** | **Cloud web page screenshots** (`worker/src/ops/looker.ts` — look-only ephemeral browser, 30-day storage) | Requires isolated ephemeral browser containers paid per second | Self-host **Playwright** or **Puppeteer** in a locked-down container, **Browserless**, **Crawlee**, or **Firecrawl**. Always isolate untrusted sites from internal networks/credentials, respect `robots.txt` and site terms, and treat page content as untrusted data (prompt injection risk). |
| **5** | **Live interactive browser with take-over** (`worker/src/ops/livebrowser.ts` — *internal/rolling out in Cloud*) | Requires ephemeral streaming browser sandboxes with strict session isolation | Self-host **noVNC + Chromium/Playwright** in Docker, **Steel Browser**, **Browser Use**, or **Browserbase**. Require human confirmation before typing secrets, submitting forms, or making purchases. |
| **6** | **Managed audio / video transcription** (`worker/src/ops/listen.ts`) | Uses paid cloud speech-to-text services billed per minute | Self-host **whisper.cpp** or **faster-whisper** (open-weight Whisper), or connect **OpenAI Audio/Whisper API**, **Deepgram**, or **AssemblyAI** with your own key. |
| **7** | **Managed phone line, SMS, voicemail & AI voice receptionist** (`twilio.ts`, `aircall.ts`, `phonelines.ts`, `callnotes.ts`, `sms.ts`, `mms.ts`, `voice/*`, `server/voice.ts`) | Requires carrier numbers, A2P/10DLC compliance, webhook secrets, and realtime voice billing | Bring your own **Twilio**, **Telnyx**, **Vonage**, or **Plivo** account; self-host VoIP/PBX (**Asterisk** / **FreePBX**); build voice agents with **LiveKit Agents** or **Pipecat**. You are responsible for SMS compliance (10DLC / opt-out handling), call-recording consent laws, and toll-fraud limits. |
| **8** | **Ad Studio & social publishing pipelines** (`ads.ts`, `adcheck.ts`, `posting.ts`) | Tied to Service Road's ad-compliance workflow and OAuth posting helpers | Self-host **Postiz** or **Mixpost**, or connect directly to **YouTube Data API**, **Meta Graph API**, and **TikTok Content Posting API** using your own approved developer apps. |
| **9** | **Managed Stripe Connect payments & subscription billing** (`billing.ts`, `payments.ts`) | Commercial SaaS seat billing, Connect application fees, and webhook secrets | Use your own **Stripe**, **Square**, or **PayPal** account directly, or self-host billing/invoicing with **Invoice Ninja** or **Lago**. You own PCI scope, taxes/GST, webhook verification, and disputes/refunds. |
| **10** | **Service Road shared OAuth app shortcuts** (`shared-apps.ts`) | Uses Service Road's private registered OAuth client IDs and secrets | Register your own OAuth apps in **Google Cloud Console**, **Microsoft Entra**, **Meta Developers**, or **TikTok for Developers**. *(Note: Google shows an unverified-app warning with a 100-user cap until verified, and requires MCP servers + an AI-marked OAuth client for Workspace APIs from **2027-02-01**.)* |
| **11** | **Managed hosting, TLS, email delivery, object storage, cron jobs & 35-day geo backups** | Paid cloud infrastructure operated by Service Road (Azure, Postgres, Blob, ACS) | Deploy on a VPS/PaaS (**Hetzner**, **DigitalOcean**, **Fly.io**, **Railway**, **Render**, **Coolify**, **Dokku**) with **PostgreSQL** (`pg_dump` / **pgBackRest** / **WAL-G**), **Caddy** / **Traefik** / **Cloudflare Tunnel** for TLS, **Resend** / **Postmark** / **Amazon SES** / **Mailgun** / SMTP for email, and **MinIO** / **Cloudflare R2** / **Backblaze B2** / **AWS S3** for file storage. |
| **12** | **Commercial seat tiers & hosted caps** (`seats.ts`, `free.ts`) | Hosted free-tier limits (3 staff, 1 GB) and paid Starter/Pro/Max tier gates | **No replacement needed** — OSMOSIS OS removes commercial seat and storage caps entirely. Limits are only your own server hardware and provider API quotas. |

---

## Included in OSMOSIS OS (No Workaround Needed)

Everything below already ships in this repository under **GNU AGPLv3**:
- Core workspace screens (Jobs, Board, Fleet, People, Customers, Sites, Quotes, Work orders, Invoices, Deposits, Rentals, Booking page, Purchasing, Parts, Timesheets, Safety checks and trips, Reports, Dashboards, Calendar, Files, Team chat, Records, Renewals, Customer Portal, Project Hub, Tax & currency settings, Saved prompts)
- **Local Docker custom tool builder runner** (`builder/Dockerfile`, `builder/jail.sh`, `builder/kit/`, `builder/starters/`, `worker/src/ops/builder/*` except billing `overage.ts`, and `web/src/pages/Builder.tsx`): build custom apps and websites locally inside an isolated Docker container (`--network=none`, `--cap-drop=ALL`, non-root uid 1001)
- **MCP v2 plugin & Claude connector** (`worker/src/mcp.ts`, `mcp-caps.ts`, `mcp-extra.ts`, `mcp-ui.ts`, `directory-tools.ts`, `web/src/pages/OwnAi.tsx`, and `claude-plugin/`): `/mcp` v2 + `/mcp/v1`, inline Approve cards, batch edits, upload/download tickets with CORS preflight, and configurable `OWN_AI_GOOGLE_TOOLS` gate
- Password authentication & leaked-password check (`worker/src/password.ts`, `password-rules.ts`, `leaked.ts`, `web/src/signinsteps.tsx`, `web/src/pages/Passwords.tsx`)
- Server-enforced RBAC & edit/version history
- Custom lists, calculators, dashboards & `.zip` workspace export
- Remote API / MCP / OAuth connections (with 29-day Google cleanup helpers `link-wipe.ts`, `social-keep.ts`, `mail-wipe.ts`)
- Desktop computer access backend (`computers.ts`, works with `serviceroad-desktop --url`)
- Encrypted BYO OpenAI / Anthropic API key support (`ai-key.ts`, AES-GCM via `MAIL_TOKEN_KEY`, zero fallback)
- Questions answered by a model on your own computer through **Ollama** (`OLLAMA_MODEL`)
- Zero-AI manual mode

*(Separate note on desktop installers: `serviceroad-desktop` v0.2.2 is open on GitHub as source + unsigned installers for Mac and Windows. You can build and code-sign your own binaries with Rust/Tauri 2 using your own Apple Developer / Windows signing certificates if needed.)*

---

## Important Security & Legal Reminders for Self-Hosters

1. **Permissions & math stay on the server:** Our Azure A100 Ollama benchmark showed 4B–9B models (`gemma4:e4b`, `qwen3.5:9b`) leaked restricted crew figures when relying on prompts alone. Never bypass OSMOSIS's server-side RBAC or calculation guards.
2. **Untrusted web pages & MCP tools:** Web pages, browser screenshots, and local stdio MCP servers can contain prompt injections or execute arbitrary OS commands under your user account. Only enable trusted tools and isolate browsers/sandboxes.
3. **Secrets & backups:** Generate a unique 32-byte base64 `MAIL_TOKEN_KEY`, run behind HTTPS, restrict PostgreSQL network exposure, and test restoring backups before putting real business records in production.
4. **Want it managed instead?** [OSMOSIS Cloud](https://serviceroad.ca/) offers a **free hosted tier** (up to 3 staff, 1 GB files, BYO API key, no card) and paid plans (**Starter CA$29 / Pro CA$129 / Max CA$399** per person a month, 3 days free) with frontier AI, cloud sandboxes, web search, transcription, and Canadian database hosting handled for you.
