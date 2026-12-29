// Ask by text. A text to a company's line from a number on file (a person on the team, or a customer contact with a
// customer login) is answered by the same Ask the app uses, signed in as that person for one request: the same role,
// the same per-person AI access, the same server-side permission checks, so a text never shows more than the app would.
// Texts only: the answer goes back to the number on file. Calls never get workspace data (caller ID can be faked).
// The owner turns it off in Settings > Phone (companies.settings.textAnswers === false).
import type { Hono } from 'hono';
import type { Env } from './env';
import { e164, zoneFor } from './sms';
import { countryOf } from './country';
import { sha256 } from './auth';
import { AGENT, PRODUCT } from './brand.ts';
/** Closes an answer sent as a text. alerts.ts takes it off again when an answer goes out as an alert. */
export const MORE = `Ask ${AGENT} in ${PRODUCT} for more.`;

let app: Hono<any> | null = null;
/** index.ts hands over the app once its routes are registered, so a text can go through /api/ask like a signed-in user. */
export const setTextApp = (a: Hono<any>) => { app = a; };

export type Sender = { name: string; userId: string | null; role: string | null; person?: string; customer?: string };

/** Who a number is in this company: a person on the team (linked to a login through memberships.person_id, or a login
 * with that phone), or a customer contact (linked to a customer login through memberships.customer_id). */
export async function senderFor(env: Env, db: any, companyId: string, phone: string): Promise<Sender | null> {
  const k = e164(phone); if (!k) return null; const cc = countryOf(await zoneFor(env, companyId));
  const people = (await db.prepare("SELECT id, name, phone FROM people WHERE phone<>''").all()).results as any[];
  const p = people.find(x => e164(x.phone, cc) === k);
  if (p) {
    const m = await env.DB.prepare("SELECT user_id, role FROM memberships WHERE company_id=? AND person_id=? ORDER BY CASE WHEN user_id LIKE 'guest-%' THEN 1 ELSE 0 END LIMIT 1").bind(companyId, p.id).first<any>();
    if (m?.user_id) return { name: p.name, person: p.id, userId: m.user_id, role: m.role };
  }
  const logins = (await env.DB.prepare("SELECT u.id, u.name, u.phone, m.role, m.customer_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND u.phone<>'' AND u.id NOT LIKE 'guest-%'").bind(companyId).all<any>()).results;
  const u = logins.find(x => e164(x.phone, cc) === k);
  if (u) return { name: u.name || 'there', userId: u.id, role: u.role, customer: u.customer_id || undefined };
  // A person record with no login of its own (often the owner): known to the team, but answers need a login.
  if (p) return { name: p.name, person: p.id, userId: null, role: null };
  const contacts = (await db.prepare("SELECT ct.name, ct.phone, ct.customer_id FROM contacts ct WHERE ct.phone<>''").all()).results as any[];
  const c = contacts.find(x => e164(x.phone, cc) === k);
  if (c) {
    const m = c.customer_id ? await env.DB.prepare("SELECT user_id, role FROM memberships WHERE company_id=? AND customer_id=? AND role='customer' ORDER BY CASE WHEN user_id LIKE 'guest-%' THEN 1 ELSE 0 END LIMIT 1").bind(companyId, c.customer_id).first<any>() : null;
    return { name: c.name, customer: c.customer_id || undefined, userId: m?.user_id ?? null, role: m?.role ?? null };
  }
  return null;
}

const cite = (s: string) => String(s ?? '').replace(/\s*\[(?:E\d+(?:,\s*E\d+)*|profile)\]/g, '').replace(/\*\*/g, '').trim();

/** The Ask card as a text: the headline, then up to 3 rows or the short body. Kept to about two texts. */
export function cardToText(d: any) {
  const card = d?.card ?? {};
  const lines: string[] = [cite(card.headline || d?.answer || '')];
  const rows: string[][] = card.table?.rows ?? [];
  if (rows.length > 1) {
    for (const r of rows.slice(0, 3)) lines.push('- ' + r.map(cite).filter(Boolean).join(', '));
    if (rows.length > 3) lines.push(`and ${rows.length - 3} more.`);
  } else if (card.body) lines.push(cite(card.body));
  let out = lines.filter(Boolean).join('\n');
  if (out.length > 320) out = out.slice(0, 317).replace(/\s+\S*$/, '') + '...';
  return out ? `${out}\n${MORE}` : '';
}

/** One request to our own app as that person, with a login that lasts for this one request. Their role and every rule apply as usual. */
export async function requestAs(env: Env, userId: string, companyId: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response | null> {
  if (!app || !userId) return null;
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
  const hash = await sha256(token);
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').bind(hash, userId, Date.now() + 3 * 60_000).run();
  try {
    return await app.request(path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', cookie: `sh_session=${token}`, 'x-company': companyId, ...headers },
    }, env, { waitUntil: (p: Promise<unknown>) => { p.catch(() => 0); }, passThroughOnException() {}, props: {} } as any);
  } finally {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(hash).run();
  }
}

/** Run the question through /api/ask as that person, with a login that lasts for this one request. */
export async function askAs(env: Env, s: Sender, companyId: string, question: string, history: { q: string; a: string }[], via: 'text' | 'alert' = 'text') {
  if (!app || !s.userId) return '';
  const r = await requestAs(env, s.userId, companyId, '/api/ask', { question: question.slice(0, 800), history }, { 'x-ask-via': via }); if (!r) return '';
  const d = await r.json().catch(() => ({})) as any;
  if (!r.ok) { console.error(JSON.stringify({ level: 'WARN', message: 'text ask refused', status: r.status, err: String(d.error ?? '').slice(0, 160) })); return ''; }
  return cardToText(d);
}
