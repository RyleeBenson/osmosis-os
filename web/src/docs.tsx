// Pictures and documents on people, vehicles and equipment (Mac app review: files and photos everywhere).
// One avatar for the whole app (brand spec D: people are circles, things are rounded squares, no colour per role),
// a picture button for profile and vehicle pages, and a Documents section with a type and an expiry date per document.
import { EditedMark } from './history';
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { toast, Skeleton, Icon, toastErr } from './ui';
import { dayLabel } from './ops';

export type On = 'person' | 'unit' | 'asset';
const initials = (name: string) => name.trim().split(/\s+/).filter(Boolean).map(w => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase().slice(0, 2);
export const fileUrl = (id: string) => `/api/ops/field/files/${id}`;

/** A person's photo or initials (circle); a vehicle or tool's photo or icon (rounded square). */
export function Avatar({ fileId, name, thing, size = 32 }: { fileId?: string | null; name: string; thing?: boolean; size?: 20 | 24 | 32 | 40 | 72 }) {
  const [bad, setBad] = useState(false);
  return <span className={`av av-${size} ${thing ? 'thing' : ''}`} aria-hidden="true">{fileId && !bad ? <img src={fileUrl(fileId)} alt="" onError={() => setBad(true)} /> : thing ? Icon.truck : initials(name)}</span>;
}

/** Read a picked file. Photos are scaled down in the browser so they stay well under the upload limit. */
async function readFile(file: File, square?: number): Promise<string> {
  const asUrl = () => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Couldn’t read that file.')); r.readAsDataURL(file); });
  if (file.type === 'application/pdf') { if (file.size > 14_000_000) throw new Error('That PDF is over 14 MB. Scan it at a lower quality or take a photo of it.'); return asUrl(); }
  if (!/^image\//.test(file.type)) throw new Error('Pick a photo or a PDF.');
  const url = await asUrl();
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Couldn’t open that photo. Try a JPEG or PNG.')); i.src = url; });
  const cv = document.createElement('canvas'); const ctx = cv.getContext('2d')!;
  if (square) { const s = Math.min(img.width, img.height); cv.width = cv.height = Math.min(square, s); ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, cv.width, cv.height); }
  else { const k = Math.min(1, 2000 / Math.max(img.width, img.height)); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); ctx.drawImage(img, 0, 0, cv.width, cv.height); }
  return cv.toDataURL('image/jpeg', 0.86);
}

/** The big picture on a profile or vehicle page. With `canEdit` it is a button: choose a photo or remove it. */
export function PhotoButton({ on, id, fileId, name, canEdit, onChange }: { on: On; id: string; fileId?: string | null; name: string; canEdit: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const input = useRef<HTMLInputElement>(null); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); document.addEventListener('pointerdown', close); document.addEventListener('keydown', key); return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); }; }, [open]);
  async function pick(f?: File | null) {
    if (!f) return; setBusy(true); setOpen(false);
    try { await api(`/api/ops/photos/${on}/${id}`, { method: 'PUT', json: { image: await readFile(f, 640) } }); toast('Picture saved.'); onChange(); }
    catch (e: any) { toast(`${e.message} The old picture is still there.`); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  }
  async function remove() { setOpen(false); setBusy(true); try { await api(`/api/ops/photos/${on}/${id}`, { method: 'DELETE' }); toast('Picture removed.'); onChange(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  const av = <Avatar fileId={fileId} name={name} thing={on !== 'person'} size={72} />;
  if (!canEdit) return <div className="photo-btn-wrap">{av}</div>;
  return (
    <div className="photo-btn-wrap" ref={box}>
      <button type="button" className={`photo-btn ${busy ? 'busy' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={fileId ? `Change the picture of ${name}` : `Add a picture of ${name}`} onClick={() => setOpen(!open)}>{av}<span className="photo-badge" aria-hidden="true">{Icon.camera}</span></button>
      <input ref={input} type="file" accept="image/*" hidden onChange={e => pick(e.target.files?.[0])} />
      {open && <div className="menu photo-menu" role="menu"><button role="menuitem" onClick={() => input.current?.click()}>{fileId ? 'Choose another photo' : 'Choose a photo'}</button>{fileId && <button role="menuitem" onClick={remove}>Remove photo</button>}</div>}
    </div>
  );
}

const TONE: Record<string, [string, string]> = { expired: ['Expired', 'red'], soon: ['Expires soon', 'amber'], ok: ['Current', 'green'], none: ['No expiry', ''] };
/** Documents kept on one person, vehicle or piece of equipment: type, expiry, the file, and who can see it. */
export function Documents({ on, id, title = 'Documents' }: { on: On; id: string; title?: string }) {
  const [d, setD] = useState<any>(null); const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [f, setF] = useState<{ doc_type: string; title: string; expires_on: string; file: File | null }>({ doc_type: '', title: '', expires_on: '', file: null });
  const load = () => api(`/api/ops/docs?on=${on}&id=${encodeURIComponent(id)}`).then(setD).catch(() => setD({ docs: [], can_add: false, types: [], hidden: true }));
  useEffect(() => { setD(null); load(); }, [on, id]);
  if (!d) return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><Skeleton rows={2} /></div>;
  // Personal documents are the owner's only: everyone else sees no section at all, not an empty one.
  if (d.hidden || (d.personal && !d.can_add && d.docs.length === 0)) return null;
  async function save() {
    setErr(''); if (!f.doc_type) return setErr('Pick what kind of document this is.'); if (!f.file && !f.title.trim()) return setErr('Add a photo or PDF, or give it a title.');
    setBusy(true);
    try { await api('/api/ops/docs', { method: 'POST', json: { on, id, doc_type: f.doc_type, title: f.title, expires_on: f.expires_on, file: f.file ? await readFile(f.file) : undefined } }); toast('Document saved.'); setAdding(false); setF({ doc_type: '', title: '', expires_on: '', file: null }); load(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function remove(x: any) { if (!confirm(`Remove "${x.title}"? ${x.personal ? "The file is deleted too." : "A copy is kept: the owner or office can restore it from Settings, Removed records."}`)) return; try { await api(`/api/ops/docs/${x.id}`, { method: 'DELETE' }); toast('Removed.'); load(); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="sheet docs">
      <div className="sheet-h"><div><h2>{title}</h2><div className="tiny mute">{d.who}{d.personal ? ` Deleted ${d.keep_months / 12} year${d.keep_months === 12 ? '' : 's'} after they expire.` : ''}</div></div>{d.can_add && !adding && <button className="btn ghost sm" onClick={() => setAdding(true)}>Add a document</button>}</div>
      {adding && <div className="sheet-b stack doc-form">
        <div className="grid g3" style={{ gap: 10 }}>
          <div className="field"><label htmlFor={`dt-${id}`}>Kind</label><select id={`dt-${id}`} className="select" value={f.doc_type} onChange={e => setF({ ...f, doc_type: e.target.value })}><option value="">Pick one</option>{d.types.map((t: any) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></div>
          <div className="field"><label htmlFor={`dx-${id}`}>Expires (optional)</label><input id={`dx-${id}`} className="input" type="date" value={f.expires_on} onChange={e => setF({ ...f, expires_on: e.target.value })} /></div>
          <div className="field"><label htmlFor={`dn-${id}`}>Title (optional)</label><input id={`dn-${id}`} className="input" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="e.g. Class 1, policy number" /></div>
        </div>
        <div className="field"><label htmlFor={`df-${id}`}>Photo or PDF</label><input id={`df-${id}`} className="input" type="file" accept="image/*,application/pdf" onChange={e => setF({ ...f, file: e.target.files?.[0] ?? null })} /></div>
        {err && <div className="cf block"><i>!</i>{err}</div>}
        <div className="row"><span className="sp" /><button className="btn ghost" disabled={busy} onClick={() => { setAdding(false); setErr(''); }}>Cancel</button><button className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save document'}</button></div>
      </div>}
      {d.docs.length === 0 ? (!adding && <div className="empty small">{on === 'person' ? 'No documents yet. Keep the licence, driver’s abstract and insurance here, each with its expiry date.' : on === 'unit' ? 'No documents yet. Keep the insurance copy, registration, weight rating and tool inventory here.' : 'No documents yet.'}</div>) : (
        <div className="doc-list">{d.docs.map((x: any) => (
          <div key={x.id} className="doc-row">
            <span className="doc-ico" aria-hidden="true">{Icon.reports}</span>
            <div className="doc-main"><b>{x.has_file ? <a href={`/api/ops/docs/${x.id}/file`} target="_blank" rel="noreferrer">{x.title}</a> : x.title}</b><EditedMark list tbl="documents" id={x.id} bump={JSON.stringify([x.title, x.expires_on])} current={x} onRestore={load} /><div className="tiny mute">{x.type_label}{x.has_file ? (x.mime === 'application/pdf' ? ' · PDF' : ' · photo') : ' · no file'} · added {dayLabel(x.created_at.slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}</div></div>
            <span className={`pill ${TONE[x.state][1]}`}>{x.state === 'none' ? TONE.none[0] : `${TONE[x.state][0]} · ${dayLabel(x.expires_on, { month: 'short', day: 'numeric', year: 'numeric' })}`}</span>
            {d.can_add && <button className="x" aria-label={`Remove ${x.title}`} onClick={() => remove(x)}>×</button>}
          </div>))}</div>
      )}
    </div>
  );
}
