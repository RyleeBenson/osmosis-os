# For coding agents working on OSMOSIS

`CLAUDE.md` points here. Read this before you change anything.

## What this is

OSMOSIS is one workspace that holds a business's records, files and connected services. **OSMO** is the AI inside it ("he"). It is for any kind of business, anywhere: a studio, a shop, a trade, an agency, a repair company.

- People ask OSMO questions and get answers from their own records, with sources.
- OSMO prepares changes. Nothing is saved, sent or charged until a person allows it.
- The person running the server uses their own AI key, or a model on their own computer.

## Nothing assumes a trade or a place

- Base words are plain: work order, vehicle, team, location, address, inspection, reference, the office. A company's own words come from `vocab()` and `relabel()` in `worker/src/ops/words.ts`, and `vw()` and `say()` in `web/src/ops.ts`.
- A company that has not said what it does is an ordinary business. Never guess from a missing setting.
- Time zone, currency, tax, overtime, holidays and address formats follow where the company is (`worker/src/country.ts`, `zones.ts`, `ops/overtime.ts`, `ops/tax.ts`, `ops/currency.ts`). When there is no rule for a place, ask; don't borrow another place's.
- Don't tell the AI which words to avoid. A banned word in an instruction is a word it has just read. Leave it out.
- Some stored names are old and stay, because saved records use them: role `dispatcher`, table `field_tickets`, crew role `swamper`, form `flha`, column `lsd` (an address), connector id `fieldcap` (imported work orders). People never see them.
- `tests/what-the-ai-is-told.test.mjs` fails when a trade's words reach OSMO or a screen.

## Where things are

| Where | What |
|---|---|
| `worker/src/ask.ts`, `small-ask.ts` | Asking OSMO: the lookups, who may use which, and the shorter version for small local models |
| `worker/src/backing.ts` | Holds a small model's answer against the records it read, before anybody sees it |
| `worker/src/ai.ts`, `gpt.ts`, `model-adapter.ts`, `company-ai.ts` | The only way to the models, and a company's own key |
| `worker/src/ops/agent-changes.ts`, `propose.ts` | The changes OSMO can prepare |
| `worker/src/ops/wizard.ts`, `setuplists.ts` | Setting up a company |
| `worker/src/ops/routes.ts` and the files beside it | The API under `/api/ops/`, one file for each area |
| `worker/src/ops/tenant.ts` | Company, role and permission. Every route goes through it |
| `worker/src/db/`, `migrations/` | Postgres. Migrations use SQLite syntax and are converted; each runs once |
| `web/src/` | React and Vite, one file for each screen in `pages/` |
| `server/` | The Node server, first start and scheduled jobs |

Some files are short stand-ins for parts that only the hosted version has. `CLOUD_FEATURES_AND_ALTERNATIVES.md` lists them.

## Rules

- Never commit secrets, `.env` files, personal details or real customer data. Samples use made-up companies.
- Decide permissions, company separation and money on the server, never only on a screen.
- One part of OSMO's instructions is the same for every company, so the model can reuse it. Nothing about a company may be in it.
- A lookup's description is read on every question. Keep it short, and in words anyone would use.
- Words on screen are short and plain. Screens must work at 390 pixels wide and in light and dark.
- Add a table or column in a new migration file. A database that already ran an old one won't run it again.

## Before you finish

```bash
npm run typecheck && npm run build && npm test
npm run test:db                  # needs Postgres 16
```

`scripts/first-start.mjs` opens a brand new copy in a browser, as GitHub does on every change.
