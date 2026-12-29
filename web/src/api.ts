// Browsers only offer randomUUID on https and localhost. A server on the office network is often opened as http://192.168.x.x.
if (typeof crypto !== 'undefined' && !crypto.randomUUID) crypto.randomUUID = () => {
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('') as `${string}-${string}-${string}-${string}-${string}`;
};
export interface User { id: string; email: string; name: string; company: string; phone: string; role: string; is_test?: number; kind?: string; username?: string | null }

// "View as": an owner previews the app as another role. The server only honours this for real owners.
export interface ViewAs { role: string; person?: string; customer?: string; member?: string; label?: string }
export const getViewAs = (): ViewAs | null => { try { return JSON.parse(localStorage.getItem('viewAs') || 'null'); } catch { return null; } };
export const setViewAs = (v: ViewAs | null) => { if (v) localStorage.setItem('viewAs', JSON.stringify(v)); else localStorage.removeItem('viewAs'); location.href = '/'; };
// The Market/Team switch is gone (2026-12-05); clear any choice an older build left in this browser.
try { localStorage.removeItem('mode'); } catch { /* storage blocked */ }
export const getMode = () => '';
// The company this browser opens, when the person belongs to more than one (set by a company's own sign-in page or
// the Workspaces card in Settings). The server checks the person is a member, and refuses one they can't open.
export const getCompany = () => { try { return localStorage.getItem('company') || ''; } catch { return ''; } };
export const rememberCompany = (id: string) => {
  try { if (id) localStorage.setItem('company', id); else localStorage.removeItem('company'); } catch { /* storage blocked */ }
  document.cookie = id ? `sr_company=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}` : 'sr_company=; path=/; max-age=0';
};
export const setCompany = (id: string) => { rememberCompany(id); location.href = '/'; };
// The company this tab opened. The choice above is shared by every tab, and most people never make one, so each tab keeps
// its own and names it on every request: a save goes to the company on the screen or nowhere (2026-12-23). Plain links
// (pictures, files, downloads) only carry the cookie, so the tab in front sets it.
let pinned = '';
const cookieFor = (id: string) => { document.cookie = `sr_company=${encodeURIComponent(id)}; path=/; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`; };
export const pinCompany = (id: string) => { const was = pinned; pinned = id; if (id) cookieFor(id); if (id && id !== was) dispatchEvent(new Event('sr:company')); };
export const openCompany = () => pinned;
/** Written with no signal: it waits on this device for the company it was written in, and is never sent to another one. */
export const waitingHere = <T extends { co?: string }>(all: Record<string, T>): [string, T][] => pinned ? Object.entries(all).filter(([, x]) => !x.co || x.co === pinned) : [];
if (typeof document !== 'undefined') {
  if (!getCompany() && /(?:^|;\s*)sr_company=/.test(document.cookie)) document.cookie = 'sr_company=; path=/; max-age=0';   // left by a closed tab, not a choice
  const front = () => { if (pinned && !document.hidden) cookieFor(pinned); };
  addEventListener('focus', front); document.addEventListener('visibilitychange', front);
}
/** The server said this company is not theirs any more: main.tsx puts up one plain page instead of an error on every card. */
let left = false;
/** Their own doing: the owner just deleted this workspace, and that screen says so. */
export const leaveCompany = () => { left = true; rememberCompany(''); };
const lostCheck = (d: any) => { if (d?.lostCompany && !left) dispatchEvent(new CustomEvent('sr:lost-company')); };
/** Signing out, or into the demo, ends the choice: the next person on this browser starts with their own company. */
const ENDS = /^\/api\/(auth\/signout(-everywhere)?|try(\/sandbox)?)$/;
export function viewHeaders(): Record<string, string> {
  const co = pinned || getCompany(), mode: Record<string, string> = co ? { 'x-company': co } : {};
  const v = getViewAs(); if (!v) return mode;
  return { ...mode, 'x-view-as': v.role, ...(v.person ? { 'x-view-person': v.person } : {}), ...(v.customer ? { 'x-view-customer': v.customer } : {}) };
}

/** A fresh key per change: a retry of the same request (lost reply, ingress retry) carries it, so the server runs it once. */
export const newKey = () => { try { return crypto.randomUUID(); } catch { return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`; } };
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown; key?: string }): Promise<T> {
  const { json, key, ...rest } = init ?? {};
  const write = WRITES.has(String(rest.method ?? 'GET').toUpperCase());
  const r = await fetch(path, {
    credentials: 'same-origin', ...rest,
    headers: { ...viewHeaders(), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(write ? { 'idempotency-key': key ?? newKey() } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await r.json().catch(() => ({}));
  if (r.ok && ENDS.test(path)) { pinned = ''; rememberCompany(''); }
  if (!r.ok) { lostCheck(data); const e = new Error((data as any).error ?? `Request failed (${r.status})`); (e as any).status = r.status; (e as any).data = data; throw e; }
  return data as T;
}

/** The answer itself, for a live picture, and for what must never carry a repeat key: the server keeps a fingerprint of those. */
export const apiRaw = (path: string, init: RequestInit & { json?: unknown } = {}) => { const { json, ...rest } = init; return fetch(path, { credentials: 'same-origin', ...rest, headers: { ...viewHeaders(), ...(json !== undefined ? { 'content-type': 'application/json' } : {}) }, body: json !== undefined ? JSON.stringify(json) : rest.body }); };

/** A file Ops fetches for this screen, whole. No repeat key: that would keep a copy of the file as the answer. */
export async function apiFile(path: string, json: unknown): Promise<Blob> {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { ...viewHeaders(), 'content-type': 'application/json' }, body: JSON.stringify(json) });
  if (!r.ok) { const d = await r.json().catch(() => ({})); lostCheck(d); throw new Error((d as any).error ?? `Request failed (${r.status})`); }
  return r.blob().catch(() => { throw new Error('It stopped part way, or it is over 250 MB, the most that plays here.'); });
}

/** POST that streams newline-delimited JSON progress events. */
export async function stream(path: string, body: unknown, onEvent: (e: any) => void) {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { ...viewHeaders(), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok || !r.body) { const d = await r.json().catch(() => ({})); lostCheck(d); throw new Error((d as any).error ?? `Request failed (${r.status})`); }
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onEvent(JSON.parse(line)); }
  }
}

export const fmtInt = (n: number) => (n ?? 0).toLocaleString('en-CA');
export const title = (s: string) => (s ?? '').toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\bLtd\b/g, 'Ltd').replace(/\bUlc\b/g, 'ULC').replace(/\bInc\b/g, 'Inc');
export const when = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso.length <= 10 ? iso + 'T12:00' : iso);
  const diff = (Date.now() - d.getTime()) / 86400_000;
  if (diff < 1 && diff > -1) return d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  if (diff < 7) return d.toLocaleDateString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
};
export const mins = (m: number) => m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
export const urlB64ToUint8 = (b64: string) => { const p = '='.repeat((4 - b64.length % 4) % 4); const s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
