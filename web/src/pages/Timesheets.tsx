// Timesheets: each day drafted from the board, the work order and trip check-ins; the team confirms it on
// the phone, the office approves, and the pay period exports to payroll with overtime worked out by the rule where the company is.
import { cash, sym } from '../../../worker/src/ops/currency';
import { EditedMark } from '../history';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useRoute, toast, Skeleton, NameLink, Link, toastErr } from '../ui';
import { useMeta, dayLabel, addDays, PLACE } from '../ops';
import { OVERTIME, overtimePlaces, overtimeWords } from '../../../worker/src/ops/overtime';

const KIND: Record<string, string> = { work: 'On the job', travel: 'Travel', standby: 'Standby', shop: 'Shop or office', training: 'Training' };
const ST: Record<string, [string, string]> = { draft: ['Not submitted', ''], submitted: ['Submitted', 'amber'], approved: ['Approved', 'green'], exported: ['Paid / exported', 'blue'] };
const h = (n: number) => (Math.round(n * 100) / 100).toString();
const short = (d: string) => dayLabel(d, { weekday: 'short', month: 'short', day: 'numeric' });
const money = (n: number) => cash(n);
const days = (start: string, len: number) => Array.from({ length: len }, (_, i) => addDays(start, i));
// How a person is paid. Only hourly people earn overtime; for everyone else hours are optional.
const PAY: Record<string, { label: string; unit: string; note: string }> = {
  hourly: { label: 'Hourly', get unit() { return `${sym().trim()} an hour`; }, note: '' },
  salary: { label: 'Salary', get unit() { return `${sym().trim()} a year`; }, note: 'On salary. No timesheet is needed; add a day only for a living-out allowance or to put time on a job.' },
  day: { label: 'Day rate', get unit() { return `${sym().trim()} a day`; }, note: 'Paid by the day. Confirm the day; hours are optional and only used for job costing.' },
  job: { label: 'Per job', get unit() { return `${sym().trim()} a job`; }, note: 'Paid by the job. Confirm the day and its jobs; hours are optional and only used for job costing.' },
};

// ---------------- one day ----------------
export function DayEditor({ person, date, onDone, compact }: { person?: string; date: string; onDone?: () => void; compact?: boolean }) {
  const { meta } = useMeta(); const { go } = useRoute();
  const [d, setD] = useState<any>(null); const [f, setF] = useState<any>(null); const [busy, setBusy] = useState('');
  const pid = person ?? meta?.personId;
  const load = () => api(`/api/ops/timesheets/day/${pid}/${date}`).then(x => { setD(x); setF(x.sheet ? { start_at: x.sheet.start_at, end_at: x.sheet.end_at, break_min: x.sheet.break_min, loa: !!x.sheet.loa, notes: x.sheet.notes, lines: x.sheet.lines.map((l: any) => ({ ...l })) } : null); }).catch(e => toastErr(e.message));
  useEffect(() => { if (pid) load(); }, [pid, date]);
  if (!pid) return <div className="sheet empty">Your sign-in isn’t linked to an employee record yet. Ask the office to link it (Settings → Team).</div>;
  if (!d) return <Skeleton rows={6} />;
  const s = d.sheet;
  const span = f?.start_at && f?.end_at ? Math.max(0, (Date.parse(f.end_at + ':00Z') - Date.parse(f.start_at + ':00Z')) / 3600_000) : 0;
  // Stoppages (End day, then Start day again) inside the hours are not paid; the server subtracts them too.
  const ov = (a1: string, a2: string, b1: string, b2: string) => { const x = a1 > b1 ? a1 : b1, y = a2 < b2 ? a2 : b2; return x && y && y > x ? (Date.parse(y + ':00Z') - Date.parse(x + ':00Z')) / 3600_000 : 0; };
  const stopped = f?.start_at && f?.end_at ? (d?.stops ?? []).reduce((n: number, x: any) => n + ov(f.start_at, f.end_at, x.from, x.to), 0) : 0;
  const paid = Math.round(Math.max(0, span - (Number(f?.break_min) || 0) / 60 - stopped) * 4) / 4;
  const alloc = (f?.lines ?? []).reduce((n: number, l: any) => n + (Number(l.hours) || 0), 0);
  const locked = s && (s.status === 'exported' || (s.status === 'approved' && !d.can_approve));
  const hourly = (d.pay_type ?? 'hourly') === 'hourly';
  async function save(extra: any = {}) {
    setBusy(extra.submit ? 'submit' : 'save');
    try { await api(`/api/ops/timesheets/${s.id}`, { method: 'PUT', json: { ...f, ...extra } }); toast(extra.submit ? 'Submitted. The office will approve it.' : 'Saved.'); await load(); onDone?.(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  async function act(path: string, json: any, msg: string) { setBusy(path); try { await api(path, { method: 'POST', json }); toast(msg); await load(); onDone?.(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  return (
    <div className={`ts-day ${compact ? 'compact' : ''}`}>
      {!compact && <div className="head"><div><div className="eyebrow">{d.mine ? 'My time' : d.person.name}</div><h1>{dayLabel(date)}</h1>{d.holiday && <p><span className="pill amber">{d.holiday}: general holiday</span></p>}</div>{s && <span className={`pill ${ST[s.status][1]}`}>{ST[s.status][0]}</span>}</div>}
      {!s ? (
        <div className="sheet empty">Nothing on the board for {d.mine ? 'you' : d.person.name} that day. {!hourly && <span>{PAY[d.pay_type].note} </span>}{date <= (meta?.today ?? '') && <button className="btn sm" onClick={async () => { await api('/api/ops/timesheets/new', { method: 'POST', json: { person_id: pid, date } }); load(); onDone?.(); }}>{hourly ? 'Add a shop / training day' : 'Add this day'}</button>}</div>
      ) : (<>
        {s.flags.length > 0 && <div className="stack" style={{ gap: 6, marginBottom: 10 }}>{s.flags.map((x: string) => <div key={x} className="cf warn"><i>!</i>{x}</div>)}</div>}
        {!hourly && <div className="cf ts-paytype"><i>i</i><span><b>{PAY[d.pay_type].label}.</b> {PAY[d.pay_type].note}</span></div>}
        <div className="sheet">
          <div className="sheet-h"><div><h2>{hourly ? 'Hours' : 'Hours (optional)'}</h2>{s.id && <EditedMark tbl="timesheets" id={s.id} bump={s.updated_at} current={s} />}<div className="tiny mute">{s.source === 'auto' ? 'Filled in from the board, work order and check-ins. Fix anything that’s off.' : s.source === 'crew' ? 'Changed by the team' : 'Changed by the office'}</div></div><div className="ts-paid"><b>{h(paid)}</b> {hourly ? 'h paid' : 'h logged'}</div></div>
          <div className="sheet-b stack">
            <div className="grid g3" style={{ gap: 10 }}>
              <div className="field"><label>Start</label><input className="input" type="time" step={900} disabled={locked} value={f.start_at.slice(11, 16)} onChange={e => e.target.value && setF({ ...f, start_at: `${date}T${e.target.value}` })} /></div>
              <div className="field"><label>Finish</label><input className="input" type="time" step={900} disabled={locked} value={f.end_at.slice(11, 16)} onChange={e => { if (!e.target.value) return; const next = e.target.value <= f.start_at.slice(11, 16); setF({ ...f, end_at: `${next ? addDays(date, 1) : date}T${e.target.value}` }); }} />{f.end_at.slice(0, 10) > date && <div className="tiny mute">next day</div>}</div>
              <div className="field"><label>Unpaid break (min)</label><input className="input" inputMode="numeric" disabled={locked} value={f.break_min} onChange={e => setF({ ...f, break_min: e.target.value.replace(/\D/g, '') })} /></div>
            </div>
            {(d.stops ?? []).map((x: any) => <div key={x.from} className="cf ts-stop"><i>i</i><span><b>Stoppage {x.from.slice(11, 16)} to {x.to.slice(11, 16)}, not paid.</b> {x.by || 'The team member'} ended the day at {x.from.slice(11, 16)} and reactivated it at {x.to.slice(11, 16)}.</span></div>)}
            <label className="row small ts-loa"><input type="checkbox" disabled={locked} checked={f.loa} onChange={e => setF({ ...f, loa: e.target.checked })} /> Stayed out of town (living-out allowance){d.pay.loaRate ? ` · ${money(d.pay.loaRate)}` : ''}</label>
          </div>
        </div>
        <div className="sheet">
          <div className="sheet-h"><div><h2>Where the time went</h2><div className="tiny mute">Hours per job and vehicle, for job costing.</div></div><span className={`pill ${Math.abs(alloc - paid) > 0.5 ? 'amber' : ''}`}>{h(alloc)} of {h(paid)} h</span></div>
          <div className="sheet-b stack" style={{ gap: 8 }}>
            {f.lines.map((l: any, i: number) => (
              <div key={i} className="ts-line">
                <select className="select sm" disabled={locked} value={l.kind} onChange={e => setF({ ...f, lines: f.lines.map((x: any, j: number) => j === i ? { ...x, kind: e.target.value } : x) })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <select className="select sm" disabled={locked} value={l.job_id ?? ''} onChange={e => setF({ ...f, lines: f.lines.map((x: any, j: number) => j === i ? { ...x, job_id: e.target.value || null } : x) })}><option value="">No job</option>{[...d.jobs, ...(l.job_id && !d.jobs.some((j: any) => j.id === l.job_id) ? [{ id: l.job_id, number: l.job_number ?? l.job_id, customer: '' }] : [])].map((j: any) => <option key={j.id} value={j.id}>{j.number} {j.customer}</option>)}</select>
                <input className="input sm num" inputMode="decimal" disabled={locked} value={l.hours} onChange={e => setF({ ...f, lines: f.lines.map((x: any, j: number) => j === i ? { ...x, hours: e.target.value } : x) })} aria-label="Hours" />
                {!locked && <button className="x" aria-label="Remove" onClick={() => setF({ ...f, lines: f.lines.filter((_: any, j: number) => j !== i) })}>×</button>}
                {l.note && <div className="tiny mute ts-note">{l.note}</div>}
              </div>
            ))}
            {!locked && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setF({ ...f, lines: [...f.lines, { kind: 'work', job_id: null, hours: Math.max(0, Math.round((paid - alloc) * 4) / 4), note: '' }] })}>+ Add a line</button>}
          </div>
        </div>
        <div className="sheet"><div className="sheet-b"><div className="field"><label>Notes for the office</label><textarea className="input" rows={2} disabled={locked} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} placeholder="e.g. waited 2 h at the gate for the permit" /></div></div></div>
        <div className="flha-f ts-acts">
          {!compact && <button className="btn ghost" onClick={() => (d.mine ? go('/time') : history.back())}>Back</button>}
          {s.source !== 'auto' && ['draft', 'submitted'].includes(s.status) && <button className="btn ghost sm" disabled={!!busy} onClick={() => act(`/api/ops/timesheets/${s.id}/redraft`, {}, 'Rebuilt from the board.')}>Rebuild from board</button>}
          <span className="sp" />
          {!locked && <button className="btn ghost" disabled={!!busy} onClick={() => save()}>{busy === 'save' ? 'Saving…' : 'Save'}</button>}
          {s.status === 'draft' && d.mine && <button className="btn" disabled={!!busy} onClick={() => save({ submit: true })}>{busy === 'submit' ? 'Sending…' : hourly ? 'Submit day' : 'Confirm day'}</button>}
          {d.can_approve && ['draft', 'submitted'].includes(s.status) && <button className="btn" disabled={!!busy} onClick={async () => { await save(); await act('/api/ops/timesheets/approve', { ids: [s.id] }, 'Approved.'); }}>Approve</button>}
          {d.can_approve && ['submitted', 'approved'].includes(s.status) && !d.mine && <button className="btn ghost" disabled={!!busy} onClick={() => { const note = prompt('What needs fixing? (sent back to the team)'); if (note) act(`/api/ops/timesheets/${s.id}/reject`, { note }, 'Sent back.'); }}>Send back</button>}
        </div>
      </>)}
    </div>
  );
}

// ---------------- staff: my pay period ----------------
export function MyTime() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [date, setDate] = useState(meta?.today ?? ''); const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const load = () => api(`/api/ops/timesheets/period?mine=1&date=${date}`).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message));
  const linked = !!meta?.personId;
  useEffect(() => { if (date && linked) load(); }, [date, linked]);
  if (meta && !linked) return <div className="sheet empty">Your sign-in is not linked to an employee record yet, so there is no timesheet to show. {meta.permissions.includes('admin') ? <>Link it under <Link to="/settings">Settings</Link>, Team and roles.</> : 'Ask an owner to link it under Settings, Team and roles.'}</div>;
  if (err) return <div className="sheet empty">{err}</div>;
  if (!d) return <Skeleton rows={8} />;
  const me = d.people[0]; const list = days(d.period.start, d.period.len).filter(x => x <= d.today).reverse();
  const drafts = list.map(x => me?.days[x]).filter((x: any) => x && x.status === 'draft');
  const type: string = me?.pay_type ?? 'hourly';
  return (
    <>
      <div className="bhead"><h1>My time</h1><div className="datenav"><button onClick={() => setDate(d.prev)}>‹</button><span className="lbl">{short(d.period.start)} – {short(d.period.end)}</span><button disabled={d.next > d.today} onClick={() => setDate(d.next)}>›</button></div></div>
      {type === 'hourly' ? <div className="grid g4 ts-kpis">
        <div className="sheet stat"><div className="eyebrow">Hours this period</div><div className="v">{h(me?.total ?? 0)}</div><div className="d">{me?.worked ?? 0} days</div></div>
        <div className="sheet stat"><div className="eyebrow">Regular</div><div className="v">{h(me?.regular ?? 0)}</div></div>
        <div className="sheet stat"><div className="eyebrow">Overtime</div><div className="v">{d.pay.otSet ? h((me?.ot ?? 0) + (me?.double ?? 0)) : '–'}</div><div className="d">{overtimeWords(d.pay)}</div></div>
        <div className="sheet stat"><div className="eyebrow">LOA days</div><div className="v">{me?.loa ?? 0}</div></div>
      </div> : <>
        <div className="cf ts-paytype"><i>i</i><span><b>{PAY[type].label}.</b> {PAY[type].note}</span></div>
        <div className="grid g4 ts-kpis">
          <div className="sheet stat"><div className="eyebrow">Days worked</div><div className="v">{me?.worked ?? 0}</div><div className="d">this period</div></div>
          {type === 'job' && <div className="sheet stat"><div className="eyebrow">Jobs</div><div className="v">{me?.jobs ?? 0}</div><div className="d">this period</div></div>}
          <div className="sheet stat"><div className="eyebrow">Hours logged</div><div className="v">{h(me?.total ?? 0)}</div><div className="d">optional</div></div>
          <div className="sheet stat"><div className="eyebrow">LOA days</div><div className="v">{me?.loa ?? 0}</div></div>
        </div>
      </>}
      {drafts.length > 0 && <div className="banner place"><span><b>{drafts.length}</b> day{drafts.length > 1 ? 's' : ''} to check and {type === 'hourly' ? 'submit' : 'confirm'}</span><span className="sp" /><button className="btn sm light" onClick={async () => { try { const r = await api('/api/ops/timesheets/submit', { method: 'POST', json: { ids: drafts.map((x: any) => x.id) } }); toast(`${r.submitted} day${r.submitted === 1 ? '' : 's'} submitted.`); load(); } catch (e: any) { toastErr(e.message); } }}>{type === 'hourly' ? 'Submit all as shown' : 'Confirm all as shown'}</button></div>}
      <div className="sheet">
        {list.map(x => { const s = me?.days[x]; const hol = d.holidays.find((y: any) => y.date === x); return (
          <button key={x} className="ts-row" onClick={() => go(`/time/${x}`)}>
            <div><b>{short(x)}</b>{x === d.today && <span className="tiny mute"> · today</span>}{hol && <div className="tiny" style={{ color: 'var(--amber)' }}>{hol.name}</div>}{s?.flags.length > 0 && <div className="tiny" style={{ color: 'var(--amber)' }}>{s.flags[0]}</div>}</div>
            <span className="sp" />
            {s ? <><b className="ts-h">{h(s.hours)} h</b>{s.loa && <span className="pill">LOA</span>}<span className={`pill ${ST[s.status][1]}`}>{ST[s.status][0]}</span></> : <span className="tiny mute">Off</span>}
          </button>
        ); })}
      </div>
    </>
  );
}

// ---------------- office: the pay period ----------------
export default function Timesheets() {
  const { meta } = useMeta();
  const [date, setDate] = useState(meta?.today ?? ''); const [d, setD] = useState<any>(null);
  const [open, setOpen] = useState<{ person: string; date: string; name: string } | null>(null);
  const [panel, setPanel] = useState<'' | 'rates' | 'settings' | 'export' | 'checks'>(() => new URLSearchParams(location.search).get('checks') ? 'checks' : ''); const [busy, setBusy] = useState('');
  const [chk, setChk] = useState<any>(null);
  const load = () => { api(`/api/ops/timesheets/period?date=${date}`).then(x => { setD(x); if (x.can_approve) api(`/api/ops/paychecks?date=${date}`).then(setChk).catch(() => setChk(null)); }).catch(e => toastErr(e.message)); };
  useEffect(() => { if (date) load(); }, [date]);
  if (!meta) return null;
  if (!d) return <Skeleton rows={10} />;
  const cols = days(d.period.start, d.period.len);
  const rows = d.people.filter((r: any) => r.total > 0 || Object.keys(r.days).length || (r.pay_type === 'salary' && r.gross != null));
  const all: any[] = rows.flatMap((r: any) => Object.values(r.days) as any[]);
  const clean = all.filter(x => ['draft', 'submitted'].includes(x.status) && !x.flags.length);
  const flagged = all.filter(x => ['draft', 'submitted'].includes(x.status) && x.flags.length);
  const tot = rows.reduce((a: any, r: any) => ({ total: a.total + r.total, ot: a.ot + r.ot + (r.double ?? 0), loa: a.loa + r.loa, gross: a.gross + (r.gross ?? 0), unrated: a.unrated + ((r.total || r.worked) && r.rate == null ? 1 : 0) }), { total: 0, ot: 0, loa: 0, gross: 0, unrated: 0 });
  const over = d.period.end < d.today; const unapproved = all.filter(x => ['draft', 'submitted'].includes(x.status)).length;
  async function approve(ids: string[]) { setBusy('approve'); try { const r = await api('/api/ops/timesheets/approve', { method: 'POST', json: { ids } }); toast(`${r.approved} day${r.approved === 1 ? '' : 's'} approved.`); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  return (
    <>
      <div className="head">
        <div><h1>Timesheets</h1><p>Each day is filled in from the board, the work order and check-ins. Teams confirm on their phone; you approve and export to payroll. Each person is paid by the hour, a salary, a day rate or per job{d.can_payroll ? ' (set it in Pay rates)' : ''}.{d.pay.otSet ? ` Overtime is for hourly people: ${overtimeWords(d.pay)}, whichever is more.` : ''}</p></div>
        <div className="row" style={{ flexWrap: 'wrap' }}>{d.can_approve && <button className={`btn ${chk && (chk.counts.missing + chk.counts.paid_billed + chk.counts.duplicate + chk.counts.overlap) ? '' : 'ghost'} sm`} onClick={() => setPanel('checks')}>Payroll checks{chk ? ` (${chk.checks.length + chk.more})` : ''}</button>}{d.can_payroll && <><button className="btn ghost sm" onClick={() => setPanel('rates')}>Pay rates</button><button className="btn ghost sm" onClick={() => setPanel('settings')}>Pay settings</button><button className="btn sm" onClick={() => setPanel('export')}>Export payroll</button></>}</div>
      </div>
      <div className="filters">
        <div className="datenav"><button onClick={() => setDate(d.prev)}>‹</button><span className="lbl">{short(d.period.start)} – {short(d.period.end)}{d.period.start <= d.today && d.period.end >= d.today ? ' · current' : ''}</span><button onClick={() => setDate(d.next)}>›</button></div>
        <span className="sp" />
        {flagged.length > 0 && <span className="small mute">{flagged.length} flagged day{flagged.length > 1 ? 's' : ''} to look at</span>}
        {clean.length > 0 && <button className="btn sm" disabled={!!busy} onClick={() => approve(clean.map(x => x.id))}>{busy === 'approve' ? 'Approving…' : `Approve ${clean.length} clean day${clean.length > 1 ? 's' : ''}`}</button>}
      </div>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <div className="sheet stat"><div className="eyebrow">Hours</div><div className="v">{h(tot.total)}</div><div className="d">{rows.filter((r: any) => r.total).length} people</div></div>
        <div className="sheet stat"><div className="eyebrow">Overtime</div><div className="v">{d.pay.otSet ? h(tot.ot) : '–'}</div><div className="d">{d.pay.otSet ? `${tot.total ? Math.round(tot.ot / tot.total * 100) : 0}% of hours` : 'pick your province or state'}</div></div>
        <div className="sheet stat"><div className="eyebrow">LOA days</div><div className="v">{tot.loa}</div><div className="d">{d.pay.loaRate ? money(tot.loa * d.pay.loaRate) : 'set a rate in pay settings'}</div></div>
        {d.can_payroll ? <div className="sheet stat"><div className="eyebrow">Gross pay estimate</div><div className="v">{money(tot.gross)}</div><div className="d">{tot.unrated ? `${tot.unrated} without a pay rate` : d.pay.otSet ? 'incl. overtime, salaries and LOA' : 'overtime not included yet'}</div></div> : <div className="sheet stat"><div className="eyebrow">Waiting on you</div><div className="v">{unapproved}</div><div className="d">days not approved</div></div>}
      </div>
      {!d.pay.otSet && rows.some((r: any) => r.pay_type === 'hourly' && r.total > 0) && <div className="banner sample"><span><b>Overtime isn’t worked out yet.</b> The rule depends on where your people work, and nobody has said.{d.can_payroll ? '' : ' An owner or the office can pick it in Pay settings.'}</span>{d.can_payroll && <button className="btn sm" onClick={() => setPanel('settings')}>Pick your province or state</button>}</div>}
      {over && unapproved > 0 && <div className="banner sample"><span>This pay period is over and <b>{unapproved}</b> day{unapproved > 1 ? 's aren’t' : ' isn’t'} approved yet.</span></div>}
      <div className="sheet scroll-x">
        <table className="log ts-grid">
          <thead><tr><th>Person</th>{cols.map(c => { const hol = d.holidays.find((y: any) => y.date === c); return <th key={c} className={`n ${c === d.today ? 'today' : ''} ${hol ? 'hol' : ''}`} title={hol?.name}>{dayLabel(c, { weekday: 'narrow' })}<div>{c.slice(8)}</div></th>; })}<th className="n">Reg</th><th className="n">OT</th><th className="n">LOA</th>{d.can_payroll && <th className="n">Gross</th>}</tr></thead>
          <tbody>{rows.length === 0 ? <tr><td colSpan={cols.length + 5} className="empty">No hours in this period yet.</td></tr> : rows.map((r: any) => (
            <tr key={r.person_id}>
              <td><NameLink to={`/people/${r.person_id}`}><b>{r.name}</b></NameLink><div className="tiny mute">{r.pay_type !== 'hourly' && <span className="ts-pt">{PAY[r.pay_type].label}{(r.status.submitted || r.status.draft || r.total) ? ' · ' : ''}</span>}{r.status.submitted ? `${r.status.submitted} submitted` : ''}{r.status.draft ? `${r.status.submitted ? ' · ' : ''}${r.status.draft} not submitted` : ''}{!r.status.submitted && !r.status.draft && r.total ? (r.status.exported ? 'Exported' : 'All approved') : ''}</div></td>
              {cols.map(c => { const x = r.days[c]; return <td key={c} className={`n ts-cell ${x ? `st-${x.status}` : ''} ${x?.flags.length ? 'flag' : ''} ${c > d.today ? 'future' : ''}`} onClick={() => c <= d.today && setOpen({ person: r.person_id, date: c, name: r.name })} title={x?.flags.join('\n')}>{x ? <>{h(x.hours)}{x.loa && <i className="loa" />}</> : c <= d.today ? <span className="faint">·</span> : ''}</td>; })}
              {r.pay_type === 'hourly' ? <><td className="n">{h(r.regular)}</td><td className="n">{r.ot || r.double ? <b>{h(r.ot + (r.double ?? 0))}</b> : d.pay.otSet ? '0' : '–'}</td></> : <td className="n ts-nonhourly" colSpan={2}>{r.pay_type === 'salary' ? 'Salary' : r.pay_type === 'day' ? `${r.worked} day${r.worked === 1 ? '' : 's'}` : `${r.jobs} job${r.jobs === 1 ? '' : 's'}`}</td>}<td className="n">{r.loa || ''}</td>{d.can_payroll && <td className="n">{r.gross != null ? money(r.gross) : <span className="faint">no rate</span>}</td>}
            </tr>
          ))}</tbody>
        </table>
        <div className="sheet-b tiny mute ts-legend"><span className="ts-key st-draft" />Not submitted <span className="ts-key st-submitted" />Submitted <span className="ts-key st-approved" />Approved <span className="ts-key st-exported" />Exported <span className="ts-key flag" />Needs a look <span className="ts-key"><i className="loa" /></span>LOA{d.holidays.length > 0 && <> · General holiday{d.holidays.length > 1 ? 's' : ''}: {d.holidays.map((x: any) => `${x.name} (${short(x.date)})`).join(', ')}</>}</div>
      </div>
      {open && <><div className="panel-back" onClick={() => setOpen(null)} /><div className="panel wide" role="dialog" aria-label="Timesheet day"><div className="panel-h"><div><div className="eyebrow">{open.name}</div><h2>{dayLabel(open.date)}</h2></div><button className="x" onClick={() => setOpen(null)}>×</button></div><div className="panel-b"><DayEditor key={open.person + open.date} person={open.person} date={open.date} compact onDone={load} /></div></div></>}
      {panel === 'checks' && chk && <Checks c={chk} onOpen={x => { setPanel(''); setOpen(x); }} onClose={() => setPanel('')} />}
      {panel === 'rates' && <Rates onClose={() => { setPanel(''); load(); }} />}
      {panel === 'settings' && <PaySettings pay={d.pay} onClose={() => { setPanel(''); load(); }} />}
      {panel === 'export' && <ExportPanel d={d} unapproved={unapproved} onClose={() => { setPanel(''); load(); }} />}
    </>
  );
}

function Panel({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: any }) {
  return <><div className="panel-back" onClick={onClose} /><div className="panel" role="dialog" aria-label={title}><div className="panel-h"><div><h2>{title}</h2>{sub && <div className="tiny mute">{sub}</div>}</div><button className="x" onClick={onClose}>×</button></div>{children}</div></>;
}
const CHECK: Record<string, [string, string]> = {
  missing: ['Missing timesheets', 'Working that day on the board, the project roster or a work order, with no timesheet.'],
  paid_billed: ['Paid and billed hours differ', 'Paid hours (with the unpaid break) against the hours on the work orders they are on that day.'],
  duplicate: ['Two timesheets for one day', 'Keep one and fix or remove the other before payroll.'],
  overlap: ['Shifts that overlap', 'A shift starts before the one before it ends.'],
  overtime: ['Near or past weekly overtime', 'Hourly people within 4 hours of the weekly overtime line, or past it.'],
};
function Checks({ c, onOpen, onClose }: { c: any; onOpen: (x: { person: string; date: string; name: string }) => void; onClose: () => void }) {
  const [kind, setKind] = useState<string>(() => { const want = new URLSearchParams(location.search).get('checks'); return want && CHECK[want] ? want : Object.keys(CHECK).find(k => c.counts[k]) ?? 'missing'; });
  const list = c.checks.filter((x: any) => x.kind === kind);
  return <Panel title="Payroll checks" sub={`${short(c.period.start)} – ${short(c.period.end)}, checked to ${short(c.checked_to)}. Read only: open a day to fix it.`} onClose={onClose}><div className="panel-b stack">
    <div className="seg" role="tablist" style={{ flexWrap: 'wrap' }}>{Object.keys(CHECK).map(k => <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{CHECK[k][0]} <b>{c.counts[k]}</b></button>)}</div>
    <div className="tiny mute">{CHECK[kind][1]}{kind === 'paid_billed' ? ` Differences over ${c.tolerance} h.` : ''}</div>
    {list.length === 0 ? <div className="cf ok"><i>✓</i>Nothing here for this period.</div> : <div className="ts-checks">{list.map((x: any, i: number) => <button key={i} className="ts-row" onClick={() => kind === 'overtime' ? onOpen({ person: x.person_id, date: c.checked_to, name: x.name }) : onOpen({ person: x.person_id, date: x.date, name: x.name })}>
      <div style={{ textAlign: 'left' }}><b>{x.name}</b> <span className="tiny mute">{kind === 'overtime' ? '' : short(x.date)}</span><div className="small">{x.text}</div></div>
    </button>)}</div>}
    {c.more > 0 && <div className="tiny mute">And {c.more} more not shown.</div>}
  </div></Panel>;
}
function Rates({ onClose }: { onClose: () => void }) {
  const [r, setR] = useState<any[] | null>(null);
  useEffect(() => { api('/api/ops/timesheets/rates').then(x => setR(x.rates)).catch(e => toastErr(e.message)); }, []);
  async function save(p: any) { try { await api(`/api/ops/timesheets/rates/${p.person_id}`, { method: 'PUT', json: { rate: p.rate, employee_no: p.employee_no, pay_type: p.pay_type } }); toast(`${p.name} saved.`); } catch (e: any) { toastErr(e.message); } }
  const upd = (i: number, patch: any) => { const next = r!.map((x, j) => j === i ? { ...x, ...patch } : x); setR(next); return next[i]; };
  return <Panel title="Pay rates" sub="How each person is paid, their rate and payroll employee number. Only owners and the office can see these." onClose={onClose}><div className="panel-b">
    {!r ? <Skeleton rows={6} /> : <div className="ts-rates">{r.map((p, i) => <div key={p.person_id} className="ts-rate">
      <div className="ts-rate-who"><b>{p.name}</b><div className="tiny mute">{p.position}</div></div>
      <div className="field"><label>Paid</label><select className="select sm" aria-label={`How ${p.name} is paid`} value={p.pay_type} onChange={e => { const n = upd(i, { pay_type: e.target.value, rate: '' }); save(n); }}>{Object.entries(PAY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
      <div className="field"><label>{PAY[p.pay_type].unit}</label><input className="input sm num" inputMode="decimal" aria-label={`${p.name}: ${PAY[p.pay_type].unit}`} value={p.rate ?? ''} onChange={e => upd(i, { rate: e.target.value })} onBlur={() => save(r[i])} /></div>
      <div className="field"><label>Employee #</label><input className="input sm" aria-label={`${p.name}: employee number`} value={p.employee_no} onChange={e => upd(i, { employee_no: e.target.value })} onBlur={() => save(r[i])} /></div>
    </div>)}</div>}
    <div className="tiny mute" style={{ marginTop: 10 }}>Hourly people earn overtime from their hours. Salary is split evenly across pay periods. Day rate pays each day worked, and per job pays each job on the person’s timesheet. Changing how someone is paid clears their rate so the old number is never read the wrong way.</div>
  </div></Panel>;
}
function PaySettings({ pay, onClose }: { pay: any; onClose: () => void }) {
  const [p, setP] = useState({ ...pay }); const set = (k: string, v: any) => setP({ ...p, [k]: v });
  const places = overtimePlaces(PLACE.country), rule = OVERTIME[p.place], word = PLACE.country === 'CA' ? 'province or territory' : 'state', numbers = p.otSet || rule;
  const pick = (place: string) => { const r = OVERTIME[place]; setP({ ...p, place, ...(r ? { otDaily: r.daily, otWeekly: r.weekly, otSet: true } : place === 'own' ? { place: '', otDaily: p.otSet ? p.otDaily : '', otWeekly: p.otSet ? p.otWeekly : '', otSet: true } : {}) }); };
  const body = () => { const { otDaily, otWeekly, otSet, otDouble, zone, ...rest } = p; return numbers ? { ...rest, otDaily: otDaily === '' ? 24 : otDaily, otWeekly } : rest; };
  const N = (k: string, label: string, hint?: string) => <div className="field"><label>{label}</label><input className="input" inputMode="decimal" value={p[k]} onChange={e => set(k, e.target.value)} />{hint && <div className="tiny mute">{hint}</div>}</div>;
  return <Panel title="Pay settings" onClose={onClose}><div className="panel-b stack">
    <div className="field"><label>Pay period</label><div className="seg">{['weekly', 'biweekly'].map(k => <button key={k} className={p.period === k ? 'on' : ''} onClick={() => set('period', k)}>{k === 'weekly' ? 'Weekly' : 'Every two weeks'}</button>)}</div></div>
    <div className="field"><label>A pay period starts on</label><input className="input" type="date" value={p.anchor} onChange={e => set('anchor', e.target.value)} /><div className="tiny mute">Any past period start. Weeks for overtime run from this weekday.</div></div>
    <div className="field"><label htmlFor="ot-place">{places.length ? `Overtime rule: the ${word} your people work in` : 'Overtime rule'}</label>
      <select id="ot-place" className="select" value={rule ? p.place : p.otSet ? 'own' : ''} onChange={e => pick(e.target.value)}><option value="" disabled>{places.length ? `Pick a ${word}` : 'Pick one'}</option>{places.map(([k, name]) => <option key={k} value={k}>{name}</option>)}<option value="own">Our own rule</option></select>
      <div className="tiny mute">{rule ? `${rule.name}: ${overtimeWords({ otDaily: rule.daily, otWeekly: rule.weekly, otDouble: rule.double })}.${rule.note ? ` ${rule.note}` : ''}` : p.otSet ? 'Type your own hours below.' : 'Until you pick, overtime isn’t worked out.'}</div></div>
    <div className="grid g2" style={{ gap: 10 }}>{numbers && <>{N('otDaily', 'Overtime after (hours a day)', '24 = no daily rule')}{N('otWeekly', 'Overtime after (hours a week)')}</>}{N('otRate', 'Overtime rate', '1.5 = time and a half')}{N('loaRate', `Living-out allowance (${sym().trim()} a day)`)}{N('breakAfter', 'Break expected after (hours)')}{N('breakMin', 'Default unpaid break (min)')}</div>
    <div className="tiny mute">Some industries and averaging agreements have different overtime rules, and laws change. Check yours and set the hours to match; general holiday pay eligibility is still checked by payroll.</div>
  </div><div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={async () => { try { await api('/api/ops/timesheets/settings', { method: 'PATCH', json: body() }); toast('Saved.'); onClose(); } catch (e: any) { toastErr(e.message); } }}>Save</button></div></Panel>;
}
function ExportPanel({ d, unapproved, onClose }: { d: any; unapproved: number; onClose: () => void }) {
  const [ex, setEx] = useState<any[] | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api('/api/ops/timesheets/exports').then(x => setEx(x.exports)).catch(() => setEx([])); }, []);
  const over = d.period.end < d.today; const done = ex?.some(x => x.period_start === d.period.start);
  return <Panel title="Export payroll" sub={`${short(d.period.start)} – ${short(d.period.end)}`} onClose={onClose}><div className="panel-b stack">
    {unapproved > 0 && <div className="cf warn"><i>!</i>{unapproved} day{unapproved > 1 ? 's' : ''} in this period {unapproved > 1 ? 'aren’t' : 'isn’t'} approved. The files include them, marked as unapproved.</div>}
    {!d.pay.otSet && d.people.some((r: any) => r.pay_type === 'hourly' && r.total > 0) ? <div className="cf warn"><i>!</i>The payroll summary waits until you pick the overtime rule in Pay settings.</div>
      : <a className="btn" href={`/api/ops/timesheets/export.csv?start=${d.period.start}&format=summary`}>Payroll summary (CSV)</a>}
    <div className="tiny mute">One row per person: employee number, regular, overtime, general holiday hours, LOA days and amount, gross estimate. Works for entering into any payroll service.</div>
    <a className="btn ghost" href={`/api/ops/timesheets/export.csv?start=${d.period.start}&format=daily`}>Hours by day and job (CSV)</a>
    <div className="tiny mute">Every day, start and finish, break, and hours per job and vehicle. For records and job costing.</div>
    <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>{done ? <div className="cf ok"><i>✓</i>This period was closed and exported.</div> : over ? <button className="btn ghost" disabled={busy} onClick={async () => { setBusy(true); try { await api('/api/ops/timesheets/lock', { method: 'POST', json: { start: d.period.start } }); toast('Pay period closed. Approved days are locked.'); onClose(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }}>Close the period (lock approved days)</button> : <div className="tiny mute">You can close the period once it’s over.</div>}</div>
    {ex && ex.length > 0 && <div><div className="eyebrow" style={{ marginBottom: 6 }}>Past exports</div>{ex.map(x => <div key={x.id} className="row small"><span>{short(x.period_start)} – {short(x.period_end)}</span><span className="sp" /><span className="mute">{x.people} people · {x.created_by}</span></div>)}</div>}
  </div></Panel>;
}
