// Something for OSMO to design with, when the owner wants to give it (server: worker/src/ops/ourlook.ts): their logo, photos,
// things they like the look of, and how it should feel. All of it is optional. Each thing is saved as it is added, and every
// tool built after that is made with what is there.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { putPicture } from './hublook';
import { toastErr } from './ui';
import { AGENT } from '../../worker/src/brand';

interface Kit { on: boolean; logo: boolean; feel: string; photos: Pic[]; likes: Pic[]; can_look: boolean; most: { photos: number; likes: number } }
interface Pic { id: string; name: string; own?: boolean }
type Kind = 'photos' | 'likes';
/** The size it is worth: a phone's photo is several times larger than any screen it will be shown on. */
export async function sized(file: File, most: number, png = /png|webp|gif|svg/.test(file.type)): Promise<Blob> {
  const url = URL.createObjectURL(file), img = new Image(); try { img.src = url; await img.decode(); } catch { throw new Error(`${file.name || 'That picture'} could not be read. Try it as a JPG or PNG.`); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  const w = img.naturalWidth || most, h = img.naturalHeight || most, k = Math.min(1, most / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
  const b = await new Promise<Blob | null>(ok => c.toBlob(ok, png ? 'image/png' : 'image/jpeg', .86)); if (!b) throw new Error(`${file.name || 'That picture'} could not be read.`); return b;
}
const asData = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('That picture could not be read.')); r.readAsDataURL(b); });
const X = () => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>;

/** What is there now, or null while it is read, and when there is no builder here to use it. */
export function useLookKit(want: boolean) {
  const [k, setK] = useState<Kit | null>(null), load = () => api<Kit>('/api/ops/our-look').then(x => setK(x.on ? x : null)).catch(() => {});
  useEffect(() => { if (want) load(); }, [want]); return { k, load };
}
export const kitCount = (k: Kit | null) => k ? k.photos.length + k.likes.length + (k.logo ? 1 : 0) + (k.feel ? 1 : 0) : 0;

export function LookKit({ k, load }: { k: Kit; load: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(''), [url, setUrl] = useState(''), [feel, setFeel] = useState(k.feel), pick = useRef<HTMLInputElement>(null), what = useRef<Kind | 'logo'>('photos'), saved = useRef(k.feel);
  const doing = async (say: string, f: () => Promise<unknown>) => { setBusy(say); try { await f(); } catch (e: any) { toastErr(e.message); } await load(); setBusy(''); };
  const open = (kind: Kind | 'logo') => { what.current = kind; const i = pick.current!; i.multiple = kind !== 'logo'; i.click(); };
  const take = (list: File[]) => {
    const kind = what.current; if (!list.length) return;
    if (kind === 'logo') return doing('Saving your logo', async () => {
      const f = list[0]; let b: Blob = f; if (!(/svg/.test(f.type) && f.size < 190_000)) for (const most of [900, 600, 400, 240]) { b = await sized(f, most, true); if (b.size < 190_000) break; }
      await api('/api/ops/setup/logo', { method: 'PUT', json: { data: await asData(b) } });
    });
    const room = Math.max(0, 24 - k[kind].length), some = list.slice(0, room); if (some.length < list.length) toastErr(`${room ? `Only the first ${room} went in. ` : ''}That is as many as fit here. Take some off first.`); if (!some.length) return;
    return doing(some.length > 1 ? `Adding ${some.length} pictures` : 'Adding it', async () => {
      const { id } = await api<{ id: string }>('/api/ops/our-look/folder', { method: 'POST', json: { kind } });
      // One after another, so the newest stays the last one picked and a phone doesn't run out of room.
      for (const f of some) await putPicture(id, f);
    });
  };
  const off = (p: Pic) => doing('Taking it off', () => api(`/api/ops/files/items/${p.id}`, { method: 'DELETE' }));
  const page = () => { const u = url.trim(); if (u) doing('Opening that page. This takes up to half a minute', async () => { await api('/api/ops/our-look/site', { method: 'POST', json: { url: u } }); setUrl(''); }); };
  const keepFeel = () => { const f = feel.trim(); if (f !== saved.current) api<{ feel: string }>('/api/ops/our-look', { method: 'PUT', json: { feel: f } }).then(r => { saved.current = r.feel; load(); }).catch(e => toastErr(e.message)); };
  const row = (xs: Pic[], kind: Kind) => <ul className="lk-pics">{xs.map((p, i) => <li key={p.id} className={i >= k.most[kind] ? 'past' : ''}><img src={`/api/ops/files/items/${p.id}/file`} alt={p.name} loading="lazy" /><button type="button" disabled={!!busy} aria-label={`Take off ${p.name}`} onClick={() => off(p)}><X /></button></li>)}
    <li className="add"><button type="button" disabled={!!busy} onClick={() => open(kind)}>{kind === 'photos' ? 'Add photos' : 'Add a picture'}</button></li></ul>;
  return <section className="lk" aria-label="Your look">
    <div className="lk-part"><h3>Your photos</h3><p>Your place, your work, what you sell. They can show in your tools, so your whole team can open them.</p>{row(k.photos, 'photos')}
      {k.photos.length > k.most.photos && <p className="lk-note">{AGENT} works from the newest {k.most.photos}.</p>}</div>
    <div className="lk-part"><h3>Things you like the look of</h3><p>A poster, a shop, a page. {AGENT} takes the feeling. It is never copied and never shows in a tool.</p>{row(k.likes, 'likes')}
      {k.likes.length > k.most.likes && <p className="lk-note">{AGENT} works from the newest {k.most.likes}.</p>}
      {k.can_look && <form className="lk-line" onSubmit={e => { e.preventDefault(); e.stopPropagation(); page(); }}><input value={url} onChange={e => setUrl(e.target.value)} disabled={!!busy} aria-label="Address of a page you like" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} placeholder="Or a page you like" /><button className="btn" disabled={!!busy || !url.trim()}>Add page</button></form>}</div>
    <label className="lk-part"><h3>How it should feel</h3><span className="lk-line"><input value={feel} onChange={e => setFeel(e.target.value)} onBlur={keepFeel} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); keepFeel(); } }} maxLength={400} placeholder="Loud and quick, like race day" /></span></label>
    {!k.logo && <div className="lk-part"><h3>Your logo</h3><div><button type="button" className="lk-logo" disabled={!!busy} onClick={() => open('logo')}>Add your logo</button></div></div>}
    <p className="lk-note" role="status">{busy ? `${busy}…` : 'Saved as you go. Every tool built from now on uses it.'}</p>
    <input ref={pick} type="file" accept="image/*" hidden onChange={e => { const l = Array.from(e.target.files ?? []); e.target.value = ''; take(l); }} />
  </section>;
}
