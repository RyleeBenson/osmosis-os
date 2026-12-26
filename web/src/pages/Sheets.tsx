// Day sheets: each person's day (jobs, site, GPS, contact, unit, staff mates, scope), printable,
// and pushed to each person's phone once their sign-in is linked to their employee record.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Link, useRoute, toast, Skeleton, toastErr } from '../ui';
import { useMeta, can, addDays, dayLabel, hm, typeLabel, isCrew, roleWord } from '../ops';
import { cacheDrafts, openTicket, OutboxBar } from './Tickets';
import { RoadReport } from './Roads';
import { cacheSafety, flhaDone, MyJourney } from './Safety';
import { ClockCard } from './Field';
import { Pretrip, shrink } from '../pretrip';
import { Directions, placeTo } from '../place';

/** The work orders the units on this sheet require, from the company's own unit type rules. */
function ticketsFor(types: any[], stops: any[]) {
  const need = new Set<string>();
  for (const x of stops) { const ty = types.find(t => t.code === x.type); try { for (const k of JSON.parse(ty?.tickets || '[]')) need.add(k); } catch { /* none */ } }
  return need.size ? `Work orders on you: ${[...need].join(', ')}.` : '';
}

export default function Sheets({ date: initial }: { date?: string }) {
  const { meta } = useMeta();
  const { go } = useRoute();
  const only = new URLSearchParams(location.search).get('p');
  const [date, setDate] = useState(initial && /^\d{4}-\d{2}-\d{2}$/.test(initial) ? initial : meta ? (isCrew(meta.role) ? meta.today : addDays(meta.today, 1)) : '');
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [pretrip, setPretrip] = useState<any>(null);
  const [breakdown, setBreakdown] = useState<any>(null);
  // A check-in made in Ask, or a finished pre-trip, shows here without a reload.
  const [clockKey, setClockKey] = useState(0);
  useEffect(() => { const h = () => { setClockKey(k => k + 1); reload(); }; addEventListener('sr-checkin', h); return () => removeEventListener('sr-checkin', h); }, [date]);
  const reload = () => api(`/api/ops/sheets?date=${date}`).then(setD);
  useEffect(() => { if (!date) return; setD(null); api(`/api/ops/sheets?date=${date}`).then(x => { setD(x); if (isCrew(meta?.role)) { const bids = x.sheets.flatMap((s: any) => s.stops.filter((st: any) => st.job_id).map((st: any) => st.bid)); cacheDrafts(bids); if (date === meta.today) cacheSafety(bids); } }); history.replaceState(null, '', `/sheets/${date}${only ? `?p=${only}` : ''}`); }, [date]);
  if (!meta) return null;
  const list = (d?.sheets ?? []).filter((s: any) => !only || s.person_id === only);
  const fieldUi = ['field', 'owner', 'dispatcher'].includes(meta.role);
  async function send() {
    if (!confirm(`Send ${dayLabel(date)} sheets to everyone on them? People with the app linked get a phone notification.`)) return;
    setBusy(true);
    try { const r = await api('/api/ops/sheets/send', { method: 'POST', json: { date } }); toast(`${r.sheets} sheets ready · ${r.pushed} phone notification${r.pushed === 1 ? '' : 's'}${r.notLinked.length ? ` · ${r.notLinked.length} not linked to a sign-in yet` : ''}`); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <OutboxBar />
      {isCrew(meta.role) && <MyJourney bump={d} />}
      <div className="bhead">
        <h1>{isCrew(meta.role) ? 'My day' : 'Day sheets'}</h1>
        <div className="datenav noprint">
          <button onClick={() => setDate(addDays(date, -1))}>‹</button>
          <span className="lbl">{dayLabel(date, { weekday: 'short', month: 'short', day: 'numeric' })}{date === meta.today ? ' · Today' : date === addDays(meta.today, 1) ? ' · Tomorrow' : ''}</span>
          <button onClick={() => setDate(addDays(date, 1))}>›</button>
        </div>
        <span className="sp" />
        {only && <Link to={`/sheets/${date}`} className="btn ghost sm noprint">Everyone</Link>}
        {isCrew(meta.role) && can(meta, 'tickets.write') && <Link to="/scan" className="btn ghost sm noprint">Scan parts</Link>}
        {isCrew(meta.role) && <Link to="/capture" className="btn ghost sm noprint">Capture</Link>}
        <button className="btn ghost sm noprint" onClick={() => print()}>Print</button>
        {can(meta, 'book') && <button className="btn sm noprint" onClick={send} disabled={busy || !list.length}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Sending</> : 'Send to teams'}</button>}
      </div>
      {!isCrew(meta.role) && <p className="mute small noprint" style={{ marginTop: -4 }}>Built from the board. Change a booking and the sheet changes with it. Sending notifies everyone whose sign-in is linked to their employee record (Settings → Team).</p>}
      {meta.personId && date === meta.today && <ClockCard key={clockKey} onPretrip={setPretrip} onChanged={reload} />}
      {!d ? <Skeleton rows={8} /> : list.length === 0 ? <div className="sheet empty">{isCrew(meta.role) ? <>Nothing booked for you on {dayLabel(date)}. Check tomorrow with the arrow above, or ask the office.</> : <>Nobody is booked on {dayLabel(date)}. <Link to={`/board?d=${date}`}><b>Open the board</b></Link></>}</div> : (
        <div className="grid g2" style={{ alignItems: 'start' }}>
          {list.map((s: any) => (
            <div key={s.person_id} className="sheet sheetcard">
              <div className="sheet-h"><div><h2 style={{ fontSize: 16 }}><Link to={`/people/${s.person_id}`}>{s.name}</Link></h2><div className="tiny mute">{dayLabel(date)} · {s.stops.length} job{s.stops.length > 1 ? 's' : ''}{s.phone ? <> · <span style={{ whiteSpace: 'nowrap' }}>{s.phone}</span></> : null}</div></div>{s.user_id ? <span className="pill green">On app</span> : <span className="pill">Print / text</span>}</div>
              {s.stops.map((x: any, i: number) => (
                <div key={x.bid} style={{ padding: '12px 16px', borderTop: i ? '1px solid var(--rule-2)' : 0 }}>
                  <div className="row"><b style={{ fontFamily: 'var(--serif)', fontSize: 20 }}>{hm(x.start_at)}</b><span className="mute small">to {hm(x.end_at)}</span><span className="sp" /><span className="pill">{x.role}</span></div>
                  <div style={{ marginTop: 4, fontWeight: 600 }}>{x.number ? <a href={`/jobs/${x.number}`} onClick={e => { e.preventDefault(); go(`/jobs/${x.number}`); }}>{x.number}</a> : 'Booking'} · {x.customer ?? ''}</div>
                  <div className="small">{x.title}</div>
                  <dl className="facts" style={{ marginTop: 8 }}>
                    <dt>Unit</dt><dd><b className="mono">{x.unit_no}</b> <span className="mute small">{typeLabel(meta.types, x.type)} · from {x.yard ?? 'yard'}</span></dd>
                    {x.lsd && <><dt>Site</dt><dd>{x.lat != null ? <Link className="mono" to={placeTo('pt', `${x.lat},${x.lon}`, x.site_name || x.lsd)}>{x.lsd}</Link> : <span className="mono">{x.lsd}</span>} <span className="small mute">{x.site_name}</span></dd></>}
                    {x.lat != null && <><dt>GPS</dt><dd><span className="mono small">{x.lat.toFixed(5)}, {x.lon.toFixed(5)}</span> <Directions small lat={x.lat} lon={x.lon} /></dd></>}
                    {x.contact_name && <><dt>Contact</dt><dd>{x.contact_name}{x.contact_phone && <> · <a href={`tel:${x.contact_phone}`}>{x.contact_phone}</a></>}</dd></>}
                    {x.crew.length > 0 && <><dt>With</dt><dd>{x.crew.map((c: any) => `${c.name} (${roleWord(c.role).toLowerCase()})`).join(', ')}</dd></>}
                    {x.po && <><dt>PO</dt><dd>{x.po}</dd></>}
                    {x.scope && <><dt>Scope</dt><dd className="small">{x.scope}</dd></>}
                    {x.jnotes && <><dt>Notes</dt><dd className="small">{x.jnotes}</dd></>}
                    {x.access_notes && <><dt>Access</dt><dd className="small">{x.access_notes}</dd></>}
                  </dl>
                  {x.job_id && date === meta.today && <RoadReport jobId={x.job_id} compact />}
                  {fieldUi && x.job_id && <FieldActions x={x} today={date === meta.today} onDone={reload} onPretrip={() => setPretrip(x)} onBreakdown={() => setBreakdown(x)} />}
                </div>
              ))}
              <div className="sheet-b tiny mute" style={{ borderTop: '1px solid var(--rule-2)' }}>{s.stops.some((x: any) => x.pretrip_needed !== false) && 'Pre-trip inspection before leaving the location. '}Safety check signed by the team before work starts. {ticketsFor(meta.types, s.stops)}{isCrew(meta.role) && <> · <Link to="/safety/new/near_miss">Report a near miss</Link> · <Link to="/safety/new/incident">Report an incident</Link></>}</div>
            </div>
          ))}
        </div>
      )}
      {breakdown && <Breakdown unit={{ id: breakdown.unit_id, unit_no: breakdown.unit_no }} onClose={() => setBreakdown(null)} onDone={() => { setBreakdown(null); reload(); }} />}
      {pretrip && <Pretrip unit={{ id: pretrip.unit_id, unit_no: pretrip.unit_no }} onClose={() => setPretrip(null)} onDone={() => { setPretrip(null); setClockKey(k => k + 1); reload(); }} />}
    </>
  );
}

const STEPS: [string, string, string][] = [['dispatched', 'On my way', 'requested scheduled'], ['on_site', 'On site', 'dispatched'], ['complete', 'Job done', 'on_site']];
function FieldActions({ x, today, onDone, onPretrip, onBreakdown }: { x: any; today: boolean; onDone: () => void; onPretrip: () => void; onBreakdown: () => void }) {
  const [busy, setBusy] = useState('');
  const { go } = useRoute();
  const done = ['complete', 'ticketed', 'invoiced'].includes(x.job_status);
  async function set(status: string) {
    const note = status === 'complete' ? prompt('Anything the office should know? (volumes, issues; optional)') ?? '' : '';
    setBusy(status);
    try { await api(`/api/ops/jobs/${x.job_id}/field-status`, { method: 'POST', json: { status, note } }); toast(status === 'complete' ? 'Marked done. The office has been told.' : status === 'on_site' ? 'On site. The office has been told.' : 'On your way.'); onDone(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  return (
    <div className="field-acts noprint">
      {['pending', 'repair_on_site', 'out_of_service', 'in_shop'].includes(x.unit_status) ? <div className="cf block"><i>!</i><span>{x.unit_no} is {({ in_shop: 'in the shop', pending: 'reported broken', repair_on_site: 'being repaired on site' } as any)[x.unit_status] ?? 'out of service'}{x.unit_status_note ? `: ${x.unit_status_note}` : ''}. The office has been told and is finding a replacement vehicle. This job stays on your day until they move it.</span></div> : <>{x.pretrip_done?.passed ? <button className="btn ghost" onClick={onPretrip} title={`Passed at ${x.pretrip_done.at} by ${x.pretrip_done.by}`}>✓ Pre-trip {x.unit_no}</button> : x.pretrip_needed !== false && <button className="btn ghost" onClick={onPretrip}>Pre-trip {x.unit_no}</button>}{today && <button className="btn ghost" onClick={onBreakdown}>Report a breakdown</button>}</>}
      {today && (flhaDone(x.bid) || x.flha) ? <button className="btn ghost flha-btn done" onClick={() => go(x.flha ? `/safety/${x.flha}` : '/safety/flha')}>✓ Hazard assessment</button> : today && <button className={`btn ${x.job_status === 'on_site' ? '' : 'ghost'} flha-btn`} onClick={() => go(`/safety/new/flha/${x.bid}`)}>Hazard assessment</button>}
      {done ? <div className="cf ok"><i>✓</i>Done</div> : STEPS.map(([s, label, from]) => {
        const next = from.split(' ').includes(x.job_status);
        return <button key={s} className={`btn ${next ? '' : 'ghost'}`} disabled={!today || !!busy || (!next && x.job_status !== s)} onClick={() => set(s)}>{busy === s ? '…' : x.job_status === s ? `✓ ${label}` : label}</button>;
      })}
      {['on_site', 'complete', 'ticketed', 'invoiced'].includes(x.job_status) && <button className={`btn ${x.job_status === 'complete' ? '' : 'ghost'} ticket-btn`} disabled={busy === 'ticket'} onClick={async () => { setBusy('ticket'); await openTicket(x.bid, go); setBusy(''); }}>{busy === 'ticket' ? '…' : ['ticketed', 'invoiced'].includes(x.job_status) ? 'View work order' : 'Work order'}</button>}
    </div>
  );
}


/** Mid-shift breakdown: what happened, a photo, where. Takes the vehicle out of service and hands its jobs to the office. */
export function Breakdown({ unit, onClose, onDone }: { unit: { id: string; unit_no: string }; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    // The phone's location, when the team allows it (a few seconds at most); the report goes without it otherwise.
    const pos = await new Promise<GeolocationPosition | null>(res => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 5000, maximumAge: 120_000 }); });
    try {
      const r = await api(`/api/ops/units/${unit.id}/breakdown`, { method: 'POST', json: { note, photo: photo || undefined, lat: pos?.coords.latitude, lon: pos?.coords.longitude } });
      toast(r.needs ? `${unit.unit_no} is out of service. The office has it: ${r.needs}.` : `${unit.unit_no} is out of service. The office has been told.`);
      onDone();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel" role="dialog" aria-label="Report a breakdown">
        <div className="panel-h"><div><div className="eyebrow">Report a breakdown</div><h2>{unit.unit_no}</h2><div className="tiny mute">This takes the vehicle out of service and tells the office, with the jobs it can’t do. If anyone is hurt, call 911 first.</div></div><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="panel-b">
          <div className="field"><label>What happened</label><textarea className="input" rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Vac pump seized, won’t build vacuum" /></div>
          <div className="field"><label>Photo</label>
            <label className="btn ghost" style={{ alignSelf: 'flex-start' }}>{photo ? 'Retake photo' : 'Take photo'}<input type="file" accept="image/*" capture="environment" hidden onChange={async e => { const f = e.target.files?.[0]; if (f) setPhoto(await shrink(f)); }} /></label>
            {photo && <img src={photo} alt="" style={{ width: '100%', borderRadius: 8, marginTop: 6 }} />}</div>
        </div>
        <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn danger" onClick={submit} disabled={busy || !note.trim()}>{busy ? 'Sending…' : 'Take out of service'}</button></div>
      </div>
    </>
  );
}
