// Signing in with an email and a password (Rylee, 2026-12-28). The emailed code stays, and is what proves an address: nobody sets a
// password for an email without the code sent to it (auth.ts verifyCode), so an address can't be claimed by somebody else.
// - Only a slow hash is kept. This is not the vault password (ops/passwords.ts), which never reaches us.
// - Every refusal reads the same and takes the same work, whether or not the email has an account or a password.
// - Wrong tries slow down whoever is making them (per email and network). 100 in a row stop the password until a code from the email is used.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Env, User } from './env';
import { currentUser, sha256, startSession } from './auth';
import { clientIp } from './clientip';
import { sendEmail, shell } from './email';
import { isGuest, isSandboxUser } from './guest';
import { giveBack, hasRoom } from './limits';
import { endGrants } from './own-ai-end';
import { typed, unfit } from './password-rules.ts';
import { LEAKED } from './leaked.ts';
import { emailKey, platformAudit } from './platform-audit';
import { PRODUCT } from './brand.ts';

type C = Context<{ Bindings: Env; Variables: any }>;
const HOUR = 3600_000, IN_A_ROW = 100;
export const NO_MATCH = 'That email and password don’t match. Try again, or use a code from your email.';
const say = (m: string, status = 400) => Object.assign(new Error(m), { status });

// ---------- the hash ----------
/** One of OWASP's settings for scrypt (read 2026-12-28), the one that needs 32 MB. Kept with each hash, so it can go up without losing anyone. */
const NOW = { N: 2 ** 15, r: 8, p: 3 };
let busy = 0; const line: (() => void)[] = [];
/** Two at a time on each copy of the server, so a burst of sign-ins can't take its memory or its other work. */
async function turn<T>(fn: () => Promise<T>): Promise<T> {
  if (busy >= 2) { if (line.length >= 40) throw say('A lot of people are signing in right now. Try again in a moment.', 503); await new Promise<void>(ok => line.push(ok)); } else busy++;
  try { return await fn(); } finally { const next = line.shift(); if (next) next(); else busy--; }
}
const stretch = (p: string, salt: Buffer, s: typeof NOW) => turn(() => new Promise<Buffer>((ok, no) => scrypt(typed(p), salt, 32, { ...s, maxmem: 256 * s.N * s.r }, (e, k) => e ? no(e) : ok(k))));
export async function hashPassword(p: string): Promise<string> { const salt = randomBytes(16); return `scrypt$${NOW.N}$${NOW.r}$${NOW.p}$${salt.toString('base64url')}$${(await stretch(p, salt, NOW)).toString('base64url')}`; }
/** right: it is the one. old: the settings have gone up since it was kept. */
async function check(p: string, kept: string): Promise<{ right: boolean; old: boolean }> {
  const [, N, r, q, salt, key] = kept.split('$'), s = { N: +N, r: +r, p: +q }, want = Buffer.from(key, 'base64url'), got = await stretch(p, Buffer.from(salt, 'base64url'), s);
  return { right: want.length === got.length && timingSafeEqual(want, got), old: s.N !== NOW.N || s.r !== NOW.r || s.p !== NOW.p };
}
let nobody: Promise<string> | undefined;   // checked when there is nothing to check, so the wait says nothing

// ---------- setting one ----------
/** Whether this account may have a password of its own choosing. A test account's is the owner's to give, and a guest has no email. */
export const mayHave = (u: Pick<User, 'id' | 'is_test'>) => !u.is_test && !isGuest(u as User) && !isSandboxUser(u);
export const keepPassword = (env: Env, userId: string, hash: string, made = 0) => env.DB.prepare('INSERT INTO user_passwords (user_id,hash,fails,made,set_at) VALUES (?,?,0,?,?) ON CONFLICT (user_id) DO UPDATE SET hash=excluded.hash, fails=0, made=excluded.made, set_at=excluded.set_at').bind(userId, hash, made, new Date().toISOString()).run();
/** Everything signed in as this person stops: each device but the one named, and any AI of their own they linked. */
export async function endAll(env: Env, userId: string, why: string, but = '') {
  await env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').bind(userId, but).run();
  await endGrants(env, { user: userId }, why);
}
/** Keeps it, and when it takes the place of another one, signs out everywhere but `but`. Someone who might have known the old one is out. */
export async function setPassword(env: Env, u: Pick<User, 'id' | 'email'>, hash: string, o: { ip: string; but?: string; fresh?: boolean }) {
  const had = !!await env.DB.prepare('SELECT 1 x FROM user_passwords WHERE user_id=?').bind(u.id).first();
  await keepPassword(env, u.id, hash);
  if (had) await endAll(env, u.id, 'The password was changed', o.but);
  await platformAudit(env, 'password.set', { actor: u.id, subject: await emailKey(u.email), detail: had ? 'changed' : 'first one', ip: o.ip });
  if (!o.fresh) tell(env, u.email, had ? 'Your password was changed' : 'A password was added to your account',
    had ? `The password for your ${PRODUCT} account was just changed. Every other device was signed out.` : `You can now sign in to ${PRODUCT} with a password as well as a code from your email.`,
    'If this wasn’t you, open the sign-in page, choose “Forgot it?” and set a new password. That signs everyone else out.');
}
/** Said in the background: whoever is waiting at the screen doesn't wait for the mail, and can't tell from the wait that one went. */
function tell(env: Env, to: string, subject: string, what: string, then: string) {
  if (/\.invalid$/i.test(to)) return;
  sendEmail(env, [to], subject, shell('Your account', `<p style="margin:0 0 12px">${what}</p><p style="color:#5D6589;margin:0">${then}</p>`), `${what}\n\n${then}`).catch(e => console.error('password notice not sent', (e as Error).message));
}

// ---------- signing in ----------
export async function passwordSignIn(c: C, rawEmail: unknown, password: unknown): Promise<User> {
  const env = c.env, email = String(rawEmail ?? '').trim().toLowerCase().slice(0, 260), p = String(password ?? '').slice(0, 2000), ip = clientIp(c) ?? 'unknown', who = await emailKey(email);
  if (!email || !p) throw say('Type your email and your password.');
  // Counted before the password is looked at, and given back when it is right: only wrong ones use these up.
  const one = `pw|${who}|${ip}`, net = `pw-net|${ip}`;
  if (!await hasRoom(env, net, 100, HOUR)) { await platformAudit(env, 'password.refused', { subject: who, detail: 'network limit', ip }); throw say('Too many wrong passwords from this network. Try again in an hour, or use a code from your email.', 429); }
  if (!await hasRoom(env, one, 20, HOUR)) { await platformAudit(env, 'password.refused', { subject: who, detail: 'email limit', ip }); throw say('Too many wrong passwords. Try again in an hour, or use a code from your email.', 429); }
  const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first<User>();
  // The try is on the record before the answer, in one step, so guesses sent together can't all go in under the limit.
  const row = user && await env.DB.prepare('UPDATE user_passwords SET fails=fails+1 WHERE user_id=? AND (fails<? OR made=1) RETURNING hash, fails, made').bind(user.id, IN_A_ROW).first<{ hash: string; fails: number; made: number }>();
  const { right, old } = await check(p, row ? row.hash : await (nobody ??= hashPassword(randomBytes(24).toString('hex'))));
  if (!user || !row || !right) {
    await platformAudit(env, 'password.wrong', { subject: who, ip });
    if (user && row && !row.made && Number(row.fails) === IN_A_ROW) {
      await platformAudit(env, 'password.paused', { subject: who, detail: `${IN_A_ROW} wrong in a row`, ip });
      tell(env, user.email, 'Your password is paused', `Someone typed the wrong password for your ${PRODUCT} account ${IN_A_ROW} times in a row, so the password is off for now. Nobody got in.`, 'Sign in with a code from your email and it works again.');
    }
    throw say(NO_MATCH);
  }
  await Promise.all([env.DB.prepare('UPDATE user_passwords SET fails=0 WHERE user_id=?').bind(user.id).run(), giveBack(env, one, HOUR), giveBack(env, net, HOUR)]);
  if (old) await env.DB.prepare('UPDATE user_passwords SET hash=? WHERE user_id=? AND hash=?').bind(await hashPassword(p), user.id, row.hash).run();
  await startSession(c, env, user.id);
  await platformAudit(env, 'signin', { actor: user.id, subject: who, ip, detail: 'password' });
  return user;
}

// ---------- Settings ----------
export async function passwordState(c: C) {
  const u = await currentUser(c); if (!u) throw say('Sign in first.', 401);
  const r = mayHave(u) ? await c.env.DB.prepare('SELECT set_at FROM user_passwords WHERE user_id=?').bind(u.id).first<{ set_at: string }>() : null;
  return { can: mayHave(u), set_at: r?.set_at ?? null };
}
/** A new one for somebody who knows the one they have. Without it they prove their email again instead (verifyCode). */
export async function changePassword(c: C, now: unknown, next: unknown) {
  const u = await currentUser(c); if (!u) throw say('Sign in first.', 401);
  if (!mayHave(u)) throw say('This account’s password can only be changed by an owner of the workspace.', 403);
  const p = String(next ?? ''), ip = clientIp(c) ?? 'unknown', bad = unfit(p, u.email, u.name ?? '', LEAKED); if (bad) throw say(bad);
  const key = `pw-change|${u.id}`; if (!await hasRoom(c.env, key, 10, HOUR)) throw say('Too many wrong passwords. Try again in an hour, or use a code from your email.', 429);
  const kept = await c.env.DB.prepare('SELECT hash FROM user_passwords WHERE user_id=?').bind(u.id).first<{ hash: string }>();
  if (!kept || !(await check(String(now ?? '').slice(0, 2000), kept.hash)).right) { await platformAudit(c.env, 'password.wrong', { subject: await emailKey(u.email), detail: 'in Settings', ip }); throw say('That isn’t your password now. Try again, or use a code from your email.'); }
  await giveBack(c.env, key, HOUR);
  await setPassword(c.env, u, await hashPassword(p), { ip, but: await sha256(getCookie(c, 'sh_session') ?? '') });
}
