<p align="center">
  <a href="https://serviceroad.ca/open-source/">
    <img src="docs/assets/osmosis-hero-banner.png" alt="OSMOSIS OS — The business intelligence you build." width="100%">
  </a>
</p>

<p align="center">
  <a href="https://github.com/RyleeBenson/osmosis-os/actions/workflows/ci.yml"><img src="https://github.com/RyleeBenson/osmosis-os/actions/workflows/ci.yml/badge.svg" alt="CI Status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GNU%20AGPLv3-1B2FC4.svg" alt="License: GNU AGPLv3"></a>
  <a href="https://serviceroad.ca/open-source/"><img src="https://img.shields.io/badge/web-serviceroad.ca%2Fopen--source-090B1A.svg" alt="Open Source & Free Tier"></a>
  <a href="https://github.com/RyleeBenson/serviceroad-desktop"><img src="https://img.shields.io/badge/desktop-Mac%20%26%20Windows-2E365C.svg" alt="Desktop Companion"></a>
</p>

<p align="center">
  <strong>One place to run a company:</strong> jobs, customers, quotes, invoices, a calendar, files and your own lists.<br>
  On your own server, with <strong>no AI</strong> or with <strong>your own OpenAI or Anthropic key</strong>.
</p>

```bash
git clone https://github.com/RyleeBenson/osmosis-os.git && cd osmosis-os && docker compose up
```

Open **http://localhost:8080**. It starts with a made-up company already filled in, so press **Look around the sample company first**. There is nothing to fill in or sign up for. You need [Docker](https://docs.docker.com/get-started/get-docker/).

<p align="center">
  <img src="docs/assets/shot-core-home.jpg" alt="The Home screen of a new self-hosted copy, showing the sample company Fairmeasure Instruments: what needs a decision today, rentals and money" width="100%">
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/shot-core-calendar.jpg" alt="Calendar with a month of jobs and invoices due" width="100%"><br><sub>Calendar: jobs, time off, expiry dates and invoices due</sub></td>
    <td width="50%"><img src="docs/assets/shot-core-customers.jpg" alt="Customers with open jobs and whether their revenue is up or down" width="100%"><br><sub>Customers: open jobs, and whose revenue is dropping</sub></td>
  </tr>
</table>

<sub>These three pictures are the open source copy, straight after the command above. The company is made up.</sub>

<p align="center">
  <a href="#install">Install</a> &nbsp;&middot;&nbsp;
  <a href="#three-ways-to-run-osmosis">What's open source and what isn't</a> &nbsp;&middot;&nbsp;
  <a href="CLOUD_FEATURES_AND_ALTERNATIVES.md">Cloud-only features &amp; DIY alternatives</a> &nbsp;&middot;&nbsp;
  <a href="https://app.serviceroad.ca/?plan=free">Free hosted account</a>
</p>

---

## Install

**With Docker.** Run the command above. The first start builds the app, which takes a few minutes; after that it opens in seconds.

1. Open http://localhost:8080 and look around, or type your email to sign in.
2. No email service is needed. The 6-digit sign-in code is printed by the server: `docker compose logs app`.
3. The first person to sign in owns the sample company, so you can change things in it. Everyone after that names a workspace of their own, or is added to yours under **Settings, Team**.
4. To switch the AI on, paste your own OpenAI or Anthropic API key under **Settings, Plan and workspace**.

| To | Do this |
|---|---|
| Stop it | `docker compose down` (your data stays) |
| Update it | `git pull && docker compose up -d --build` (new tables are added on start) |
| Use your own address | put `APP_URL=https://osmosis.example.com` in `.env`, with an https proxy such as Caddy in front |
| Start without the sample company | put `SAMPLE_COMPANY=off` in `.env` before the first start |
| Back it up | `docker compose exec db pg_dump -U osmosis osmosis > osmosis.sql`, and `docker compose cp app:/data/keys.json .` |
| Use another port | put `PORT=9000` in `.env` |

Anyone who can open the address can make a workspace and look around the sample company, so keep it on your own network or behind a sign-in proxy unless you want that. Every setting is in [.env.example](.env.example), and all of them are optional.

**Without Docker.** You need Node 22 and a PostgreSQL 16 database.

```bash
npm ci && npm run build && npm run build:server
DATABASE_URL=postgres://user:password@localhost:5432/osmosis npm start
```

The server makes its own tables on an empty database.

> **Desktop companion:** the free Mac &amp; Windows app lives at [RyleeBenson/serviceroad-desktop](https://github.com/RyleeBenson/serviceroad-desktop) ([serviceroad.ca/download](https://serviceroad.ca/download/)). Point it at your own server with `osmosis --url https://your-host.example`.

---

## Three ways to run OSMOSIS

| | Self-hosted Core (`osmosis-os`) | Free Cloud Tier | OSMOSIS Cloud (Paid) |
|---|---|---|---|
| **Price** | **$0** (GNU AGPLv3) | **$0 / mo** (no card, no end date) | **From $29 CAD / person / mo**<sup>1</sup> |
| **Hosting** | Your server (Node 22 + PostgreSQL 16) | Managed in Canada (Azure) | Managed in Canada (Azure, 35-day backups) |
| **Team size &amp; files** | Limited only by your hardware | Up to 3 people &middot; 1 GB files<sup>2</sup> | No team cap &middot; Any role on any tier |
| **Core workspace** | Included (20+ business modules) | Every ready-made screen | Every ready-made screen |
| **Custom lists, calculators &amp; dashboards** | Included | Included | Included |
| **Server-enforced RBAC &amp; version history** | Included | Included | Included |
| **Remote API / MCP / OAuth &amp; own-Claude MCP** | Included (bring your own app creds) | Included (bring your own app creds) | Included |
| **Zero-AI mode** | Included | Included | Optional |
| **BYO OpenAI / Anthropic API key** | Included (AES-GCM encrypted, zero fallback) | Included (zero markup, zero fallback) | Optional (kept when upgrading) |
| **Local models (Ollama)** | Not connected yet: the translator is written and tested (`worker/src/model-adapter.ts`), the setting isn't | Not live yet (testing) | Not included |
| **Frontier AI built in** | Not included | Not included | GPT-6 Luna / Sol / Astra + Claude backup |
| **Cloud custom tool &amp; film builder** | Not included | Not included | Included (monthly build credit = plan price) |
| **Hosted web search &amp; page screenshots** | Not included (BYO key only) | Not included | Included |
| **Transcription &amp; managed phone / SMS / AI line** | Not included | Not included | Included on Pro &amp; Max |

<sub><sup>1</sup> 3 days free, then first month half price through January 31, 2027. Starter $29, Pro $129, Max $399 CAD/person/mo; no company minimum. &nbsp;<sup>2</sup> Customer portal guests do not count toward the 3-person cap.</sub>

> **Cloud-only features &amp; DIY alternatives:** Only the core workspace is open source. See **[CLOUD_FEATURES_AND_ALTERNATIVES.md](CLOUD_FEATURES_AND_ALTERNATIVES.md)** for the exact list of all 13 features kept in OSMOSIS Cloud plus independent self-hosted alternatives you can wire up yourself.

---

## Made with OSMOSIS Cloud

Tools people described in a sentence and OSMOSIS Cloud built. The builder is part of the paid cloud, not of this repository.

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-key-cupboard.jpg" alt="Tern & Lane — Key cupboard and today's homes custom tool" width="100%">
      <br><sub><strong>Key cupboard &amp; repairs</strong> &mdash; <em>Tern &amp; Lane</em> (property rentals)</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-ask-osmo.jpg" alt="Ironbark Boxing — Ask OSMO checking records and verifying ties" width="100%">
      <br><sub><strong>Ask OSMO with source checks</strong> &mdash; <em>Ironbark Boxing</em> (verifying tied records)</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-fennel-close.jpg" alt="Fennel & Finch — Monthly close board" width="100%">
      <br><sub><strong>Monthly close board</strong> &mdash; <em>Fennel &amp; Finch</em> (bookkeeping)</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-ironbark-boxing.jpg" alt="Ironbark Boxing — Class and check-in board" width="100%">
      <br><sub><strong>Class &amp; walk-in board</strong> &mdash; <em>Ironbark Boxing</em> (gym operations)</sub>
    </td>
  </tr>
</table>

<sub><em>Made-up companies shown on OSMOSIS Cloud (OpenAI GPT-6.3 Astra, Claude backup). Open-source &amp; bring-your-own-key features vary.</em></sub>

---

## Local models (Ollama): not connected yet

[`worker/src/model-adapter.ts`](worker/src/model-adapter.ts) translates requests and answers for Ollama's `/api/chat`, and has tests, but no setting in the app uses it yet. What we measured with it on an Azure A100 (December 2026):

| Model | Target RAM | Compact Q&amp;A | Notes |
|---|---|---|---|
| `gemma4:e4b` | 8 GB | 13 / 18 | Basic; math misses; prompt-only RBAC leaked restricted figures (server guards required) |
| `qwen3.5:9b` | 16 GB | 16 / 18 | Fastest (57.7 tok/s); missed 1 open-job count; prompt-only RBAC leaked restricted AR |
| `gemma4:12b` | 16 GB | 17 / 18 | Strong balance; 1 quote math miss |
| `gemma4:26b` | 32 GB | 18 / 18 | Most accurate on the compact suite |

- Local models answer only while the host computer stays awake and powered on.
- Raw PDF files are rejected by Ollama directly; extract text or render page images first.
- Never rely on a small model's prompt for permissions — OSMOSIS enforces all RBAC and calculations on the server.
- Consumer **ChatGPT Plus / Claude Pro** subscriptions **cannot** be used as API keys (standard API keys only).

---

## Repository layout

```text
osmosis-os/
├── server/          # Node 22 HTTP server, env loader, cron jobs & DB migrations
├── worker/src/      # Core API, RBAC, Ask engine, MCP client/server, BYO keys & Ollama adapter
│   ├── ops/         # 20+ business modules (Jobs, Board, Fleet, People, Quotes, Invoices, Rentals...)
│   ├── connectors/  # Remote API, MCP & OAuth connectors
│   └── db/          # Database helpers
├── web/             # React + Vite frontend
├── migrations/      # PostgreSQL schema migrations
├── scripts/         # First-start check, smoke tests & database helpers
├── tests/           # Unit tests (including model-adapter.test.mjs)
├── Dockerfile       # Production container build
└── docker-compose.yml
```

## Security, Contributing &amp; License

- **Security:** Report vulnerabilities privately via [SECURITY.md](SECURITY.md) — never open a public issue for a vulnerability.
- **Contributing:** Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before opening a pull request.
- **Checks:** Run `npm run typecheck && npm run build && npm test`. `scripts/first-start.mjs` opens a brand new copy in a browser, as GitHub does on every change.
- **License:** [GNU Affero General Public License v3.0](LICENSE). If you modify OSMOSIS OS and offer it as a hosted service over a network, you must make your modified source code available under AGPLv3.

---

<p align="center">
  Built by <a href="https://serviceroad.ca/">Service Road</a> &nbsp;&middot;&nbsp;
  <a href="https://serviceroad.ca/open-source/">Open source &amp; free tier</a> &nbsp;&middot;&nbsp;
  <a href="https://app.serviceroad.ca/?plan=free">Create free account</a>
</p>
