// The locks behind Passwords (docs/PASSWORDS-DESIGN.md). Everything here runs on the person's own device, with the browser's own
// cryptography and nothing added: the server is sent only what comes out locked (worker/src/ops/passwords.ts).
// - Each person has a key pair. The private half is locked under their vault password, and again under a recovery code.
// - Each sign-in has a key of its own, new at every save, locked to each person who may have it.
// - Someone who may sign in but not see it is given half a key. The other half never comes to a person (live-page.ts joins them).
// The same words are locked in with each thing (its id, its version, whose it is), so one can't be passed off as another.
const enc = new TextEncoder(), dec = new TextDecoder(), S = () => crypto.subtle;
type Bytes = Uint8Array<ArrayBuffer>;
export const rnd = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));
export const b64 = (b: ArrayBuffer | Uint8Array) => { let s = ''; for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const un64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...l: Uint8Array[]): Bytes => { const o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };
export const mix = (a: Uint8Array, b: Uint8Array): Bytes => Uint8Array.from(a, (x, i) => x ^ b[i]);

const aes = (raw: BufferSource, use: KeyUsage[]) => S().importKey('raw', raw, 'AES-GCM', false, use);
const shut = async (key: CryptoKey, plain: BufferSource, words: string) => { const iv = rnd(12); return b64(join(iv, new Uint8Array(await S().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(words) }, key, plain)))); };
const unshut = async (key: CryptoKey, s: string, words: string) => { const b = un64(s); return new Uint8Array(await S().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(words) }, key, b.slice(12))); };

// ---------- the vault password ----------
/** OWASP's figure for PBKDF2 with SHA-256 (checked 2026-12-26). Kept with each lock, so it can go up without losing anyone. */
export const ROUNDS = 600_000;
const EC = { name: 'ECDH', namedCurve: 'P-256' } as const;
interface Lock { salt: string; rounds: number; ct: string }
export interface Kept { v: 1; pw: Lock; rc: Lock }
const stretch = async (secret: string, salt: BufferSource, rounds: number) => S().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, await S().importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const lockKey = async (pkcs8: BufferSource, secret: string, words: string, rounds: number): Promise<Lock> => { const salt = rnd(16); return { salt: b64(salt), rounds, ct: await shut(await stretch(secret, salt, rounds), pkcs8, words) }; };
const openKey = async (l: Lock, secret: string, words: string) => unshut(await stretch(secret, un64(l.salt), l.rounds), l.ct, words);

const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // no I, L, O or U, so it can be read off paper
/** 130 random bits as 26 letters and figures, in groups. */
export const newCode = () => [...rnd(26)].map(x => ABC[x & 31]).join('').replace(/(.{4})(?=.)/g, '$1-');
const plainCode = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
export const isCode = (s: string) => plainCode(s).length === 26;

export { weak } from '../../worker/src/password-rules.ts';
/** Six words picked evenly at random. 2,048 to choose from, so 66 bits. */
export async function phrase(n = 6): Promise<string> { const { WORDS } = await import('./pwwords.ts'), l = WORDS.split(' '); return [...new Uint16Array(rnd(n * 2).buffer)].map(x => l[x % l.length]).join(' '); }

/** Whoever has unlocked: their public key, and a private key this page can use but never read back. */
export interface Me { id: string; pub: string; key: CryptoKey }
const usable = async (id: string, pub: string, pkcs8: BufferSource): Promise<Me> => ({ id, pub, key: await S().importKey('pkcs8', pkcs8, EC, false, ['deriveBits']) });
export async function setUp(id: string, password: string, rounds = ROUNDS): Promise<{ me: Me; pub: string; kept: Kept; code: string }> {
  const pair = await S().generateKey(EC, true, ['deriveBits']), pkcs8 = new Uint8Array(await S().exportKey('pkcs8', pair.privateKey)), pub = b64(await S().exportKey('raw', pair.publicKey)), code = newCode();
  const kept: Kept = { v: 1, pw: await lockKey(pkcs8, password, `pw|${id}|${pub}`, rounds), rc: await lockKey(pkcs8, plainCode(code), `rc|${id}|${pub}`, rounds) }, me = await usable(id, pub, pkcs8); pkcs8.fill(0);
  return { me, pub, kept, code };
}
/** Opens their key with the vault password or the recovery code. Null: it isn't the right one. */
const pull = async (id: string, pub: string, kept: Kept, secret: string, by: 'pw' | 'rc') => { try { return await openKey(kept[by], by === 'rc' ? plainCode(secret) : secret, `${by}|${id}|${pub}`); } catch { return null; } };
export async function unlock(id: string, pub: string, kept: Kept, secret: string, by: 'pw' | 'rc' = 'pw'): Promise<Me | null> { const k = await pull(id, pub, kept, secret, by); if (!k) return null; const me = await usable(id, pub, k); k.fill(0); return me; }
/** A new vault password, and a new recovery code with it. The key pair stays, so nothing shared with them has to be shared again. */
export async function changePassword(id: string, pub: string, kept: Kept, secret: string, by: 'pw' | 'rc', next: string, rounds = ROUNDS): Promise<{ me: Me; kept: Kept; code: string } | null> {
  const k = await pull(id, pub, kept, secret, by); if (!k) return null; const code = newCode();
  const out: Kept = { v: 1, pw: await lockKey(k, next, `pw|${id}|${pub}`, rounds), rc: await lockKey(k, plainCode(code), `rc|${id}|${pub}`, rounds) }; const me = await usable(id, pub, k); k.fill(0); return { me, kept: out, code };
}

// ---------- locking something to one person, or to the one browser that is about to sign in ----------
const shared = async (key: CryptoKey, theirs: Bytes, salt: Bytes, words: string, use: KeyUsage[]) => {
  const bits = await S().deriveBits({ name: 'ECDH', public: await S().importKey('raw', theirs, EC, false, []) }, key, 256);
  return S().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(words) }, await S().importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, use);
};
export async function lockTo(pub: string, plain: BufferSource, words: string): Promise<string> {
  const once = await S().generateKey(EC, false, ['deriveBits']), from = new Uint8Array(await S().exportKey('raw', once.publicKey)), to = un64(pub);
  return `${b64(from)}.${await shut(await shared(once.privateKey, to, join(from, to), words, ['encrypt']), plain, words)}`;
}
export async function openMine(me: { pub: string; key: CryptoKey }, locked: string, words: string): Promise<Bytes> {
  const [from, ct] = locked.split('.'), f = un64(from); return unshut(await shared(me.key, f, join(f, un64(me.pub)), words, ['decrypt']), ct, words) as Promise<Bytes>;
}

/** Shows the server that this person can open the key they say is theirs, without the key going anywhere. */
export async function prove(me: Me, from: string): Promise<string> {
  const bits = new Uint8Array(await S().deriveBits({ name: 'ECDH', public: await S().importKey('raw', un64(from), EC, false, []) }, me.key, 256)); return b64(await S().digest('SHA-256', join(bits, enc.encode(`prove|${me.id}|${from}|${me.pub}`))));
}

// ---------- whose key is whose ----------
/** Which key each teammate had when this person last shared with them. Their public keys come from the server, so a changed server could
 *  hand over a key of its own: this list is locked by the person themselves, and anyone new or different in it is shown before anything is
 *  locked to them. 'broken': there is a list and it doesn't open, which is a reason to look as well. */
export type Known = Record<string, string>;
const listKey = (me: Me, use: KeyUsage[]) => { const own = un64(me.pub); return shared(me.key, own, own, `known|${me.id}`, use); };
export const shutKnown = async (me: Me, k: Known) => shut(await listKey(me, ['encrypt']), enc.encode(JSON.stringify(k)), `known|${me.id}|${me.pub}`);
export async function openKnown(me: Me, s: string): Promise<Known | null> { if (!s) return {}; try { return JSON.parse(dec.decode(await unshut(await listKey(me, ['decrypt']), s, `known|${me.id}|${me.pub}`))); } catch { return null; } }
export const mark = async (id: string, pub: string) => b64(await S().digest('SHA-256', enc.encode(`key|${id}|${pub}`)));
/** The same thing as 20 figures two people can read to each other over the phone. */
export async function checkCode(id: string, pub: string): Promise<string> { const h = new Uint8Array(await S().digest('SHA-256', enc.encode(`check|${id}|${pub}`))), v = new DataView(h.buffer); return [0, 4, 8, 12].map(i => String(v.getUint32(i) % 100_000).padStart(5, '0')).join(' '); }

// ---------- one sign-in ----------
export type Level = 'use' | 'copy' | 'manage';
export interface Old { p: string; until: string }
/** What is locked. hosts: the only websites it may be filled on. page: the sign-in page itself, where somebody who may only sign in starts. */
/** name, hosts, who and mine are in here as well as beside it on the server, so a screen can say when the two don't agree. */
export interface Body { name?: string; user: string; pass: string; totp: string; notes: string; hosts: string[]; page?: string; old: Old[]; with?: string; who?: { use: string[]; copy: string[]; manage: string[] }; mine?: boolean }
export interface Grant { user_id: string; level: Level; locked: string; half?: string }
const itemWords = (id: string, ver: number) => `item|${id}|${ver}`, grantWords = (id: string, ver: number, user: string, level: Level) => `grant|${id}|${ver}|${user}|${level === 'use' ? 'half' : 'whole'}`;
/** The key of one sign-in for one person. 'use': a random half, and what is left of the key without it, which goes to the server. */
export async function grant(key: Bytes, id: string, ver: number, to: { id: string; pub: string; level: Level }): Promise<Grant> {
  if (to.level !== 'use') return { user_id: to.id, level: to.level, locked: await lockTo(to.pub, key, grantWords(id, ver, to.id, to.level)) };
  const a = rnd(32); return { user_id: to.id, level: 'use', locked: await lockTo(to.pub, a, grantWords(id, ver, to.id, 'use')), half: b64(mix(key, a)) };
}
/** A whole sign-in, locked with a new key for everyone who may have it. */
export async function lockItem(id: string, ver: number, body: Body, people: { id: string; pub: string; level: Level }[]): Promise<{ body: string; grants: Grant[] }> {
  const key = rnd(32), out = { body: await shut(await aes(key, ['encrypt']), enc.encode(JSON.stringify(body)), itemWords(id, ver)), grants: await Promise.all(people.map(p => grant(key, id, ver, p))) }; key.fill(0); return out;
}
export const openKeyOf = (me: Me, id: string, ver: number, level: Level, locked: string) => openMine(me, locked, grantWords(id, ver, me.id, level));
export async function openItem(key: Bytes, id: string, ver: number, body: string): Promise<Body> { return { user: '', pass: '', totp: '', notes: '', hosts: [], old: [], ...JSON.parse(dec.decode(await unshut(await aes(key, ['decrypt']), body, itemWords(id, ver)))) }; }
/** Hands what this person holds (a half, or the whole key) to the one browser about to sign in, locked to it. */
export const fillWords = (life: string, id: string, ver: number, level: Level) => `fill|${life}|${id}|${ver}|${level === 'use' ? 'half' : 'whole'}`;
export async function toBrowser(me: Me, browser: string, life: string, id: string, ver: number, level: Level, locked: string) { const k = await openKeyOf(me, id, ver, level, locked), out = await lockTo(browser, k, fillWords(life, id, ver, level)); k.fill(0); return out; }

// ---------- 2-step codes, and a password nobody has to think up ----------
export interface Totp { key: Bytes; every: number; figures: number; hash: 'SHA-1' | 'SHA-256' | 'SHA-512' }
/** Reads what a site shows when 2-step sign-in is set up: a key in letters, or the otpauth:// address behind its square. */
export function readTotp(s: string): Totp | null {
  let k = s.trim(), every = 30, figures = 6, hash: Totp['hash'] = 'SHA-1'; if (!k) return null;
  if (/^otpauth:/i.test(k)) { try { const u = new URL(k); if (u.host !== 'totp' && !/^\/\/totp\//i.test(u.pathname)) return null; const q = u.searchParams; k = q.get('secret') ?? ''; every = Number(q.get('period') ?? 30); figures = Number(q.get('digits') ?? 6); const h = (q.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', ''); if (!/^SHA(1|256|512)$/.test(h)) return null; hash = `SHA-${h.slice(3)}` as Totp['hash']; } catch { return null; } }
  k = k.toUpperCase().replace(/[\s=-]/g, ''); if (!/^[A-Z2-7]{8,}$/.test(k) || !(every >= 10 && every <= 120) || !(figures >= 6 && figures <= 8)) return null;
  let bits = 0, n = 0; const out: number[] = []; for (const c of k) { n = (n << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c); bits += 5; if (bits >= 8) { bits -= 8; out.push((n >> bits) & 255); n &= (1 << bits) - 1; } }
  return { key: Uint8Array.from(out), every, figures, hash };
}
export async function codeNow(t: Totp, at = Date.now()): Promise<{ code: string; left: number }> {
  const step = Math.floor(at / 1000 / t.every), m = new DataView(new ArrayBuffer(8)); m.setUint32(0, Math.floor(step / 2 ** 32)); m.setUint32(4, step >>> 0);
  const h = new Uint8Array(await S().sign('HMAC', await S().importKey('raw', t.key, { name: 'HMAC', hash: t.hash }, false, ['sign']), m)), o = h[h.length - 1] & 15;
  return { code: String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 10 ** t.figures).padStart(t.figures, '0'), left: t.every - Math.floor(at / 1000) % t.every };
}
/** Evenly random, with at least one of each kind sites ask for. No letters that look alike. */
export function makePassword(n = 20, signs = true): string {
  const sets = ['abcdefghijkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', ...(signs ? ['!@#$%^&*-_=+?'] : [])], all = sets.join('');
  const pick = (s: string) => { const top = 256 - 256 % s.length; for (;;) { const x = rnd(1)[0]; if (x < top) return s[x % s.length]; } };
  for (;;) { const p = Array.from({ length: n }, () => pick(all)).join(''); if (sets.every(s => [...p].some(c => s.includes(c)))) return p; }
}

/** A website as it is kept: just its host, with *. in front when every address under it counts too. '' when it isn't one. */
/** The whole address when more than a website's name was typed: its sign-in page. */
export function pageOf(s: string): string { const t = s.trim(); if (!hostOf(t) || t.includes('*')) return ''; const u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`); return (u.pathname.length > 1 || u.search || u.hash.length > 1) && !u.username && !u.password && u.href.length <= 600 ? u.href : ''; }
export function hostOf(s: string): string { let t = s.trim(); if (!t) return ''; const all = /^(https?:\/\/)?\*\./i.test(t); if (all) t = t.replace('*.', ''); try { const u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`), h = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, ''); return /^https?:$/.test(u.protocol) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && !/^\d+(\.\d+){3}$/.test(h) ? (all ? '*.' : '') + h : ''; } catch { return ''; } }
