// Confirm the load before leaving, and suggestions for what to send (Mac app review findings 12a and 12b).
// - Each thing on the load list is ticked by hand, by typing or scanning its tag, or after a photo check.
// - Photo check: the team photographs the load and the AI says which listed things it can see. It never ticks
//   anything itself: a person does.
// - Confirm: a person confirms the load. Anything not ticked is named as left behind, with a reason, and the office
//   is told. The confirmation is on the job's story.
// - Suggest: what went out on past jobs like this one (same site, same customer, same kind of vehicle), with what is
//   in and on the shelf now. Every reason comes from a record. The AI can also read the job's scope and pick from
//   the company's own equipment and stock; those are marked as AI suggestions. Office adds each one by hand.
import type { Env } from '../env';
import { keepVersion } from './versions';
import { need, can, companyContext, type Tenant, isCrew } from './tenant';
import { loadout, loadoutFor, clashesFor } from './loadout';
import { logEvent } from './timeline';
import { notifyDispatch } from '../sms';
import { claude, newMeter } from '../ai';
import { isImageDataUrl, fileBase64 } from '../files';
import { saveAttachments, attachmentsFor, attachmentFile, filesOf, dropFiles } from './attach';
import { utcToLocal } from './safety';
import { PRODUCT } from '../brand.ts';

const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const parse = (s: string) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const label = (i: any) => `${i.kind === 'item' && i.qty !== 1 ? `${i.qty % 1 ? i.qty : Math.round(i.qty)} x ` : ''}${i.name ?? ''}`;
const FILES = '/api/ops/loadout/check-file';
type L = Awaited<ReturnType<typeof loadoutFor>>;

/** Staff on the booking, or the owner and schedulers. Office can read a load, not confirm it. */
async function mayCheck(t: Tenant, bookingId: string) {
  if (can(t.role, 'book')) return;
  if (isCrew(t.role) && t.personId && await t.db.prepare('SELECT 1 FROM crew WHERE booking_id=? AND person_id=?').bind(bookingId, t.personId).first()) return;
  throw fail('Only the team on this booking or the office can check the load.', 403);
}
const going = (l: L) => l.items.filter(i => i.status !== 'returned');

/** The load's confirmation state for the screen: the last confirmation, whether the list changed since, the last photo check. */
export async function checkState(t: Tenant, l: L) {
  const rows = (await t.db.prepare('SELECT id, kind, author, at, result, note FROM load_checks WHERE booking_id=? ORDER BY at DESC LIMIT 12').bind(l.booking.id).all<any>().then(r => r.results).catch(() => [] as any[]));
  const c = rows.find(r => r.kind === 'confirm'), p = rows.find(r => r.kind === 'photo');
  const tz = t.company.timezone; const items = going(l);
  const att = p ? await attachmentsFor(t, 'load', [p.id], FILES).catch(() => ({} as Record<string, any[]>)) : {};
  const mine = can(t.role, 'book') || (isCrew(t.role) && !!t.personId && l.crew.some(x => x.person_id === t.personId));
  return {
    canCheck: mine && items.length > 0,
    checked: items.filter(i => i.checked_at).length, total: items.length,
    confirm: c ? { id: c.id, by: c.author, at: c.at, local: utcToLocal(c.at, tz).slice(0, 16), note: c.note, ...parse(c.result), changed: items.some(i => i.created_at > c.at || i.updated_at > c.at) } : null,
    photo: p ? { id: p.id, by: p.author, at: p.at, local: utcToLocal(p.at, tz).slice(0, 16), ...parse(p.result), photos: att[p.id] ?? [] } : null,
  };
}
const view = async (t: Tenant, bookingId: string) => { const l = await loadoutFor(t.db, bookingId); return { ...l, canEdit: can(t.role, 'book'), me: t.personId, check: await checkState(t, l) }; };

/** Tick or untick one thing on the list. */
loadout.post('/items/:id/check', async c => {
  const t = need(c, 'ops.read'); const b = await c.req.json<{ on?: boolean }>().catch(() => ({} as any));
  if (!can(t.role, 'book') && !isCrew(t.role)) throw fail('Only the team on this booking or the office can check the load.', 403);
  const i = await t.db.prepare('SELECT id, booking_id, status FROM loadout_items WHERE id=?').bind(c.req.param('id')).first<any>(); if (!i) throw fail('Not found', 404);
  await mayCheck(t, i.booking_id); if (i.status === 'returned') throw fail('That is already back in.');
  const on = b.on !== false; const now = nowIso();
  await t.db.prepare('UPDATE loadout_items SET checked_at=?, checked_by=?, checked_via=?, updated_at=? WHERE id=?').bind(on ? now : '', on ? t.actor : '', on ? 'tick' : '', now, i.id).run();
  return c.json(await view(t, i.booking_id));
});

/** Tick several at once after a photo check: the person chooses which, the AI never does. */
loadout.post('/booking/:id/check', async c => {
  const t = need(c, 'ops.read'); const id = c.req.param('id'); await mayCheck(t, id);
  const b = await c.req.json<{ ids?: string[]; via?: string }>(); const l = await loadoutFor(t.db, id); const now = nowIso();
  const ids = (Array.isArray(b.ids) ? b.ids.map(String) : []).filter(x => going(l).some(i => i.id === x)); if (!ids.length) throw fail('Pick what to tick.');
  await t.db.batch(ids.map(x => t.db.prepare('UPDATE loadout_items SET checked_at=?, checked_by=?, checked_via=?, updated_at=? WHERE id=?').bind(now, t.actor, b.via === 'photo' ? 'photo' : 'tick', now, x)));
  return c.json(await view(t, id));
});

/** Type or scan a tag: the thing with that code on this load is ticked. A tag that is not on the load says so. */
loadout.post('/booking/:id/scan', async c => {
  const t = need(c, 'ops.read'); const id = c.req.param('id'); await mayCheck(t, id);
  const b = await c.req.json<{ code?: string }>(); const code = String(b.code ?? '').trim().replace(/^.*\/t\//, '').toUpperCase().slice(0, 40); if (!code) throw fail('Type or scan the tag code.');
  const l = await loadoutFor(t.db, id);
  const hit = going(l).find(i => (i.kind === 'asset' && String(i.code ?? '').toUpperCase() === code) || (i.kind === 'unit' && String(i.name ?? '').toUpperCase() === code));
  if (!hit) {
    const a = await t.db.prepare('SELECT name FROM assets WHERE UPPER(code)=?').bind(code).first<any>();
    throw fail(a ? `${a.name} (${code}) is not on this load. Ask the office to add it, or leave it behind.` : `No tag ${code} is on this load.`, 404);
  }
  const now = nowIso();
  await t.db.prepare('UPDATE loadout_items SET checked_at=?, checked_by=?, checked_via=?, updated_at=? WHERE id=?').bind(now, t.actor, 'scan', now, hit.id).run();
  return c.json({ ...(await view(t, id)), scanned: hit.name });
});

/** Photo check: up to four photos of the load. The AI says what it can see from the list; nothing is ticked. */
loadout.post('/booking/:id/photo-check', async c => {
  const t = need(c, 'ops.read'); const id = c.req.param('id'); await mayCheck(t, id); if (t.viewing) throw fail('Previewing another role: switch back to run a photo check.', 403);
  const b = await c.req.json<{ photos?: unknown[] }>(); const photos = (Array.isArray(b.photos) ? b.photos : []).filter(isImageDataUrl).slice(0, 20);
  if (!photos.length) throw fail('Add a photo of the load.');
  const l = await loadoutFor(t.db, id); const items = going(l); if (!items.length) throw fail('Nothing is on this load list yet.');
  const cid = nid('lc'); const now = nowIso();
  await t.db.prepare('INSERT INTO load_checks (id,booking_id,job_id,kind,person_id,author,at,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(cid, id, l.booking.job_id, 'photo', t.personId ?? null, t.actor, now, now).run();
  try {
    await saveAttachments(c.env, t, c.get('user').id, 'load', cid, photos.map((data, i) => ({ kind: 'photo', data, name: `Load photo ${i + 1}` })));
    const files = (await t.db.prepare(`SELECT file_id FROM attachments WHERE owner='load' AND owner_id=? ORDER BY created_at, id`).bind(cid).all<any>()).results;
    const content: any[] = [];
    for (const f of files) { const x = await fileBase64(c.env, t.db, f.file_id); if (x) content.push({ type: 'image', source: { type: 'base64', media_type: x.mime, data: x.data } }); }
    if (!content.length) throw fail('Those photos did not come through. Try again.');
    content.push({ type: 'text', text: `These photos show what a team has loaded on vehicle ${l.booking.unit_no} before leaving for a job.\nThe load list the office asked for:\n${items.map(i => `[${i.id}] ${label(i)}${i.code ? ` (tag ${i.code})` : ''}${i.kind === 'unit' ? ' (a vehicle or trailer)' : i.kind === 'item' ? ' (parts or supplies)' : ' (equipment)'}`).join('\n')}\n\nFor every line on the list, say whether you can see it in the photos, and call the load_check tool once.` });
    const meter = newMeter();
    const r = await claude(c.env, meter, 'sr-opus', {
      max_tokens: 1200,
      system: `You help someone in the field at ${companyContext(t.company.name, t.settings)}\ncheck a vehicle's load against the list the office sent. Look only at the photos. For each listed line answer seen "yes" only when the thing is clearly in a photo (a readable tag or an unmistakable match), "no" when the photos clearly show the area it would be in and it is not there, and "unsure" otherwise. Quantities you cannot count are "unsure". Give a short plain reason for each, naming what you see. List under extra anything clearly loaded that is not on the list. Never guess. You always answer by calling the load_check tool.`,
      tools: [{ name: 'load_check', description: 'What the photos show against the load list', input_schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, seen: { type: 'string', enum: ['yes', 'no', 'unsure'] }, note: { type: 'string' } }, required: ['id', 'seen', 'note'] } }, extra: { type: 'array', items: { type: 'string' } } }, required: ['items'] } }],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content }],
    });
    const x = r.content.find((p: any) => p.type === 'tool_use')?.input; if (!x) throw fail('The photo check did not come back. Try again, or tick the list by hand.');
    const by = new Map<string, any>((x.items ?? []).map((i: any) => [String(i.id), i]));
    const result = { items: items.map(i => ({ id: i.id, name: label(i), seen: ['yes', 'no'].includes(by.get(i.id)?.seen) ? by.get(i.id).seen : 'unsure', note: String(by.get(i.id)?.note ?? 'Not mentioned.').slice(0, 240) })), extra: (x.extra ?? []).map((s: any) => String(s).slice(0, 160)).filter(Boolean).slice(0, 6), cost: Math.round(meter.usd * 10000) / 10000 };
    await t.db.prepare('UPDATE load_checks SET result=? WHERE id=?').bind(JSON.stringify(result), cid).run();
  } catch (e) {
    await t.db.prepare(`DELETE FROM attachments WHERE owner='load' AND owner_id=?`).bind(cid).run(); await t.db.prepare('DELETE FROM load_checks WHERE id=?').bind(cid).run(); throw e;
  }
  return c.json(await view(t, id));
});
loadout.get('/check-file/:aid', async c => {
  const t = need(c, 'ops.read'); const a = await t.db.prepare(`SELECT file_id, name FROM attachments WHERE id=? AND owner='load'`).bind(c.req.param('aid')).first<any>();
  return attachmentFile(c.env, t, a, c.req.raw);
});

/** Confirm the load. Everything ticked: confirmed. Something not ticked: it is named as left behind and needs a reason. */
loadout.post('/booking/:id/confirm', async c => {
  const t = need(c, 'ops.read'); const id = c.req.param('id'); await mayCheck(t, id); if (t.viewing) throw fail('Previewing another role: switch back to confirm.', 403);
  const b = await c.req.json<{ short?: boolean; note?: string }>().catch(() => ({} as any)); const note = String(b.note ?? '').trim().slice(0, 400);
  const l = await loadoutFor(t.db, id); const items = going(l); if (!items.length) throw fail('Nothing is on this load list yet.');
  const on = items.filter(i => i.checked_at), short = items.filter(i => !i.checked_at);
  if (short.length && !b.short) throw fail(`Not ticked yet: ${short.map(label).join(', ')}. Tick them, or confirm that you are leaving without them.`, 409);
  if (short.length && !note) throw fail('Say why those are staying behind, so the office knows.');
  const now = nowIso(); const cid = nid('lc');
  await t.db.prepare('INSERT INTO load_checks (id,booking_id,job_id,kind,person_id,author,at,result,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(cid, id, l.booking.job_id, 'confirm', t.personId ?? null, t.actor, now, JSON.stringify({ on: on.map(label), short: short.map(label) }), note, now).run();
  const title = `${t.actor} confirmed the load on ${l.booking.unit_no}${l.booking.number ? ` for ${l.booking.number}` : ''}: ${on.length} of ${items.length} on${short.length ? `, left without ${short.map(label).join(', ')}` : ''}`;
  const ev = await logEvent(t.db, { kind: 'dispatch', actor: t.actor, title, body: [on.length ? `On the vehicle: ${on.map(i => `${label(i)}${i.checked_via === 'scan' ? ' (scanned)' : i.checked_via === 'photo' ? ' (photo)' : ''}`).join(', ')}` : '', note ? `Why: ${note}` : ''].filter(Boolean).join('\n'), links: [['job', l.booking.job_id], ['unit', l.booking.unit_id], ['person', t.personId]] });
  await t.db.prepare('UPDATE load_checks SET result=? WHERE id=?').bind(JSON.stringify({ on: on.map(label), short: short.map(label), event: ev }), cid).run();   // so taking the confirmation back also takes its line off the timeline
  if (isCrew(t.role) || short.length) await notifyDispatch(c.env, t.company.id, short.length ? `${l.booking.unit_no} is leaving short` : `${l.booking.unit_no} load confirmed`, title, l.booking.job_id ? `/jobs/${l.booking.job_id}` : '/board').catch(() => 0);
  return c.json(await view(t, id));
});

// ---------------- suggestions ----------------
type Pick = { kind: 'asset' | 'item'; ref_id: string; name: string; code?: string; qty: number; from_place?: string | null; why: string; state: string; ok: boolean; source: 'history' | 'ai' };

async function inventory(t: Tenant) {
  const [assets, items] = await Promise.all([
    t.db.prepare(`SELECT id, name, code, status FROM assets WHERE kind IN ('tool','trailer') AND status<>'retired' ORDER BY name`).all<any>().then(r => r.results),
    t.db.prepare(`SELECT i.id, i.name, i.uom, s.place_id, s.qty, p.name place FROM items i JOIN stock s ON s.item_id=i.id JOIN assets p ON p.id=s.place_id WHERE s.qty > 0 ORDER BY i.name, s.qty DESC`).all<any>().then(r => r.results),
  ]);
  return { assets, items };
}
function stateOf(inv: Awaited<ReturnType<typeof inventory>>, clash: Map<string, string>, kind: string, ref: string, qty: number) {
  if (kind === 'asset') {
    const a = inv.assets.find(x => x.id === ref); if (!a) return { state: 'Not in the equipment list any more', ok: false };
    const other = clash.get(`asset|${ref}`); if (other) return { state: `Already on ${other} at the same time`, ok: false };
    return a.status === 'in' ? { state: 'In the location', ok: true } : { state: a.status === 'out' ? 'Out right now' : 'Reported broken', ok: false };
  }
  const s = inv.items.filter(x => x.id === ref); if (!s.length) return { state: 'None in stock', ok: false, from: null as string | null };
  const best = s.find(x => x.qty >= qty) ?? s[0];
  return { state: `${best.qty % 1 ? best.qty : Math.round(best.qty)} on hand at ${best.place}`, ok: best.qty >= qty, from: best.place_id as string };
}

/** What went out on past jobs like this one. Three groups, most alike first; a thing is suggested when it went on at least half of a group’s loads (and at least two). */
export async function suggestLoad(t: Tenant, l: L): Promise<Pick[]> {
  const b = await t.db.prepare(`SELECT b.start_at, u.type, j.customer_id, j.site_id, c.name customer, s.name site FROM bookings b JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id WHERE b.id=?`).bind(l.booking.id).first<any>();
  if (!b) return [];
  const past = (await t.db.prepare(`SELECT b.id, u.type, j.customer_id, j.site_id FROM bookings b JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id
    WHERE b.kind='job' AND b.id<>? AND b.start_at < ? AND EXISTS (SELECT 1 FROM loadout_items l WHERE l.booking_id=b.id) ORDER BY b.start_at DESC LIMIT 400`).bind(l.booking.id, b.start_at).all<any>()).results;
  if (!past.length) return [];
  const rows = (await t.db.prepare(`SELECT l.booking_id, l.kind, l.ref_id, l.qty, CASE l.kind WHEN 'asset' THEN a.name ELSE i.name END name, a.code FROM loadout_items l LEFT JOIN assets a ON l.kind='asset' AND a.id=l.ref_id LEFT JOIN items i ON l.kind='item' AND i.id=l.ref_id
    WHERE l.kind IN ('asset','item') AND l.booking_id IN (${past.map(() => '?').join(',')})`).bind(...past.map(p => p.id)).all<any>()).results;
  const groups: [string, any[]][] = [
    [b.site ? `at ${b.site}` : '', b.site_id ? past.filter(p => p.site_id === b.site_id) : []],
    [b.customer ? `for ${b.customer}` : '', b.customer_id ? past.filter(p => p.customer_id === b.customer_id) : []],
    [`with a ${String(b.type ?? 'truck').replace(/_/g, ' ')} truck`, past.filter(p => p.type === b.type)],
  ];
  const have = new Set(going(l).map(i => `${i.kind}|${i.ref_id}`)); const inv = await inventory(t);
  const out = new Map<string, Pick & { share: number }>();
  for (const [words, set] of groups) {
    const recent = set.slice(0, 12); if (recent.length < 2 || !words) continue; const ids = new Set(recent.map(p => p.id));
    const by = new Map<string, any[]>(); for (const r of rows) if (ids.has(r.booking_id) && r.name) { const k = `${r.kind}|${r.ref_id}`; (by.get(k) ?? by.set(k, []).get(k)!).push(r); }
    for (const [k, list] of by) {
      const n = new Set(list.map(r => r.booking_id)).size; if (n < 2 || n / recent.length < 0.5 || have.has(k) || out.has(k)) continue;
      const qtys = list.map(r => Number(r.qty) || 1).sort((a, z) => a - z); const qty = list[0].kind === 'item' ? qtys[Math.floor(qtys.length / 2)] : 1;
      out.set(k, { kind: list[0].kind, ref_id: list[0].ref_id, name: list[0].name, code: list[0].code ?? undefined, qty, why: `Went out on ${n} of the last ${recent.length} loads ${words}`, state: '', ok: true, source: 'history', share: n / recent.length });
    }
  }
  const picks = [...out.values()].slice(0, 10);
  const clash = await clashesFor(t.db, l.booking, picks.filter(p => p.kind === 'asset').map(p => ({ kind: 'asset', ref_id: p.ref_id })));
  return picks.map(({ share: _s, ...p }) => { const s: any = stateOf(inv, clash, p.kind, p.ref_id, p.qty); return { ...p, state: s.state, ok: s.ok, from_place: s.from ?? null }; });
}
loadout.get('/booking/:id/suggest', async c => {
  const t = need(c, 'book'); const l = await loadoutFor(t.db, c.req.param('id'));
  // A workspace that loaded the sample before load history existed gets it here, on its sample bookings only.
  const { seedSampleLoadHistory } = await import('./loadout'); await seedSampleLoadHistory(t).catch(() => 0);
  return c.json({ picks: await suggestLoad(t, l) });
});

/** The AI reads the job's scope and picks from the company's own equipment and stock. It cannot name anything that is not in the list it is given. */
loadout.post('/booking/:id/suggest-ai', async c => {
  const t = need(c, 'book'); const l = await loadoutFor(t.db, c.req.param('id')); if (t.viewing) throw fail('Previewing another role: switch back to ask the AI.', 403);
  const job = l.booking.job_id ? await t.db.prepare('SELECT title, scope, notes FROM jobs WHERE id=?').bind(l.booking.job_id).first<any>() : null;
  if (!job || !`${job.title ?? ''}${job.scope ?? ''}`.trim()) throw fail('This booking has no job scope to read. Add a title or scope to the job first.');
  const inv = await inventory(t); const have = new Set(going(l).map(i => `${i.kind}|${i.ref_id}`)); const hist = await suggestLoad(t, l);
  const itemIds = [...new Map(inv.items.map(i => [i.id, i])).values()];
  const list = [...inv.assets.filter(a => !have.has(`asset|${a.id}`)).slice(0, 120).map(a => `[asset|${a.id}] ${a.name}${a.code ? ` (tag ${a.code})` : ''} · ${a.status === 'in' ? 'in the location' : a.status}`), ...itemIds.filter(i => !have.has(`item|${i.id}`)).slice(0, 120).map(i => `[item|${i.id}] ${i.name} · ${i.qty} ${i.uom} on hand`)];
  if (!list.length) throw fail(`There is no equipment or stock in ${PRODUCT} to pick from yet. Add it under Equipment and stock.`);
  const meter = newMeter();
  const r = await claude(c.env, meter, 'sr-haiku', {
    max_tokens: 900,
    system: `You help the office at ${companyContext(t.company.name, t.settings)}\nbuild a load list. Pick only from the equipment and stock list given, by its id in square brackets. Suggest at most 6 things the job's scope clearly calls for and that are not on the load yet. For each, give one short plain reason that quotes the words in the scope it answers. If the scope does not clearly call for anything on the list, return no picks. Do not state sizes, ratings or specifications that are not written in the list or the scope. No emoji.`,
    tools: [{ name: 'picks', description: 'Suggested additions to the load', input_schema: { type: 'object', properties: { picks: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, qty: { type: 'number' }, why: { type: 'string' } }, required: ['id', 'why'] } } }, required: ['picks'] } }],
    tool_choice: { type: 'tool', name: 'picks' },
    messages: [{ role: 'user', content: `Job ${l.booking.number ?? ''}: ${job.title ?? ''}\nScope: ${job.scope || 'not written'}\nNotes: ${job.notes || 'none'}\nBooked vehicle: ${l.booking.unit_no} (${l.booking.unit_type})\nAlready on the load: ${going(l).map(label).join(', ') || 'nothing'}\nAlready suggested from past jobs: ${hist.map(h => h.name).join(', ') || 'nothing'}\n\nEquipment and stock:\n${list.join('\n')}` }],
  });
  const x = r.content.find((p: any) => p.type === 'tool_use')?.input; const seen = new Set(hist.map(h => `${h.kind}|${h.ref_id}`)); const picks: Pick[] = [];
  for (const p of (x?.picks ?? []).slice(0, 6)) {
    const [kind, ref] = String(p.id ?? '').split('|'); const k = `${kind}|${ref}`; if (seen.has(k) || have.has(k)) continue; seen.add(k);
    const a = kind === 'asset' ? inv.assets.find(y => y.id === ref) : null; const it = kind === 'item' ? inv.items.find(y => y.id === ref) : null; if (!a && !it) continue;   // only things that exist
    const qty = kind === 'item' ? Math.max(1, Math.min(50, Math.round(Number(p.qty) || 1))) : 1;
    const clash = a ? await clashesFor(t.db, l.booking, [{ kind: 'asset', ref_id: ref }]) : new Map<string, string>(); const s: any = stateOf(inv, clash, kind, ref, qty);
    picks.push({ kind: kind as Pick['kind'], ref_id: ref, name: (a ?? it).name, code: a?.code ?? undefined, qty, from_place: s.from ?? null, why: String(p.why ?? '').slice(0, 240), state: s.state, ok: s.ok, source: 'ai' });
  }
  return c.json({ picks, cost: Math.round(meter.usd * 10000) / 10000 });
});

// Office takes back a confirmation or a photo check that was made by mistake (and the screen checks use it to
// remove what they made). The line it put on the timeline goes with it.
loadout.delete('/checks/:id', async c => {
  const t = need(c, 'book'); const k = await t.db.prepare('SELECT id, booking_id, result FROM load_checks WHERE id=?').bind(c.req.param('id')).first<any>(); if (!k) throw fail('Not found', 404);
  let ev: unknown = null; try { ev = JSON.parse(k.result || '{}').event; } catch { /* none */ }
  const st = [t.db.prepare('DELETE FROM load_checks WHERE id=?').bind(k.id), t.db.prepare(`DELETE FROM attachments WHERE owner='load' AND owner_id=?`).bind(k.id)];
  if (Number.isInteger(ev)) st.push(t.db.prepare('DELETE FROM event_links WHERE event_id=?').bind(ev), t.db.prepare('DELETE FROM events WHERE id=?').bind(ev));
  const atts = (await t.db.prepare(`SELECT * FROM attachments WHERE owner='load' AND owner_id=?`).bind(k.id).all<any>()).results;
  await keepVersion(t.db, 'load_checks', k.id, 'remove', t.actor, 'Taken back', { attachments: atts });   // edits keep history (Rylee, 2026-12-07): the copy and the photo files stay
  await t.db.batch(st); return c.json(await view(t, k.booking_id));
});

export async function clearSampleLoadChecks(db: D1Database) { await db.prepare('DELETE FROM load_checks WHERE sample=1').run(); }
