// Ops' own box to save a video a built tool made itself (2026-12-22). The tool runs walled off and can't save anything: it hands
// the finished file to Ops, and the person picks here whether it goes to their device or into Files. The tool learns only the
// name and folder it ended up under.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { sendFile } from './attach';

export interface FilmAsk { file: File; preview: boolean; /** Would that folder show it to people who can't open the files in it? */ wider?: (folder: string) => Promise<boolean>; done: (v: { saved: boolean; name?: string; folder?: string; opens?: string }) => void }
const MAX = 500_000_000;
/** The video as a file Ops will handle: really an MP4 or WebM by its first bytes, whatever the tool called it. */
export async function filmFile(v: unknown, title: unknown): Promise<File> {
  if (!(v instanceof Blob) || v.size < 1000) throw new Error('There is no video to save yet.'); if (v.size > MAX) throw new Error('That video is over 500 MB. Make it shorter.');
  const b = new Uint8Array(await v.slice(0, 12).arrayBuffer()), mp4 = String.fromCharCode(...b.slice(4, 8)) === 'ftyp', webm = b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3; if (!mp4 && !webm) throw new Error('Only a video can be saved this way.');
  return new File([v], `${clean(title)}.${mp4 ? 'mp4' : 'webm'}`, { type: mp4 ? 'video/mp4' : 'video/webm' });
}
const clean = (s: unknown) => String(s ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 120) || 'Video';

export function KeepFilm({ file, preview, wider, done }: FilmAsk) {
  const box = useRef<HTMLDialogElement>(null), live = useRef(true), ext = file.name.split('.').pop()!, [name, setName] = useState(file.name.slice(0, -ext.length - 1)), [f, setF] = useState<{ folders: any[]; can_make_folder: boolean } | null>(null), [to, setTo] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  useEffect(() => { live.current = true; box.current?.showModal(); if (!preview) api('/api/ops/files/folders/mine').then(r => { let last = ''; try { last = localStorage.getItem('keep-folder') ?? ''; } catch { /* storage blocked */ } setF(r); setTo(r.folders.some((x: any) => x.id === last) ? last : r.folders[0]?.id ?? (r.can_make_folder ? 'new' : '')); }).catch(() => setF({ folders: [], can_make_folder: false })); return () => { live.current = false; }; }, []);
  const [more, setMore] = useState(false);
  useEffect(() => { let on = true; setMore(false); if (to && wider) wider(to).then(x => { if (on) setMore(x); }).catch(() => { if (on) setMore(true); }); return () => { on = false; }; }, [to]);
  const full = () => `${clean(name)}.${ext}`, close = () => { if (!busy) done({ saved: false }); };
  const device = () => { const a = document.createElement('a'), u = URL.createObjectURL(file); a.href = u; a.download = full(); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60_000); done({ saved: true, name: full(), folder: '' }); };
  const files = async () => {
    setErr(''); setBusy('Saving…');
    try {
      const x = new File([file], full(), { type: file.type }), upload = await sendFile(x, () => live.current, n => setBusy(`Saving ${Math.round(n * 100)}%`));
      let folder = to, path = f?.folders.find(y => y.id === to)?.path ?? 'Videos'; if (folder === 'new') { folder = (await api('/api/ops/files/folders', { method: 'POST', json: { name: 'Videos' } })).id; setF(y => y && { can_make_folder: false, folders: [...y.folders, { id: folder, path: 'Videos' }] }); setTo(folder); path = 'Videos'; }
      await api(`/api/ops/files/folders/${folder}/files`, { method: 'POST', json: { files: [{ kind: 'file', upload, name: x.name }] } }); try { localStorage.setItem('keep-folder', folder); } catch { /* storage blocked */ }
      done({ saved: true, name: x.name, folder: path, opens: '/files' });
    } catch (e: any) { setErr(e.message); setBusy(''); }
  };
  const can = !preview && !!f && (f.folders.length > 0 || f.can_make_folder), hasVideos = f?.folders.some(x => String(x.path).toLowerCase() === 'videos');
  return <dialog ref={box} className="bd-dialog" aria-label="Save the video" onCancel={e => { e.preventDefault(); close(); }}>
    <div className="bd-pick stack" style={{ gap: 12 }}><h2 style={{ margin: 0 }}>Save the video</h2>
      <label className="field"><span>Name</span><input className="input" value={name} maxLength={120} disabled={!!busy} onChange={e => setName(e.target.value)} /></label>
      <p className="tiny mute" style={{ margin: 0 }}>{ext.toUpperCase()}, {(file.size / 1e6).toFixed(1)} MB</p>
      {can && <label className="field"><span>Folder in Files</span><select className="input" value={to} disabled={!!busy} onChange={e => setTo(e.target.value)}>{f!.folders.map(x => <option key={x.id} value={x.id}>{x.path}</option>)}{f!.can_make_folder && !hasVideos && <option value="new">New folder: Videos</option>}</select></label>}
      {can && <p className="tiny mute" style={{ margin: 0 }}>Everyone who can see that folder can open it.</p>}
      {can && more && <p className="bd-warn small" role="status">This video has files in it that some people who can see that folder can’t open. Saved there, they will see them in the video.</p>}
      {preview && <p className="small mute" style={{ margin: 0 }}>This is a preview: you can save it to this device. Publish the tool to save into Files.</p>}
      {err && <p className="small" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="row wrap" style={{ gap: 8 }}><button type="button" className={`btn ${can ? 'ghost' : 'primary'}`} disabled={!!busy} onClick={device}>Save to this device</button>{can && <button type="button" className="btn primary" disabled={!!busy || !to} onClick={files}>{busy || 'Save to Files'}</button>}<button type="button" className="btn ghost" disabled={!!busy} onClick={close}>Not now</button></div></div>
  </dialog>;
}
