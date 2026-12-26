// The one attach control (brand spec E, Mac app review finding 8a). The same button sits in every box where you
// write to someone: a photo, a file, or a link to a job, work order or day report. Drop a file on the box or paste a
// picture and it attaches too. Attachments ride with the message when it is sent.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { sizeWords as kb } from './media';
import { Link, toast, toastErr } from './ui';

export type Pending = { key: string; kind: 'photo' | 'file' | 'job' | 'ticket' | 'report'; name: string; detail: string; data?: string; id?: string; thumb?: string; ext?: string; sending?: Promise<string> };
export type Sent = { id: string; kind: Pending['kind']; name: string; detail: string; url: string; plays?: 'video' | 'audio' };
export const MAX_ATTACH = 20;
const REC = { job: 'Job', ticket: 'Work order', report: 'Report' } as const;
const Clip = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" /></svg>;
export const Glyph = ({ kind, ext }: { kind: Pending['kind']; ext?: string }) => <span className={`at-ico ${kind === 'photo' || kind === 'file' ? '' : 'rec'}`} aria-hidden="true">{kind === 'file' ? (ext || 'FILE').slice(0, 4) : kind === 'job' ? 'J' : kind === 'ticket' ? 'FT' : kind === 'report' ? 'R' : ''}</span>;

const asUrl = (file: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error(`Could not read ${file.name}.`)); r.readAsDataURL(file); });
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name), SMALL_PDF = 4_000_000;
/** Read a picked, dropped or pasted photo or PDF. Photos are scaled to 2000 px JPEG; PDFs go as they are, up to 14 MB. */
export function readAttachment(file: File): Promise<Pending> {
  const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (isPdf(file)) return file.size > 14_000_000 ? Promise.reject(new Error(`${file.name} is over 14 MB. Send a smaller PDF.`)) : asUrl(file).then(data => ({ key, kind: 'file' as const, name: file.name, detail: `PDF · ${kb(file.size)}`, data: data.replace(/^data:[^;]*;/, 'data:application/pdf;') }));
  if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) return Promise.reject(new Error(`${file.name || 'That file'} is not a photo or a PDF.`));
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 2000 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      const data = c.toDataURL('image/jpeg', 0.82); res({ key, kind: 'photo', name: file.name || 'Pasted picture', detail: kb(Math.round(data.length * 0.75)), data, thumb: data }); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error(`Could not read ${file.name || 'that picture'}.`)); }; img.src = url;
  });
}
/** Send any other file (video, sound, Excel, Word, a big PDF) ahead of the message, in pieces, so a dropped signal costs one piece and not the file. */
export async function sendFile(file: File, live: () => boolean, onPart: (share: number) => void): Promise<string> {
  const s = await api('/api/ops/uploads', { method: 'POST', json: { name: file.name, size: file.size } });
  for (let i = 0; i < s.parts; i++) for (let go = 1; ; go++) {
    if (!live()) throw new Error('removed');
    try { await api(`/api/ops/uploads/${s.id}/${i}`, { method: 'PUT', body: file.slice(i * s.part, (i + 1) * s.part), headers: { 'content-type': 'application/octet-stream' } }); onPart((i + 1) / s.parts); break; }
    catch (e: any) { if (go >= 4 || (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)) throw new Error(e.status ? e.message : `${file.name} did not get through. Check your signal and add it again.`); await new Promise(r => setTimeout(r, go * 1500)); }
  }
  return (await api(`/api/ops/uploads/${s.id}/done`, { method: 'POST' })).id;
}
/** What goes to the server with the message. Waits for files still on their way. */
export const toWire = (list: Pending[]) => Promise.all(list.map(async a => a.sending ? { kind: a.kind, upload: await a.sending, name: a.name } : a.data ? { kind: a.kind, data: a.data, name: a.name } : { kind: a.kind, id: a.id }));

/** Holds the attachments of one composer. `add` takes files from the picker, a drop or a paste. */
export function useAttachments() {
  const [list, setList] = useState<Pending[]>([]), now = useRef<Pending[]>([]), gone = useRef(new Set<string>()); now.current = list;
  const push = (items: Pending[]) => setList(cur => { const next = [...cur, ...items.filter(i => !i.id || !cur.some(c => c.kind === i.kind && c.id === i.id))]; return next.slice(0, MAX_ATTACH); });
  const remove = (key: string) => { gone.current.add(key); setList(cur => cur.filter(a => a.key !== key)); };
  function send(file: File): Pending {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ext = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1]?.toUpperCase(), what = `${ext ? `${ext} · ` : ''}${kb(file.size)}`;
    const set = (detail: string) => setList(cur => cur.map(a => a.key === key ? { ...a, detail } : a));
    const sending = sendFile(file, () => !gone.current.has(key), n => set(n < 1 ? `Sending ${Math.round(n * 100)}% of ${kb(file.size)}` : what));
    sending.catch(e => { if (e.message !== 'removed') { toastErr(e.message); remove(key); } });
    return { key, kind: 'file', name: file.name || 'File', detail: `Sending ${kb(file.size)}`, ext, sending };
  }
  async function add(files: FileList | File[]) {
    const all = Array.from(files), room = Math.max(0, MAX_ATTACH - now.current.length); if (all.length > room) toastErr(`Up to ${MAX_ATTACH} things at a time. Send these, then add the rest.`);
    for (const f of all.slice(0, room)) { try { push([(isPdf(f) && f.size <= SMALL_PDF) || (f.type.startsWith('image/') && !/svg|tiff/.test(f.type)) ? await readAttachment(f) : send(f)]); } catch (e: any) { toastErr(e.message); } }
  }
  return { list, add, addRecord: (r: Pending) => push([r]), remove, clear: () => setList([]) };
}
export type Attachments = ReturnType<typeof useAttachments>;

/** Chips for what is attached and not sent yet. */
export function AttachChips({ at }: { at: Attachments }) {
  if (!at.list.length) return null;
  return <div className="at-chips">{at.list.map(a => (
    <div key={a.key} className="at-chip">
      {a.thumb ? <img src={a.thumb} alt="" /> : <Glyph kind={a.kind} ext={a.ext ?? (a.data ? 'PDF' : undefined)} />}
      <div className="at-chip-t"><b>{a.name}</b><span>{a.detail}</span></div>
      <button type="button" className="x" aria-label={`Remove ${a.name}`} onClick={() => at.remove(a.key)}>×</button>
    </div>))}</div>;
}

/** The Attach button and its menu. `records` is off for customers, who attach photos and files only. */
export function AttachButton({ at, records = true, hotkeyRef }: { at: Attachments; records?: boolean; hotkeyRef?: React.RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState<'' | 'menu' | 'job' | 'ticket' | 'report'>(''); const [q, setQ] = useState(''); const [res, setRes] = useState<any[] | null>(null); const [hi, setHi] = useState(0);
  const wrap = useRef<HTMLDivElement>(null); const btn = useRef<HTMLButtonElement>(null); const photo = useRef<HTMLInputElement>(null); const file = useRef<HTMLInputElement>(null);
  const items: [string, string][] = [['photo', 'Photo or video'], ['file', 'Any file'], ...(records ? Object.entries(REC) as [string, string][] : [])];
  const close = (focus = true) => { setOpen(''); setQ(''); setRes(null); setHi(0); if (focus) btn.current?.focus(); };
  useEffect(() => { if (!open) return; const out = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) close(false); }; document.addEventListener('mousedown', out); return () => document.removeEventListener('mousedown', out); }, [open]);
  useEffect(() => { if (open !== 'job' && open !== 'ticket' && open !== 'report') return; let live = true; setRes(null);
    const t = setTimeout(() => api(`/api/ops/attach/search?kind=${open}&q=${encodeURIComponent(q)}`).then(r => { if (live) { setRes(r.results); setHi(0); } }).catch(() => live && setRes([])), 160);
    return () => { live = false; clearTimeout(t); }; }, [open, q]);
  // Cmd/Ctrl Shift A while the writing box has focus.
  useEffect(() => { const el = hotkeyRef?.current; if (!el) return; const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); setOpen('menu'); setHi(0); } }; el.addEventListener('keydown', k as any); return () => el.removeEventListener('keydown', k as any); }, [hotkeyRef]);
  function pick(code: string) { if (code === 'photo') { close(); photo.current?.click(); } else if (code === 'file') { close(); file.current?.click(); } else { setOpen(code as any); setQ(''); setHi(0); } }
  function take(r: any) { at.addRecord({ key: `${open}-${r.id}`, kind: open as any, id: r.id, name: r.name, detail: [r.detail, r.status].filter(Boolean).join(' · ') }); close(); }
  function menuKey(e: React.KeyboardEvent) {
    const n = open === 'menu' ? items.length : res?.length ?? 0;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); open === 'menu' ? close() : (setOpen('menu'), setHi(0)); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => n ? (h + 1) % n : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => n ? (h - 1 + n) % n : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (open === 'menu') pick(items[hi][0]); else if (res?.[hi]) take(res[hi]); }
  }
  const menu = useRef<HTMLDivElement>(null); useEffect(() => { if (open === 'menu') menu.current?.focus(); }, [open]);
  return (
    <div className="at-wrap" ref={wrap}>
      <button ref={btn} type="button" className={`btn ghost sm at-btn ${open ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={!!open} title="Attach a photo, file, job, work order or report" onClick={() => open ? close() : (setOpen('menu'), setHi(0))}>{Clip}<span className="at-word">Attach</span></button>
      <input ref={photo} type="file" accept="image/*,video/*" multiple hidden onChange={e => { if (e.target.files) at.add(e.target.files); e.target.value = ''; }} />
      <input ref={file} type="file" multiple hidden onChange={e => { if (e.target.files) at.add(e.target.files); e.target.value = ''; }} />
      {open === 'menu' && <div ref={menu} className="at-menu" role="menu" tabIndex={-1} onKeyDown={menuKey}>
        {items.map(([code, label], i) => <button key={code} type="button" role="menuitem" className={`at-item ${i === hi ? 'hi' : ''} ${i === 2 ? 'rule' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => pick(code)}>{label}</button>)}
      </div>}
      {(open === 'job' || open === 'ticket' || open === 'report') && <div className="at-menu at-pick" onKeyDown={menuKey}>
        <input className="input" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${open === 'job' ? 'jobs' : open === 'ticket' ? 'tickets' : 'day reports'}`} aria-label={`Search ${REC[open]}s`} />
        {res === null ? <div className="tiny mute at-none">Searching…</div> : res.length === 0 ? <div className="tiny mute at-none">{open === 'job' ? 'No jobs match.' : open === 'ticket' ? 'No work orders match.' : 'No day reports match.'}</div> :
          res.map((r, i) => <button key={r.id} type="button" className={`at-item at-rec ${i === hi ? 'hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => take(r)}><b>{r.name}</b><span>{[r.detail, r.status].filter(Boolean).join(' · ')}</span></button>)}
      </div>}
    </div>
  );
}

/** Drop and paste on a writing box. Spread `props` on the box's wrapper; `over` is true while files hover. */
export function useDropPaste(at: Attachments) {
  const [over, setOver] = useState(false); const depth = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return { over, props: {
    onDragEnter: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); },
    onDragOver: (e: React.DragEvent) => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: (e: React.DragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
    onDrop: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); at.add(e.dataTransfer.files); },
    onPaste: (e: React.ClipboardEvent) => { const files = Array.from(e.clipboardData?.files ?? []); if (files.length) { e.preventDefault(); at.add(files); } },
  } };
}

/** Attachments on a sent message: photos as tiles, files and records as rows. */
export function AttachmentList({ items }: { items?: Sent[] }) {
  if (!items?.length) return null;
  const photos = items.filter(a => a.kind === 'photo'), plays = items.filter(a => a.plays), rest = items.filter(a => a.kind !== 'photo' && !a.plays), ext = (n: string) => /\.([a-z0-9]{1,5})$/i.exec(n)?.[1]?.toUpperCase();
  return (
    <div className="at-sent">
      {photos.length > 0 && <div className="at-grid">{photos.map(a => <a key={a.id} href={a.url} target="_blank" rel="noreferrer" title={a.name}><img src={a.url} alt={a.name} loading="lazy" /></a>)}</div>}
      {plays.map(a => <div key={a.id} className={`at-play ${a.plays}`}>{a.plays === 'video' ? <video src={a.url} controls preload="metadata" playsInline aria-label={a.name} /> : <audio src={a.url} controls preload="metadata" aria-label={a.name} />}<a href={a.url} target="_blank" rel="noreferrer"><b>{a.name}</b><span>{a.detail}</span></a></div>)}
      {rest.map(a => a.kind === 'file'
        ? <a key={a.id} className="at-row" href={a.url} target="_blank" rel="noreferrer"><Glyph kind="file" ext={ext(a.name) ?? (a.detail.startsWith('PDF') ? 'PDF' : undefined)} /><span className="at-chip-t"><b>{a.name}</b><span>{a.detail}</span></span></a>
        : <Link key={a.id} className="at-row" to={a.url}><Glyph kind={a.kind} /><span className="at-chip-t"><b>{a.name}</b><span>{a.detail}</span></span></Link>)}
    </div>
  );
}

/** Files kept on a record (a quote, a rental, a safety form). Loads them, shows them, and lets whoever may change the record add or remove. */
export function RecordFiles({ owner, id, note }: { owner: 'quote' | 'rental' | 'safety' | 'invoice' | 'asset' | 'item' | 'record'; id: string; note?: string }) {
  const [d, setD] = useState<{ attachments: Sent[]; can_change: boolean } | null>(null); const [busy, setBusy] = useState(false);
  const at = useAttachments(), dp = useDropPaste(at);
  useEffect(() => { setD(null); at.clear(); api(`/api/ops/attach/on/${owner}/${id}`).then(setD).catch(() => setD({ attachments: [], can_change: false })); }, [owner, id]);
  async function save() { setBusy(true); try { setD(await api(`/api/ops/attach/on/${owner}/${id}`, { method: 'POST', json: { attachments: await toWire(at.list) } })); at.clear(); toast('Saved to this record.'); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  async function drop(a: Sent) { if (!confirm(`Remove ${a.name}?`)) return; try { setD(await api(`/api/ops/attach/item/${a.id}`, { method: 'DELETE' })); } catch (e: any) { toastErr(e.message); } }
  if (!d) return null;
  if (!d.can_change && !d.attachments.length) return <div className="tiny mute" data-files={owner}>No files on this.</div>;
  return (
    <div className={`rec-files ${d.can_change && dp.over ? 'dropping' : ''}`} data-files={owner} {...(d.can_change ? { ...dp.props, tabIndex: 0, 'aria-label': 'Files. Drop a file here, or click here and paste a picture.' } : {})}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div><b>Files</b>{note && <span className="tiny mute"> · {note}</span>}</div>
        {d.can_change && <div className="row" style={{ gap: 8 }}><AttachButton at={at} records={false} />{at.list.length > 0 && <button type="button" className="btn sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : `Save ${at.list.length} to this record`}</button>}</div>}
      </div>
      <AttachChips at={at} />
      {d.attachments.length === 0 && !at.list.length && <div className="tiny mute">Nothing attached yet. Add photos, video or any file{d.can_change ? ': use Attach, drop it here, or click here and paste' : ''}.</div>}
      <AttachmentList items={d.attachments} />
      {d.can_change && d.attachments.length > 0 && <div className="row tiny" style={{ flexWrap: 'wrap', gap: 10, marginTop: 6 }}>{d.attachments.map(a => <button key={a.id} type="button" className="linkish" aria-label={`Remove file ${a.name}`} onClick={() => drop(a)}>remove {a.name}</button>)}</div>}
    </div>
  );
}
