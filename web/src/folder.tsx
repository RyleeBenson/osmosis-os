// Set up from a folder (2026-12-20). The owner picks or drops a folder: their Desktop, Documents, a shared drive copy.
// Every subfolder is walked here in the browser and each file sorted (worker/src/ops/folderscan.ts). The owner sees
// what will be read and what stays on the computer, changes it, and only then is anything sent: one file at a time.
// Passwords and keys can't be ticked; the server refuses them again. Works wherever a folder can be picked or dropped:
// Chrome, Edge, Firefox, Safari, the Mac app (macOS folder chooser) and the Windows app (Edge engine).
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasDesk, desk, openComputer, type Scan } from './computers';
import { sortFile, skipDir, FOLDER_READ_MAX, FOLDER_SECONDS_A_FILE, FOLDER_WALK_MAX, type Kind } from '../../worker/src/ops/folderscan';

export interface Found { desk?: boolean; file: File; path: string; kind: Kind; type: string; why: string; pick: boolean; computer?: boolean }
export interface Folder { name: string; found: Found[]; folders: number; walked: number; cut: boolean; projects?: number }

const sortAll = (name: string, list: { file: File; path: string; computer?: boolean }[], cut: boolean): Folder => {
  const found = list.filter(x => !skipDir(x.path)).sort((a, b) => (a.path.includes('/') ? 1 : 0) - (b.path.includes('/') ? 1 : 0) || a.path.localeCompare(b.path, 'en', { numeric: true })).map(x => { const s = sortFile(x.path, x.file.size); return { ...x, ...s, pick: s.kind === 'read' }; });
  const folders = new Set(found.map(f => f.path.split('/').slice(0, -1).join('/'))).size;
  return { name, found, folders, walked: list.length, cut };
};

/** From <input webkitdirectory>: the browser has already walked it; each file carries its path inside the folder. */
export function fromInput(files: FileList | null): Folder | null {
  const list = Array.from(files ?? []); if (!list.length) return null;
  const rel = (f: File) => (f as any).webkitRelativePath as string || f.name;
  const name = rel(list[0]).split('/')[0] || 'Folder';
  const cut = list.length > FOLDER_WALK_MAX;
  return sortAll(name, list.slice(0, FOLDER_WALK_MAX).map(f => ({ file: f, path: rel(f).split('/').slice(1).join('/') || f.name })), cut);
}

// The Mac and Windows app (desktop 0.1.12 and later) walk the folder natively: the system folder chooser, then a list of
// names and sizes. Nothing is read until Read, and then one ticked file at a time, only inside that folder, never a
// password file (12-desktop-app src-tauri/src/computer.rs, crates/sr-agent scan.rs). Older apps and browsers use the
// folder input above.
const desktop = () => (window as any).__SR_DESKTOP__?.computer === true && !!(window as any).__TAURI_INTERNALS__;
/** True inside the app that can set up from this computer. */
export const onComputer = () => desktop();
const MIME: Record<string, string> = { csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', md: 'text/markdown', text: 'text/plain', eml: 'message/rfc822', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' };
/** The system folder chooser. null when the person cancels. */
export async function fromComputer(): Promise<Folder | null> {
  const r = await (window as any).__TAURI_INTERNALS__.invoke('computer_pick') as { name: string; files: { rel: string; bytes: number }[]; truncated: boolean } | null;
  if (!r) return null;
  // A stand-in File carries the name and size for sorting; the bytes come from the computer at Read (readComputer).
  const list = r.files.map(f => { const name = f.rel.split('/').pop() || f.rel; return { file: { name, size: f.bytes, type: '' } as File, path: f.rel, computer: true }; });
  return sortAll(r.name, list, r.truncated);
}
/** The app's own window: which folders, or the whole computer, and how far. Then names and sizes of what can be read there.
 *  null when the person opened nothing; undefined when this workspace can't link a computer (the demo): use fromComputer. */
export async function fromDesk(onSearch: () => void): Promise<Folder | null | undefined> {
  if (!hasDesk()) return undefined;
  try { if (!await openComputer()) return null; } catch (e: any) { if (e.status === 403) return undefined; throw e; }
  onSearch();
  const s = await desk<{ whole: boolean }>('desk_state'), r = await desk<Scan>('desk_scan');
  const found: Found[] = r.files.map(f => {
    const name = f.path.split(/[\\/]/).pop() || f.path, path = f.path.replace(/\\/g, '/');
    const k = f.shut ? { kind: 'secret' as Kind, type: 'Passwords or keys', why: 'Looks like passwords, logins or keys. Never read, and never leaves this computer.' } : sortFile(path, f.bytes);
    // On a whole computer most pictures are the person's own: they start unticked, and a folder of them is one tick.
    return { file: { name, size: f.bytes, type: '' } as File, path, desk: true, computer: true, ...k, pick: k.kind === 'read' && !(s.whole && k.type === 'Photo') };
  });
  return { name: s.whole ? 'this computer' : 'the folders you opened', found, folders: new Set(found.map(f => f.path.slice(0, f.path.lastIndexOf('/')))).size, walked: r.seen, cut: r.more, projects: r.projects };
}
/** One ticked file, read from the computer by the app. */
export async function readComputer(f: Found): Promise<File> {
  const b64 = f.desk ? await desk<string>('desk_read', { path: f.path }) : await (window as any).__TAURI_INTERNALS__.invoke('computer_read', { rel: f.path }) as string;
  const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ext = (f.file.name.split('.').pop() ?? '').toLowerCase();
  return new File([bytes], f.file.name, { type: MIME[ext] ?? '' });
}

/** True when a drop holds a folder. Read the entries before any await: the browser empties the drop afterwards. */
export function dropEntries(dt: DataTransfer): any[] {
  return Array.from(dt.items ?? []).map(i => (i as any).webkitGetAsEntry?.()).filter(Boolean);
}
export const hasFolder = (entries: any[]) => entries.some(e => e.isDirectory);

/** A dropped folder (or several, or folders and files mixed), walked here. */
export async function fromDrop(entries: any[]): Promise<Folder | null> {
  const out: { file: File; path: string }[] = []; let cut = false;
  const file = (e: any) => new Promise<File>((res, rej) => e.file(res, rej));
  const all = async (dir: any) => { const r = dir.createReader(), got: any[] = []; for (;;) { const b: any[] = await new Promise((res, rej) => r.readEntries(res, rej)); if (!b.length) return got; got.push(...b); } };
  const walk = async (e: any, path: string): Promise<void> => {
    if (out.length >= FOLDER_WALK_MAX) { cut = true; return; }
    if (e.isFile) { try { out.push({ file: await file(e), path }); } catch { /* a file the system would not hand over */ } return; }
    if (skipDir(path)) return;
    for (const c of await all(e).catch(() => [])) await walk(c, path ? `${path}/${c.name}` : c.name);
  };
  const dirs = entries.filter(e => e.isDirectory);
  if (dirs.length === 1 && entries.length === 1) await walk(dirs[0], '');
  else for (const e of entries) await walk(e, e.name);
  if (!out.length) return null;
  return sortAll(dirs.length === 1 && entries.length === 1 ? dirs[0].name : `${entries.length} items`, out, cut);
}

const PILE: Record<Kind, string> = { read: 'Read', personal: 'Personal', secret: 'Passwords or keys', system: 'System files', program: 'Programs and archives', media: 'Video and audio', unsupported: 'Other kinds of file', big: 'Too large' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TYPE_MANY: Record<string, string> = { Spreadsheet: 'spreadsheets', PDF: 'PDFs', 'Word document': 'Word documents', 'Saved email': 'saved emails', Note: 'notes', Photo: 'photos' };

/** What was found and what will be read. Nothing is sent before Read. */
export function FolderReview({ folder, busy, onRead, onCancel }: { folder: Folder; busy: boolean; onRead: (f: Folder) => void; onCancel: () => void }) {
  const [found, setFound] = useState(folder.found);
  const [open, setOpen] = useState(folder.found.length <= 60 || !!folder.found[0]?.desk);
  const picked = found.filter(f => f.pick);
  const types = useMemo(() => { const m = new Map<string, number>(); for (const f of picked) m.set(f.type, (m.get(f.type) ?? 0) + 1); const at = (t: string) => { const i = Object.keys(TYPE_MANY).indexOf(t); return i < 0 ? 99 : i; }; return [...m].sort((a, b) => at(a[0]) - at(b[0])).map(([t, n]) => n === 1 ? `1 ${t.toLowerCase()}` : `${n} ${TYPE_MANY[t] ?? t.toLowerCase() + 's'}`); }, [picked.length, found]);
  const left = found.filter(f => !f.pick), count = (k: Kind[]) => left.filter(f => k.includes(f.kind)).length;
  const secrets = count(['secret']), personal = count(['personal']), other = left.length - secrets - personal;
  const groups = useMemo(() => { const m = new Map<string, Found[]>(); for (const f of found) { const d = f.path.split('/').slice(0, -1).join('/') || '(top of the folder)'; m.set(d, [...(m.get(d) ?? []), f]); } return [...m]; }, [found]);
  const toggle = (f: Found) => { if (f.kind !== 'read' && f.kind !== 'personal') return; setFound(l => l.map(x => x === f ? { ...x, pick: !x.pick } : x)); };
  const many = found.length > 60, [shown, setShown] = useState<Set<string>>(new Set());
  const all = (fs: Found[], on: boolean) => { const s = new Set(fs); setFound(l => l.map(x => s.has(x) && (x.kind === 'read' || x.kind === 'personal') ? { ...x, pick: on && (x.kind === 'read' || x.pick) } : x)); };
  const big = picked.length > FOLDER_READ_MAX, mins = Math.max(1, Math.round(picked.length * FOLDER_SECONDS_A_FILE / 60));
  return (
    <div className="wz-card fd-review" role="group" aria-label={`Files found in ${folder.name}`}>
      <b className="small">{folder.found[0]?.desk ? folder.name[0].toUpperCase() + folder.name.slice(1) : folder.name}</b>
      <span className="small">{plural(found.length, 'file')} in {plural(folder.folders, 'folder')}{folder.cut ? `, the first ${folder.walked.toLocaleString('en-CA')} looked at` : ''}. {picked.length ? <>I'll read <b>{picked.length}</b>: {types.join(', ').replace(/, ([^,]*)$/, ' and $1')}.</> : 'Nothing is ticked to read.'}</span>
      {!!left.length && <span className="tiny">Left on this computer: {[secrets && `${plural(secrets, 'file')} with passwords or keys (never read)`, personal && `${plural(personal, 'personal document')} (tick one to include it)`, other && plural(other, 'system file, program or other file', 'system files, programs and other files')].filter(Boolean).join(', ')}.</span>}
      {!!folder.projects && <span className="tiny">Left out: {plural(folder.projects, 'software project')}. To use one, pick its folder under Choose what to open.</span>}
      <span className="tiny mute">Files are read to set up your workspace and are not stored. Only what they say about your company is kept, and only owners see it.</span>
      <button type="button" className="btn sm ghost fd-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide the list' : many ? 'Show every folder' : 'Show every file'}</button>
      {open && <div className="fd-list">
        {groups.map(([dir, fs]) => <div key={dir} className="fd-dir">
          {many ? <div className="fd-dirrow"><input type="checkbox" disabled={busy || !fs.some(f => f.kind === 'read')} checked={fs.some(f => f.pick)} ref={el => { if (el) el.indeterminate = fs.some(f => f.pick) && fs.some(f => f.kind === 'read' && !f.pick); }} onChange={e => all(fs, e.target.checked)} aria-label={`Read everything in ${dir}`} />
            <button type="button" className="fd-dirname tiny" aria-expanded={shown.has(dir)} onClick={() => setShown(s => { const n = new Set(s); n.has(dir) ? n.delete(dir) : n.add(dir); return n; })}>{dir}</button><span className="fd-kind tiny mute">{fs.filter(f => f.pick).length} of {fs.length}</span></div>
            : <div className="fd-dirname tiny">{dir}</div>}
          {(!many || shown.has(dir)) && fs.map(f => {
            const can = f.kind === 'read' || f.kind === 'personal';
            return <label key={f.path} className={`fd-file ${f.pick ? 'on' : ''} ${can ? '' : 'off'}`} title={f.why || undefined}>
              <input type="checkbox" checked={f.pick} disabled={!can || busy} onChange={() => toggle(f)} aria-label={`Read ${f.path}`} />
              <span className="fd-name">{f.path.split('/').pop()}</span>
              <span className={`fd-kind tiny ${f.kind === 'secret' ? 'warn' : 'mute'}`}>{f.kind === 'read' ? f.type : PILE[f.kind]}</span>
              {f.why && f.kind !== 'read' && <span className="fd-why tiny mute">{f.why}</span>}
            </label>;
          })}
        </div>)}
      </div>}
      {big && <span className="tiny">That is a big folder: about {mins < 60 ? plural(mins, 'minute') : `${Math.round(mins / 6) / 10} hours`} to read every file. Keep working while it reads. It is part of your plan, with no setup fee. Untick anything you don't need read.</span>}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn sm" disabled={busy || !picked.length} onClick={() => onRead({ ...folder, found })}>Read {plural(picked.length, 'file')}</button>
        <button type="button" className="btn sm ghost" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export type Step = { path: string; state: 'wait' | 'reading' | 'done' | 'failed'; note: string };
/** One line per file while the folder is read. */
export function FolderProgress({ name, steps }: { name: string; steps: Step[] }) {
  const done = steps.filter(s => s.state === 'done' || s.state === 'failed').length;
  // What is being read now stays in sight: the list scrolls itself, never the page.
  const list = useRef<HTMLDivElement>(null), now = steps.findIndex(s => s.state === 'reading');
  useEffect(() => { const l = list.current, x = l?.children[now] as HTMLElement | undefined; if (l && x) l.scrollTo({ top: x.offsetTop - l.offsetTop - l.clientHeight / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [now]);
  return (
    <div className="wz-card fd-progress" aria-live="polite">
      <b className="small">Reading {name} · {done} of {steps.length}</b>
      <div className="fd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}><span style={{ width: `${steps.length ? (done / steps.length) * 100 : 0}%` }} /></div>
      <div className="fd-list" ref={list}>
        {steps.map(s => <div key={s.path} className={`fd-step ${s.state}`}>
          <span className="fd-dot" aria-hidden="true">{s.state === 'reading' ? <span className="spinner" /> : s.state === 'done' ? '✓' : s.state === 'failed' ? '–' : ''}</span>
          <span className="fd-name">{s.path}</span>
          {s.note && <span className="fd-why tiny mute">{s.note}</span>}
        </div>)}
      </div>
    </div>
  );
}
