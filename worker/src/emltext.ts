// A saved email (.eml, what Outlook, Apple Mail and Thunderbird write when a message is dragged out) as plain words:
// who, when, the subject and the text, with attachments named but not opened (2026-12-20, setup from a folder).
// No imports, so node tests can load it. Nothing in the message is run.

const MAX = 400_000;
const unfold = (h: string) => h.replace(/\r?\n[ \t]+/g, ' ');
function headers(block: string) {
  const out: Record<string, string> = {};
  for (const line of unfold(block).split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) { const k = line.slice(0, i).trim().toLowerCase(); if (!(k in out)) out[k] = line.slice(i + 1).trim(); } }
  return out;
}
const fromBytes = (bin: string, charset = 'utf-8') => { try { return new TextDecoder(/^(utf-?8|us-ascii|ascii)$/i.test(charset) ? 'utf-8' : charset).decode(Uint8Array.from(bin, c => c.charCodeAt(0) & 255)); } catch { return bin; } };
const qp = (s: string) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const b64 = (s: string) => { try { return atob(s.replace(/[^A-Za-z0-9+/=]/g, '')); } catch { return ''; } };
/** =?utf-8?Q?...?= and =?utf-8?B?...?= words in a header. */
export const words = (h: string) => h.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, enc, t) => fromBytes(/b/i.test(enc) ? b64(t) : qp(t.replace(/_/g, ' ')), cs)).replace(/\?=\s+=\?/g, '?==?');
const param = (h: string | undefined, k: string) => { const m = new RegExp(`${k}\\*?=(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(h ?? ''); return m ? (m[1] ?? m[2]).replace(/^utf-8''/i, '') : ''; };
const stripHtml = (s: string) => s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');

function walk(raw: string, depth: number, out: { plain: string[]; html: string[]; files: string[] }) {
  const cut = raw.search(/\r?\n\r?\n/); const h = headers(cut < 0 ? raw : raw.slice(0, cut)); let body = cut < 0 ? '' : raw.slice(cut).replace(/^\r?\n\r?\n/, '');
  const type = (h['content-type'] ?? 'text/plain').toLowerCase(), disp = h['content-disposition'] ?? '';
  const name = words(param(disp, 'filename') || param(h['content-type'], 'name'));
  if (type.startsWith('multipart/') && depth < 6) {
    const bound = param(h['content-type'], 'boundary'); if (!bound) return;
    for (const part of body.split(new RegExp(`\\r?\\n?--${bound.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?\\s*\\r?\\n`)).slice(1)) if (part.trim() && part.trim() !== '--') walk(part, depth + 1, out);
    return;
  }
  if (/attachment/i.test(disp) || (name && !type.startsWith('text/'))) { if (name) out.files.push(name); return; }
  if (type.startsWith('message/rfc822') && depth < 6) { walk(body, depth + 1, out); return; }
  const enc = (h['content-transfer-encoding'] ?? '').toLowerCase();
  if (enc === 'base64') body = b64(body); else if (enc === 'quoted-printable') body = qp(body);
  const text = enc === 'base64' || enc === 'quoted-printable' || /[\x80-\xff]/.test(body) ? fromBytes(body, param(h['content-type'], 'charset') || 'utf-8') : body;
  if (type.startsWith('text/html')) out.html.push(stripHtml(text)); else if (type.startsWith('text/')) out.plain.push(text);
}

/** The message as text for the setup assistant to read. Throws in plain words when it is not an email. */
export function readEml(raw: string): string {
  const s = raw.slice(0, MAX * 4); const cut = s.search(/\r?\n\r?\n/);
  const h = headers(cut < 0 ? s : s.slice(0, cut));
  if (!h.from && !h.subject && !h.date) throw Object.assign(new Error('That file could not be read as a saved email. Save the message as .eml or PDF and try again.'), { status: 400 });
  const out = { plain: [] as string[], html: [] as string[], files: [] as string[] }; walk(s, 0, out);
  const text = (out.plain.length ? out.plain : out.html).join('\n\n').trim();
  return [
    ...['from', 'to', 'cc', 'date', 'subject'].filter(k => h[k]).map(k => `${k[0].toUpperCase()}${k.slice(1)}: ${words(h[k])}`),
    ...(out.files.length ? [`Attachments (not opened): ${out.files.join(', ')}`] : []), '', text,
  ].join('\n').slice(0, MAX);
}
