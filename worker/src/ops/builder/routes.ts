// The builder agent's routes. Owners only build, preview, publish and go back; everyone else only opens a published tool
// their role was given. Every call a tool makes is checked here against the version's own list and the person's own role.
import { isShown, lendable, LENT, levelOf, SAVED, showsInside } from '../given';
import { cur } from '../currency';
import { inPlan } from '../free';
import { builtFirst } from '../../prompt-counts';
import { countOnce } from '../../signup-counts';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../../env';
import type { Tenant } from '../tenant';
import { isGuest } from '../../guest';
import { askText } from '../../asktext';
import { isSandbox } from '../../sandbox-scope';
import { localToday } from '../sample';
import { visibleCategories, noGuest } from '../custom';
import { withDueFields, corePath, coreRows, CORE_SOURCES, type Field } from '../viewspec';
import { keepVersion } from '../versions';
import { KINDS, prepare } from '../agent-changes';
import { keepChange } from '../agents';
import { listsOf } from '../listbuttons';
import { computerReady, startComputer, useDockerRunner, CORES, GB, type Computer } from './computer';
import { brandOf, without } from './film';
import { moreFor, NOT_CHECKED } from './more';
import { asItStands, makePlan, runBuild, BuildStop, USES, type Files, type Plan, type Progress, type Ready, type Touches, type World } from './agent';
import { changesSo, everWanted } from './since';
import { coverOf, keepLines, making, nowOf, type Line } from './stages';
import { GONE_MS, HANDED, MOST_RESTARTS, NO_PLAN, RESTARTED, workingOn } from './carry';
import { INTERNAL_HEADER, isInternal } from '../../internal';
import { BUILD_MINUTES, BUILD_USD, computerCost, release, setAside, settle, SpendStop, used, micro } from './spend';
import { leadOf, newMeter } from '../../ai';
import { readWants, scanRows, webLookup, webPrices, webRoom, webScope } from '../../web';
import { paced } from '../../limits';
import { PRIVATE_LISTS, worldOf } from './world';
import { howListsFit, type Sheet } from './fits';
import { waysFor } from '../skills';
import { feedPicture, onDay, readFeed } from './linked';
import { getMedia, mediaFrom, WATCH_MAX } from './media';
import { passes } from './seen';
import { placedPhotos } from '../photocheck';
import { DETAILS, LOOK_TWICE, PHOTOS_MOST, shown, type Show, type SiteJob } from './site';
import { dataFor, listFor, noPhoto, previewKey, siteFiles, siteOf, waiter, zipSite } from './sitehost';
import { check, holdBack, nameOf, open, settle as answer, type Checked } from './doubts';
import { blanks, selling, standing, waits } from '../lookover.ts';
import { addPhotos, EACH_MOST, nextNumber, PHOTOS_USD, recordPhotos, waiting, type Adding } from './sitephotos';
import { backToFree, domainsFor, pointAt, movingOf } from './domain';
import { goOffline, ONLINE, onlineOf, putOnline, setAsker, setAuto } from './publish';
import { sitesOn, SITES_OFF } from './siteson';
import { askable, formAt, goesTo } from './siteask';
import { logEvent } from '../timeline';
import { getFile, putFile } from '../../files';
import { givenFor, openGiven, partsOf, pickGiven, putGiven, saysGiven, shutSays, stillGiven, widerThan, type Given } from './given';
import { FILE_MAX, keepStream, sizeWords } from '../uploads';
import { folderCtx, putInFolder } from '../vault';
import { feelOf, kitFor } from './ownlook';
import { wasPanel } from './toollook';
import { askLinks, outsideData, outsidePrepare } from '../outside';
import { buildingNotice } from './notice';
import { agree, termsFor, buildingOf, dollars, hasAgreed, trialAllows, trialBuild, trialWords } from './overage';
import { freshRate } from '../../fx';
import { trialAiLeft } from '../billing';
import { BUILD_MODEL, TRIAL_USED, TOOL_MODEL, modelFor } from '../seats';
import { crewOn, pickOf, type Pick } from '../models';
import { writeText } from './write';
import { AGENT, PRODUCT } from '../../brand.ts';
import { ownKey } from '../../company-ai';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const builder = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString(), nid = (p: string) => `${p}-${crypto.randomUUID()}`;
const words = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
const CAN_OPEN = ['manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'], CREW = ['field', 'supervisor'];
const STALE_MS = 10 * 60_000, ROWS = 2000, KEPT = 5000, BIG = 20_000;

/** Set by index.ts: the whole app, to read a list as the person asking. */
let app: any = null; export const useApp = (a: any) => { app = a; };
const inside = (c: any, path: string, lent = false) => { const h: Record<string, string> = {}; for (const k of ['cookie', 'x-view-as', 'x-view-person', 'x-view-customer', 'x-view-member', 'x-company', 'x-mode', 'x-sr-client-ip']) { const v = c.req.header(k); if (v) h[k] = v; } const at = c.get('tenant')?.company.id; if (at) h['x-company'] = at; return app.request(path, { headers: h }, lent && at ? { ...c.env, [LENT]: at } : c.env) as Promise<Response>; };

/** BUILDER_COMPANIES says who has it: 'all', or company ids to narrow it. Self-hosted local Docker runners (BUILDER_DOCKER_IMAGE) allow free/BYOK accounts too;
 *  hosted free accounts stay off Service Road's paid cloud sandboxes unless upgraded. */
export const builderOn = (env: any, t: Tenant) => { const on = String(env.BUILDER_COMPANIES ?? '').split(',').map(x => x.trim()); return computerReady(env) && (!t.free || useDockerRunner(env)) && !isSandbox(t.settings) && (on.includes('all') || on.includes(t.company.id)); };
/** Until a company has paid something, its AI has a ceiling that only a runaway reaches. A company that pays is never stopped. */
const trialLeft = async (c: Context<Ctx>) => { if (!await trialAiLeft(c.env, c.get('tenant'))) throw fail(TRIAL_USED, 402); };
/** Custom building in the free days (overage.ts): a new tool while some of the amount is left; the first tool always finishes. Asked
 *  before a step starts, never in the middle of one. b: the build, when it is one that exists already. */
export const mayBuild = async (c: Context<Ctx>, b?: any) => { await trialLeft(c); const x = await trialBuild(c.env, c.get('tenant')); if (!trialAllows(x, b)) throw Object.assign(fail(trialWords(x!), 402), { building: true }); };
/** A 3D scene in the free days: only while some of the amount is left. That the first one always finishes is said of tools. */
export const mayMake = async (c: Context<Ctx>) => { await trialLeft(c); const x = await trialBuild(c.env, c.get('tenant')); if (x && x.left <= 0) throw Object.assign(fail(trialWords(x), 402), { building: true }); };
const monthOf = (t: Tenant) => localToday(t.company.timezone).slice(0, 7);
/** Before a website is made, changed or sent anywhere. */
const siteStays = (c: Context<Ctx>) => { if (!sitesOn(c.env, c.get('tenant').company.id)) throw fail(SITES_OFF, 403); };
/** Publishing, going back and turning off work even when building is off, so a company is never stuck with a tool. */
function asOwner(c: Context<Ctx>, building = true) {
  const t = c.get('tenant'); noGuest(c);
  if (t.role !== 'owner' || t.viewing) throw fail('Only an owner can build tools.', 403);
  if (building && !builderOn(c.env, t)) throw fail(t.free ? inPlan('Building custom tools and films') : 'The builder is not on for this company.', 403);
  return t;
}
const J = (s: any, d: any) => { try { return JSON.parse(s || ''); } catch { return d; } };
/** Builds of a tool an owner deleted are out of sight with it. */
const KEPT_TOOL = "NOT EXISTS (SELECT 1 FROM builder_tools gone WHERE gone.id=builder_builds.tool_id AND gone.status='removed')";
const buildOut = (b: any) => ({ id: b.id, tool_id: b.tool_id, ask: b.ask, status: b.status, why: b.why, plan: J(b.plan, {}), log: J(b.log, []), making: making({ status: b.status, film: !!J(b.plan, {}).film, site: !!J(b.plan, {}).site }, J(b.log, [])), photos: !!J(b.plan, {}).photos_of, has_film: !!J(b.plan, {}).film && Object.keys(J(b.files, {})).length > 0, steps: Number(b.steps), version_id: b.version_id, by: b.created_by, created_at: b.created_at, updated_at: b.updated_at, can_continue: b.status === 'stopped' && J(b.plan, {}).name !== undefined });
/** A build whose server went away (a release, a crash) is carried on by another (carry.ts). One nobody picked up is closed here, with its code kept. */
const sweep = (t: Tenant) => t.db.prepare(`UPDATE builder_builds SET status='stopped', why=CASE WHEN status='planning' THEN '${NO_PLAN}' ELSE '${RESTARTED}' END WHERE status IN ('running','planning') AND updated_at < ?`).bind(new Date(Date.now() - STALE_MS).toISOString()).run();

// Every step is turned into Canadian dollars at the newest published rate (fx.ts).
builder.use('*', async (c, next) => { await freshRate(c.env); await next(); });

builder.get('/', async c => {
  // A demo visitor looking as the owner sees the published tools, not the builds, the requests or the spend.
  const t = c.get('tenant'), owner = t.role === 'owner' && !t.viewing && !isGuest(c.get('user')), on = builderOn(c.env, t);
  const all = (await t.db.prepare("SELECT * FROM builder_tools WHERE status<>'removed' ORDER BY name").all<any>()).results;
  const tools = all.filter(x => owner || mayOpen(t, x)).map(x => ({ id: x.id, name: x.name, about: x.about, live: !!x.live_version && x.status === 'on', home: !!x.home, roles: J(x.roles, []), ...(owner ? { status: x.status } : {}) }));
  if (!owner) return c.json({ on, owner, tools });
  await sweep(t);
  const builds = (await t.db.prepare(`SELECT * FROM builder_builds WHERE status NOT IN ('dropped','scene') AND ${KEPT_TOOL} ORDER BY created_at DESC LIMIT 20`).all<any>()).results;
  return c.json({ on, owner, tools, builds: builds.map(b => { const { making: m, ...x } = buildOut(b); const seen = coverOf(m); return { ...x, log: [], now: nowOf(b, m), ...(seen ? { pic: `/api/ops/builder/builds/${b.id}/pic/${seen}` } : {}) }; }), spend: await buildingOf(c.env, t) });
});

/** What has been made here already, by name, for Ask: so "make the prices bigger on our site" changes that site and never starts a new one. */
builder.get('/made', async c => {
  const t = asOwner(c), all = (await t.db.prepare('SELECT id, name, about, live_version, status FROM builder_tools ORDER BY created_at DESC LIMIT 40').all<any>()).results;
  const webs = new Map((await t.db.prepare(ONLINE).all<any>()).results.map((w: any) => [w.tool_id, w]));
  return c.json({ made: await Promise.all(all.map(async x => { const v = await t.db.prepare('SELECT touches FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 1').bind(x.id).first<any>(), site = !!v && !!siteOf(v), w = webs.get(x.id) as any; return v ? { id: x.id, name: x.name, about: words(x.about, 120), site, ...(site ? { online: w?.url ?? '' } : { published: !!x.live_version && x.status === 'on' }) } : null; })).then(l => l.filter(Boolean)) });
});

async function worldFor(c: Context<Ctx>) {
  const { rows } = await visibleCategories(c), t = c.get('tenant'), u = c.get('user'), env = c.env, linked = await askLinks(env, t.company.id, 'owner');
  const seen = (await t.db.prepare("SELECT (SELECT touches FROM builder_versions v WHERE v.tool_id=t.id ORDER BY n DESC LIMIT 1) touches FROM builder_tools t WHERE t.status<>'removed' ORDER BY t.created_at DESC LIMIT 8").all<any>()).results;
  const looks = seen.map(x => J(x.touches, {}) as Touches).filter(x => x.look).map(x => `${x.name}: ${x.look}`);
  const n = await t.db.prepare("SELECT (SELECT COUNT(*) FROM customers) customers, (SELECT COUNT(*) FROM people WHERE status<>'inactive') people, (SELECT COUNT(*) FROM jobs) jobs, (SELECT COUNT(*) FROM price_items WHERE active=1) price_book, (SELECT COUNT(*) FROM units WHERE status<>'retired') units, (SELECT COUNT(*) FROM items) stock, (SELECT COUNT(*) FROM invoices) invoices, (SELECT COUNT(*) FROM quotes) quotes").first<any>();
  const own: Sheet[] = await Promise.all(rows.slice(0, 12).map(async (r: any) => ({ id: `cat:${r.id}`, name: r.name, fields: JSON.parse(r.fields || '[]') as Field[], rows: (await t.db.prepare('SELECT data FROM custom_records WHERE category_id=? ORDER BY updated_at DESC LIMIT 500').bind(r.id).all<any>()).results.map(x => J(x.data, {})) })));
  const named = async (id: string, q: string): Promise<Sheet> => ({ id, name: id, fields: [{ key: 'name', label: 'Name', type: 'text' }], rows: (await t.db.prepare(q).all<any>()).results });
  const shot = new Map((await t.db.prepare("SELECT r.category_id id, COUNT(DISTINCT r.id) of, COUNT(*) n FROM attachments a JOIN custom_records r ON r.id=a.owner_id WHERE a.owner='record' AND a.kind='photo' GROUP BY r.category_id").all<any>()).results.map((r: any) => [`cat:${r.id}`, r]));
  const fits = howListsFit([...own, await named('core:customers', 'SELECT name FROM customers LIMIT 500'), await named('core:people', "SELECT name FROM people WHERE status<>'inactive' LIMIT 500")]);
  const world = worldOf(c.get('tenant'), new Map(rows.map((r: any) => [`cat:${r.id}`, { name: r.name as string, fields: withDueFields(JSON.parse(r.fields || '[]')) as Field[], rows: Number(r.records ?? 0) }])), Object.fromEntries(Object.entries(n ?? {}).map(([k, v]) => [k, Number(v)])));
  const sites = sitesOn(env, t.company.id); for (const l of world.lists) { const p = sites && shot.get(l.id); if (p) l.line += `. ${p.n} photos are on ${p.of} of its records already, and a website gets the best of each by itself`; }
  return { sites, fits, seed: t.company.id, ways: await waysFor(t), brand: brandOf(t.company.name, t.settings), looks, linked, tryIt: async (link: string, part: string, send: unknown) => (await outsideData(env, t.company.id, 'owner', u, link, part, onDay(send, localToday(t.company.timezone)))).data, ...world };
}
/** The model for a plan ('build') or for making it, a film when the plan is one. asked: what the owner picked for this build. It is
 *  kept on the plan, so carrying on or answering a question stays on it. The usual one leaves BUILDER_MODEL as it is set. */
async function builderModel(c: Context<Ctx>, asked: unknown, film = false): Promise<{ env: any; pick: Pick | '' }> {
  const { model, pick } = await modelFor(c, film ? 'film' : 'build', asked);
  // The model picked, or the middle one, makes it; the best one plans and checks it (crew.ts). Picking the best means it does all of it.
  const lead = leadOf(c.env, BUILD_MODEL), maker = leadOf(c.env, model); if (crewOn(c.env) && pickOf(maker) !== pickOf(lead)) return { env: { ...c.env, BUILDER_MODEL: maker, BUILDER_LEAD: lead }, pick };
  return { env: pick || c.env.BUILD_TOP === 'plan' ? { ...c.env, BUILDER_MODEL: leadOf(c.env, model) } : c.env, pick };
}
const background = (c: Context<Ctx>, p: Promise<unknown>) => { const q = p.catch(e => console.error('builder', e)); try { c.executionCtx.waitUntil(q); } catch { /* Node: it runs on its own */ } };
/** What a site would show, held against the company's other lists and files. Null when it could not be done. */
async function siteCheck(c: Context<any>, shows: Show[], website = ''): Promise<Checked> {
  const t = c.get('tenant') as Tenant, today = localToday(t.company.timezone), { rows } = await visibleCategories(c), kept = new Map<string, Promise<any[]>>();
  return check(c, shows, rows.map((r: any) => ({ id: `cat:${r.id}`, name: r.name as string, labels: new Map((JSON.parse(r.fields || '[]') as Field[]).map(f => [f.key, f.label])) })), l => { if (!kept.has(l)) kept.set(l, listFor(t.db, l, today)); return kept.get(l)!; }, website);
}
/** What doesn't match in the company's own lists, for Ask to tell them unasked (lookover.ts). Each list against everything else. */
builder.get('/look-over', async c => {
  const t = c.get('tenant') as Tenant; if (!['owner', 'office', 'manager'].includes(t.role)) throw fail('Only the owner or the office can check everything against everything.', 403);
  const { rows } = await visibleCategories(c), today = localToday(t.company.timezone), want = String(c.req.query('list') ?? '').trim().toLowerCase(); let cats = rows.filter((r: any) => !want || r.name.toLowerCase().includes(want) || want.includes(r.name.toLowerCase())).slice(0, 20);
  // With no list named, a book of what already sold is what the others are held against, never stock that is still there.
  if (!want && cats.length > 1) { const books = new Set<string>(); for (const r of cats) { const k = (JSON.parse(r.fields || '[]') as Field[]).find(f => /\bsold\b/i.test(f.label) && !/\bfor\b|price|amount|\bby\b|who|\?/i.test(f.label)); if (!k) continue; const all = await listFor(t.db, `cat:${r.id}`, today); if (all.length && all.filter(x => String(x[k.key] ?? '').trim()).length >= all.length * .8) books.add(r.id); } if (books.size < cats.length) cats = cats.filter(r => !books.has(r.id)); }
  if (!cats.length) return c.json({ lists: [], note: rows.length ? `No list called that. There is: ${rows.map((r: any) => r.name).join(', ')}.` : 'There are no lists of their own to check yet. Bring one in from a sheet first.' });
  const shows: Show[] = cats.map((r: any) => ({ as: r.id, list: `cat:${r.id}`, where: '', fields: [], photos: false, sort: '' } as unknown as Show)), site = String((t.settings as any)?.details?.website ?? '');
  const got = await siteCheck(c, shows, site), out: any[] = [], fieldsOf = new Map(cats.map((r: any) => [r.id, JSON.parse(r.fields || '[]') as Field[]]));
  for (const r of cats) {
    const all = await listFor(t.db, `cat:${r.id}`, today), fs = fieldsOf.get(r.id)!, first = fs.find(f => /stock|serial|sku|\bno\.?$|#|code|tag/i.test(f.label)), name = (x: any) => { const n = nameOf(x), k = first ? String(x[first.key] ?? '').trim() : ''; return k && !n.includes(k) ? `${k} ${n}` : n; }, byId = new Map(all.map(x => [String(x.id), x]));
    const d = got.doubts.filter(x => x.as === r.id), sold = d.filter(x => x.kind === 'sold'), gone = new Set(sold.map(x => x.row)), say = (x: typeof d[number]) => ({ record: name(byId.get(x.row) ?? {}), says: x.says, in: x.from, ...(x.shows ? { this_list_says: x.shows } : {}) });
    const here = standing(fs, all, gone, name, today), asks = here.listed_at_in_all?.total;
    out.push({ list: r.name, link: `/custom/${r.slug}`, ...(gone.size ? { how_many: `${here.count} are still there${asks ? `, listed at ${asks} in all` : ''}. The list shows ${all.length} only because ${gone.size} that sold ${gone.size === 1 ? 'was' : 'were'} never taken off it. Give ${here.count}${asks ? ` and ${asks}` : ''} as the count${asks ? ' and total' : ''}, never the figures of the whole list.` } : {}), records: all.length, listed_but_sold_elsewhere: sold.map(say), still_there: here, ...((sells => sells ? { how_kinds_sell: sells } : {})(selling(all.filter(x => !gone.has(String(x.id))).map(x => ({ name: name(x), words: nameOf(x) })), got.tables ?? [], today))), price_differs: d.filter(x => x.kind === 'price').map(say), missing: blanks(fs, all, name) });
  }
  const own = [...new Set([String((t.settings as any)?.details?.email ?? ''), ...(await t.db.prepare("SELECT email FROM people WHERE email IS NOT NULL AND email<>''").all<any>().catch(() => ({ results: [] as any[] }))).results.map(x => String(x.email))].filter(x => x.includes('@') && !/@(gmail|outlook|hotmail|icloud|yahoo|live|me)\./i.test(x)))], host = site.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
  return c.json({ lists: out, waited_for_an_answer: waits(got.mails ?? [], [...own, ...(host ? [`x@${host}`] : [])]), looked_in: got.looked, could_not_read: got.unread, note: 'Every record of each list was checked. Nothing was changed. Tell them all of it, each with where it was found, and ask what is right; never pick a side yourself.' });
});
const beat = (t: Tenant, id: string) => { const h = setInterval(() => { t.db.prepare("UPDATE builder_builds SET updated_at=? WHERE id=? AND status IN ('planning','running')").bind(nowIso(), id).run().catch(() => {}); }, 30_000); return () => clearInterval(h); };

async function planInBackground(c: Context<Ctx>, id: string, ask: string, answers: string, goOn = false, model?: unknown) {
  const t = c.get('tenant'), { env } = await builderModel(c, model), w = await worldFor(c);
  // Kept with it, so another server can write the plan again when this one is stopped halfway (carry.ts).
  await t.db.prepare("UPDATE builder_builds SET plan=?, stop_at='' WHERE id=? AND status='planning'").bind(JSON.stringify({ ...J((await t.db.prepare('SELECT plan FROM builder_builds WHERE id=?').bind(id).first<any>())?.plan, {}), replan: { answers, go_on: goOn, model } }), id).run();
  background(c, (async () => {
    const still = beat(t, id), done_ = workingOn(id, async () => { still(); await t.db.prepare("UPDATE builder_builds SET stop_at=? WHERE id=? AND status='planning'").bind(HANDED, id).run(); });
    try {
      // A change keeps its plan. Only what it needs from linked services is looked at again (more.ts).
      const was_ = J((await t.db.prepare('SELECT plan FROM builder_builds WHERE id=?').bind(id).first<any>())?.plan, {}) as Plan & { wants?: string; replan?: unknown };
      if (was_.wants) {
        const got = await moreFor(env, t.db, monthOf(t), id, w, was_, ask, was_.wants, answers).catch(e => { if (e instanceof SpendStop) throw e; console.error('builder change', id, e); return null; });
        await t.db.prepare("UPDATE builder_builds SET status='planned', plan=?, updated_at=? WHERE id=? AND status='planning'").bind(JSON.stringify({ ...was_, replan: undefined, link_first: undefined, ...(got ? { linked: got.linked, adds: got.adds } : {}), left_out: [...(was_.left_out ?? []).filter(x => x !== NOT_CHECKED), ...(got ? got.missing : [NOT_CHECKED])].slice(-12), ...(model ? { model } : {}) }), nowIso(), id).run();
        return;
      }
      const p = await makePlan(env, t.db, monthOf(t), id, { ...w, rows: x => listFor(t.db, x, localToday(t.company.timezone)) }, ask, answers);
      if (p.site && p.shows?.length) { p.checked = await siteCheck(c, p.shows, words(t.settings.details?.website, 300)).then(({ mails: _m, tables: _t, ...x }) => x).catch(e => { console.error('site check', id, e); return undefined; }); if (p.checked) p.shows = holdBack(p.shows, p.checked.doubts); }
      // The photos their records already carry come along by themselves; what was picked before an answer stays picked.
      if (p.site) { const was = J((await t.db.prepare('SELECT plan FROM builder_builds WHERE id=?').bind(id).first<any>())?.plan, {}) as Plan, had = was.files ?? []; if (was.no_photos?.length) p.no_photos = was.no_photos; p.files = await recordPhotos(t, p.shows ?? [], had, PHOTOS_MOST, undefined, was.no_photos).catch(e => { console.error('site photos', id, e); return had; }); }
      const done = await t.db.prepare("UPDATE builder_builds SET status='planned', plan=?, updated_at=? WHERE id=? AND status='planning' RETURNING *").bind(JSON.stringify({ ...p, answers, ...(goOn ? { go_on: true } : {}), ...(model ? { model } : {}) }), nowIso(), id).first<any>();
      // Auto-approve (the owner's choice beside the typing box): building starts as soon as the plan is ready, unless the plan
      // has a question for them, needs a service linked first, or they have not yet agreed to how building is billed.
      // Publishing still waits for them. If it can't start (another build running), the plan waits for Build it as usual.
      if (done && goOn && !(p as any).questions?.length && !(p as any).link_first?.length && !p.bring?.length && await hasAgreed(env, t.company.id)) {
        still(); done_(); await mayBuild(c, done).then(() => startBuild(c, t, done)).catch(e => console.error('builder auto-start', e)); return;
      }
    } catch (e: any) { await t.db.prepare("UPDATE builder_builds SET status='stopped', why=?, updated_at=? WHERE id=? AND status='planning'").bind(e instanceof SpendStop ? e.message : `No plan was made: ${String(e.message).slice(0, 200)}`, nowIso(), id).run(); } finally { still(); done_(); }
    await free(c);
  })());
}
/** A new build from what an owner asked for. The page's own list starts its next one through here too (ops/hub.ts startNext). */
export async function planFor(c: Context<Ctx>, said: { ask?: unknown; then?: unknown; model?: unknown }) {
  const t = asOwner(c), ask = askText(said.ask); if (ask.length < 12) throw fail('Say what it should do, in a sentence or two.'); await mayBuild(c);
  if (Number((await t.db.prepare("SELECT COUNT(*) n FROM builder_builds WHERE status='planning'").first<any>())?.n) >= 2) throw fail('Two plans are being written already. Give them a minute.', 409);
  await builderModel(c, said.model);   // one above their plan is refused before a build is made
  const id = nid('bb'), now = nowIso();
  await t.db.prepare("INSERT INTO builder_builds (id,tool_id,ask,status,cap,created_by,created_user,created_at,updated_at) VALUES (?,?,?,'planning',?,?,?,?,?)").bind(id, nid('bt'), ask, BUILD_USD * 1e6, t.actor, c.get('user').id, now, now).run();
  await planInBackground(c, id, ask, '', said.then === 'build', said.model);
  return id;
}
/** Said once beside what was just started, when the included building is nearly used up or gone (notice.ts). */
const nearly = async (c: Context<Ctx>) => { const notice = await buildingOf(c.env, c.get('tenant')).then(buildingNotice).catch(() => ''); return notice ? { notice } : {}; };
builder.post('/plan', async c => c.json({ id: await planFor(c, await c.req.json<any>()), ...await nearly(c) }));
/** The owner's yes to how building works and what it costs, given once in setup, beside the button that builds everything they asked for. */
builder.post('/agree', async c => {
  const t = asOwner(c); if ((await c.req.json<any>().catch(() => ({})))?.agree !== termsFor(c.env, c.get('tenant').company.id)) return c.json({ error: 'Read how building works and what it costs, then press the button again.', terms: termsFor(c.env, c.get('tenant').company.id) }, 409);
  if (!await hasAgreed(c.env, t.company.id)) await agree(c.env, t, c.get('user')); return c.json({ ok: true });
});
/** Set by ops/hub.ts: what to do when nothing is being planned or built any more (the next thing the owner asked for). */
let whenFree: (c: Context<Ctx>) => Promise<unknown> = async () => {}; export const onFree = (f: typeof whenFree) => { whenFree = f; };
const free = (c: Context<Ctx>) => whenFree(c).catch(e => console.error('builder next', e));
async function buildFor(c: Context<Ctx>) { const t = asOwner(c), b = await t.db.prepare(`SELECT * FROM builder_builds WHERE id=? AND status<>'scene' AND ${KEPT_TOOL}`).bind(c.req.param('id') ?? '').first<any>(); if (!b) throw fail('That build is not there.', 404); return { t, b }; }
/** One picture from a build's own log, for the owner watching it. */
builder.get('/builds/:id/pic/:ref', async c => {
  const { t, b } = await buildFor(c), ref = c.req.param('ref'); if (!(J(b.log, []) as Line[]).some(x => x.pic?.ref === ref)) throw fail('That picture is not there.', 404);
  const f = await getFile(c.env, t.db, ref); if (!f || !/^image\/(jpeg|png|webp)$/.test(f.mime)) throw fail('That picture is not there.', 404);
  return new Response(f.body as any, { headers: { 'content-type': f.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' } });
});
builder.get('/builds/:id', async c => { await sweep(asOwner(c)); const { b } = await buildFor(c); return c.json({ build: { ...buildOut(b), ...await strangers(c, b) } }); });
/** What strangers will see on a website, for the owner to read and change on the plan: every column of each list, which are on, and
 *  the ones to look at twice. */
async function strangers(c: Context<Ctx>, b: any) {
  const p = J(b.plan, {}) as Plan; if (!p.site) return {}; const w = await worldFor(c), t = c.get('tenant'), d = t.settings.details as Record<string, any> | undefined;
  const own = new Map((await visibleCategories(c)).rows.map((r: any) => [`cat:${r.id}`, JSON.parse(r.fields || '[]') as Field[]]));
  const people = await askable(c.env, t);
  return { strangers: { asks: { on: p.asks === true, to: goesTo(people, p.asks_to, b.created_user)?.id ?? '', people: people.map(x => ({ id: x.id, name: x.name })) }, photos_most: PHOTOS_MOST, doubts: open(p.shows ?? [], p.checked?.doubts ?? []), looked: p.checked?.looked ?? [], unread: p.checked?.unread ?? [], details: Object.entries(DETAILS).map(([k, what]) => ({ key: k, what, value: words(d?.[k], 200), on: (p.details ?? []).includes(k) })),
    lists: await Promise.all((p.shows ?? []).map(async s => { const all = await listFor(t.db, s.list, localToday(t.company.timezone)), n = shown(s, all), waits = new Set(open(p.shows ?? [], p.checked?.doubts ?? []).filter(d => d.as === s.as).map(d => d.row)), fields = own.get(s.list) ?? CORE_SOURCES[s.list.slice(5)]?.fields.filter(f => f.key !== 'customer') ?? [], keys = w.lists.find(l => l.id === s.list)?.keys ?? []; return { off: all.filter(r => s.hide?.includes(String(r.id)) && !waits.has(String(r.id))).map(r => ({ row: String(r.id), name: nameOf(r) })), shown: n.on, of: n.of, as: s.as, label: s.label, where: s.where, why: s.why, fields: fields.filter(f => keys.includes(f.key)).map(f => ({ key: f.key, label: f.label, on: s.fields.includes(f.key), ...(!s.fields.includes(f.key) && s.kept?.[f.key] ? { off_why: s.kept[f.key] } : {}), twice: LOOK_TWICE.test(`${f.key.replace(/_/g, ' ')} ${f.label}`) })) }; })) } };
}
/** The owner turns a column or a company detail on or off. Only what is on is ever handed to the maker or to a page. */
builder.post('/builds/:id/strangers', async c => {
  const { b } = await buildFor(c), t = c.get('tenant'), said = await c.req.json<any>(), plan = J(b.plan, {}) as Plan; if (!plan.site) throw fail('That is not a website.', 409);
  const on = said.on === true, key = String(said.key ?? ''), turn = (xs: string[]) => on ? [...new Set([...xs, key])] : xs.filter(x => x !== key), next: Plan & { ready?: Ready } = { ...plan, ready: undefined };
  if (typeof said.asks === 'boolean') next.asks = said.asks;
  else if (said.asks_to !== undefined) { if (!(await askable(c.env, t)).some(p => p.id === said.asks_to)) throw fail('That person can’t be given questions. Pick somebody whose role has Follow-ups.'); next.asks_to = String(said.asks_to); }
  else if (said.doubt !== undefined) { const d = plan.checked?.doubts.find(d => d.id === said.doubt); if (!d) throw fail('That question isn’t there any more.', 409); next.shows = answer(plan.shows ?? [], d, said.keep === true); if (said.keep === true) next.files = await recordPhotos(t, next.shows, plan.files ?? [], PHOTOS_MOST, d.row); }
  else if (said.back !== undefined) { next.shows = (plan.shows ?? []).map(s => s.as === said.list ? { ...s, hide: (s.hide ?? []).filter(x => x !== String(said.back)) } : s); next.files = await recordPhotos(t, next.shows, plan.files ?? [], PHOTOS_MOST, String(said.back)); }
  else if (said.list === undefined) { if (!(key in DETAILS)) throw fail('There is no detail by that name.'); next.details = turn(plan.details ?? []); }
  else { const s = (plan.shows ?? []).find(x => x.as === said.list), keys = s && (await worldFor(c)).lists.find(l => l.id === s.list)?.keys; if (!s || !keys?.includes(key) || (s.list === 'core:price_book' && key === 'customer')) throw fail('There is no column by that name.'); const f = turn(s.fields); if (!f.length) throw fail('Leave at least one column on.'); next.shows = plan.shows!.map(x => x === s ? { ...s, fields: f } : x); }
  const r = await t.db.prepare("UPDATE builder_builds SET plan=?, updated_at=? WHERE id=? AND plan=? AND status IN ('planned','stopped') RETURNING *").bind(JSON.stringify(next), nowIso(), b.id, b.plan).first<any>(); if (!r) throw fail('That plan changed or started building. Look at it again.', 409);
  return c.json({ build: { ...buildOut(r), ...await strangers(c, r) } });
});
builder.post('/builds/:id/answer', async c => {
  const { t, b } = await buildFor(c), said = await c.req.json<any>(), answers = askText(said.answers), was = J(b.plan, {} as any); if (!answers) throw fail('Write an answer first.'); await mayBuild(c, b);
  const model = said.model ?? was.model; await builderModel(c, model);
  const r = await t.db.prepare("UPDATE builder_builds SET status='planning', updated_at=? WHERE id=? AND status='planned' RETURNING id").bind(nowIso(), b.id).first(); if (!r) throw fail('That plan is not waiting for an answer.', 409);
  await planInBackground(c, b.id, b.ask, answers, !!was.go_on, model); return c.json({ ok: true });
});
builder.post('/builds/:id/drop', async c => { const { t, b } = await buildFor(c); await t.db.prepare("UPDATE builder_builds SET status='dropped', updated_at=? WHERE id=? AND status IN ('planned','stopped')").bind(nowIso(), b.id).run(); return c.json({ ok: true }); });
builder.post('/builds/:id/stop', async c => { const { t, b } = await buildFor(c); await t.db.prepare("UPDATE builder_builds SET status='stopped', why='You stopped it.', updated_at=? WHERE id=? AND status IN ('running','planning')").bind(nowIso(), b.id).run(); return c.json({ ok: true }); });

/** The pictures, videos and sounds from Files that go into a film: the whole list each time, before it is built. */
builder.post('/builds/:id/files', async c => {
  const { t, b } = await buildFor(c), plan = J(b.plan, {}) as Plan; if (!plan.film && !plan.site) throw fail('Only a video or a website can use files from Files.', 409);
  // Files an earlier version had keep the names its code knows them by.
  const before = (await t.db.prepare('SELECT touches FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 1').bind(b.tool_id).first<any>()), had = [...(plan.files ?? []), ...(J(before?.touches, {}).given ?? [])], files = await pickGiven(c, (await c.req.json<any>()).ids, had, plan.site ? PHOTOS_MOST : 0);
  const r = await t.db.prepare("UPDATE builder_builds SET plan=?, updated_at=? WHERE id=? AND plan=? AND status IN ('planned','stopped') RETURNING *").bind(JSON.stringify({ ...plan, files, no_photos: plan.site ? [...new Set([...(plan.no_photos ?? []), ...(plan.files ?? []).filter(g => g.file.startsWith('record:')).map(g => g.ref)])].filter(x => !files.some(g => g.ref === x)) : undefined, ready: undefined }), nowIso(), b.id, b.plan).first<any>(); if (!r) throw fail('That plan changed or started building. Look at it again.', 409);
  return c.json({ build: { ...buildOut(r), ...await strangers(c, r) } });
});

/** Start building from an agreed plan, or carry on with one that stopped. */
/** The build itself, from an agreed plan: the Build button, or right after the plan when the owner chose Auto-approve. */
async function startBuild(c: Context<Ctx>, t: Tenant, b: any, asIs = false, carried = false) {
  const { ready, restarts: _r, replan: _p, as_is: _a, ...plan } = J(b.plan, {}) as Plan & { answers?: string; wants?: string; model?: string; restarts?: number; replan?: unknown; as_is?: boolean; ready?: Ready; photos_of?: Adding & { v: string } }, adding = plan.photos_of; if (!plan.name) throw fail('There is no plan to build yet.', 409); if (plan.site) siteStays(c); if (plan.film || plan.site) await stillGiven(c, adding ? plan.files?.filter(g => adding.shots.some(s => s.name === g.name)) : plan.files);
  // Read now, while the owner is here: only the lists, columns and rows on the plan.
  const base = adding ? await t.db.prepare('SELECT * FROM builder_versions WHERE id=? AND tool_id=?').bind(adding.v, b.tool_id).first<any>() : null; if (adding && !base) throw fail('The version this adds to is gone. Start again from the website’s page.', 409);
  const hold = base ? waiter(base) : null, last = plan.site ? siteOf(base ?? await t.db.prepare('SELECT touches FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 1').bind(b.tool_id).first<any>() ?? {}) : null, job: SiteJob | undefined = plan.site ? { data: { ...await dataFor(t, plan.shows ?? [], plan.details ?? [], hold ? (as, r) => hold(as, r) && String(r.id) !== adding!.row : undefined), ...(plan.asks ? { ask: '#' } : {}) }, ...(plan.asks ? { asks_to: goesTo(await askable(c.env, t), plan.asks_to, b.created_user)?.id } : {}), placed: await placedPhotos(t.db, plan.files ?? []), shows: plan.shows ?? [], details: plan.details ?? [], photos: plan.files ?? [], had: last?.media ?? {}, open: g => partsOf(c.env, t.db, g), store: (x, sound) => putFile(c.env, t.db, `data:${sound ? 'audio/mpeg' : 'image/webp'};base64,${x}`, false, t.company.id, { sound }), kept: async ref => { const f = await getFile(c.env, t.db, ref); if (!f) throw fail('A picture made earlier could not be read just now. Press Carry on in a minute.', 503); return f.body; } } : undefined;
  const { env, pick } = await builderModel(c, plan.model, !!plan.film);
  const stopAt = Date.now() + BUILD_MINUTES * 60_000;
  // Carrying on gives the build its own limit again. After a restart nobody pressed anything, so it stays inside the one they agreed to.
  const r = await t.db.prepare("UPDATE builder_builds SET status='running', why='', cap=CASE WHEN status='stopped' AND ?=0 THEN spent+held+? ELSE cap END, stop_at=?, updated_at=? WHERE id=? AND status IN ('planned','stopped') RETURNING *").bind(carried ? 1 : 0, (adding ? PHOTOS_USD : BUILD_USD) * 1e6, new Date(stopAt).toISOString(), nowIso(), b.id).first<any>()
    .catch(e => { if (/unique|builder_one_running/i.test(String(e.message))) throw fail('Another tool is being built right now. One at a time.', 409); throw e; });
  if (!r) throw fail('That build is not waiting to start.', 409);
  const world: World = await worldFor(c);
  // The owner's own photos, what they like the look of and how it should feel, as they are right now.
  if (!plan.film && !plan.site && !wasPanel(J(b.files, {}))) {
    const last = await t.db.prepare('SELECT touches FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 1').bind(b.tool_id).first<any>();
    world.kit = await kitFor(c, (J(last?.touches, {}) as Touches).given ?? []); world.feel = feelOf(t.settings);
    // Drawing costs our Azure account: a company on its own AI key builds without it.
    if (c.env.AI_DRAW && !await ownKey(c.env)) world.keep = d => putFile(c.env, t.db, d, false, t.company.id);
  }
  background(c, (async () => {
    // Whose run this is: another server may carry it on, and then nothing here is written over it.
    const run = String(r.stop_at); let gone = false;
    const still = beat(t, b.id), done_ = workingOn(b.id, async () => { gone = true; still(); await t.db.prepare("UPDATE builder_builds SET stop_at=? WHERE id=? AND status='running' AND stop_at=?").bind(HANDED, b.id, run).run(); }), log: Line[] = keepLines(J(b.log, []), 60), started = Date.now(); let pc: Computer | null = null, hold = '', unpaid = false;
    const add = (line: string, said?: string, pic?: Line['pic']) => { const l = log[log.length - 1]; if (l?.line === line && (!pic || !l.pic)) { if (pic) l.pic = pic; } else log.push({ at: nowIso(), line, ...(said ? { said: said.slice(0, 5000) } : {}), ...(pic ? { pic } : {}) }); };
    const end = (status: string, why: string, steps: number, files?: Files, version = '') => t.db.prepare("UPDATE builder_builds SET status=CASE WHEN status='running' THEN ? ELSE status END, why=CASE WHEN status='running' THEN ? ELSE why END, steps=steps+?, log=?, version_id=CASE WHEN ?='' THEN version_id ELSE ? END, files=COALESCE(?, files), updated_at=? WHERE id=? AND stop_at=?").bind(status, why, steps, JSON.stringify(keepLines(log, 80)), version, version, files ? JSON.stringify(files) : null, nowIso(), b.id, run).run();
    try {
      // The computer's whole possible time is set aside first, like an AI step.
      hold = await setAside(t.db, monthOf(t), b.id, 'computer', computerCost(CORES, GB, (BUILD_MINUTES + 10) * 60));
      pc = await startComputer(env, b.id); add('Started a sealed computer and checked its locks'); if (world.keep) log[log.length - 1].draws = true;
      const kept: Files = J(b.files, {});
      if (asIs && plan.files?.length) await putGiven(pc, env, t.db, plan.files);
      const asked = asIs ? await asItStands(pc, world, kept, 'You asked for it as it stood when it stopped.', 0, [], undefined, without(plan, everWanted(plan.since, plan.wants))) : null;
      if (asIs && !asked) throw new BuildStop('It is not finished enough to hand over as it is: it does not pass its checks yet. Press Carry on to keep going.', kept, 0);
      const running = async () => !gone && !!await t.db.prepare("SELECT id FROM builder_builds WHERE id=? AND status='running' AND stop_at=?").bind(b.id, run).first<any>(), progress = async (line: string, files: Files, said?: string, pic?: Parameters<Progress>[3]) => {
        // A picture for the owner who is watching. Never a reason to stop: without room for it the build goes on.
        const ref = pic?.ref ?? (pic?.b64 ? await putFile(c.env, t.db, `data:image/jpeg;base64,${pic.b64}`, false, t.company.id).catch(() => '') : '');
        add(line, said, pic && ref ? { ref, what: pic.what, title: pic.title } : undefined); await t.db.prepare('UPDATE builder_builds SET log=?, files=?, updated_at=? WHERE id=? AND stop_at=?').bind(JSON.stringify(keepLines(log, 80)), JSON.stringify(files), nowIso(), b.id, run).run();
      };
      const out = adding ? await addPhotos({ site: job!, add: adding, given: (plan.files ?? []).filter(g => adding.shots.some(s => s.name === g.name)), since: last?.since ?? String(base.created_at), env, db: t.db, month: () => monthOf(t), build: b.id, pc, files: J(base.files, {}), name: { name: words(plan.name, 40) || 'Website', about: words(plan.about, 240) }, theirs: JSON.stringify([plan, world.about]), stopped: async () => !await running(), progress: line => progress(line, J(base.files, {})) }) : asked ?? await runBuild({ env, site: job,
        replace: async () => { await pc?.stop(); pc = null; pc = await startComputer(env, b.id); add('Started a new sealed computer and checked its locks'); return pc; },
        db: t.db, month: () => monthOf(t), build: b.id, pc, world, plan, ask: b.ask, answers: plan.answers ?? '', files: J(b.files, {}), wants: plan.wants ?? '', picked: !!pick, ready, stopAt,
        stopped: async () => !await running(), progress });
      if (gone || (await t.db.prepare('SELECT stop_at FROM builder_builds WHERE id=?').bind(b.id).first<any>())?.stop_at !== run) throw new BuildStop('Another server carried it on.', {}, 0);
      const now = nowIso(), vid = nid('bv');
      await t.db.prepare("INSERT INTO builder_tools (id,name,about,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET updated_at=excluded.updated_at").bind(b.tool_id, out.touches.name, out.touches.about ?? '', b.created_by, now, now).run();
      const n = Number((await t.db.prepare('SELECT COALESCE(MAX(n),0) n FROM builder_versions WHERE tool_id=?').bind(b.tool_id).first<any>())?.n ?? 0) + 1;
      await t.db.prepare('INSERT INTO builder_versions (id,tool_id,n,build_id,touches,summary,checks,files,js,css,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(vid, b.tool_id, n, b.id, JSON.stringify({ ...out.touches, ...(plan.film && plan.files?.length ? { given: plan.files } : {}) }), JSON.stringify({ ...out.summary, plan: { roles: plan.roles, left_out: plan.left_out } }), JSON.stringify(out.checks), JSON.stringify(out.files), out.js, out.css, now).run();
      await builtFirst(env, t.company.id); await countOnce(env, t.company.id, 'tool');
      add(plan.site ? 'Ready for you to look at' : 'Ready for you to try'); await end('ready', '', out.steps, out.files, vid);
    } catch (e: any) {
      const b_ = e instanceof BuildStop; unpaid = b_ && !!e.ready && !!ready; add('Stopped'); if (!b_ && !(e instanceof SpendStop)) console.error('builder build', b.id, e);
      await end('stopped', b_ || e instanceof SpendStop ? e.message : `It stopped: ${String(e.message).slice(0, 200)}`, b_ ? e.steps : 0, b_ && Object.keys(e.files).length ? e.files : undefined).catch(x => console.error('builder', x));
      // What was finished is remembered with the plan, so Carry on puts it together again without paying anybody.
      if (b_ && e.ready || ready) await t.db.prepare('UPDATE builder_builds SET plan=? WHERE id=? AND plan=?').bind(JSON.stringify({ ...plan, ...(b_ && e.ready ? { ready: e.ready } : {}) }), b.id, b.plan).run().catch(x => console.error('builder', x));
    } finally {
      still(); done_(); await pc?.stop();
      if (hold) await settle(t.db, hold, pc && !unpaid ? computerCost(CORES, GB, Math.ceil((Date.now() - started) / 1000) + 30) : 0, 'sealed computer').catch(x => console.error('builder', x));
    }
    if (!gone) await free(c);
  })());
}
/** Another server was working on this and is gone: carry on from where it was, as the owner who started it. Only carry.ts asks. */
builder.post('/builds/:id/carry', async c => {
  if (!isInternal(c.req.header(INTERNAL_HEADER))) throw fail('Not found', 404);
  const { t, b } = await buildFor(c), plan = J(b.plan, {} as any), n = Number(plan.restarts ?? 0) + 1, writing = b.status === 'planning'; if (!writing && b.status !== 'running') throw fail('It is not waiting for anybody.', 409);
  // One server gets it: the row still has to be as it was when it was read, and left behind.
  const mine = await t.db.prepare("UPDATE builder_builds SET status=?, why=?, plan=?, stop_at='', updated_at=? WHERE id=? AND status=? AND stop_at=? AND (stop_at=? OR updated_at<?) RETURNING *")
    .bind(writing && n <= MOST_RESTARTS ? 'planning' : 'stopped', writing ? n <= MOST_RESTARTS ? '' : NO_PLAN : RESTARTED, JSON.stringify({ ...plan, restarts: n }), nowIso(), b.id, b.status, b.stop_at, HANDED, new Date(Date.now() - GONE_MS).toISOString()).first<any>(); if (!mine) throw fail('Another server has it.', 409);
  // What the lost steps had set aside will never be settled by them.
  for (const h of (await t.db.prepare("SELECT id FROM builder_costs WHERE build_id=? AND status='held'").bind(b.id).all<any>()).results) await release(t.db, h.id, 'lost in a restart');
  if (n > MOST_RESTARTS) return c.json({ ok: false });
  if (writing) { const p = plan.replan ?? {}; await mayBuild(c, mine); await planInBackground(c, b.id, b.ask, String(p.answers ?? ''), !!p.go_on, p.model); return c.json({ ok: true }); }
  if (plan.site) siteStays(c); await mayBuild(c, mine);
  mine.log = JSON.stringify(keepLines([...(J(mine.log, []) as Line[]), { at: nowIso(), line: `${PRODUCT} restarted, so it is carrying on from where it was` }], 60));
  await startBuild(c, t, mine, !!plan.as_is, true); return c.json({ ok: true });
});
builder.post('/builds/:id/go', async c => {
  const { t, b } = await buildFor(c); await sweep(t); if (J(b.plan, {} as any).site) siteStays(c);
  if (!(b.status === 'stopped' && J(b.plan, {} as any).ready)) await mayBuild(c, await t.db.prepare('SELECT * FROM builder_builds WHERE id=?').bind(b.id).first<any>());   // our own last step again is free
  // The owner's yes to how building works and what it costs, asked for once, right beside the button.
  if (!await hasAgreed(c.env, t.company.id)) {
    if ((await c.req.json<any>().catch(() => ({})))?.agree !== termsFor(c.env, c.get('tenant').company.id)) return c.json({ error: 'Read how building works and what it costs, then press the button again.', terms: termsFor(c.env, c.get('tenant').company.id) }, 409);
    await agree(c.env, t, c.get('user'));
  }
  const said = await c.req.json<any>().catch(() => null), plan = J(b.plan, {} as any);
  // The model can be changed right up to the button: what is picked there is the one it is made with, and it stays on the plan.
  if (said?.model && plan.name) { await builderModel(c, said.model, !!plan.film); b.plan = JSON.stringify({ ...plan, model: said.model }); await t.db.prepare('UPDATE builder_builds SET plan=? WHERE id=?').bind(b.plan, b.id).run(); }
  const asIs = said?.as_is === true && b.status === 'stopped' && !!plan.film, now = J(b.plan, {} as any);
  // A press of their own starts the count of restarts again, and says whether this run only hands over what is there.
  if (asIs || now.as_is || now.restarts) { b.plan = JSON.stringify({ ...now, as_is: asIs || undefined, restarts: undefined }); await t.db.prepare('UPDATE builder_builds SET plan=? WHERE id=?').bind(b.plan, b.id).run(); }
  await startBuild(c, t, b, asIs);
  return c.json({ ok: true });
});

// ---------------- one tool ----------------
/** Whose tool this is to open: an owner's, everyone's whose role it was published to, and whoever was given it by name (given.ts). Somebody outside only by name. */
const byRole = (t: Tenant, tool: any) => t.role === 'owner' || t.role !== 'customer' && (J(tool.roles, []) as string[]).includes(t.role);
export const opensTool = (t: Tenant, tool: any) => byRole(t, tool) || isShown(t.given, `tool:${tool.id}`);
const mayOpen = (t: Tenant, tool: any) => !!tool.live_version && tool.status === 'on' && opensTool(t, tool);
async function toolFor(c: Context<Ctx>, want?: string) {
  const t = c.get('tenant'), tool = await t.db.prepare('SELECT * FROM builder_tools WHERE id=?').bind(c.req.param('id') ?? '').first<any>(), owner = t.role === 'owner' && !t.viewing;
  const gone = () => fail('That tool is not there, or it is not shared with you.', 404);
  if (!tool || tool.status === 'removed') throw gone();
  // The owner opening a tool that isn't published (or is off) from the Tools list sees it as a preview of its newest
  // version (studio, 2026-12-19: the list opened /tools/<id> with no version and showed "not there").
  if (!want && owner && !isGuest(c.get('user')) && (!tool.live_version || tool.status !== 'on'))
    want = tool.live_version || (await t.db.prepare('SELECT id FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 1').bind(tool.id).first<any>())?.id || undefined;
  const vid = want || tool.live_version, preview = !!want && (want !== tool.live_version || tool.status !== 'on');
  if (preview ? !owner || isGuest(c.get('user')) : !mayOpen(t, tool)) throw gone();
  const v = await t.db.prepare('SELECT * FROM builder_versions WHERE id=? AND tool_id=?').bind(vid, tool.id).first<any>(); if (!v) throw gone();
  const looks = !preview && !byRole(t, tool) && levelOf(t.given, `tool:${tool.id}`) === 'look';   // let in to look: nothing they do in it is saved or sent
  return { t, tool, v, preview, owner, looks, touches: J(v.touches, { reads: [], drawers: [], proposes: [] }) as Touches };
}
/** What a version may touch, in plain words, for the owner to read before publishing. */
async function saysTouches(c: Context<Ctx>, x: Touches) {
  const { rows } = await visibleCategories(c), own = new Map(rows.map((r: any) => [`cat:${r.id}`, r.name as string]));
  const priv = x.reads.filter(r => PRIVATE_LISTS[r]).map(r => PRIVATE_LISTS[r]), K = KINDS;
  const strangers = x.site ? [...x.site.shows.map(s => `${s.label}: ${s.fields.join(', ').replace(/_/g, ' ')}${s.where ? ` (only where ${s.where})` : ''}`), ...(x.site.details.length ? [`Your ${x.site.details.map(d => DETAILS[d] ?? d).join(', ')}`] : []), ...(x.site.asks ? ['A form to send you a question. It lands in Follow-ups'] : [])] : [];
  const lists = rows.filter((r: any) => x.reads.includes(`cat:${r.id}`)).map((r: any) => ({ id: r.id, name: r.name, personal: r.keep_days != null, roles: r.visibility === 'shared' ? J(r.shared_roles, []) : [] }));
  return { lists, strangers, reads: x.reads.map(r => own.get(r) ?? CORE_SOURCES[r.slice(5)]?.label ?? 'A list that is gone'), keeps: x.drawers.map(d => d.replace(/_/g, ' ')), changes: x.proposes.map(p => K[p] ? `${K[p].verb} ${K[p].noun}` : p), uses: [...(x.uses ?? []).map(u => USES[u]).filter(Boolean), ...(x.feeds ?? []).map(f => `Show “${f.title}” from ${f.from}, got again every ${f.every}`), ...(x.looks ?? []).map(f => `Look up “${f.title}” in ${f.from}`)], sends: (x.sends ?? []).map(f => `${f.title} in ${f.from}`),
    warnings: [...(x.feeds?.length ? [`Everyone who can open it sees what comes back from ${[...new Set(x.feeds.map(f => f.from))].join(' and ')}, even without an account there. Check in the preview that it is fine to share.`] : []), ...(x.looks?.length || x.sends?.length ? [`Searching or changing ${[...new Set([...(x.looks ?? []), ...(x.sends ?? [])].map(f => f.from))].join(' and ')} only works for people whose role you let use it under Connections.`] : []), ...(priv.length ? [`It reads ${priv.join(', ')}. Only people whose role already sees them will see them in the tool.`] : []), ...(priv.length && x.drawers.length ? ['It also keeps its own records, which everyone who can open it can see. Check in the preview that it doesn’t save any of those amounts.'] : [])] };
}
builder.get('/tools/:id', async c => {
  const { t, tool, v, preview, owner, looks, touches } = await toolFor(c, c.req.query('v') || undefined);
  const site = siteOf(v), out: any = { site: !!site, tool: { id: tool.id, name: tool.name, about: tool.about, roles: owner ? J(tool.roles, []) : [], status: tool.status, live_version: tool.live_version, home: !!tool.home }, version: { id: v.id, n: v.n }, preview, owner, ...(looks ? { looks } : {}), uses: touches.uses ?? [], full: !!touches.full, code: site ? '' : v.js, css: v.css, me: { name: t.actor, role: t.role, timezone: t.company.timezone, today: localToday(t.company.timezone), company: t.company.name, currency: cur() } };
  if (site) { const b = await t.db.prepare('SELECT log FROM builder_builds WHERE id=?').bind(v.build_id).first<any>(), seen = coverOf(making({ status: 'ready', site: true }, J(b?.log, []))); if (seen) out.pic = `/api/ops/builder/builds/${v.build_id}/pic/${seen}`; }
  if (owner) {
    if (await neverOut(t, tool)) out.deletes = { typed: Number((await t.db.prepare('SELECT COUNT(*) n FROM builder_records WHERE tool_id=?').bind(tool.id).first<any>())?.n ?? 0) };
    out.about = { ...J(v.summary, {}), checks: J(v.checks, []), touches: { ...await saysTouches(c, touches), film: !!touches.uses?.includes('film'), given: touches.given?.length ? await saysGiven(c, touches.given) : null } };
    out.versions = (await t.db.prepare('SELECT id, n, created_at, published_at, published_by FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 30').bind(tool.id).all<any>()).results;
  }
  return c.json(out);
});
/** The website that is waiting for a record just saved, so the person who saved it is told and taken there. Owners only: nobody
 *  else can put it on. The newest version of each site is the one that is looked at. */
builder.get('/waits/:record', async c => {
  const t = asOwner(c, false); if (!sitesOn(c.env, t.company.id)) return c.json({ site: null }); const id = c.req.param('record'), r = await t.db.prepare('SELECT category_id FROM custom_records WHERE id=?').bind(id).first<any>(); if (!r) return c.json({ site: null });
  for (const v of (await t.db.prepare("SELECT v.*, b.name AS tool_name FROM builder_versions v JOIN builder_tools b ON b.id=v.tool_id WHERE b.status<>'off' AND v.n=(SELECT MAX(n) FROM builder_versions x WHERE x.tool_id=v.tool_id) ORDER BY v.created_at DESC").all<any>()).results) {
    if (!siteOf(v)?.shows.some(s => s.list === `cat:${r.category_id}`)) continue; const w = (await waiting(t, v)).find(x => x.row === id); if (w) return c.json({ site: { name: v.tool_name, to: `/tools/${v.tool_id}`, more: w.more, good: w.photos.filter(s => s.score >= 2).length } });
  }
  return c.json({ site: null });
});
/** A website: where to look at it for the next hour, and its pages as the records stand now. */
builder.post('/tools/:id/site', async c => {
  const { t, v, owner } = await toolFor(c, words((await c.req.json<any>().catch(() => ({}))).v, 80) || undefined); if (!owner) throw fail('Only an owner can look at a website before it is online.', 403);
  const { pages, problems } = await siteFiles(t, v), seen = new Map<string, number>(), first: { path: string; title: string; of?: number }[] = [];
  for (const p of pages) { const n = (seen.get(p.from) ?? 0) + 1; seen.set(p.from, n); if (n === 1) first.push({ path: p.path, title: (/<title>\s*([^<]*)/i.exec(p.html)?.[1] ?? p.path).replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim().slice(0, 90) }); }
  first.forEach((x, i) => { const n = [...seen.values()][i]; if (n > 1) x.of = n; });
  const waits = await waiting(t, v), slugs = new Map(waits.length ? (await t.db.prepare('SELECT id, slug FROM custom_categories').all<any>()).results.map((r: any) => [`cat:${r.id}`, String(r.slug)]) : []), listOf = (as: string) => siteOf(v)!.shows.find(s => s.as === as)!.list;
  return c.json({ at: `/api/site/${previewKey(c.env, t.company.id, v.id)}`, pages: first, of: pages.length, no_photo: await noPhoto(t, v), few_photos: await noPhoto(t, v, 2), waiting: waits.map(({ as, row, name, held, more, photos }) => ({ as, row, name, held, more, photos: photos.length, good: photos.filter(s => s.score >= 2).length, open: `/custom/${slugs.get(listOf(as))}?record=${encodeURIComponent(row)}` })), problems: problems.filter(x => !/^src\/photos\.json: no record in /.test(x)) });   // photos of something sold are just not used
});
/** Something new in the list, put on a site that is already made: its photos made ready as the next version, or, on the owner's
 *  word, shown without any. */
builder.post('/tools/:id/photos', async c => {
  const said = await c.req.json<any>(), { t, tool, v } = await siteTool(c, said.v); asOwner(c); siteStays(c); const w = (await waiting(t, v)).find(x => x.row === said.row && x.as === said.as); if (!w) throw fail('It is on the site already, or it isn’t in the list any more.', 409);
  if (!w.key) throw fail(`${w.name || 'That record'} has nothing in ${w.by.replace(/_/g, ' ')}, which is how the site tells them apart. Fill that in first.`, 409);
  if ((await listFor(t.db, siteOf(v)!.shows.find(s => s.as === w.as)!.list, localToday(t.company.timezone))).filter(r => String(w.by === '__id' ? r.id : r[w.by] ?? '') === w.key).length > 1) throw fail(`Two records have ${w.by.replace(/_/g, ' ')} ${w.key}. Change one first, or their photos would be mixed up.`, 409);
  if (said.without === true) {
    if (!w.held) throw fail('It is on the site already.', 409); const files = J(v.files, {} as Files), p = J(files['src/photos.json'], {}); p[w.as].of[w.key] = []; files['src/photos.json'] = JSON.stringify(p);
    await t.db.prepare('UPDATE builder_versions SET files=? WHERE id=?').bind(JSON.stringify(files), v.id).run(); return c.json({ ok: true });
  }
  const good = w.photos.filter(s => s.score >= 2).slice(0, EACH_MOST); if (!good.length) throw fail(w.photos.length ? `None of the photos of ${w.name} is good enough for the site. Take one again first.` : `There are no photos on ${w.name} yet. Add some to its record first.`, 409);
  await mayBuild(c, { tool_id: tool.id, why: '', cad: 0 }); if (!await hasAgreed(c.env, t.company.id)) { if (said.agree !== termsFor(c.env, c.get('tenant').company.id)) return c.json({ error: 'Read how building works and what it costs first.', terms: termsFor(c.env, c.get('tenant').company.id) }, 409); await agree(c.env, t, c.get('user')); } await sweep(t);
  const old = await t.db.prepare('SELECT ask, plan FROM builder_builds WHERE id=?').bind(v.build_id).first<any>(), plan = J(old?.plan, {}), had = (plan.files ?? []) as Given[], n = nextNumber(v, had), sizes = new Map((await t.db.prepare(`SELECT id, mime, bytes FROM files WHERE id IN (${good.map(() => '?').join(',')})`).bind(...good.map(s => s.ref)).all<any>()).results.map((r: any) => [String(r.id), r]));
  const files: Given[] = good.map((s, i) => ({ name: `picture${n + i}`, kind: 'picture', file: `record:${s.at}`, ref: s.ref, title: s.title, mime: String(sizes.get(s.ref)?.mime ?? 'image/jpeg'), size: Number(sizes.get(s.ref)?.bytes ?? 0) })), id = nid('bb'), now = nowIso(), x = siteOf(v)!, touches = J(v.touches, {} as Touches);
  const photos_of = { v: v.id, as: w.as, row: w.row, key: w.key, by: w.by, name: w.name, shots: good.map((s, i) => ({ name: files[i].name, shot: s.shot, score: s.score, problems: s.problems })) };
  await t.db.prepare("INSERT INTO builder_builds (id,tool_id,ask,status,plan,files,cap,created_by,created_user,created_at,updated_at) VALUES (?,?,?,'planned',?,?,?,?,?,?,?)").bind(id, tool.id, old?.ask ?? '', JSON.stringify({ ...plan, name: touches.name, about: touches.about, site: true, shows: x.shows, details: x.details, asks: !!x.asks, ...(x.asks_to ? { asks_to: x.asks_to } : {}), questions: [], files: [...had, ...files], wants: `Put ${w.name} on the site${w.more ? ' with its new photos' : ''}`, model: undefined, ready: undefined, photos_of }), v.files, PHOTOS_USD * 1e6, t.actor, c.get('user').id, now, now).run();
  try { await startBuild(c, t, await t.db.prepare('SELECT * FROM builder_builds WHERE id=?').bind(id).first<any>()); } catch (e) { await t.db.prepare("UPDATE builder_builds SET status='dropped', updated_at=? WHERE id=? AND status='planned'").bind(nowIso(), id).run(); throw e; }
  return c.json({ id });
});
/** Where the website is online, and the owner's own web host. */
const siteTool = async (c: Context<any>, v?: unknown) => { const x = await toolFor(c, words(v, 80) || undefined); if (!x.owner) throw fail('Only an owner decides what goes online.', 403); if (!siteOf(x.v)) throw fail('That is not a website.', 404); return x; };
builder.get('/tools/:id/online', async c => { const { t, tool } = await siteTool(c); return c.json(await onlineOf(c.env, t, tool.id, c.req.query('look') === '1')); });
/** Their own domain (builder/domain.ts): which ones there are, what pointing one here changes, the press that does it, and the way back. */
// `again`: the screen puts the sign-in button up beside what went wrong.
const signsAgain = async (c: Context<any>, f: () => Promise<Response>) => { try { return await f(); } catch (e: any) { if (!e?.again) throw e; return c.json({ error: e.message, again: true }, 409); } };
builder.get('/tools/:id/online/domain', async c => { const { t, tool } = await siteTool(c); return c.json(await domainsFor(c.env, t, tool.id)); });
builder.get('/tools/:id/online/domain/move', async c => { const { t, tool } = await siteTool(c); return signsAgain(c, async () => c.json(await movingOf(c.env, t, tool.id, words(c.req.query('name'), 253)))); });
builder.post('/tools/:id/online/domain', async c => { const b = await c.req.json<any>().catch(() => ({})), { t, tool } = await siteTool(c); asOwner(c, false); return signsAgain(c, async () => { const { point } = await pointAt(c.env, t, tool.id, { name: words(b.name, 253), front: words(b.front, 63), allow: words(b.allow, 40) || undefined }); return c.json(point ? { point } : await onlineOf(c.env, t, tool.id)); }); });
builder.delete('/tools/:id/online/domain', async c => { const { t, tool } = await siteTool(c); asOwner(c, false); return signsAgain(c, async () => { await backToFree(c.env, t, tool.id, c.req.query('old') === '1'); return c.json(await onlineOf(c.env, t, tool.id)); }); });
builder.post('/tools/:id/online', async c => {
  const b = await c.req.json<any>().catch(() => ({})), { t, tool, v } = await siteTool(c, b.v); asOwner(c, false); if (b.auto !== false) siteStays(c);
  if (typeof b.auto === 'boolean') { await setAuto(t, tool.id, b.auto); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${tool.name}: the website ${b.auto ? 'follows your records by itself' : 'no longer follows your records'}`, body: '', links: [] }); return c.json(await onlineOf(c.env, t, tool.id)); }
  if (b.asks_to !== undefined) { await setAsker(c.env, t, tool.id, words(b.asks_to, 80)); return c.json(await onlineOf(c.env, t, tool.id)); }
  // Asked again at the last moment: something may have sold, or a file changed, since it was built.
  const touches = J(v.touches, {} as Touches), found = await siteCheck(c, touches.site!.shows).catch(e => { console.error('site check', tool.id, e); throw fail('Your other lists and files could not be compared with the site just now, so nothing went online. Try again in a minute.', 503); });
  // What their old website said was read while planning. It counts until they answer, or change the price it disagreed with.
  const old = (J((await t.db.prepare('SELECT plan FROM builder_builds WHERE id=?').bind(v.build_id).first<any>())?.plan, {}) as Plan).checked?.doubts.filter(d => d.web) ?? [], today = localToday(t.company.timezone), money = (x: unknown) => String(x ?? '').replace(/[^\d.]/g, '');
  for (const d of old) { const s = touches.site!.shows.find((s: Show) => s.as === d.as), r = s && (await listFor(t.db, s.list, today)).find(r => String(r.id) === d.row); if (r && !found.doubts.some(x => x.row === d.row && x.kind === d.kind) && (d.kind === 'sold' || Object.values(r).some(x => money(x) === money(d.shows)))) found.doubts.push(d); }
  let shows = touches.site!.shows; for (const d of found.doubts) if (typeof b.answers?.[d.id] === 'boolean') shows = answer(shows, d, b.answers[d.id]);
  if (shows !== touches.site!.shows) { v.touches = JSON.stringify({ ...touches, site: { ...touches.site!, shows } }); await t.db.prepare('UPDATE builder_versions SET touches=? WHERE id=?').bind(v.touches, v.id).run(); }
  const left = open(shows, found.doubts); if (left.length) return c.json({ doubts: left });
  const { pick, ask } = await putOnline(c.env, t, v, { account: words(b.account, 40) || undefined, allow: words(b.allow, 300) || undefined, who: t.actor }); if (pick) return c.json({ pick }); if (ask) return c.json({ ask });
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${tool.name}, version ${v.n}, sent to the web`, body: 'Put on the company’s own Cloudflare account.', links: [] }); return c.json(await onlineOf(c.env, t, tool.id));
});
builder.delete('/tools/:id/online', async c => { const { t, tool } = await siteTool(c); asOwner(c, false); await goOffline(c.env, t, tool.id); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${tool.name} taken off the web`, body: 'The website is still here and can go back up.', links: [] }); return c.json(await onlineOf(c.env, t, tool.id)); });
/** The finished site, for the owner to keep or put on a web host of their own. */
builder.get('/tools/:id/site.zip', async c => {
  const { t, tool, v, owner } = await toolFor(c, c.req.query('v') || undefined); if (!owner) throw fail('Only an owner can download the website.', 403);
  return new Response(new Blob(await zipSite(c.env, t, v, siteOf(v)?.asks ? formAt(c.env, t, tool.id) : '#') as any), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${tool.name.replace(/[^\w -]/g, '').trim().slice(0, 60) || 'website'}.zip"`, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } });
});
/** The company's own look, for a video a tool makes in its name: what is on its invoices and pages already. */
builder.get('/tools/:id/brand', async c => { const { t } = await toolFor(c, c.req.query('v') || undefined); return c.json(brandOf(t.company.name, t.settings)); });
/** One of the owner's own files in a video, by the plain name the video knows it by. Two questions every time: was this version
 *  given it, and may this person open it in Files right now. */
builder.post('/tools/:id/file', async c => {
  const b = await c.req.json<any>(), { t, owner, touches } = await toolFor(c, b.v || undefined), art = (touches.drawn ?? []).find(x => x.name === b.name), g = art ?? (touches.given ?? []).find(x => x.name === b.name); if (!g) throw fail('This tool was not given that.', 403);
  if (!art && !await givenFor(c, g))   // one drawn for the tool is part of the tool: who may open it was just checked
    throw fail(shutSays(owner, g, !!touches.uses?.includes('film')), 403);
  await paced(c.env, `given-u:${c.get('user').id}`, 3000, 'files opened by one person');   // a home page of tools opens a few each
  const f = await openGiven(c.env, t.db, g);
  return new Response(f.body as any, { headers: { 'content-type': g.mime, 'content-length': String(f.size), 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } });
});
/** Would saving this video in that folder show the files in it to somebody who can't open them? For the warning in the save box. */
builder.get('/tools/:id/wider', async c => { const { touches } = await toolFor(c, c.req.query('v') || undefined); return c.json({ wider: touches.given?.length ? await widerThan(c, touches.given, String(c.req.query('folder') ?? '')) : false }); });
/** A list the tool was given, read through the same route its own screen uses with this person's sign-in, so every role rule
 *  runs. Only the fields named in the catalogue are handed over. */
builder.get('/tools/:id/read', async c => {
  const { t, tool, touches } = await toolFor(c, c.req.query('v') || undefined), s = String(c.req.query('source') ?? '');
  if (!touches.reads.includes(s)) throw fail('This tool was not given that list.', 403);
  const core = s.startsWith('core:') ? CORE_SOURCES[s.slice(5)] : null, path = s.startsWith('cat:') ? `/api/ops/custom/rows/${encodeURIComponent(s.slice(4))}` : corePath(s.slice(5), localToday(t.company.timezone));
  if (!path || (s.startsWith('core:') && !core)) throw fail('That list is gone.', 404);
  // An owner who shared the tool with this person may have said it can show them this one (given.ts). It is read for the tool, never opened.
  const out = t.role === 'customer', ref = core ? s : `list:${s.slice(4)}`, lent = t.role !== 'owner' && (core ? lendable(s, out) && showsInside(t.given, `tool:${tool.id}`, s) : showsInside(t.given, `tool:${tool.id}`, ref) || isShown(t.given, ref));
  const r = await inside(c, path, lent), j = await r.json().catch(() => ({})) as any;
  // Not for this role is an ordinary answer the tool handles, not a fault, so it doesn't come back as a failed request.
  if (r.status === 403 || r.status === 404) return c.json({ closed: 'Your role can’t see that list.' });
  if (!r.ok) throw fail(j.error ?? 'That list could not be read.', r.status);
  if (!core) return c.json({ rows: out ? (j.rows ?? []).map(({ _by, ...x }: any) => x) : j.rows ?? [], links: j.links ?? [] });   // links: which of its fields hold web addresses, so the tool may open those (Builder.tsx)
  const keys = ['id', ...core.fields.map(f => f.key)];
  let rows = coreRows(s.slice(5), j);
  // Another customer's special price is nobody else's to see.
  if (out && s === 'core:rental_items') rows = rows.map(({ not_free_why, ...x }: any) => x);   // why one is out can name who has it
  if (out && s === 'core:price_book') { const me = t.customerId ? (await t.db.prepare('SELECT name FROM customers WHERE id=?').bind(t.customerId).first<any>())?.name : null; rows = rows.filter((x: any) => x.customer === 'Standard' || !!me && x.customer === me); }
  return c.json({ rows: rows.map((x: any) => Object.fromEntries(keys.filter(k => x[k] !== undefined).map(k => [k, x[k]]))) });
});
/** Outside the company's records: a web question, share prices, pictures read into rows, or text the AI
 *  writes from what the tool hands over. Only what this version was
 *  published with, only for someone whose AI access allows it, and counted with the month's builder use. Nothing is kept. */
builder.post('/tools/:id/use', async c => {
  const b = await c.req.json<any>(), { t, tool, v, looks, touches } = await toolFor(c, b.v || undefined); noGuest(c);
  const what = String(b.what ?? ''), me = c.get('user').id; if (!USES[what] || what === 'files' || what === 'film' || !(touches.uses ?? []).includes(what)) throw fail('This tool was not given that.', 403);
  if (t.viewing) throw fail('You are looking at this as someone else, so it can’t look anything up.', 403);
  if (looks && what !== 'web' && what !== 'prices') throw onlyLooks();
  const outside = what === 'web' || what === 'prices', p = await (await inside(c, '/api/ops/ai-policy/me')).json().catch(() => ({})) as any;
  if (!p.enabled || (outside && !p.areas?.includes('web'))) throw fail(what === 'write' ? 'Your administrator has turned the AI off for your account, so it can’t write. Type it in instead.' : what === 'scan' ? 'Your administrator has turned the AI off for your account, so it can’t read pictures. Type it in instead.' : 'Your administrator has turned web lookups off for your account. Type it in instead.', 403);
  await trialLeft(c);
  const today = localToday(t.company.timezone), m = newMeter(), room = (n: number) => webRoom(c.env, me, n), scope = webScope(t.settings);
  // A built tool runs without anyone there to press Search, so 'ask first' and 'off' both keep it off the web.
  if (outside && (scope.mode === 'off' || scope.mode === 'ask')) throw fail(scope.mode === 'off' ? 'Your owner has turned web search off.' : `Your owner asks before the web is searched, so tools can’t look things up on their own. Ask in ${AGENT} instead.`, 403);
  try {
    if (what === 'prices') return c.json({ value: await webPrices(c.env, m, today, readWants(b.symbols), room, { model: TOOL_MODEL }, scope.sites) });
    if (what === 'web') { await room(1); return c.json({ value: await webLookup(c.env, m, today, b.question, { model: TOOL_MODEL }, scope.sites) }); }
    if (what === 'write') return c.json({ value: await writeText(c.env, m, today, b, { user: me, tool: `${t.company.id}:${tool.id}` }, TOOL_MODEL) });
    await paced(c.env, `scan-u:${me}`, 300, 'pictures read for one person');
    return c.json({ value: await scanRows(c.env, m, today, b.photos, b.about, b.fields, { model: TOOL_MODEL }) });
  } catch (e: any) { throw e.status ? e : fail('The AI did not answer just now. Try again in a minute.', 503); }
  finally { await used(t.db, monthOf(t), v.build_id, micro(m.usd), `${what}: ${tool.name}`).catch(e => console.error('builder use', e)); }
});
/** What a linked tool last answered. Only a feed this version was published with, always the request the owner read. */
builder.get('/tools/:id/feed', async c => {
  const { t, tool, touches } = await toolFor(c, c.req.query('v') || undefined), f = (touches.feeds ?? []).find(x => x.name === c.req.query('name')); if (!f) throw fail('This tool was not given that.', 403);
  // A demo visitor sees what is kept. Their clicks never go out to another company's service.
  return c.json(await readFeed(c.env, t, tool, f, c.req.query('again') === '1' && !isGuest(c.get('user')) && !t.viewing && t.role !== 'customer'));
});
builder.post('/tools/:id/picture', async c => {
  const b = await c.req.json<any>(), { t, tool, touches } = await toolFor(c, b.v || undefined), f = (touches.feeds ?? []).find(x => x.name === b.name); if (!f) throw fail('This tool was not given that.', 403);
  return c.json({ src: await feedPicture(c.env, t, tool, f, String(b.url ?? '')) });
});
/** A video an answer points at, passed along as it arrives. The type is what the bytes are, never what the service says. */
builder.post('/tools/:id/video', async c => {
  const b = await c.req.json<any>(), { t, tool, touches } = await toolFor(c, b.v || undefined), u = c.get('user'); noGuest(c); if (t.viewing) throw fail('You are looking at this as someone else, so it can’t fetch anything.', 403);
  const url = String(b.url ?? ''), from = await mediaFrom(c.env, t, u, tool, touches, b.name, url, b.pass);
  await paced(c.env, `video-u:${u.id}`, 200, 'videos opened by one person');
  const m = await getMedia(c.env, url, from, WATCH_MAX); if (!m.video) { m.body.cancel().catch(() => 0); throw fail(`What ${from} has at that address is a picture, not a video.`, 415); }
  return new Response(m.body as any, { headers: { 'content-type': m.mime, 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } });
});
/** Keep a video or picture an answer points at in a company folder. The person pressed Save in Ops' own box and picked the
 *  folder there; the tool only asks. Never from a preview. */
builder.post('/tools/:id/keep', async c => {
  const b = await c.req.json<any>(), { t, tool, preview, looks, touches } = await toolFor(c, b.v || undefined), u = c.get('user'); noGuest(c); if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be saved.', 403); if (looks) throw onlyLooks();
  if (!(touches.uses ?? []).includes('files')) throw fail('This tool was not given that.', 403); if (preview) throw fail('This is a preview, so nothing is saved. Publish the tool first.', 409);
  const url = String(b.url ?? ''), from = await mediaFrom(c.env, t, u, tool, touches, b.name, url, b.pass), { f } = await folderCtx(c as any, String(b.folder ?? ''), 'edit');
  await paced(c.env, `keep-u:${u.id}`, 200, 'files saved by one person');
  const m = await getMedia(c.env, url, from, FILE_MAX), title = words(b.title, 150).replace(/[\u0000-\u001f<>"\\/]/g, ' ').replace(/\.(mp4|mov|webm|png|jpe?g|webp|gif)$/i, '').trim() || (m.video ? 'Video' : 'Picture');
  const kept = await keepStream(c.env, t, m.mime, m.body), id = await putInFolder(t, u, f.id, kept.id, `${title}.${m.ext}`, `From ${from}, saved with ${tool.name}.`);
  return c.json({ id, name: `${title}.${m.ext}`, folder: f.name, detail: sizeWords(kept.bytes), opens: `/files?in=${encodeURIComponent(`folder:${f.id}`)}` });
});
/** A lookup with values the person typed, made as that person: their role must be one the owner let use the link. */
builder.post('/tools/:id/look', async c => {
  const b = await c.req.json<any>(), { t, touches } = await toolFor(c, b.v || undefined); noGuest(c); if (t.viewing) throw fail('You are looking at this as someone else, so it can’t look anything up.', 403);
  const f = (touches.looks ?? []).find(x => x.name === b.name); if (!f) throw fail('This tool was not given that.', 403);
  const value = (await outsideData(c.env, t.company.id, t.role, c.get('user'), f.link, f.part, b.send)).data;
  return c.json({ value, passes: passes(c.env.MAIL_TOKEN_KEY, { company: t.company.id, user: c.get('user').id, link: f.link }, value) });
});
/** A change in a linked tool, prepared word for word. It goes out through POST /api/ops/outside/do/:id when they confirm, and
 *  never from a preview: the other service is real, so a preview only shows what would be sent. */
builder.post('/tools/:id/send', async c => {
  const b = await c.req.json<any>(), { t, preview, looks, touches } = await toolFor(c, b.v || undefined); noGuest(c); if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be sent.', 403); if (looks) throw onlyLooks();
  const f = (touches.sends ?? []).find(x => x.name === b.name); if (!f) throw fail('This tool was not given that.', 403);
  const x = await outsidePrepare(c.env, t.company.id, t.role, c.get('user'), f.link, f.part, b.send, preview, '', c);
  return c.json({ ...x, preview });
});
const drawerOf = (x: Touches, d: unknown) => { const n = String(d ?? ''); if (!x.drawers.includes(n)) throw fail('This tool was not given that drawer.', 403); return n; };
const onlyLooks = () => fail('You can look at this tool. Ask an owner if you need to change something in it.', 403), OWN = (t: Tenant) => CREW.includes(t.role) || t.role === 'customer';   // these change only what they saved themselves
const recOut = (r: any, me: string) => ({ id: r.id, data: J(r.data, {}), by: r.by_name, at: r.updated_at, mine: r.by_user === me });
/** Somebody outside sees what they typed into a tool themselves, and what the team typed when an owner said so. Never what another
 *  customer did, or anybody who has left: whose it was can't be told any more. */
async function theirOwn(c: Context<Ctx>, tool: string, me: string): Promise<{ sql: string; args: string[] }> {
  const t = c.get('tenant'); if (t.role !== 'customer') return { sql: '', args: [] };
  const team = showsInside(t.given, `tool:${tool}`, SAVED) ? (await c.env.DB.prepare("SELECT user_id FROM memberships WHERE company_id=? AND role<>'customer'").bind(t.company.id).all<any>()).results.map(r => r.user_id as string) : [], who = [me, ...team];
  return { sql: ` AND by_user IN (${who.map(() => '?').join(',')})`, args: who };
}
builder.get('/tools/:id/records', async c => {
  const { t, tool, preview, touches } = await toolFor(c, c.req.query('v') || undefined), d = drawerOf(touches, c.req.query('drawer')), me = t.viewing ? t.viewingUser ?? '' : c.get('user').id, only = await theirOwn(c, tool.id, me);
  const rows = (await t.db.prepare(`SELECT * FROM builder_records WHERE tool_id=? AND preview=? AND drawer=?${only.sql} ORDER BY updated_at DESC LIMIT ${ROWS}`).bind(tool.id, preview ? 1 : 0, d, ...only.args).all<any>()).results;
  return c.json({ rows: rows.map(r => recOut(r, me)) });
});
builder.post('/tools/:id/records', async c => {
  const b = await c.req.json<any>(), { t, tool, preview, looks, touches } = await toolFor(c, b.v || undefined); noGuest(c);
  if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be saved.', 403);
  if (looks) throw onlyLooks();
  const d = drawerOf(touches, b.drawer), me = c.get('user').id, now = nowIso(), p = preview ? 1 : 0;
  if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) throw fail('There is nothing to save.'); const data = JSON.stringify(b.data); if (data.length > BIG) throw fail('That is too much for one record.');
  if (b.id) {
    const cur = await t.db.prepare('SELECT * FROM builder_records WHERE id=? AND tool_id=? AND preview=? AND drawer=?').bind(String(b.id), tool.id, p, d).first<any>(); if (!cur) throw fail('That record is gone.', 404);
    if (OWN(t) && cur.by_user !== me) throw fail(`${cur.by_name || 'Someone else'} saved that. Ask them or the office to change it.`, 403);
    if (!preview) await keepVersion(t.db, 'builder_records', cur.id, 'edit', t.actor);
    await t.db.prepare('UPDATE builder_records SET data=?, updated_at=? WHERE id=?').bind(data, now, cur.id).run();
    return c.json({ row: recOut({ ...cur, data, updated_at: now }, me) });
  }
  if (Number((await t.db.prepare('SELECT COUNT(*) n FROM builder_records WHERE tool_id=? AND preview=? AND drawer=?').bind(tool.id, p, d).first<any>())?.n) >= KEPT) throw fail('This tool is holding as many records as it can.');
  const row = { id: nid('br'), data, by_user: me, by_name: t.actor, updated_at: now };
  await t.db.prepare('INSERT INTO builder_records (id,tool_id,drawer,preview,data,by_user,by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(row.id, tool.id, d, p, data, me, t.actor, now, now).run();
  return c.json({ row: recOut(row, me) });
});
builder.post('/tools/:id/records/remove', async c => {
  const b = await c.req.json<any>(), { t, tool, preview, looks, touches } = await toolFor(c, b.v || undefined); noGuest(c);
  if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be removed.', 403);
  if (looks) throw onlyLooks();
  const d = drawerOf(touches, b.drawer), cur = await t.db.prepare('SELECT * FROM builder_records WHERE id=? AND tool_id=? AND preview=? AND drawer=?').bind(String(b.id ?? ''), tool.id, preview ? 1 : 0, d).first<any>(); if (!cur) throw fail('That record is gone.', 404);
  if (OWN(t) && cur.by_user !== c.get('user').id) throw fail(`${cur.by_name || 'Someone else'} saved that. Ask them or the office to remove it.`, 403);
  if (!preview) await keepVersion(t.db, 'builder_records', cur.id, 'remove', t.actor);
  await t.db.prepare('DELETE FROM builder_records WHERE id=?').bind(cur.id).run();
  return c.json({ ok: true });
});
/** A tool asks for a change to a real record. It is prepared here within the person's own role and shown to them with
 *  Confirm; the press goes through POST /api/ask/change/:id like any change from Ask. In a preview nothing is kept. */
builder.post('/tools/:id/propose', async c => {
  const b = await c.req.json<any>(), { t, preview, looks, touches } = await toolFor(c, b.v || undefined); noGuest(c);
  if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be changed.', 403);
  if (looks) throw onlyLooks();
  const kind = String(b.kind ?? ''); if (!touches.proposes.includes(kind)) throw fail('This tool was not given that change.', 403);
  const input = { change: kind, record: words(b.record, 200), fields: b.fields && typeof b.fields === 'object' && !Array.isArray(b.fields) ? b.fields : {} }, user = c.get('user');
  if (preview) { const p = await prepare(t, 'ask', user.id, input, listsOf(c)); return c.json({ preview: true, title: p.title, lines: p.lines }); }
  return c.json({ ...(await keepChange(c, t, user, 'ask', input)), preview: false });
});

builder.post('/tools/:id/publish', async c => {
  const t = asOwner(c, false), b = await c.req.json<any>(), { tool, v } = await toolFor(c, String(b.v ?? '') || undefined); if (siteOf(v)) throw fail('A website isn’t a tool for your team, so there is nothing to publish here. Press Put it online, or download it.', 409);
  const roles = [...new Set((Array.isArray(b.roles) ? b.roles : []).map(String))].filter(r => CAN_OPEN.includes(r as string)), was = tool.live_version;
  const x = J(v.touches, {}), now = nowIso();
  // A list from sign-up is its owner's alone, so a tool that reads it opens empty for everybody else. The owner ticks which of
  // them these roles may see (2026-12-24, a gym's coach could open the board and not the members). Only lists this version reads.
  const share = new Set((Array.isArray(b.share) ? b.share : []).map(String)), lists = share.size && roles.length ? (await visibleCategories(c)).rows.filter((r: any) => share.has(r.id) && (x.reads ?? []).includes(`cat:${r.id}`)) : [];
  for (const l of lists) {
    const had = l.visibility === 'shared' ? J(l.shared_roles, []) as string[] : [], all = [...new Set([...had, ...roles])]; if (all.length === had.length) continue;
    await keepVersion(t.db, 'custom_categories', l.id, 'edit', t.actor, `Shared for ${tool.name}`);
    await t.db.prepare("UPDATE custom_categories SET visibility='shared', shared_roles=?, updated_at=? WHERE id=?").bind(JSON.stringify(all), now, l.id).run();
  }
  await keepVersion(t.db, 'builder_tools', tool.id, 'edit', t.actor, `Version ${v.n} published`);
  await t.db.prepare("UPDATE builder_tools SET live_version=?, roles=?, status='on', home=?, name=?, about=?, updated_at=? WHERE id=?").bind(v.id, JSON.stringify(roles), b.home === undefined ? Number(tool.home ?? 0) : b.home ? 1 : 0, words(b.name, 40) || x.name || tool.name, x.about || tool.about, now, tool.id).run();
  await t.db.prepare('UPDATE builder_versions SET published_at=?, published_by=? WHERE id=?').bind(now, t.actor, v.id).run();
  return c.json({ ok: true, live: v.id, was });
});
builder.post('/tools/:id/off', async c => {
  const t = asOwner(c, false), tool = await t.db.prepare("SELECT * FROM builder_tools WHERE id=? AND status<>'removed'").bind(c.req.param('id')).first<any>(); if (!tool) throw fail('That tool is not there.', 404);
  await keepVersion(t.db, 'builder_tools', tool.id, 'edit', t.actor, 'Turned off');
  await t.db.prepare("UPDATE builder_tools SET status='off', updated_at=? WHERE id=?").bind(nowIso(), tool.id).run(); return c.json({ ok: true });
});
/** Delete a tool nobody but its owners ever had. One that was published, even once, is turned off instead: people worked in it.
 *  It goes the way every removed record goes here: out of sight for everyone at once, with a way back for owners in Removed
 *  records. What was typed into it and its versions go and come back with it. The rows stay marked, never dropped, so what its
 *  building cost stays on the books and deleting a first tool never opens another one in the free days. */
const neverOut = async (t: Tenant, tool: any) => !tool.live_version && !await t.db.prepare("SELECT 1 x FROM builder_versions WHERE tool_id=? AND published_at<>'' LIMIT 1").bind(tool.id).first();
builder.delete('/tools/:id', async c => {
  const t = asOwner(c, false); await sweep(t);
  const tool = await t.db.prepare("SELECT * FROM builder_tools WHERE id=? AND status<>'removed'").bind(c.req.param('id')).first<any>(); if (!tool) throw fail('That tool is not there.', 404);
  if (!await neverOut(t, tool)) throw fail(`${tool.name} has been published, so people may have work in it. Turn it off instead.`, 409);
  const kept = await keepVersion(t.db, 'builder_tools', tool.id, 'remove', t.actor, 'Never published');
  // Asked again in the one statement that does it: somebody may have published it, or started a change, since this page opened.
  const r = await t.db.prepare("UPDATE builder_tools SET status='removed', updated_at=? WHERE id=? AND status<>'removed' AND live_version='' AND NOT EXISTS (SELECT 1 FROM builder_builds b WHERE b.tool_id=builder_tools.id AND b.status IN ('planning','running')) RETURNING id").bind(nowIso(), tool.id).first();
  if (!r) { await t.db.prepare('DELETE FROM record_versions WHERE id=?').bind(kept).run(); throw fail(`${AGENT} is working on a change to it, or it was just published. Stop the change first, then delete it.`, 409); }
  await t.db.prepare('DELETE FROM builder_feeds WHERE tool_id=?').bind(tool.id).run();   // got again if it comes back
  return c.json({ ok: true, undo: kept });
});
/** Ask for a change to a tool: a new build from the newest version's code. What people use now stays as it is. */
builder.post('/tools/:id/change', async c => {
  const t = asOwner(c), said = await c.req.json<any>(), wants = askText(said.wants); if (wants.length < 6) throw fail('Say what should change.'); await mayBuild(c, { tool_id: c.req.param('id'), why: '', cad: 0 });
  const v = await t.db.prepare("SELECT * FROM builder_versions WHERE tool_id=? AND EXISTS (SELECT 1 FROM builder_tools x WHERE x.id=tool_id AND x.status<>'removed') ORDER BY n DESC LIMIT 1").bind(c.req.param('id')).first<any>(); if (!v) throw fail('That tool is not there.', 404); if (siteOf(v)) siteStays(c);
  const old = await t.db.prepare('SELECT ask, plan FROM builder_builds WHERE id=?').bind(v.build_id).first<any>(), id = nid('bb'), now = nowIso();
  // With a service linked, the change may need something from it that the plan doesn't have: that is looked at first, and shown.
  const asks = !siteOf(v) && (await askLinks(c.env, t.company.id, 'owner')).length > 0;
  await t.db.prepare("INSERT INTO builder_builds (id,tool_id,ask,status,plan,files,cap,created_by,created_user,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id, v.tool_id, old?.ask ?? wants, asks ? 'planning' : 'planned', JSON.stringify({ name: J(v.touches, {}).name, about: J(v.touches, {}).about, ...J(old?.plan, {}), ...(siteOf(v) ? { shows: siteOf(v)!.shows, details: siteOf(v)!.details } : {}), questions: [], since: await changesSo(t.db, v.tool_id), wants, model: undefined, ready: undefined, photos_of: undefined, adds: undefined, replan: undefined, restarts: undefined }), v.files, BUILD_USD * 1e6, t.actor, c.get('user').id, now, now).run();
  if (asks) await planInBackground(c, id, old?.ask ?? wants, '');
  return c.json({ id, ...await nearly(c) });
});
