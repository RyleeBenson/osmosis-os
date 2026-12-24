// Files: every company file in one place, like a Finder behind Ops (Rylee, 2026-12-19). Each conversation, job, customer,
// vehicle and record keeps its own files where they were sent; company folders are arranged by the company, and the owner
// says who can see and change each one. Every rule is checked on the server (worker/src/ops/vault.ts); this screen only
// shows what came back.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { useRoute, toast, toastErr, Skeleton, Link } from '../ui';
import { useMeta, roleWord } from '../ops';
import { useAttachments, toWire } from '../attach';
import { PRODUCT } from '../../../worker/src/brand';

type Where = { key: string; label: string };
type Entry = { id: string; name: string; type: 'photo' | 'pdf' | 'video' | 'audio' | 'file'; detail: string; at: string; by: string; open: string; where: Where[]; buckets: string[]; expires?: string; note?: string; cert?: boolean; vault?: { folder: string; can_change: boolean; filed: boolean } };
type Place = { key: string; group: string; label: string; link: string; count: number; newest: string };
type Access = { view: string[]; edit: string[] };

const day = (iso: string) => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const today = () => new Date().toLocaleDateString('en-CA');
const soon = () => new Date(Date.now() + 30 * 86400_000).toLocaleDateString('en-CA');
/** Expired is red, inside 30 days amber, later just the date. */
const Exp = ({ on }: { on: string }) => <span className={`pill ${on < today() ? 'red' : on <= soon() ? 'amber' : ''}`}>{on < today() ? 'Expired' : 'Expires'} {day(on)}</span>;
const TYPE: Record<Entry['type'], string> = { photo: 'IMG', pdf: 'PDF', video: 'VID', audio: 'AUD', file: 'FILE' };
const extOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase();
const Folder = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" /></svg>;
const GROUP_WORD: Record<string, string> = { dispatcher: 'Dispatch', office: 'Office', manager: 'Managers', supervisor: 'Supervisors', field: 'Field staff', sales: 'Sales' };
const setUrl = (p: Record<string, string>) => { const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v)); history.replaceState(null, '', `/files${s.toString() ? `?${s}` : ''}`); };

export default function Files() {
  const { meta } = useMeta(); const { go } = useRoute();
  const qs = new URLSearchParams(location.search);
  const [home, setHome] = useState<any>(null), [err, setErr] = useState('');
  const [inKey, setIn] = useState(qs.get('in') ?? ''), [q, setQ] = useState(qs.get('q') ?? '');
  const [view, setView] = useState<any>(null), [found, setFound] = useState<any>(null);
  const [tab, setTab] = useState<'recent' | 'places'>('recent');   // phones: Recent or Places, like a phone's own Files app
  const [open, setOpen] = useState<Entry | null>(null), [sharing, setSharing] = useState(false), [making, setMaking] = useState(false), [removed, setRemoved] = useState(false);
  const loadHome = () => api('/api/ops/files').then(d => { setHome(d); setErr(''); }).catch(e => setErr(e.message));
  const loadIn = (k = inKey) => k ? api(`/api/ops/files?in=${encodeURIComponent(k)}`).then(setView).catch(e => { toastErr(e.message); setIn(''); setView(null); }) : Promise.resolve(setView(null));
  const reload = () => { loadHome(); loadIn(); if (q.trim()) search(q); };
  useEffect(() => { loadHome(); }, []);
  useEffect(() => { setView(null); loadIn(inKey); setUrl({ in: inKey, q }); }, [inKey]);
  const timer = useRef<any>(null);
  const search = (text: string) => api(`/api/ops/files?q=${encodeURIComponent(text)}`).then(setFound).catch(e => toastErr(e.message));
  useEffect(() => { clearTimeout(timer.current); setUrl({ in: inKey, q }); if (!q.trim()) { setFound(null); return; } timer.current = setTimeout(() => search(q), 250); }, [q]);
  if (err && !home) return <div className="empty"><h2>{err}</h2><button className="btn" onClick={loadHome}>Try again</button></div>;
  if (!home || !meta) return <Skeleton rows={8} />;
  const pick = (k: string) => { setQ(''); setIn(k); };
  const searching = !!q.trim();
  return <>
    <div className="head"><div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Files</h1>
      <p>Every file in the company, wherever it was sent or saved. Each conversation, job, customer and record keeps its own; company folders are yours to arrange. You only see what you are allowed to open.</p></div>
      {home.can_make_folder && <button className={`btn ${view?.folder?.can_change ? 'ghost' : ''}`} onClick={() => setMaking(true)}>New folder</button>}</div>
    <input className="input fl-search" type="search" placeholder="Find a file anywhere: a name, a customer, a vehicle…" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a file" />
    {!inKey && !searching && <div className="seg fl-tabs" role="tablist" aria-label="Show"><button role="tab" aria-selected={tab === 'recent'} className={tab === 'recent' ? 'on' : ''} onClick={() => setTab('recent')}>Recent</button><button role="tab" aria-selected={tab === 'places'} className={tab === 'places' ? 'on' : ''} onClick={() => setTab('places')}>Places and folders</button></div>}
    <div className={`fl-grid ${inKey || searching ? 'in' : ''}`} data-tab={tab}>
      <nav className="fl-side sheet" aria-label="Places">
        <button className={`fl-place top ${!inKey && !searching ? 'on' : ''}`} onClick={() => { pick(''); setTab('recent'); }}><span>Recent</span><span className="tiny mute">{home.total}</span></button>
        {home.groups.map((g: any) => <div key={g.group} className="fl-group">
          <div className="fl-gh">{g.label}</div>
          {g.places.length ? g.places.slice(0, g.group === 'folders' ? 200 : 12).map((p: Place) => <button key={p.key} className={`fl-place ${inKey === p.key ? 'on' : ''}`} onClick={() => pick(p.key)} title={p.label}>
            {p.group === 'folders' && <Folder />}<span className="fl-pl">{p.label}</span><span className="tiny mute">{p.count || ''}</span></button>)
            : <p className="tiny mute fl-none">{home.can_make_folder ? 'No folders yet. Make one with New folder.' : 'No folders shared with you yet.'}</p>}
          {g.places.length > 12 && g.group !== 'folders' && <p className="tiny mute fl-none">{g.places.length - 12} more. Search to find one.</p>}
        </div>)}
        {home.is_owner && <button className="linkish tiny fl-removed" onClick={() => setRemoved(true)}>Removed files</button>}
      </nav>
      <section className="fl-main">
        {(inKey || searching) && <button className="btn ghost sm fl-back" onClick={() => { setQ(''); pick(''); }}>All places</button>}
        {searching ? <Results title={found ? `${found.count} found for “${q.trim()}”` : 'Looking…'} files={found?.files} onOpen={setOpen} showWhere empty="Nothing matches. Try fewer words, or a customer or vehicle name." />
          : !inKey ? <Results title="Recent files" files={home.recent} onOpen={setOpen} showWhere empty="No files yet. Photos and files sent in chat, saved on a job or record, or added to a folder show up here." />
          : !view ? <Skeleton rows={6} />
          : <PlaceView v={view} onOpen={setOpen} onPick={pick} onChanged={reload} onShare={() => setSharing(true)} onMake={() => setMaking(true)} go={go} />}
      </section>
    </div>
    {open && <Preview e={open} isOwner={home.is_owner} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); reload(); }} onPick={k => { setOpen(null); pick(k); }} />}
    {making && <NewFolder parent={view?.folder?.id ?? null} parentName={view?.folder?.name} canTop={home.can_make_folder} canInside={!!view?.folder?.can_change && !view?.folder?.deep} onClose={() => setMaking(false)} onMade={k => { setMaking(false); loadHome(); pick(k); }} />}
    {sharing && view?.folder && <Share folder={view.folder} onClose={() => setSharing(false)} onSaved={() => { setSharing(false); reload(); }} />}
    {removed && <Removed onClose={() => setRemoved(false)} onChanged={reload} />}
  </>;
}

function Results({ title, files, onOpen, showWhere, empty }: { title: string; files?: Entry[]; onOpen: (e: Entry) => void; showWhere?: boolean; empty: string }) {
  return <div className="sheet fl-list"><div className="fl-lh"><b>{title}</b></div>
    {!files ? <Skeleton rows={4} /> : !files.length ? <p className="small mute fl-empty">{empty}</p> : files.map(e => <Row key={e.id + e.buckets.join()} e={e} onOpen={onOpen} showWhere={showWhere} />)}</div>;
}
function Thumb({ e }: { e: Entry }) {
  const [bad, setBad] = useState(false);
  if (e.type === 'photo' && !bad) return <img className="fl-thumb" src={e.open} alt="" loading="lazy" onError={() => setBad(true)} />;
  return <span className={`fl-ico t-${e.type}`} aria-hidden="true">{e.type === 'file' ? (extOf(e.name) ?? 'FILE') : TYPE[e.type]}</span>;
}
function Row({ e, onOpen, showWhere }: { e: Entry; onOpen: (e: Entry) => void; showWhere?: boolean }) {
  const exp = e.expires ? <Exp on={e.expires} /> : null;
  return <button className="fl-row" onClick={() => onOpen(e)}>
    <Thumb e={e} />
    <span className="fl-t"><b>{e.name}</b><span className="tiny mute">{[showWhere && e.where.map(w => w.label).join(' · '), e.by, day(e.at), e.detail].filter(Boolean).join(' · ')}</span></span>
    {exp}
  </button>;
}

function PlaceView({ v, onOpen, onPick, onChanged, onShare, onMake, go }: { v: any; onOpen: (e: Entry) => void; onPick: (k: string) => void; onChanged: () => void; onShare: () => void; onMake: () => void; go: (to: string) => void }) {
  const f = v.folder; const up = useAttachments(); const [busy, setBusy] = useState(''), [renaming, setRenaming] = useState(false), [name, setName] = useState(f?.name ?? ''), [drag, setDrag] = useState(false);
  useEffect(() => { setName(f?.name ?? ''); setRenaming(false); up.clear(); }, [v.place.key]);
  const sending = up.list.some(a => a.detail.startsWith('Sending'));
  const save = async () => { setBusy('add'); try { await api(`/api/ops/files/folders/${f.id}/files`, { method: 'POST', json: { files: await toWire(up.list) } }); toast(`${up.list.length === 1 ? 'File' : `${up.list.length} files`} added to ${f.name}`); up.clear(); onChanged(); } catch (e: any) { toastErr(e.message); } setBusy(''); };
  const rename = async () => { setBusy('name'); try { await api(`/api/ops/files/folders/${f.id}`, { method: 'PATCH', json: { name } }); setRenaming(false); onChanged(); } catch (e: any) { toastErr(e.message); } setBusy(''); };
  const remove = async () => { setBusy('rm'); try { await api(`/api/ops/files/folders/${f.id}`, { method: 'DELETE' }); toast(`${f.name} removed. An owner can put it back from Removed files.`); onPick(f.path.length > 1 ? `folder:${f.path[f.path.length - 2].id}` : ''); onChanged(); } catch (e: any) { toastErr(e.message); } setBusy(''); };
  const empty = f && !f.folders.length && !v.files.length;
  return <div className="sheet fl-list" onDragOver={e => { if (f?.can_change) { e.preventDefault(); setDrag(true); } }} onDragLeave={() => setDrag(false)} onDrop={e => { if (!f?.can_change) return; e.preventDefault(); setDrag(false); up.add(e.dataTransfer.files); }} data-drag={drag || undefined}>
    <div className="fl-lh fl-ph">
      <div className="fl-crumbs">
        {f ? <>{f.path.slice(0, -1).map((p: any) => <span key={p.id}><button className="linkish" onClick={() => onPick(`folder:${p.id}`)}>{p.name}</button> / </span>)}
          {renaming ? <span className="fl-rename"><input className="input" value={name} maxLength={80} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && rename()} autoFocus aria-label="Folder name" /><button className="btn sm" disabled={!!busy} onClick={rename}>Save</button><button className="btn ghost sm" onClick={() => setRenaming(false)}>Cancel</button></span> : <b>{f.name}</b>}</>
          : <b>{v.place.label}</b>}
        <span className="tiny mute"> · {v.place.count} {v.place.count === 1 ? 'file' : 'files'}</span>
      </div>
      {!f && v.place.link && !v.place.link.startsWith('/files') && <button className="btn ghost sm" onClick={() => go(v.place.link)}>Open {v.place.group === 'conversations' ? 'the conversation' : 'it'}</button>}
    </div>
    {f && <div className="fl-who small"><span><b>Who can see it:</b> {f.who.view}</span><span><b>Who can change it:</b> {f.who.edit}{f.access_from ? ` (same as ${f.access_from})` : ''}</span>
      <span className="fl-acts">
        {f.can_share && <button className="btn ghost sm" onClick={onShare}>Who can see it</button>}
        {f.can_change && !f.deep && <button className="btn ghost sm" onClick={onMake}>New folder inside</button>}
        {f.can_change && !renaming && <button className="btn ghost sm" onClick={() => setRenaming(true)}>Rename</button>}
        {f.can_change && empty && <button className="btn ghost sm" disabled={!!busy} onClick={remove}>Remove folder</button>}
        {f.can_change && <label className="btn primary sm op-add">Add files<input type="file" multiple onChange={e => { if (e.target.files) up.add(e.target.files); e.target.value = ''; }} /></label>}
      </span></div>}
    {up.list.length > 0 && <div className="fl-tray">
      {up.list.map(a => <div key={a.key} className="fl-up"><span className="fl-ico t-file" aria-hidden="true">{a.kind === 'photo' ? 'IMG' : (a.ext ?? extOf(a.name) ?? 'FILE')}</span><span className="fl-t"><b>{a.name}</b><span className="tiny mute">{a.detail}</span></span><button className="btn ghost sm" onClick={() => up.remove(a.key)} aria-label={`Take ${a.name} off`}>Take off</button></div>)}
      <div className="fl-acts"><button className="btn primary" disabled={!!busy || sending} onClick={save}>{busy === 'add' ? 'Adding…' : sending ? 'Sending…' : `Put ${up.list.length === 1 ? 'it' : `all ${up.list.length}`} in ${f.name}`}</button><button className="btn ghost" onClick={() => up.clear()}>Cancel</button></div>
    </div>}
    {f?.folders.map((p: Place) => <button key={p.key} className="fl-row" onClick={() => onPick(p.key)}><span className="fl-ico fold" aria-hidden="true"><Folder /></span><span className="fl-t"><b>{p.label}</b><span className="tiny mute">{p.count} {p.count === 1 ? 'file' : 'files'}{p.newest ? ` · newest ${day(p.newest)}` : ''}</span></span></button>)}
    {v.files.map((e: Entry) => <Row key={e.id} e={e} onOpen={onOpen} />)}
    {empty && <p className="small mute fl-empty">{f.can_change ? 'This folder is empty. Add files, or drop them here.' : 'Nothing in this folder yet.'}</p>}
    {v.more > 0 && <p className="tiny mute fl-empty">{v.more} older files not shown. Search to find one.</p>}
  </div>;
}

function Preview({ e, isOwner, onClose, onChanged, onPick }: { e: Entry; isOwner: boolean; onClose: () => void; onChanged: () => void; onPick: (k: string) => void }) {
  const [mine, setMine] = useState<any[] | null>(null), [mode, setMode] = useState(''), [busy, setBusy] = useState(false), [hist, setHist] = useState<any[] | null>(null);
  const [name, setName] = useState(e.name), [exp, setExp] = useState(e.expires ?? ''), [note, setNote] = useState(e.note ?? ''), [to, setTo] = useState(''), [sure, setSure] = useState('');
  const v = e.vault, ch = !!v?.can_change; const up = useAttachments();
  useEffect(() => { api('/api/ops/files/folders/mine').then(d => setMine(d.folders)).catch(() => setMine([])); }, []);
  useEffect(() => { const k = (x: KeyboardEvent) => x.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const run = async (fn: () => Promise<any>, said: string) => { setBusy(true); try { await fn(); toast(said); onChanged(); } catch (x: any) { toastErr(x.message); setBusy(false); } };
  const id = e.id.slice(6);
  const loadHist = () => api(`/api/ops/files/items/${id}/history`).then(d => setHist(d.versions)).catch(x => toastErr(x.message));
  const targets = (mine ?? []).filter(f => f.id !== v?.folder);
  return <>
    <div className="panel-back" onClick={onClose} />
    <aside className="panel fl-panel" role="dialog" aria-label={e.name}>
      <div className="panel-h"><div style={{ flex: 1, minWidth: 0 }}><div className="tiny mute">{[e.by, day(e.at), e.detail].filter(Boolean).join(' · ')}</div><h2 className="fl-name">{e.name}</h2></div><button className="btn ghost sm" onClick={onClose}>Close</button></div>
      <div className="panel-b">
        <div className="fl-view">{e.type === 'photo' ? <img src={e.open} alt={e.name} /> : e.type === 'pdf' ? <div className="fl-pdf"><span className="fl-ico t-pdf" aria-hidden="true">PDF</span><span className="small">{e.detail || 'PDF'}. Opens in a new tab, where you can read, print or save it.</span></div> : e.type === 'video' ? <video src={e.open} controls playsInline preload="metadata" /> : e.type === 'audio' ? <audio src={e.open} controls preload="metadata" /> : <p className="small mute">This kind of file opens on your computer. Download it to look at it.</p>}</div>
        <div className="fl-acts"><a className="btn ghost sm" href={e.open} target="_blank" rel="noreferrer">Open in a new tab</a><a className="btn ghost sm" href={e.open} download={e.name}>Download</a></div>
        {e.expires && <p className="small"><Exp on={e.expires} /></p>}
        {e.note && !ch && <p className="small">{e.note}</p>}
        <div className="small"><b>Where it is</b>{e.where.map(w => <div key={w.key}><button className="linkish" onClick={() => onPick(w.key)}>{w.label}</button></div>)}
          {v?.filed && <p className="tiny mute">Filed here from where it was sent. Taking it out of this folder leaves the original where it was.</p>}</div>
        {ch && <div className="fl-edit">
          <label className="field"><span>Name</span><input className="input" value={name} maxLength={200} onChange={x => setName(x.target.value)} /></label>
          <label className="field"><span>Expires (if it does)</span><input className="input" type="date" value={exp} onChange={x => setExp(x.target.value)} /></label>
          <label className="field"><span>Note</span><textarea className="input" rows={2} value={note} maxLength={2000} onChange={x => setNote(x.target.value)} /></label>
          <div className="fl-acts"><button className="btn sm" disabled={busy || (name === e.name && exp === (e.expires ?? '') && note === (e.note ?? ''))} onClick={() => run(() => api(`/api/ops/files/items/${id}`, { method: 'PATCH', json: { name, expires_on: exp, note } }), 'Saved. The earlier version is kept.')}>Save changes</button></div>
        </div>}
        {ch && <div className="fl-edit">
          <b className="small">Move to another folder</b>
          {targets.length ? <div className="fl-acts"><select className="select" value={to} onChange={x => setTo(x.target.value)} aria-label="Folder to move to"><option value="">Pick a folder</option>{targets.map(f => <option key={f.id} value={f.id}>{f.path}</option>)}</select><button className="btn sm" disabled={busy || !to} onClick={() => run(() => api(`/api/ops/files/items/${id}`, { method: 'PATCH', json: { folder_id: to } }), 'Moved.')}>Move</button></div> : <p className="tiny mute">No other folder you can change.</p>}
          <b className="small">A new version</b>
          {up.list.length ? <div className="fl-acts"><span className="small">{up.list[0].name} · {up.list[0].detail}</span><button className="btn sm" disabled={busy || up.list[0].detail.startsWith('Sending')} onClick={async () => run(async () => api(`/api/ops/files/items/${id}/replace`, { method: 'POST', json: { files: await toWire(up.list.slice(0, 1)) } }), 'Replaced. The earlier version is kept in its history.')}>Use this version</button><button className="btn ghost sm" onClick={() => up.clear()}>Cancel</button></div>
            : <label className="btn ghost sm op-add" style={{ alignSelf: 'flex-start' }}>Replace with a new version<input type="file" onChange={x => { if (x.target.files) up.add([x.target.files[0]]); x.target.value = ''; }} /></label>}
          <b className="small">History</b>
          {hist === null ? <button className="linkish small" style={{ alignSelf: 'flex-start' }} onClick={loadHist}>Show older versions</button> : !hist.length ? <p className="tiny mute">No older versions yet.</p>
            : hist.map(h => <div key={h.id} className="fl-hist small"><span>{day(h.at)} · {h.by}{h.note ? ` · ${h.note}` : ''}<br /><span className="tiny mute">{h.name}</span></span>{h.has_file && <a className="linkish" href={`/api/ops/files/items/${id}/versions/${h.id}/file`} target="_blank" rel="noreferrer">Open</a>}{h.action === 'edit' && <button className="linkish" disabled={busy} onClick={() => run(() => api(`/api/ops/files/items/${id}/restore/${h.id}`, { method: 'POST' }), 'Put back. The version it replaced is kept.')}>Put back</button>}</div>)}
          <div className="fl-acts"><button className="btn ghost sm" disabled={busy} onClick={() => run(() => api(`/api/ops/files/items/${id}`, { method: 'DELETE' }), isOwner ? 'Removed. Put it back from Removed files.' : 'Removed. An owner can put it back.')}>Remove from folder</button></div>
        </div>}
        {!v && targets.length > 0 && <div className="fl-edit"><b className="small">Put it in a company folder too</b><p className="tiny mute">It stays where it is. The folder gets the same file, under the folder's own rules for who can see it.</p>
          <div className="fl-acts"><select className="select" value={to} onChange={x => setTo(x.target.value)} aria-label="Folder"><option value="">Pick a folder</option>{targets.map(f => <option key={f.id} value={f.id}>{f.path}</option>)}</select><button className="btn sm" disabled={busy || !to} onClick={() => run(() => api(`/api/ops/files/folders/${to}/file-from`, { method: 'POST', json: { from: e.id } }), 'Filed.')}>File it</button></div></div>}
        {v && isOwner && <div className="fl-edit fl-danger">
          {mode !== 'gone' ? <button className="linkish small" style={{ alignSelf: 'flex-start' }} onClick={() => setMode('gone')}>Delete for good</button> : <>
            <p className="small"><b>Delete for good.</b> This file, every older version of it and the stored copy are deleted and can't be put back. Use it when someone asks for their information to be removed. If the same file is still in a conversation or another folder, it stays there.</p>
            <label className="field"><span>Type delete to confirm</span><input className="input" value={sure} onChange={x => setSure(x.target.value)} autoComplete="off" /></label>
            <div className="fl-acts"><button className="btn danger sm" disabled={busy || sure.trim().toLowerCase() !== 'delete'} onClick={() => run(async () => { const r = await api(`/api/ops/files/items/${id}/delete-for-good`, { method: 'POST', json: { confirm: 'delete' } }); if (r.still_in?.length) toast(`Deleted from Files. The same file is still in ${r.still_in.join(' and ')}.`); }, 'Deleted for good.')}>Delete for good</button><button className="btn ghost sm" onClick={() => { setMode(''); setSure(''); }}>Cancel</button></div></>}
        </div>}
      </div>
    </aside>
  </>;
}

function NewFolder({ parent, parentName, canTop, canInside, onClose, onMade }: { parent: string | null; parentName?: string; canTop: boolean; canInside: boolean; onClose: () => void; onMade: (k: string) => void }) {
  const [name, setName] = useState(''), [where, setWhere] = useState(canInside && parent ? parent : ''), [busy, setBusy] = useState(false);
  const make = async () => { setBusy(true); try { const r = await api('/api/ops/files/folders', { method: 'POST', json: { name, parent_id: where || null } }); toast(`${name} made`); onMade(r.key); } catch (e: any) { toastErr(e.message); setBusy(false); } };
  return <div className="modal-back" onClick={onClose}><div className="modal" role="dialog" aria-label="New folder" onClick={e => e.stopPropagation()}>
    <div className="panel-h"><h2 style={{ flex: 1 }}>New folder</h2><button className="btn ghost sm" onClick={onClose}>Close</button></div>
    <div className="panel-b">
      <label className="field"><span>Name</span><input className="input" value={name} maxLength={80} autoFocus onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && name.trim() && make()} placeholder="Insurance, Contracts, Safety manuals…" /></label>
      {canInside && parent && canTop && <div className="seg" role="radiogroup" aria-label="Where"><button className={where ? 'on' : ''} onClick={() => setWhere(parent)}>Inside {parentName}</button><button className={!where ? 'on' : ''} onClick={() => setWhere('')}>At the top</button></div>}
      <p className="tiny mute">{where ? `It follows ${parentName}'s rules for who can see it until an owner changes them.` : 'Everyone in the company can see a new top-level folder; you and the owners can change it. An owner can change who sees it.'}</p>
    </div>
    <div className="panel-f"><button className="btn primary" disabled={busy || !name.trim()} onClick={make}>{busy ? 'Making…' : 'Make the folder'}</button></div>
  </div></div>;
}

function Share({ folder, onClose, onSaved }: { folder: any; onClose: () => void; onSaved: () => void }) {
  const [people, setPeople] = useState<any[] | null>(null), [roles, setRoles] = useState<string[]>([]), [a, setA] = useState<Access>(folder.access), [same, setSame] = useState(!folder.own_access && folder.path.length > 1), [busy, setBusy] = useState(false);
  useEffect(() => { api('/api/ops/files/people').then(d => { const ids = new Set(d.people.map((p: any) => `user:${p.id}`)), keep = (l: string[]) => l.filter(x => !x.startsWith('user:') || ids.has(x)); setA(cur => ({ view: keep(cur.view), edit: keep(cur.edit) })); setPeople(d.people.filter((p: any) => p.role !== 'owner')); setRoles(d.roles.filter((r: string) => r !== 'owner')); }).catch(e => { toastErr(e.message); onClose(); }); }, []);
  const has = (k: 'view' | 'edit', x: string) => a[k].includes(x);
  const flip = (k: 'view' | 'edit', x: string) => setA(cur => { const on = cur[k].includes(x); const next = { ...cur, [k]: on ? cur[k].filter(y => y !== x) : [...cur[k], x] }; if (k === 'edit' && !on) next.view = next.view.filter(y => y !== x); return next; });
  const save = async () => { setBusy(true); try { await api(`/api/ops/files/folders/${folder.id}`, { method: 'PATCH', json: same ? { inherit: true } : { access: a } }); toast('Saved. The earlier setting is kept in its history.'); onSaved(); } catch (e: any) { toastErr(e.message); setBusy(false); } };
  const Col = ({ k, title, hint }: { k: 'view' | 'edit'; title: string; hint: string }) => <fieldset className="fl-col" disabled={same}><legend><b>{title}</b></legend><p className="tiny mute">{hint}</p>
    {k === 'view' && <label className="fl-check"><input type="checkbox" checked={has('view', 'all')} onChange={() => flip('view', 'all')} /> Everyone in the company</label>}
    {roles.map(r => <label key={r} className="fl-check"><input type="checkbox" checked={has(k, `role:${r}`) || (k === 'view' && (has('view', 'all') || has('edit', `role:${r}`)))} disabled={k === 'view' && (has('view', 'all') || has('edit', `role:${r}`))} onChange={() => flip(k, `role:${r}`)} /> {GROUP_WORD[r] ?? roleWord(r, true)}</label>)}
    {people?.length ? <div className="fl-people">{people.map(p => <label key={p.id} className="fl-check"><input type="checkbox" checked={has(k, `user:${p.id}`) || (k === 'view' && (has('view', 'all') || has('edit', `user:${p.id}`) || has('edit', `role:${p.role}`) || has('view', `role:${p.role}`)))} disabled={k === 'view' && (has('view', 'all') || has('edit', `user:${p.id}`) || has('edit', `role:${p.role}`) || has('view', `role:${p.role}`))} onChange={() => flip(k, `user:${p.id}`)} /> {p.name} <span className="tiny mute">{roleWord(p.role)}</span></label>)}</div> : null}
  </fieldset>;
  return <div className="modal-back" onClick={onClose}><div className="modal fl-share" role="dialog" aria-label={`Who can see ${folder.name}`} onClick={e => e.stopPropagation()}>
    <div className="panel-h"><div style={{ flex: 1 }}><div className="tiny mute">Folder</div><h2>Who can see {folder.name}</h2></div><button className="btn ghost sm" onClick={onClose}>Close</button></div>
    <div className="panel-b">
      {folder.path.length > 1 && <label className="fl-check"><input type="checkbox" checked={same} onChange={e => setSame(e.target.checked)} /> Same as {folder.path[folder.path.length - 2].name}</label>}
      {!people ? <Skeleton rows={4} /> : <div className="fl-cols"><Col k="view" title="Can see it" hint="Open and download its files." /><Col k="edit" title="Can change it" hint="Add, rename, move and remove files and folders inside. They can see it too." /></div>}
      <p className="tiny mute">Owners always see and change every folder. Folders inside follow this one unless you set them on their own. Files {PRODUCT} keeps on a conversation or a record follow that conversation or record, not this.</p>
    </div>
    <div className="panel-f"><button className="btn primary" disabled={busy || !people} onClick={save}>{busy ? 'Saving…' : 'Save'}</button><button className="btn ghost" onClick={onClose}>Cancel</button></div>
  </div></div>;
}

function Removed({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<any[] | null>(null), [busy, setBusy] = useState('');
  const load = () => api('/api/ops/files/removed').then(d => setList(d.removed)).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  const back = async (r: any) => { setBusy(r.vid); try { await api(r.folder ? `/api/ops/files/folders/restore/${r.vid}` : `/api/ops/files/items/${r.id}/restore/${r.vid}`, { method: 'POST' }); toast(`${r.name} is back`); load(); onChanged(); } catch (e: any) { toastErr(e.message); } setBusy(''); };
  const sorted = useMemo(() => list ?? [], [list]);
  return <div className="modal-back" onClick={onClose}><div className="modal" role="dialog" aria-label="Removed files" onClick={e => e.stopPropagation()}>
    <div className="panel-h"><h2 style={{ flex: 1 }}>Removed files and folders</h2><button className="btn ghost sm" onClick={onClose}>Close</button></div>
    <div className="panel-b">{!list ? <Skeleton rows={3} /> : !sorted.length ? <p className="small mute">Nothing removed from company folders.</p> : sorted.map(r => <div key={r.vid} className="fl-hist small"><span>{r.folder ? 'Folder: ' : ''}<b>{r.name}</b><br /><span className="tiny mute">Removed by {r.by}, {day(r.at)}</span></span><button className="btn ghost sm" disabled={!!busy} onClick={() => back(r)}>Put back</button></div>)}
      <p className="tiny mute">A file put back goes into the folder it was in. If that folder is gone too, it shows under Put back without a folder.</p></div>
  </div></div>;
}
export { Link };
