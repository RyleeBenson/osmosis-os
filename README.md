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
  <a href="https://claude.ai/directory/osmosis"><img src="https://img.shields.io/badge/Claude%20Directory-Live-1B2FC4.svg" alt="OSMOSIS in the Claude Directory"></a>
  <a href="https://glama.ai/mcp/connectors/ca.serviceroad/osmosis"><img src="https://glama.ai/mcp/connectors/ca.serviceroad/osmosis/badges/score.svg" alt="OSMOSIS on Glama"></a>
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
| Bring a backup back | See [Bring a backup back](#bring-a-backup-back) |
| Show a map behind the pins | put an [Azure Maps](https://azure.microsoft.com/products/azure-maps) key in `MAPS_KEY` in `.env`. Without one the pins still work and no place is sent to Microsoft |
| Use another port | put `PORT=9000` in `.env` |

Anyone who can open the address can make a workspace and look around the sample company, so keep it on your own network or behind a sign-in proxy unless you want that. Every setting is in [.env.example](.env.example), and all of them are optional.

### Bring a backup back

On a new machine, or after `docker compose down -v` (which deletes this copy's data), with `osmosis.sql` and `keys.json` in this folder:

```bash
docker compose up -d --wait db
docker compose exec -T db psql -q -U osmosis osmosis < osmosis.sql
docker compose run --rm --no-deps -T -u root app sh -c 'cat > /data/keys.json && chown node /data/keys.json' < keys.json
docker compose up -d
```

`keys.json` opens the API keys and sign-ins people saved. Without it everything else still comes back, and they add those again. Keep it somewhere private.

### Without Docker

You need Node 22 and a PostgreSQL 16 database.

```bash
npm ci && npm run build && npm run build:server
DATABASE_URL=postgres://user:password@localhost:5432/osmosis npm start
```

The server makes its own tables on an empty database.

> **Desktop companion:** the free Mac &amp; Windows app lives at [RyleeBenson/serviceroad-desktop](https://github.com/RyleeBenson/serviceroad-desktop) ([serviceroad.ca/download](https://serviceroad.ca/download/)). It opens the hosted OSMOSIS. To show a copy running on the same computer, start it with `open -a OSMOSIS --args --url http://localhost:8080` on a Mac, or `serviceroad-desktop.exe --url http://localhost:8080` from its folder on Windows. A copy at any other address opens in your browser for now.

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
| **Remote API / MCP / OAuth &amp; own-Claude MCP** | Included (`/mcp` v2 + `/mcp/v1`, bring your own app creds) | Included (bring your own app creds) | Included |
| **Zero-AI mode** | Included | Included | Optional |
| **BYO OpenAI / Anthropic API key** | Included (AES-GCM encrypted, zero fallback) | Included (zero markup, zero fallback) | Optional (kept when upgrading) |
| **Local models (Ollama)** | Experimental, for questions only ([what it can and can't do](#a-model-on-your-own-computer-ollama)) | Not live yet (testing) | Not included |
| **Frontier AI built in** | Not included | Not included | GPT-6 Luna / Sol / Astra + Claude backup |
| **Custom tool &amp; app builder** | Local Docker runner (`BUILDER_RUNNER=docker`, `BUILDER_DOCKER_IMAGE` from `builder/Dockerfile`); no cloud GPU films | Not included | Managed cloud sandboxes &amp; GPU films (monthly build credit = plan price) |
| **Hosted web search &amp; page screenshots** | Not included (BYO key only) | Not included | Included |
| **Transcription &amp; managed phone / SMS / AI line** | Not included | Not included | Included on Pro &amp; Max |

<sub><sup>1</sup> 3 days free, then first month half price through January 31, 2027. Starter $29, Pro $129, Max $399 CAD/person/mo; no company minimum. &nbsp;<sup>2</sup> Customer portal guests do not count toward the 3-person cap.</sub>

> **Cloud-only features &amp; DIY alternatives:** See **[CLOUD_FEATURES_AND_ALTERNATIVES.md](CLOUD_FEATURES_AND_ALTERNATIVES.md)** for the exact list of features kept in OSMOSIS Cloud (managed sandboxes, GPU films, hosted search, telephony, billing) plus independent self-hosted alternatives you can wire up yourself.

---

## Made with OSMOSIS

Tools people described in a sentence and OSMOSIS built. On self-hosted servers, build custom tools locally inside an isolated Docker container (`docker build -t ops-builder:local builder`, then set `BUILDER_RUNNER=docker` and `BUILDER_DOCKER_IMAGE=ops-builder:local` in `.env` with your own OpenAI or Anthropic key). Managed cloud sandboxes and GPU film rendering are part of OSMOSIS Cloud.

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

**This is experimental, and off until you set it up. Read this before you download a model.** A small model is not the AI you know from ChatGPT or Claude: in our test the one we suggest got 25 of 30 questions right, said it couldn't confirm 4, and got 1 wrong while sounding just as sure.

| It can | It can't |
|---|---|
| Look things up in your records and answer: who owes you, what expires, last month's revenue, which quotes are open | Be trusted without a look. The server checks each answer against the records it read, which catches most slips but not all. Those records are linked under every answer: open them before you act |
| Say "I couldn't confirm that from your records" when nothing it read backs the answer, and show you where it looked | Always find an answer that is there |
| Run with no internet connection | Read photos, PDFs or other files, or go online |
| | Set up your company, or make lists, calculators, dashboards or changes. Those need an OpenAI or Anthropic key |
| | Answer when that computer is off or asleep |

**Set it up**

1. Install [Ollama](https://ollama.com/download), then get a model: `ollama pull gemma4:e4b` (a 6.6 GB download, for a computer with 16 GB of memory or more).
2. Put `OLLAMA_MODEL=gemma4:e4b` in a file named `.env` next to `docker-compose.yml`.
3. Run `docker compose up -d` again. **Settings, Plan and workspace** says whether the model is there and ready.

It answers for every workspace on the server that has no key of its own. A workspace that adds an OpenAI or Anthropic key uses that instead. Neither one is ever used as a backup for the other.

- **On Linux with Docker,** Ollama listens only to the computer itself at first, and a container doesn't count. Set `OLLAMA_HOST=172.17.0.1` for Ollama ([how](https://docs.ollama.com/faq)), which lets containers in and keeps your network out.
- **On another computer,** put its address in `OLLAMA_URL`. Ollama has no password, so keep it on a network you trust.
- **Another model:** it needs the *tools* label on ollama.com, or it can't look anything up. If memory runs short, set a lower `OLLAMA_CONTEXT`.

**What we measured** (December 2026, the sample company, the Docker install on GitHub's free Linux machines: 4 processor cores, 16 GB of memory, **no graphics card**). Each model got the same 30 questions, once, and each answer was checked against the records.

| Model | Download | Right | Wrong but sure | Couldn't confirm | Typical wait | Memory it needs |
|---|---|---|---|---|---|---|
| **`gemma4:e4b`** (the one we suggest) | 6.6 GB | 25 of 30 | 1 | 4 | about 1.5 minutes | 16 GB computer (about 10 GB in use) |
| `qwen3.5:4b` | 3.3 GB | 24 of 30 | 1 | 5 | just over 2 minutes | 16 GB computer (about 8 GB in use) |
| `gemma4:12b-it-qat` | 7.2 GB | 26 of 30 | 0 | 4 | about 7 minutes | 24 GB or more (it filled our 16 GB machine) |

"Wrong but sure" is the number to watch: a wrong answer said as if it were right. Before the server checked answers against the records, `qwen3.5:4b` did that on 8 of 20 questions. Some answers took much longer than usual, up to 9 minutes for `gemma4:e4b`, 12 for `qwen3.5:4b` and 17 for `gemma4:12b-it-qat`. The biggest one did best, but without a graphics card it is too slow for daily use, so we suggest the smaller one.

Read the scores with care. While building the checks we had already studied 20 of the 30 questions; the other 10 were new. On those 10, `gemma4:e4b` got 7 right, couldn't confirm 2 and got 1 wrong (asked who is off next week, it left one person out). It is one made-up company with tidy records, and yours will be messier. We haven't timed a graphics card or a Mac with Apple silicon, which should be a good deal faster, and we haven't tried Docker with Ollama on a Mac or on Windows.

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
