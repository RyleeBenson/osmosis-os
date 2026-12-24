// Keys and sign-ins are encrypted here before they are stored (AES-GCM under MAIL_TOKEN_KEY): mailboxes, linked tools and a
// company's own AI key. It imports nothing of the app, so the modules everything else starts from can use it.
import type { Env } from './env';

const enc = new TextEncoder(), dec = new TextDecoder();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), ch => ch.charCodeAt(0));
async function aesKey(env: Env) { if (!env.MAIL_TOKEN_KEY) throw fail('Mail connections are not set up on this server.', 503); return crypto.subtle.importKey('raw', unb64u(env.MAIL_TOKEN_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']); }
export async function seal(env: Env, plain: string) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(plain)); return `${b64u(iv)}.${b64u(ct)}`; }
export async function open(env: Env, sealed: string) { const [iv, ct] = sealed.split('.'); return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await aesKey(env), unb64u(ct))); }
