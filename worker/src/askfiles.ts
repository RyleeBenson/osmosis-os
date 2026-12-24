// What goes with a question to Ask besides words (Rylee, 2026-12-16: "open up the requests and especially allowing photos,
// video, audio"). Pictures and PDFs go to the AI as they are. A video arrives as pictures taken through it, and its sound
// as words (ops/listen.ts). Excel, Word, CSV and text files are read here. Nothing is stored: it is read for the one answer.
import { readXlsx, readDocx, toCsv } from './xlsx';
import { shortened } from './asktext';
import { AGENT } from './brand.ts';

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
/** Pictures with one question, frames from a video included. The AI service takes hundreds, but only 32 MB a request
 *  (Claude on Microsoft Foundry, checked 2026-12-16), so the app shrinks them as the count goes up and SEND_MAX holds the total. */
export const MAX_PICS = 40, GUEST_PICS = 6, MAX_FILES = 10, MAX_CLIPS = 5;
export const SEND_MAX = 24_000_000;            // characters of base64 in one question
const PIC_MAX = 5_000_000;                     // one picture
const FILE_TEXT = 150_000, ALL_TEXT = 300_000; // characters read out of spreadsheets, documents and recordings

export interface Clip { name: string; kind: 'video' | 'audio'; seconds: number; text: string; at: number[] }
export interface Attached { blocks: any[]; pics: number; docs: number; clips: Clip[]; names: string[]; heard: boolean; any: boolean; label: string }
const mmss = (s: number) => { const n = Math.max(0, Math.round(Number(s) || 0)); return n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
const safe = (v: unknown) => String(v ?? '').replace(/[<>"\r\n]/g, ' ').trim().slice(0, 120) || 'file';
const count = (n: number, one: string, many = `${one}s`) => n ? `${n === 1 ? (/^[aeiou]/.test(one) ? 'an' : 'a') : n} ${n === 1 ? one : many}` : '';

/** Check and read everything sent with a question. Throws in plain words before the AI is called. */
export function readAttached(b: { photo?: unknown; photos?: unknown; files?: unknown; clips?: unknown }, full: boolean): Attached {
  const list = (v: unknown): any[] => Array.isArray(v) ? v : [];
  const sent = [...list(b.photos), ...(b.photo ? [b.photo] : [])], files = list(b.files), clips = list(b.clips);
  const max = full ? MAX_PICS : GUEST_PICS;
  if (sent.length > max) throw fail(`Up to ${max} pictures with one question. Send the rest with the next one.`);
  if (!full && (files.length || clips.length)) throw fail('Files, video and recordings are for the company\'s own staff. Photos work here.', 403);
  if (files.length > MAX_FILES) throw fail(`Up to ${MAX_FILES} files with one question. Send the rest with the next one.`);
  if (clips.length > MAX_CLIPS) throw fail(`Up to ${MAX_CLIPS} recordings with one question. Send the rest with the next one.`);
  let size = 0, text = 0;
  const pics = sent.map(p => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(p));
    if (!m) throw fail('That photo could not be read. Take it again, or send a JPEG or PNG.');
    if (m[2].length > PIC_MAX) throw fail('That photo is too big. Take it again from a little further back.', 413);
    size += m[2].length; return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
  });
  const heard: Clip[] = clips.map((x: any) => ({ name: safe(x?.name), kind: x?.kind === 'video' ? 'video' as const : 'audio' as const, seconds: Math.max(0, Number(x?.seconds) || 0), text: String(x?.text ?? '').trim(), at: list(x?.at).map(Number).filter(Number.isFinite) }));
  const frames = heard.reduce((n, x) => n + x.at.length, 0);
  if (frames > pics.length) throw fail('That video did not come through whole. Add it again.');
  const take = (s: string) => { const room = Math.min(FILE_TEXT, ALL_TEXT - text); if (room <= 0) throw fail('That is more than can be read at once. Send fewer files with each question.', 413); text += Math.min(s.length, room); return shortened(s, room); };
  const blocks: any[] = [], plain = pics.length - frames, say = (t: string) => blocks.push({ type: 'text', text: t });
  blocks.push(...pics.slice(0, plain));
  let k = plain;
  for (const x of heard) {
    if (x.at.length) say(`Pictures taken through the video "${x.name}" (${mmss(x.seconds)} long), in order:`);
    for (const at of x.at) { say(`At ${mmss(at)}:`); blocks.push(pics[k++]); }
    say(`<recording name="${x.name}" kind="${x.kind}" length="${mmss(x.seconds)}">\n${x.text ? take(x.text).replace(/<\/?recording\b/gi, '') : '(no speech was heard in it)'}\n</recording>`);
  }
  for (const f of files) {
    const name = safe(f?.name), m = /^data:([^;,]*)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]*)$/.exec(String(f?.data ?? '')); if (!m || !m[2]) throw fail(`${name} did not come through. Add it again.`);
    size += m[2].length; if (size > SEND_MAX) break;
    const bytes = Buffer.from(m[2], 'base64'), put = (s: string) => say(`<file name="${name}">\n${take(s).replace(/<\/?file\b/gi, '')}\n</file>`);
    if (bytes.subarray(0, 1024).includes('%PDF-')) { say(`File "${name}":`); blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: m[2] } }); }
    else if (/\.(xlsx|xlsm|xls)$/i.test(name)) put(readXlsx(bytes).map(x => `Sheet "${x.name}":\n${toCsv(x.rows)}`).join('\n\n'));
    else if (/\.docx$/i.test(name)) put(readDocx(bytes));
    else {
      const s = bytes.subarray(0, 2) .equals(Buffer.from([0xff, 0xfe])) ? bytes.toString('utf16le') : bytes.toString('utf8');
      const odd = (s.slice(0, 4000).match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g) ?? []).length;
      if (!s.trim() || odd > 8) throw fail(`${AGENT} can't read ${name}. It reads photos, video, sound, PDF, Excel, Word, CSV and text files. You can still keep ${name} on a job or a record.`, 415);
      put(s);
    }
  }
  if (size > SEND_MAX) throw fail('That is too much to send at once (about 18 MB). Send it over two or three questions.', 413);
  const video = heard.filter(x => x.kind === 'video').length, label = [count(plain, 'picture'), count(video, 'video'), count(heard.length - video, 'recording'), count(files.length, 'file')].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
  return { blocks, pics: pics.length, docs: files.length, clips: heard, names: [...heard.map(x => x.name), ...files.map(f => safe(f?.name))], heard: heard.some(x => !!x.text), any: !!(pics.length || files.length || heard.length), label };
}
