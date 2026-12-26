// Passwordless sign-in: email a 6-digit code, then a 30-day httpOnly session cookie.
import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Env, User } from './env';
import { sendEmail, shell, esc } from './email';
import { platformAudit, emailKey } from './platform-audit';
import { clientIp } from './clientip';
import { endGrants } from './own-ai-end';
import { PRODUCT } from './brand.ts';

export const EMAIL_CODES_PER_DAY = 8;

const enc = new TextEncoder();
export async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

export async function requestCode(env: Env, rawEmail: string, ip = 'unknown') {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.');
  const now = Date.now(), hourAgo = now - 3600_000, dayAgo = now - 86400_000;
  const who = await emailKey(email);
  // Two caps (audit 2026-12-11, section 7): per network, from the address Azure's ingress saw (clientip.ts), and per
  // email, so a caller who could rotate networks still can't flood one inbox or buy more guesses at one account.
  const n = (await env.DB.prepare('SELECT COUNT(*) n FROM code_requests WHERE ip=? AND at>?').bind(ip, hourAgo).first<{ n: number }>())!.n;
  if (n >= 8) { await platformAudit(env, 'code.refused', { subject: who, detail: 'network limit', ip }); throw new Error('Too many sign-in requests from this network. Try again in an hour.'); }
  const m = (await env.DB.prepare('SELECT COUNT(*) n FROM code_requests WHERE email=? AND at>?').bind(who, dayAgo).first<{ n: number }>())!.n;
  if (m >= EMAIL_CODES_PER_DAY) { await platformAudit(env, 'code.refused', { subject: who, detail: 'email limit', ip }); throw new Error('Too many codes asked for this email today. Try again tomorrow, or ask your company owner for help.'); }
  const recent = await env.DB.prepare('SELECT expires_at FROM login_codes WHERE email=?').bind(email).first<{ expires_at: number }>();
  if (recent && recent.expires_at - 9 * 60_000 > now) throw new Error('A code was just sent. Wait a minute before asking again.');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO code_requests (ip, at, email) VALUES (?, ?, ?)').bind(ip, now, who),
    env.DB.prepare('DELETE FROM code_requests WHERE at < ?').bind(dayAgo),
  ]);
  await platformAudit(env, 'code.requested', { subject: who, ip });
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  await env.DB.prepare('INSERT OR REPLACE INTO login_codes (email, code_hash, expires_at, attempts) VALUES (?,?,?,0)')
    .bind(email, await sha256(`${email}:${code}`), Date.now() + 10 * 60_000).run();
  await sendEmail(env, [email], `${code} is your ${PRODUCT} code`,
    shell('Sign in', `<p style="margin:0 0 12px">Your sign-in code:</p>
<p style="font-size:34px;letter-spacing:.3em;font-weight:700;margin:0 0 16px;font-family:ui-monospace,Menlo,monospace">${code}</p>
<p style="color:#5D6589;margin:0">It expires in 10 minutes. If you didn't ask for it, ignore this email.</p>`),
    `Your ${PRODUCT} sign-in code is ${code}. It expires in 10 minutes.`);
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]{2,23}$/;
export async function usernameProblem(env: Env, raw: string, self?: string) {
  const u = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(u)) return 'Pick a username of 3 to 24 letters, numbers, dots, dashes or underscores.';
  const taken = await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(u).first<{ id: string }>();
  if (taken && taken.id !== self) return 'That username is taken. Try another.';
  return null;
}

export async function verifyCode(c: Context<{ Bindings: Env; Variables: any }>, rawEmail: string, code: string, profile: { name?: string; company?: string; phone?: string; username?: string; kind?: string }) {
  const env = c.env;
  const email = rawEmail.trim().toLowerCase();
  const ip = clientIp(c) ?? '', who = await emailKey(email), now = Date.now();
  // The try is counted before the code is looked at, in one step: guesses sent together, or to different copies of the server,
  // would otherwise all read the count before any of them had raised it.
  const row = await env.DB.prepare('UPDATE login_codes SET attempts=attempts+1 WHERE email=? AND expires_at>=? AND attempts<5 RETURNING code_hash, attempts').bind(email, now).first<{ code_hash: string; attempts: number }>();
  if (!row) {
    if (!await env.DB.prepare('SELECT 1 x FROM login_codes WHERE email=? AND expires_at>=?').bind(email, now).first()) throw new Error('That code has expired. Ask for a new one.');
    await platformAudit(env, 'code.locked', { subject: who, ip }); throw new Error('Too many tries. Ask for a new code.');
  }
  if (row.code_hash !== await sha256(`${email}:${code.trim()}`)) {
    await platformAudit(env, 'code.wrong', { subject: who, detail: `try ${row.attempts} of 5`, ip });
    throw new Error('That code is not right.');
  }
  let user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first<User>();
  // A free account from /explore: a username, no company. Checked before the code is spent so the person can fix it.
  const pub = !user && profile.kind === 'public';
  if (pub) { const p = await usernameProblem(env, profile.username ?? ''); if (p) {
    await env.DB.prepare('UPDATE login_codes SET attempts=attempts-1 WHERE email=? AND code_hash=? AND attempts>0').bind(email, row.code_hash).run();   // the code was right, so it wasn't a wrong try
    throw new Error(p);
  } }
  await env.DB.prepare('DELETE FROM login_codes WHERE email=?').bind(email).run();
  if (!user) {
    const count = (await env.DB.prepare("SELECT COUNT(*) n FROM users WHERE COALESCE(is_test,0)=0 AND id NOT LIKE 'guest-%'").first<{ n: number }>())!.n;
    user = { id: crypto.randomUUID(), email, name: (profile.name ?? '').slice(0, 80), company: (profile.company ?? '').slice(0, 80), phone: (profile.phone ?? '').slice(0, 30), role: count === 0 ? 'owner' : 'sales' };
    await env.DB.prepare('INSERT INTO users (id,email,name,company,phone,role,created_at,kind,username) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(user.id, user.email, user.name, user.company, user.phone, user.role, new Date().toISOString(), pub ? 'public' : 'ops', pub ? profile.username!.trim().toLowerCase() : null).run();
    user.kind = pub ? 'public' : 'ops';
    // The first person on a new server owns the sample company too, so there is something to work in right away (server/sample.ts).
    if (count === 0) await env.DB.prepare("INSERT INTO memberships (user_id,company_id,role,created_at) SELECT ?, id, 'owner', ? FROM companies WHERE id='fairmeasure-demo' ON CONFLICT DO NOTHING").bind(user.id, new Date().toISOString()).run();
  }
  const token = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at,last_seen) VALUES (?,?,?,?,?)').bind(await sha256(token), user.id, Date.now() + 30 * 86400_000, Date.now(), Date.now()).run();
  await platformAudit(env, 'signin', { actor: user.id, subject: who, ip });
  setCookie(c, 'sh_session', token, { httpOnly: true, secure: env.APP_URL.startsWith('https'), sameSite: 'Lax', path: '/', maxAge: 30 * 86400 });
  return user;
}

export async function currentUser(c: Context<{ Bindings: Env; Variables: any }>): Promise<User | null> {
  const token = getCookie(c, 'sh_session');
  if (!token) return null;
  const h = await sha256(token), now = Date.now();
  // Idle timeout (audit 2026-12-11, section 9): a session not used for IDLE_DAYS ends even inside its 30 days.
  // last_seen is written at most every 5 minutes so a busy page doesn't write on every request.
  const u = await c.env.DB.prepare('SELECT u.id,u.email,u.name,u.company,u.phone,u.role,u.is_test,u.kind,u.username,u.profile, s.last_seen AS s_seen FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND COALESCE(s.last_seen, ?) > ?')
    .bind(h, now, now, now - IDLE_DAYS * 86400_000).first<User & { s_seen?: number | null }>();
  if (!u) return null;
  if (!u.s_seen || now - Number(u.s_seen) > 5 * 60_000) await c.env.DB.prepare('UPDATE sessions SET last_seen=? WHERE token_hash=?').bind(now, h).run().catch(() => {});
  delete u.s_seen;
  return u;
}

export const IDLE_DAYS = 14;

/** Ends every session this person has, on every device (Settings > Sign out everywhere). */
export async function signOutEverywhere(c: Context<{ Bindings: Env; Variables: any }>, userId: string) {
  const r = await c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(userId).run();
  await endGrants(c.env, { user: userId }, 'Signed out everywhere');   // their own AI is signed in as them too
  await platformAudit(c.env, 'signout.everywhere', { actor: userId, detail: `${r.meta?.changes ?? 0} sessions`, ip: clientIp(c) ?? '' });
  deleteCookie(c, 'sh_session', { path: '/' });
}

export async function signOut(c: Context<{ Bindings: Env; Variables: any }>) {
  const token = getCookie(c, 'sh_session');
  if (token) {
    const h = await sha256(token);
    const s = await c.env.DB.prepare('SELECT user_id FROM sessions WHERE token_hash=?').bind(h).first<{ user_id: string }>();
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(h).run();
    if (s) await platformAudit(c.env, 'signout', { actor: s.user_id, ip: clientIp(c) ?? '' });
  }
  deleteCookie(c, 'sh_session', { path: '/' });
}

export { esc };
