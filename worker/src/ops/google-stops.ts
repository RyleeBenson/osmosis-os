// Every 15 minutes: Google sign-ins that stopped (google-signin.ts). Owners are emailed the day it stops and again the day before; after the last
// day it is disconnected and its copies are deleted, but only when Google refuses it once more right then. Once a day each sign-in is also tried,
// so one nobody uses is noticed too. Held sign-ins with another account (outside.ts) that nobody answered are thrown away here.
import { ZONE_DEFAULT } from '../zones';
import type { Env } from '../env';
import { esc, sendEmail, shell } from '../email';
import { askMailbox, endMailbox } from '../connectors/mailbox';
import { askLink, dropHeld, endLink, googleLinks } from './outside';
import { STOP_DAYS, stopSays, stopSubject, type Kind, type Stop } from './google-signin';
import { addDays } from './rules';
import { localToday } from './sample';
import { isClosed } from './tenant';

const nowIso = () => new Date().toISOString();
const error = (message: string, ref: string, e: unknown) => console.error(JSON.stringify({ level: 'ERROR', message: `google sign-in: ${message}`, ref, error: String((e as Error)?.message ?? e).slice(0, 200) }));
const ask = (env: Env, kind: Kind, ref: string) => kind === 'mail' ? askMailbox(env, ref) : askLink(env, ref);

/** Try each sign-in once a day. A refusal starts its days (the asking itself writes that down). */
async function lookOver(env: Env) {
  const day = new Date(Date.now() - 86400_000).toISOString(), seen = new Set((await env.DB.prepare("SELECT ref FROM google_signins WHERE checked_at>? OR stopped_at<>''").bind(day).all<{ ref: string }>()).results.map(r => r.ref));
  const mail = (await env.DB.prepare("SELECT id ref, company_id, address name FROM mail_accounts WHERE provider='google' AND status<>'off' AND app<>''").all<any>()).results.map(x => ({ ...x, kind: 'mail' as Kind }));
  for (const x of [...mail, ...(await googleLinks(env)).map(l => ({ ref: l.id, company_id: l.company_id, name: l.name, kind: 'link' as Kind }))].filter(x => !seen.has(x.ref)).slice(0, 200)) {
    const r = await ask(env, x.kind, x.ref).catch(e => { error('the daily look failed', x.ref, e); return null; }); if (!r || r.state === 'refused' || r.state === 'gone') continue;
    await env.DB.prepare('INSERT INTO google_signins (ref,company_id,kind,name,checked_at) VALUES (?,?,?,?,?) ON CONFLICT (ref) DO UPDATE SET checked_at=excluded.checked_at').bind(x.ref, x.company_id, x.kind, x.name, nowIso()).run();
  }
}

/** Tell every owner. An address the mail service will never take is passed over; anything else is tried again in 15 minutes. */
async function tell(env: Env, s: Stop, company: string) {
  const to = (await env.DB.prepare("SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.role='owner' AND u.is_test=0").bind(s.company_id).all<{ email: string }>()).results.map(r => r.email).filter(e => /@/.test(e) && !/\.(invalid|example)$/i.test(e));
  const says = stopSays(s), at = `${env.APP_URL.replace(/\/$/, '')}/connections`; let sent = 0, late: unknown = null;
  for (const e of to) await sendEmail(env, [e], stopSubject(s), shell(company, `<p>${esc(says)}</p><p><a href="${esc(at)}">Open Connections</a></p>`), `${says}\n\nOpen Connections: ${at}`).then(() => { sent++; }, x => { error('a warning was not sent', s.ref, x); if (!/ACS email 4(?!01|03|08|29)\d\d/.test(String(x?.message))) late = x; });
  if (!sent && late) throw late;
}

export async function googleStops(env: Env) {
  const out = { warned: 0, ended: 0 };
  for (const h of (await env.DB.prepare('SELECT link_id FROM link_switches WHERE expires_at<?').bind(nowIso()).all<{ link_id: string }>()).results) await dropHeld(env, h.link_id, true).catch(e => error('a held sign-in was not thrown away', h.link_id, e));
  await env.DB.prepare("DELETE FROM google_signins WHERE ended_at<>'' AND ended_at<?").bind(new Date(Date.now() - 30 * 86400_000).toISOString()).run();
  await lookOver(env);
  for (const s of (await env.DB.prepare("SELECT * FROM google_signins WHERE stopped_at<>'' AND ended_at='' ORDER BY stopped_at").all<Stop>()).results) {
    try {
      const co = await env.DB.prepare('SELECT name, timezone, settings FROM companies WHERE id=?').bind(s.company_id).first<{ name: string; timezone: string; settings: string }>(), today = localToday(co?.timezone ?? ZONE_DEFAULT);
      const first = !s.warned_first, last = !first && !s.warned_last && today >= addDays(s.by_date, -1); if (!first && !last && !(s.warned_last && today > s.by_date)) continue;
      // Asked again before every step: it may have started working, or been disconnected by hand.
      const now = co ? await ask(env, s.kind, s.ref) : { state: 'gone' as const, seal: '' };
      if (now.state === 'gone' || now.state === 'works') { await env.DB.prepare('DELETE FROM google_signins WHERE ref=?').bind(s.ref).run(); continue; }
      if (now.state !== 'refused') { error('Google gave no clear answer, so nothing was done yet', s.ref, now.state); continue; }
      if (first || last) {
        // The days are counted from the email, so nobody loses any because one went out late.
        const col = first ? 'warned_first' : 'warned_last', least = addDays(today, first ? STOP_DAYS : 1), by_date = least > s.by_date ? least : s.by_date;
        if (!await env.DB.prepare(`UPDATE google_signins SET ${col}=?, by_date=? WHERE ref=? AND ${col}='' AND stopped_at=? RETURNING ref`).bind(nowIso(), by_date, s.ref, s.stopped_at).first()) continue;   // the other server has it
        if (!isClosed(co!.settings)) try { await tell(env, { ...s, by_date }, co!.name); out.warned++; } catch (e) { await env.DB.prepare(`UPDATE google_signins SET ${col}='' WHERE ref=?`).bind(s.ref).run(); throw e; }
        continue;
      }
      if (!await (s.kind === 'mail' ? endMailbox(env, s.ref, now.seal) : endLink(env, s.ref, now.seal))) continue;   // someone signed in again this very moment
      await env.DB.prepare('UPDATE google_signins SET ended_at=? WHERE ref=?').bind(nowIso(), s.ref).run(); out.ended++;
    } catch (e) { error('a step failed and is tried again', s.ref, e); }
  }
  return out;
}
