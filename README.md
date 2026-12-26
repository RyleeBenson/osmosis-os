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
  On your own server, with <strong>no AI</strong>, <strong>your own OpenAI or Anthropic key</strong>, or <strong>an open model on your own computer</strong>.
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
4. To switch the AI on, paste your own OpenAI or Anthropic API key under **Settings, Plan and workspace**. (A ChatGPT or Claude subscription is separate and isn't an API key.) To use a model on your own computer instead, see [Ollama](#a-model-on-your-own-computer-ollama).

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
| **Local models (Ollama)** | Experimental, for questions only ([what it can and can't do](#a-model-on-your-own-computer-ollama)) | Not live yet (testing) | Not included |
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

## A model on your own computer (Ollama)

OSMO can answer questions with an open model running on your own computer, through [Ollama](https://ollama.com). There is no key and no bill, and your questions and records stay between the server and that computer.

**This is experimental, and off until you set it up. Read this before you download a model.** A small model is not the AI you know from ChatGPT or Claude. In our test it got 12 of 20 questions right.

| It can | It can't |
|---|---|
| Look things up in your records and answer: who owes you, what expires, last month's revenue, which quotes are open | Be trusted without a look. It is wrong more often than the big models, and just as sure of itself. The records it read are linked under every answer: open them before you act |
| Run with no internet connection | Read photos, PDFs or other files, or go online |
| | Set up your company, or make lists, calculators, dashboards or changes. Those need an OpenAI or Anthropic key |
| | Answer when that computer is off or asleep |

**Set it up**

1. Install [Ollama](https://ollama.com/download), then get a model: `ollama pull qwen3.5:4b` (a 3.3 GB download).
2. Put `OLLAMA_MODEL=qwen3.5:4b` in a file named `.env` next to `docker-compose.yml`.
3. Run `docker compose up -d` again. **Settings, Plan and workspace** says whether the model is there and ready.

It answers for every workspace on the server that has no key of its own. A workspace that adds an OpenAI or Anthropic key uses that instead. Neither one is ever used as a backup for the other.

- **On Linux with Docker,** Ollama listens only to the computer itself at first, and a container doesn't count. Set `OLLAMA_HOST=172.17.0.1` for Ollama ([how](https://docs.ollama.com/faq)), which lets containers in and keeps your network out.
- **On another computer,** put its address in `OLLAMA_URL`. Ollama has no password, so keep it on a network you trust.
- **Picking a model:** it needs the *tools* label on ollama.com, or it can't look anything up. `qwen3.5:4b` took up to 8 GB of memory while answering, so plan on a computer with 16 GB (or set a lower `OLLAMA_CONTEXT`). Bigger models such as `qwen3.5:9b` or `gemma4:12b` should make fewer mistakes and need more; we haven't measured them in the app yet.

**What we measured** (December 2026, the sample company, `qwen3.5:4b`, a server with 4 processor cores and **no graphics card**): we asked 20 questions it had not been tuned on and checked each answer against the records. **12 were right and 8 were wrong or left something out,** and the wrong ones sounded just as sure. It did well on who owes money, stock counts, contacts and the jobs on a day. It missed a van overdue for service, one of nine things expiring in January, and what one person was doing on Monday. Answers took from 45 seconds to a little over two minutes. A graphics card or a Mac with Apple silicon should be a good deal faster; we haven't timed one yet.

Permissions don't depend on the model. It is only ever given what the person asking may already see, and the server does the sums.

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
├── tests/           # Unit tests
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
