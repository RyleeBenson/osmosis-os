// Ops' own box to pick one picture, video or sound file for a linked tool (2026-12-22). A built tool asks for it and learns the
// name, and a small copy of a picture, of the one the person picked: never what else is in Files. The file itself goes from Ops
// to the service after Confirm (worker/src/ops/give.ts).
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Glyph, sendFile } from './attach';

export type FileKind = 'image' | 'video' | 'audio';
export interface Picked { id: string; name: string; type: string; open: string }
export interface GiveAsk { what: string; kind?: FileKind; /** Only files in company folders. */ folders?: boolean; /** Pick up to this many at once; doneMany gets them. */ many?: number; doneMany?: (fs: Picked[]) => void; done: (f: Picked | null) => void }
const TYPE: Record<FileKind, string> = { image: 'photo', video: 'video', audio: 'audio' }, ONE: Record<string, string> = { image: 'a picture', video: 'a video', audio: 'a sound file' }, MANY: Record<string, string> = { image: 'pictures', video: 'videos', audio: 'sound files' };
const when = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });

/** A small copy for the tool's screen, or '' when this browser can't draw it. */
export async function smallCopy(f: Picked): Promise<string> {
  if (f.type !== 'photo') return '';
  try {
    const img = new Image(); img.src = f.open; await img.decode(); const k = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k)); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.8);
  } catch { return ''; }
}

export function GiveFile({ what, kind, folders, many = 0, doneMany, done }: GiveAsk) {
  const box = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), live = useRef(true), [q, setQ] = useState(''), [list, setList] = useState<any[] | null>(null), [more, setMore] = useState(0), [sel, setSel] = useState<Picked | null>(null), [lot, setLot] = useState<Picked[]>([]), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [f, setF] = useState<{ folders: any[]; can_make_folder: boolean } | null>(null);
  useEffect(() => { live.current = true; box.current?.showModal(); api('/api/ops/files/folders/mine').then(setF).catch(() => setF({ folders: [], can_make_folder: false })); return () => { live.current = false; }; }, []);
  useEffect(() => { let on = true; const t = setTimeout(() => api(`/api/ops/files?media=${kind ? TYPE[kind] : 'all'}${folders ? '&folders=1' : ''}&q=${encodeURIComponent(q)}`).then(r => { if (on) { setList(r.files); setMore(r.more); } }).catch(e => { if (on) { setList([]); setErr(e.message); } }), q ? 200 : 0); return () => { on = false; clearTimeout(t); }; }, [q, kind, folders]);
  const close = () => { if (!busy) done(null); };
  // The folder used last, else the first this person may add to, else a new one.
  let last = ''; try { last = localStorage.getItem('keep-folder') ?? ''; } catch { /* storage blocked */ }
  const into = f?.folders.find(x => x.id === last) ?? f?.folders[0], canAdd = !!into || !!f?.can_make_folder;
  const add = async (file?: File) => {
    if (!file || !canAdd) return; setErr('');
    if (!/^(image|video|audio)\//.test(file.type) || (kind && !file.type.startsWith(`${kind}/`))) return setErr(`${file.name} isn’t ${kind ? ONE[kind] : 'a picture, video or sound file'}.`);
    setBusy('Adding it to Files…');
    try {
      const upload = await sendFile(file, () => live.current, n => setBusy(n < 1 ? `Adding it to Files, ${Math.round(n * 100)}%` : 'Adding it to Files…'));
      const folder = into?.id ?? (await api('/api/ops/files/folders', { method: 'POST', json: { name: 'Pictures and videos' } })).id;
      const [id] = (await api(`/api/ops/files/folders/${folder}/files`, { method: 'POST', json: { files: [{ kind: 'file', upload, name: file.name }] } })).ids;
      const r = await api(`/api/ops/files?media=${kind ? TYPE[kind] : 'all'}${folders ? '&folders=1' : ''}`), got = r.files.find((x: any) => x.id === `vault:${id}`); setQ(''); setList(r.files); setMore(r.more); if (got) setSel(got); else setErr(`${file.name} was added to Files, but it isn’t one that can be sent from here.`);
    } catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  };
  return <dialog ref={box} className="bd-dialog wide" aria-label="Pick a file" onCancel={e => { e.preventDefault(); close(); }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add(e.dataTransfer.files[0]); }}>
    <div className="bd-pick gf"><h2>Pick {kind ? ONE[kind] : 'a file'} from Files</h2>
      {what && <p className="small mute">{what}</p>}
      <label className="field"><span>Search</span><input className="input" type="search" value={q} disabled={!!busy} onChange={e => setQ(e.target.value)} placeholder="Name or folder" /></label>
      <div className="gf-list" role="listbox" aria-label="Files" aria-busy={!list}>
        {!list && <p className="small mute">Loading…</p>}
        {list?.map(x => { const picked = many > 0 ? lot.some(p => p.id === x.id) : sel?.id === x.id; return <button type="button" key={x.id} role="option" aria-selected={picked} className={`gf-one ${picked ? 'on' : ''}`} disabled={!!busy} onClick={() => many > 0 ? setLot(cur => cur.some(p => p.id === x.id) ? cur.filter(p => p.id !== x.id) : cur.length < many ? [...cur, x] : cur) : setSel(x)}>
          <span className="gf-pic">{x.type === 'photo' ? <img src={x.open} alt="" loading="lazy" /> : <Glyph kind="file" ext={(/\.([a-z0-9]{2,4})$/i.exec(x.name)?.[1] ?? x.type).toUpperCase()} />}</span><b>{x.name}</b><span className="tiny mute">{[x.where?.[0]?.label, when(x.at)].filter(Boolean).join(' · ')}</span></button>; })}
        {list && !list.length && <p className="small mute">{q ? 'Nothing in Files matches that.' : `There are no ${kind ? MANY[kind] : 'pictures, videos or sound files'} in Files yet.`}{canAdd && !q ? ' Add one from this device.' : ''}</p>}
      </div>
      {more > 0 && <p className="tiny mute">Showing the newest 60. Search to find the other {more}.</p>}
      <p className="small gf-say" role="status">{err || busy || (many > 0 ? (lot.length ? `Picked ${lot.length} of up to ${many}` : '') : sel ? `Picked: ${sel.name}` : '')}</p>
      <input ref={input} type="file" accept={kind ? `${kind}/*` : 'image/*,video/*,audio/*'} hidden onChange={e => { const x = e.target.files?.[0]; e.target.value = ''; add(x); }} />
      <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn primary" disabled={(many > 0 ? !lot.length : !sel) || !!busy} onClick={() => many > 0 ? (doneMany ? doneMany(lot) : lot[0] && done(lot[0])) : (sel && done(sel))}>{many > 0 ? 'Use these' : 'Use this one'}</button>{canAdd && <button type="button" className="btn ghost" disabled={!!busy} onClick={() => input.current?.click()}>Add from this device</button>}<button type="button" className="btn ghost" disabled={!!busy} onClick={close}>Cancel</button></div>
      {canAdd && <p className="tiny mute">A file you add is kept in Files, in {into ? into.path : 'a new folder, Pictures and videos'}.</p>}</div>
  </dialog>;
}
