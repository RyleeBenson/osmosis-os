// Load list for one booking, on the job page: what goes out, each team member's answer, add/remove, send to staff,
// accept on someone's behalf, check back in. Same API as the phone app: /api/ops/loadout/*.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { toast, toastErr } from '../ui';
import { shrinkPhoto } from './Field';
import { PRODUCT } from '../../../worker/src/brand';

const OFFER: Record<string, [string, string]> = { accepted: ['Accepted', 'green'], sent: ['Waiting', 'blue'], changes: ['Wants changes', 'amber'], declined: ['Can’t', 'red'] };
const ITEM: Record<string, [string, string]> = { planned: ['Planned', 'blue'], out: ['Out', 'green'], returned: ['Back', ''] };
const qn = (i: any) => `${i.kind === 'item' && i.qty !== 1 ? `${i.qty} x ` : ''}${i.name ?? '—'}`;

export function LoadoutPanel({ bookingId }: { bookingId: string }) {
  const [l, setL] = useState<any>(null); const [opts, setOpts] = useState<any>(null); const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(''); const [qty, setQty] = useState(1);
  const [code, setCode] = useState(''); const [short, setShort] = useState(false); const [why, setWhy] = useState(''); const [sug, setSug] = useState<any[] | null>(null); const [work, setWork] = useState('');
  const cam = useRef<HTMLInputElement>(null);
  const load = () => api(`/api/ops/loadout/booking/${bookingId}`).then(setL).catch(() => setL(null));
  useEffect(() => { load(); }, [bookingId]);
  if (!l) return null;
  const edit = !!l.canEdit;
  async function add() {
    const [kind, ref_id, from_place] = pick.split('|'); if (!kind) return;
    try { setL(await api(`/api/ops/loadout/booking/${bookingId}/items`, { method: 'POST', json: { kind, ref_id, from_place, qty } })); setPick(''); setQty(1); } catch (e: any) { toastErr(e.message); }
  }
  async function act(path: string, json: any = {}, ok = '') {
    setBusy(true);
    try { const r = await api(`/api/ops/loadout/booking/${bookingId}/${path}`, { method: 'POST', json }); setL(r.loadout ?? r); if (path === 'offer') { const good = ['logged', 'queued', 'sent', 'already accepted']; const ok = r.sent.filter((s: any) => good.includes(s.status)).map((s: any) => s.name.split(' ')[0]); const bad = r.sent.filter((s: any) => !good.includes(s.status)).map((s: any) => `${s.name.split(' ')[0]}: ${s.status === 'no phone' ? 'no mobile number on file' : s.status === 'blocked' ? 'opted out of texts' : 'didn’t send'}`); toast([ok.length ? `Sent to ${ok.join(' and ')}.` : '', ...bad].filter(Boolean).join(' ')); } else if (ok) toast(ok); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  const ck = l.check ?? { canCheck: false, checked: 0, total: 0, confirm: null, photo: null };
  const going = l.items.filter((i: any) => i.status !== 'returned'); const unticked = going.filter((i: any) => !i.checked_at);
  const seen = new Map<string, any>((ck.photo?.items ?? []).map((x: any) => [x.id, x]));
  const VIA: Record<string, string> = { scan: 'scanned', photo: 'photo', tick: '' };
  // Office takes back a confirmation made by mistake. Its line comes off the job's timeline with it.
  async function takeBack() { if (!confirm('Take back this load confirmation? It comes off the job’s timeline too.')) return; try { setL(await api(`/api/ops/loadout/checks/${l.check.confirm.id}`, { method: 'DELETE' })); toast('Confirmation taken back.'); dispatchEvent(new Event('sr-job-changed')); } catch (e: any) { toastErr(e.message); } }
  async function tick(i: any, on: boolean) { try { setL(await api(`/api/ops/loadout/items/${i.id}/check`, { method: 'POST', json: { on } })); } catch (e: any) { toastErr(e.message); } }
  async function scan() { if (!code.trim()) return; try { const r = await api(`/api/ops/loadout/booking/${bookingId}/scan`, { method: 'POST', json: { code } }); setL(r); setCode(''); toast(`${r.scanned} ticked.`); } catch (e: any) { toastErr(e.message); } }
  async function photoCheck(files: FileList | null) {
    if (!files?.length) return; setWork('photo');
    try { const photos = []; for (const f of Array.from(files).slice(0, 20)) photos.push(await shrinkPhoto(f)); setL(await api(`/api/ops/loadout/booking/${bookingId}/photo-check`, { method: 'POST', json: { photos } })); }
    catch (e: any) { toastErr(e.message); } finally { setWork(''); if (cam.current) cam.current.value = ''; }
  }
  async function tickSeen() { const ids = unticked.filter((i: any) => seen.get(i.id)?.seen === 'yes').map((i: any) => i.id); if (!ids.length) return; try { setL(await api(`/api/ops/loadout/booking/${bookingId}/check`, { method: 'POST', json: { ids, via: 'photo' } })); } catch (e: any) { toastErr(e.message); } }
  async function confirmLoad() {
    if (unticked.length && !short) { setShort(true); return; }
    setWork('confirm');
    try { setL(await api(`/api/ops/loadout/booking/${bookingId}/confirm`, { method: 'POST', json: { short: unticked.length > 0, note: why } })); setShort(false); setWhy(''); toast(unticked.length ? 'Load confirmed. The office has been told what stayed behind.' : 'Load confirmed.'); }
    catch (e: any) { toastErr(e.message); } finally { setWork(''); }
  }
  async function suggest() { if (sug) { setSug(null); return; } setWork('sug'); try { setSug((await api(`/api/ops/loadout/booking/${bookingId}/suggest`)).picks); } catch (e: any) { toastErr(e.message); } finally { setWork(''); } }
  async function askAi() { setWork('ai'); try { const r = await api(`/api/ops/loadout/booking/${bookingId}/suggest-ai`, { method: 'POST' }); setSug(cur => [...(cur ?? []).filter((p: any) => p.source !== 'ai'), ...r.picks]); if (!r.picks.length) toast(`The scope does not clearly call for anything else you have in ${PRODUCT}.`); } catch (e: any) { toastErr(e.message); } finally { setWork(''); } }
  async function addPick(p: any) { try { setL(await api(`/api/ops/loadout/booking/${bookingId}/items`, { method: 'POST', json: { kind: p.kind, ref_id: p.ref_id, from_place: p.from_place ?? undefined, qty: p.qty } })); setSug(cur => (cur ?? []).filter((x: any) => x !== p)); } catch (e: any) { toastErr(e.message); } }
  async function takeBackAccept(c: any) { if (!confirm(`Take back ${c.name}'s accept? It goes back to sent, and if nobody else has accepted, the load goes back to planned.`)) return; try { const r = await api(`/api/ops/loadout/booking/${bookingId}/accept/${c.person_id}`, { method: 'DELETE' }); setL(r.loadout); toast(`${c.name.split(' ')[0]}'s accept taken back.`); } catch (e: any) { toastErr(e.message); } }
  const out = l.items.some((i: any) => i.status === 'out');
  const waiting = l.crew.find((c: any) => c.offer && c.offer.status !== 'accepted');
  return (
    <div className="sheet-b" style={{ borderTop: '1px solid var(--rule-2)', paddingTop: 10 }}>
      <div className="row small" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
        {l.crew.map((c: any) => { const o = c.offer ? OFFER[c.offer.status] : ['Not sent', '']; return <span key={c.person_id}><b>{c.name.split(' ')[0]}</b> <span className={`pill ${o[1]}`}>{o[0]}{c.offer?.via === 'text' ? ' · text' : ''}</span>{c.offer?.note && <span className="tiny" style={{ color: 'var(--amber)' }}> {c.offer.note}</span>}{edit && c.offer?.status === 'accepted' && <> <button className="linkbtn tiny" aria-label={`Take back ${c.name}'s accept`} onClick={() => takeBackAccept(c)}>Take back</button></>}</span>; })}
      </div>
      {l.items.length === 0 ? <div className="tiny mute">Nothing extra on the load yet. Each person’s usual kit is added when you send it.</div> : (
        <table className="log dense"><tbody>{l.items.map((i: any) => (
          <tr key={i.id}>
            {ck.canCheck && <td className="lo-ck">{i.status !== 'returned' && <input type="checkbox" checked={!!i.checked_at} onChange={e => tick(i, e.target.checked)} aria-label={`${qn(i)} is on the vehicle`} />}</td>}
            <td className="small">{qn(i)}{i.code && <span className="tiny mute mono"> {i.code}</span>}{i.from_name && <div className="tiny mute">from {i.from_name}</div>}{i.note && <div className="tiny" style={{ color: 'var(--amber)' }}>{i.note}</div>}{i.clash && <div className="tiny" style={{ color: 'var(--red)' }}>Also on {i.clash} at the same time. It can only go on one.</div>}{i.checked_at && <div className="tiny mute">On the vehicle{VIA[i.checked_via] ? ` (${VIA[i.checked_via]})` : ''} · {i.checked_by}</div>}{!i.checked_at && seen.has(i.id) && i.status !== 'returned' && <div className={`tiny lo-seen ${seen.get(i.id).seen}`}>Photo check: {seen.get(i.id).seen === 'yes' ? 'looks like it is there' : seen.get(i.id).seen === 'no' ? 'not seen' : 'can’t tell'}. {seen.get(i.id).note}</div>}</td>
            <td className="n"><span className={`pill ${ITEM[i.status]?.[1] ?? ''}`}>{ITEM[i.status]?.[0] ?? i.status}</span>{edit && i.status === 'planned' && <button className="linkbtn tiny" style={{ marginLeft: 6 }} onClick={async () => { try { setL(await api(`/api/ops/loadout/items/${i.id}`, { method: 'DELETE' })); } catch (e: any) { toastErr(e.message); } }}>Remove</button>}</td>
          </tr>))}</tbody></table>
      )}
      {ck.confirm && <div className={`lo-conf ${ck.confirm.short?.length || ck.confirm.changed ? 'warn' : ''}`} role="status"><b>Load confirmed</b> {ck.confirm.local.slice(11)} by {ck.confirm.by} · {ck.confirm.on?.length ?? 0} of {(ck.confirm.on?.length ?? 0) + (ck.confirm.short?.length ?? 0)} on{ck.confirm.short?.length ? <div>Left without: {ck.confirm.short.join(', ')}. {ck.confirm.note}</div> : null}{ck.confirm.changed && <div>The load changed after that. Check it and confirm again.</div>}{l.canEdit && ck.confirm.id && <div><button className="linkbtn" onClick={takeBack}>Take back this confirmation</button></div>}</div>}
      {ck.canCheck && (!ck.confirm || ck.confirm.changed || unticked.length > 0) && <div className="lo-check noprint">
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <span className="small"><b>Before you leave:</b> {ck.checked} of {ck.total} ticked</span><span className="sp" />
          <input className="input sm" style={{ width: 150 }} placeholder="Scan or type a tag" value={code} onChange={e => setCode(e.target.value)} onKeyDown={e => e.key === 'Enter' && scan()} aria-label="Tag code" />
          <button className="btn ghost sm" disabled={!code.trim()} onClick={scan}>Tick</button>
          <input ref={cam} type="file" accept="image/*" multiple hidden onChange={e => photoCheck(e.target.files)} />
          <button className="btn ghost sm" disabled={!!work} onClick={() => cam.current?.click()}>{work === 'photo' ? <><span className="spinner" style={{ marginRight: 6 }} />Looking</> : 'Check with a photo'}</button>
          <button className="btn sm" disabled={!!work} onClick={confirmLoad}>{unticked.length ? 'Confirm load…' : 'Confirm load'}</button>
        </div>
        {ck.photo && <div className="lo-photo">
          <div className="tiny mute">Photo check at {ck.photo.local.slice(11)} by {ck.photo.by}. The AI only says what it can see. You tick what is really on the vehicle.</div>
          {ck.photo.photos?.length > 0 && <div className="lo-thumbs">{ck.photo.photos.map((a: any) => <a key={a.id} href={a.url} target="_blank" rel="noreferrer"><img src={a.url} alt={a.name} loading="lazy" /></a>)}</div>}
          {ck.photo.extra?.length > 0 && <div className="tiny">Also in the photos, not on the list: {ck.photo.extra.join('; ')}</div>}
          {unticked.some((i: any) => seen.get(i.id)?.seen === 'yes') && <button className="btn ghost sm" onClick={tickSeen}>Tick the {unticked.filter((i: any) => seen.get(i.id)?.seen === 'yes').length} it saw</button>}
        </div>}
        {short && unticked.length > 0 && <div className="lo-short">
          <div className="small"><b>Leaving without:</b> {unticked.map(qn).join(', ')}</div>
          <input className="input sm" placeholder="Why? The office sees this." value={why} onChange={e => setWhy(e.target.value)} aria-label="Why these are staying behind" />
          <div className="row" style={{ gap: 6 }}><button className="btn ghost sm" onClick={() => setShort(false)}>Go back</button><button className="btn sm" disabled={!why.trim() || !!work} onClick={confirmLoad}>Confirm and leave without them</button></div>
        </div>}
      </div>}
      {edit && sug && <div className="lo-sug">
        {sug.length === 0 ? <div className="tiny mute">No past jobs like this one have a load list yet, so there is nothing to go on. Suggestions build up as loads go out.</div> : sug.map((p: any) => (
          <div key={p.kind + p.ref_id} className="lo-pick">
            <div className="small"><b>{p.kind === 'item' && p.qty !== 1 ? `${p.qty} x ` : ''}{p.name}</b>{p.code && <span className="tiny mute mono"> {p.code}</span>} {p.source === 'ai' && <span className="pill">AI suggestion, check it</span>}<div className="tiny mute">{p.why}</div><div className={`tiny ${p.ok ? 'mute' : 'lo-seen no'}`}>{p.state}</div></div>
            <button className="btn ghost sm" disabled={!p.ok} onClick={() => addPick(p)}>Add</button>
          </div>))}
        <div className="row" style={{ gap: 8, marginTop: 6 }}><button className="linkbtn tiny" disabled={!!work} onClick={askAi}>{work === 'ai' ? 'Reading the scope…' : 'Have the AI read the job’s scope for more'}</button></div>
      </div>}
      {edit && <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        <select className="input sm" style={{ flex: 1, minWidth: 200 }} value={pick} onFocus={() => !opts && api('/api/ops/loadout/options').then(setOpts)} onChange={e => setPick(e.target.value)}>
          <option value="">Add equipment, parts or a trailer…</option>
          {opts && <>
            <optgroup label="Equipment">{opts.assets.map((a: any) => <option key={a.id} value={`asset|${a.id}`} disabled={a.status !== 'in'}>{a.name}{a.status !== 'in' ? ` (${a.status})` : ''}</option>)}</optgroup>
            <optgroup label="Parts and supplies">{opts.items.map((i: any) => <option key={i.id + i.place_id} value={`item|${i.id}|${i.place_id}`}>{i.name} · {i.place} · {i.qty} on hand</option>)}</optgroup>
            <optgroup label="Vehicles and trailers">{opts.units.map((u: any) => <option key={u.id} value={`unit|${u.id}`}>{u.name}</option>)}</optgroup>
          </>}
        </select>
        {pick.startsWith('item|') && <input className="input sm num" style={{ width: 60 }} type="number" min={1} value={qty} onChange={e => setQty(Number(e.target.value) || 1)} />}
        <button className="btn ghost sm" disabled={!pick} onClick={add}>Add</button>
        <button className="btn ghost sm" disabled={work === 'sug'} aria-expanded={!!sug} onClick={suggest}>{sug ? 'Hide suggestions' : 'Suggest'}</button>
        <span className="sp" />
        {out && <button className="btn ghost sm" disabled={busy} onClick={() => act('return', {}, 'Equipment checked back in.')}>Back in</button>}
        {waiting && <button className="btn ghost sm" disabled={busy} onClick={() => act('accept', { person_id: waiting.person_id }, `Accepted for ${waiting.name}.`)}>{waiting.name.split(' ')[0]} said yes on the phone</button>}
        <button className="btn sm" disabled={busy || !l.crew.length} onClick={() => act('offer')}>{l.crew.some((c: any) => c.offer) ? 'Send again' : 'Send to staff'}</button>
      </div>}
    </div>
  );
}
