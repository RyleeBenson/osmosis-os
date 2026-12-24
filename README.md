# OSMOSIS OS

**The business intelligence you build.** Open-source, self-hostable core workspace by Service Road — licensed under [GNU AGPLv3](LICENSE).

Run your business in one shared workspace with **zero AI**, **your own OpenAI or Anthropic API key**, or a **local model via Ollama** (Gemma 4 / Qwen 3.5). When you want managed hosting in Canada, frontier AI without managing keys, ephemeral cloud build sandboxes, hosted web search, or managed phone lines, see **OSMOSIS Cloud** at [serviceroad.ca](https://serviceroad.ca/).

> **Desktop companion:** The free Mac & Windows desktop shell is available separately at [RyleeBenson/serviceroad-desktop](https://github.com/RyleeBenson/serviceroad-desktop) and [serviceroad.ca/download](https://serviceroad.ca/download/). Point it at your self-hosted server with `--url https://your-host.example`.

## What's included in OSMOSIS OS vs. OSMOSIS Cloud

| Capability | OSMOSIS OS (this repo, AGPLv3) | OSMOSIS Cloud (Starter / Pro / Max) |
|---|---|---|
| Core workspace (Jobs, Board, Fleet, People, Customers, Sites, Quotes, Tickets, Invoices, Rentals, Purchasing, Parts, Timesheets, Safety, Reports, Calendar, Files, Team chat, Records, Portal) | Included (no seat or file cap on your server) | Included |
| Custom lists, calculators, dashboards & version history | Included | Included |
| Server-enforced RBAC & edit history | Included | Included |
| Remote API / MCP / OAuth connections & own-Claude MCP | Included (bring your own app creds) | Included |
| Desktop folder access & local stdio MCP import | Supported via `serviceroad-desktop --url` | Supported |
| Zero-AI mode | Included | N/A |
| BYO OpenAI / Anthropic API key (encrypted at rest) | Included (zero fallback) | Supported on free tier (3 staff, 1 GB) & optional |
| Local model adapter (`worker/src/model-adapter.ts` for Ollama) | Included translator | N/A |
| Hosted frontier AI (GPT-6 Luna / Sol / Astra + Claude backup) | Not included | Included |
| Cloud custom tool & film builder (ephemeral sandboxes) | Not included | Included (building credits = plan price) |
| Hosted web search & cloud page screenshots | Not included (BYO key only) | Included |
| Live interactive browser with take-over | Not included | Cloud (rolling out) |
| Managed audio/video transcription & Twilio phone/SMS/AI receptionist | Not included | Included on paid plans |
| Managed hosting, TLS, email delivery & 35-day geo backups | Self-managed | Included (Canada, Azure) |

## Cloud-only features & DIY alternatives

See **[CLOUD_FEATURES_AND_ALTERNATIVES.md](CLOUD_FEATURES_AND_ALTERNATIVES.md)** for the full list of all 13 features excluded from OSMOSIS OS (hosted frontier AI, cloud builder/films, hosted web search, cloud screenshots & live browser, transcription, Twilio phone/SMS/AI receptionist, ad studio, Stripe Connect, shared OAuth shortcuts, managed hosting/backups, and regional data modules) plus third-party / self-hosted alternatives you can use at your own risk.

## Local model caveats (measured on Azure A100 with Ollama, Dec 2026)

OSMOSIS OS ships `worker/src/model-adapter.ts` to translate requests and responses for local Ollama `/api/chat` (`gemma4:e4b`, `qwen3.5:9b`, `gemma4:12b`, `gemma4:26b`):

| Model | Target RAM | Compact Q&A | Notes |
|---|---|---|---|
| `gemma4:e4b` | 8 GB | 13 / 18 | Basic; math misses; prompt-only RBAC leaked restricted figures (server guards required) |
| `qwen3.5:9b` | 16 GB | 16 / 18 | Fastest (57.7 tok/s); missed 1 open-job count; prompt-only RBAC leaked restricted AR |
| `gemma4:12b` | 16 GB | 17 / 18 | Strong balance; 1 quote math miss |
| `gemma4:26b` | 32 GB | 18 / 18 | Most accurate on the compact suite |

- Local models only answer while the host computer stays awake and powered on.
- Raw PDF files are rejected by Ollama directly; extract text or render page images first.
- Never rely on a small model's prompt for permissions — OSMOSIS enforces all RBAC and calculations on the server.
- Consumer ChatGPT Plus / Claude Pro subscriptions **cannot** be used as BYO API keys (standard API keys only).

## Quick start (Node 22 + PostgreSQL 16)

1. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `APP_URL`, and a random 32-byte base64 `MAIL_TOKEN_KEY` (`openssl rand -base64 32`).
2. Start PostgreSQL (or run `docker compose up -d db`).
3. Install and build:
   ```bash
   npm ci
   npm run typecheck
   npm run build
   npm run build:server
   npm start
   ```
4. Open `http://localhost:8080`. Sign in, create your workspace, and optionally add an OpenAI or Anthropic API key under **Settings > Your AI key**.

## Contributing & Security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
- Please report security vulnerabilities privately via [SECURITY.md](SECURITY.md) — never open a public issue for a vulnerability.
- Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

Licensed under the [GNU Affero General Public License v3.0](LICENSE). If you modify OSMOSIS OS and offer it as a hosted service over a network, you must make your modified source code available under AGPLv3.
