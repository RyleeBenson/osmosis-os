import { PRODUCT } from './brand.ts';
// What a person types to the AI, whole or not at all (Rylee, 2026-12-16: an owner must be able to send a 10,000-word ask).
// Ask used to cut everything past 800 characters without saying so, and the builders stopped at 600. Now one limit holds
// everywhere, far above what anyone types, and going over it is refused in plain words instead of cut.
// Shared by the server and the screens (web/src/askbox.tsx), so both say the same.
export const ASK_MAX = 100_000;   // about 16,000 words
const n = (x: number) => x.toLocaleString('en-CA');
export const tooLong = (length: number, max = ASK_MAX) => `That is ${n(length)} characters, and ${PRODUCT} can take ${n(max)} at once (about ${n(Math.round(max / 6000) * 1000)} words). Nothing was cut or sent: shorten it, or send it in parts.`;
/** The person's own words: line breaks kept, control characters out. Throws (413) when over the limit, never cuts. */
export function askText(v: unknown, max = ASK_MAX): string {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim();
  if (s.length > max) throw Object.assign(new Error(tooLong(s.length, max)), { status: 413 });
  return s;
}
/** Something kept for context, shortened with a mark the reader can see. Not for the words being asked now. */
export const shortened = (v: unknown, max: number) => { const s = String(v ?? ''); return s.length > max ? `${s.slice(0, max)}\n(shortened here: ${n(s.length - max)} more characters)` : s; };

// What a person types into a record (2026-12-16, "no arbitrary limits"). Every screen used to have its own quiet cut: a note
// past 300 characters, a scope past 4,000 lost its end and nobody was told. Now nothing typed is ever cut without saying so.
/** Notes, scopes, reasons, messages: as long as a question to the AI may be, or refused whole. */
export const words = (v: unknown) => askText(v);
export const LABEL_MAX = 300;
/** One line of it: spaces and line breaks run together, then the same rule as `typed`. */
export const oneLine = (v: unknown, max = 200) => typed(String(v ?? '').replace(/\s+/g, ' '), max);
/** Names, titles and references: up to 300, refused past that. Codes, dates and ids (a max under 60) are trimmed to their shape. */
export function typed(v: unknown, max = 200): string {
  const s = String(v ?? '').trim();
  if (max < 60) return s.slice(0, max);
  const top = max > LABEL_MAX ? ASK_MAX : LABEL_MAX;
  if (s.length > top) throw Object.assign(new Error(top === ASK_MAX ? tooLong(s.length) : `That is ${n(s.length)} characters, and a name or reference holds ${LABEL_MAX}. Nothing was saved: shorten it, and put the rest in the notes.`), { status: 413 });
  return s;
}
