// Roster (large-project companies). The company roster shows everyone across every project and the board for the
// weeks ahead, by day and shift, with the flags a planner must clear before the day comes: double-booked, rostered
// over time off, long runs, past the rest rule where the company works, nights straight into days. The same grid sits on each
// project page with what each shift needs against who is working it, and "Fill from the bench" finds people who are
// free. Server: worker/src/ops/roster.ts (engine, company roster) and projects.ts (project roster, free list, staff).
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { toastErr, Skeleton, Link, useRoute } from '../ui';
import { useMeta, roleWord } from '../ops';

export const FLAG_LABEL: Record<string, string> = { double: 'Double-booked', off: 'Over time off', rest: 'Past the rest rule', run: 'Long run of days', flip: 'Nights into days' };
export const flagText = (f: string, warnRun: number, rest = 0) => ({
  double: 'Double-booked: on two projects or jobs, or on both shifts, this day.',
  off: 'Rostered on a day they booked off.',
  rest: `Past the rest rule where you work: after ${rest} work days in a row, 4 days off in a row are due.`,
  run: `More than ${warnRun} work days in a row.`,
  flip: 'Night shift the day before and day shift today, with no day off between.',
} as Record<string, string>)[f] ?? f;
const STATE_WORD: Record<string, string> = { '': 'working', R: 'rest day (rotation)', M: 'travelling in (mob)', X: 'travelling out (demob)' };
const POS_ORDER = ['Supervisor', 'Operator', 'Helper', 'Swamper', 'Labourer'];
const wk = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'narrow', timeZone: 'UTC' });
const dnum = (d: string) => Number(d.slice(8, 10));
const mon = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', timeZone: 'UTC' });
const isWeekend = (d: string) => { const g = new Date(d + 'T12:00:00Z').getUTCDay(); return g === 0 || g === 6; };
export const shortDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });

type Tok = { k: number; shift: 'D' | 'N'; st: '' | 'R' | 'M' | 'X' };
export const parseCell = (c: string): { toks: Tok[]; off: boolean } => {
  const toks: Tok[] = []; let off = false;
  for (const x of c.split(' ')) { if (!x) continue; if (x === 'O') { off = true; continue; } const m = /^(\d+)([DN])([RMX]?)$/.exec(x); if (m) toks.push({ k: Number(m[1]), shift: m[2] as 'D' | 'N', st: m[3] as Tok['st'] }); }
  return { toks, off };
};
const working = (c: string) => parseCell(c).toks.some(t => t.st !== 'R');

/** The grid itself. `project` (a key label) dims assignments that belong elsewhere. */
export function RosterGrid({ r, project, group = true }: { r: any; project?: string; group?: boolean }) {
  const [cell, setCell] = useState<null | { p: any; i: number }>(null);
  const keyOf = (i: number) => r.keys[i];
  const rows: any[] = r.people;
  const groups = useMemo(() => {
    if (!group) return [['', rows]] as [string, any[]][];
    const m = new Map<string, any[]>();
    for (const p of rows) { const g = POS_ORDER.includes(p.position) ? p.position : (p.position || 'Other'); m.set(g, [...(m.get(g) ?? []), p]); }
    return [...m.entries()].sort((a, b) => (POS_ORDER.indexOf(a[0]) + 1 || 99) - (POS_ORDER.indexOf(b[0]) + 1 || 99));
  }, [r]);
  const perDay = useMemo(() => r.days.map((_: string, i: number) => rows.filter(p => working(p.cells[i])).length), [r]);
  const cols = `var(--ro-name) repeat(${r.days.length}, var(--ro-cell))`;
  return <>
    <div className="ro-wrap" role="region" aria-label="Roster" tabIndex={0}>
      <div className="ro-grid" style={{ gridTemplateColumns: cols }}>
        <div className="ro-h ro-name">Person</div>
        {r.days.map((d: string, i: number) => <div key={d} className={`ro-h ${isWeekend(d) ? 'we' : ''} ${d === r.today ? 'today' : ''}`} title={shortDay(d)}>{(i === 0 || dnum(d) === 1) && <i>{mon(d)}</i>}<span>{wk(d)}</span><b>{dnum(d)}</b></div>)}
        {groups.map(([g, list]) => <RowGroup key={g} g={g} list={list} r={r} project={project} keyOf={keyOf} onCell={(p, i) => setCell({ p, i })} />)}
        <div className="ro-foot ro-name">Working</div>
        {perDay.map((n: number, i: number) => <div key={i} className="ro-foot mono">{n}</div>)}
      </div>
    </div>
    {cell && <CellPanel r={r} p={cell.p} i={cell.i} onClose={() => setCell(null)} />}
  </>;
}
function RowGroup({ g, list, r, project, keyOf, onCell }: { g: string; list: any[]; r: any; project?: string; keyOf: (i: number) => any; onCell: (p: any, i: number) => void }) {
  return <>
    {g && <div className="ro-group" style={{ gridColumn: `1 / span ${r.days.length + 1}` }}>{g}<span className="mute"> · {list.length}</span></div>}
    {list.map(p => <div key={p.id} className="ro-row" style={{ display: 'contents' }}>
      <div className="ro-name ro-person"><Link to={`/people/${p.id}`}>{p.name}</Link>{Object.keys(p.flags).length > 0 && <span className="ro-dot" aria-label="Has flags" />}</div>
      {p.cells.map((c: string, i: number) => {
        const { toks, off } = parseCell(c); const fl: string[] = p.flags[i] ?? [];
        const live = toks.filter(t => t.st !== 'R'); const t0 = live[0] ?? toks[0];
        const elsewhere = project && t0 && keyOf(t0.k)?.key !== project;
        const cls = !t0 ? (off ? 'c-off' : '') : t0.st === 'R' ? 'c-rest' : t0.st === 'M' || t0.st === 'X' ? 'c-mob' : t0.shift === 'N' ? 'c-night' : 'c-day';
        const label = !t0 ? (off ? 'O' : '') : live.length > 1 ? '2' : t0.st === 'R' ? '' : t0.st || t0.shift;
        const title = `${p.name}, ${shortDay(r.days[i])}: ${toks.length ? toks.map(t => `${keyOf(t.k)?.label} ${t.shift === 'N' ? 'night' : 'day'} shift, ${STATE_WORD[t.st]}`).join('; ') : off ? 'booked off' : 'free'}${fl.length ? ` · ${fl.map(f => FLAG_LABEL[f]).join(', ')}` : ''}`;
        return <button key={i} type="button" className={`ro-c ${cls} ${fl.length ? 'flag' : ''} ${fl.includes('double') || fl.includes('rest') || fl.includes('off') ? 'bad' : ''} ${elsewhere ? 'else' : ''} ${isWeekend(r.days[i]) ? 'we' : ''}`} title={title} aria-label={title} onClick={() => onCell(p, i)}>{label}</button>;
      })}
    </div>)}
  </>;
}
function CellPanel({ r, p, i, onClose }: { r: any; p: any; i: number; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const { toks, off } = parseCell(p.cells[i]); const fl: string[] = p.flags[i] ?? [];
  return createPortal(<div className="modal-back" onClick={onClose}><div className="modal ro-panel" role="dialog" aria-label={`${p.name} on ${shortDay(r.days[i])}`} onClick={e => e.stopPropagation()}>
    <div className="panel-h"><h2>{p.name}</h2><span className="mute small" style={{ marginLeft: 8 }}>{shortDay(r.days[i])}</span><span style={{ flex: 1 }} /><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
    <div className="panel-b stack">
      <div className="small mute">{p.position || 'No position set'}{p.longest ? ` · longest run in view ${p.longest} days` : ''}</div>
      {toks.length === 0 && <div className="small">{off ? 'Booked off. Nothing rostered.' : 'Free this day.'}</div>}
      {toks.map((t, j) => { const k = r.keys[t.k]; return <div key={j} className="row small" style={{ gap: 8 }}>
        <b>{k?.project ? <Link to={`/projects/${k.label}`}>{k.label}</Link> : k?.label}</b><span>{t.shift === 'N' ? 'Night shift' : 'Day shift'}</span><span className="mute">{STATE_WORD[t.st]}</span></div>; })}
      {off && toks.length > 0 && <div className="small">Booked off this day.</div>}
      {fl.map(f => <div key={f} className="ro-flag small"><b>{FLAG_LABEL[f]}</b> {flagText(f, r.warnRun, r.restRule)}</div>)}
      <Link to={`/people/${p.id}`} className="small">Open {p.name.split(' ')[0]}'s page</Link>
    </div>
  </div></div>, document.body);
}

export function RosterLegend({ warnRun, rest }: { warnRun: number; rest: number }) {
  return <div className="ro-legend tiny">
    <span><i className="ro-c c-day">D</i>Day shift</span><span><i className="ro-c c-night">N</i>Night shift</span><span><i className="ro-c c-rest" />Rest day</span>
    <span><i className="ro-c c-mob">M</i>Travel in</span><span><i className="ro-c c-mob">X</i>Travel out</span><span><i className="ro-c c-off">O</i>Booked off</span>
    <span><i className="ro-c c-day bad">2</i>Flag to clear</span><span className="mute">Amber: more than {warnRun} days in a row. Red: double-booked{rest ? `, over time off, or past the rest rule where you work (4 days off after ${rest} work days)` : ' or over time off'}.</span>
  </div>;
}

export function FlagChips({ r, on, set }: { r: any; on: boolean; set: (v: boolean) => void }) {
  const items = ['double', 'rest', 'off', 'flip', 'run'].filter(f => r.people_flagged[f]);
  return <div className="row wrap" style={{ gap: 6 }}>
    {items.length === 0 ? <span className="pill green">No flags in these weeks</span> : items.map(f => <span key={f} className={`pill ${['double', 'rest', 'off'].includes(f) ? 'red' : 'amber'}`} title={flagText(f, r.warnRun, r.restRule)}>{FLAG_LABEL[f]}: {r.people_flagged[f]} {r.people_flagged[f] === 1 ? 'person' : 'people'}</span>)}
    {items.length > 0 && <button className="btn ghost sm" aria-pressed={on} onClick={() => set(!on)}>{on ? 'Show everyone' : 'Only people with flags'}</button>}
  </div>;
}

/** /roster: the company roster. */
export default function Roster() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const qs = new URLSearchParams(location.search);
  const [from, setFrom] = useState(qs.get('from') ?? '');
  const [weeks, setWeeks] = useState(Number(qs.get('weeks')) || 4);
  const [project, setProject] = useState(qs.get('project') ?? '');
  const [role, setRole] = useState(qs.get('role') ?? '');
  const [q, setQ] = useState('');
  const [flagged, setFlagged] = useState(qs.get('flagged') === '1');
  const [everyone, setEveryone] = useState(false);
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const p = new URLSearchParams(); if (from) p.set('from', from); p.set('weeks', String(weeks)); if (project) p.set('project', project); if (role) p.set('role', role); if (flagged) p.set('flagged', '1'); if (everyone) p.set('everyone', '1');
    history.replaceState(null, '', `/roster?${p}`);
    setBusy(true);
    const tm = setTimeout(() => api(`/api/ops/roster?${p}${q ? `&q=${encodeURIComponent(q)}` : ''}`).then(x => { setR(x); if (!from) setFrom(x.from); }).catch(e => toastErr(e.message)).finally(() => setBusy(false)), q ? 250 : 0);
    return () => clearTimeout(tm);
  }, [from, weeks, project, role, q, flagged, everyone]);
  if (!meta) return null;
  if (!r) return <Skeleton rows={10} />;
  const step = (n: number) => { const d = new Date(Date.parse(r.from + 'T12:00:00Z') + n * 7 * 86400_000).toISOString().slice(0, 10); setFrom(d); };
  const todayIdx = r.days.indexOf(r.today);
  const onToday = todayIdx >= 0 ? r.people.filter((p: any) => working(p.cells[todayIdx])).length : null;
  return <>
    <div className="head">
      <div><h1>Roster</h1><p>Everyone across every project and the board for the weeks ahead, by day and shift. Clear the flags before the day comes; people decide who goes where.</p></div>
    </div>
    <div className="kpis">
      <div className="kpi"><b>{r.total}</b><span>people in the company</span></div>
      {onToday != null && <div className="kpi"><b>{onToday}</b><span>working today</span></div>}
      <div className="kpi"><b>{r.free}</b><span>with nothing rostered in these weeks</span></div>
      {(() => { const n = new Set(r.people.filter((p: any) => Object.values(p.flags).some((f: any) => f.some((x: string) => x !== 'run'))).map((p: any) => p.id)).size; return <div className={`kpi ${n ? 'red' : ''}`}><b>{n}</b><span>{n === 1 ? 'person' : 'people'} to sort out</span></div>; })()}
    </div>
    <div className="sheet">
      <div className="sheet-b stack" style={{ gap: 10 }}>
        <div className="row wrap ro-controls" style={{ gap: 8 }}>
          <button className="btn ghost sm" aria-label="Earlier week" onClick={() => step(-1)}>‹</button>
          <input type="date" className="input" aria-label="From" value={from} onChange={e => e.target.value && setFrom(e.target.value)} />
          <button className="btn ghost sm" aria-label="Later week" onClick={() => step(1)}>›</button>
          <select className="select" aria-label="Weeks" value={weeks} onChange={e => setWeeks(Number(e.target.value))}>{[2, 4, 6, 8].map(n => <option key={n} value={n}>{n} weeks</option>)}</select>
          <select className="select" aria-label="Project" value={project} onChange={e => setProject(e.target.value)}><option value="">Every project and job</option>{r.projects.map((p: any) => <option key={p.id} value={p.number}>{p.number} {p.name}</option>)}</select>
          <select className="select" aria-label="Position" value={role} onChange={e => setRole(e.target.value)}><option value="">Every position</option>{POS_ORDER.map(x => <option key={x} value={x}>{x}s</option>)}</select>
          <input className="input" aria-label="Find a person" placeholder="Find a person" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 180 }} />
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={everyone} onChange={e => setEveryone(e.target.checked)} /> Show people with nothing rostered</label>
          {busy && <span className="tiny mute">Loading…</span>}
        </div>
        <FlagChips r={r} on={flagged} set={setFlagged} />
        <RosterLegend warnRun={r.warnRun} rest={r.restRule} />
      </div>
      {r.people.length === 0 ? <div className="empty small">{flagged ? 'No one has a flag in these weeks.' : 'No one is rostered in these weeks.'} {r.projects.length === 0 && 'Set up a project and assign people to it, or book teams on the board.'}</div> : <RosterGrid r={r} />}
      <div className="sheet-b tiny mute">Shows {r.people.length} of {r.total} people from {shortDay(r.from)} to {shortDay(r.to)}. Projects: {r.projects.map((p: any) => <span key={p.id}><a href={`/projects/${p.number}`} onClick={e => { e.preventDefault(); go(`/projects/${p.number}`); }}>{p.number}</a> {p.name} ({shortDay(p.start_date)} to {shortDay(p.end_date)}{p.status === 'planned' ? ', planned' : ''}) · </span>)}</div>
    </div>
  </>;
}

const ROLE_WORD: Record<string, string> = { supervisor: 'Supervisors', operator: 'Operators', get swamper() { return roleWord('swamper', true); }, labourer: 'Labourers' };

/** The roster on a project page: needed against working per role and shift for each day, then the people. */
export function ProjectRoster({ p, write, typeName, bump, onFill }: { p: any; write: boolean; typeName: (code: string) => string; bump: number; onFill: (x: { role: string; shift: string; from: string; to: string; short: number }) => void }) {
  const [from, setFrom] = useState('');
  const [weeks, setWeeks] = useState(4);
  const [flagged, setFlagged] = useState(false);
  const [r, setR] = useState<any>(null);
  useEffect(() => { api(`/api/ops/projects/${p.id}/roster?weeks=${weeks}${from ? `&from=${from}` : ''}`).then(x => { setR(x); if (!from) setFrom(x.from); }).catch(e => toastErr(e.message)); }, [p.id, from, weeks, bump]);
  if (!r) return <Skeleton rows={4} />;
  const step = (n: number) => setFrom(new Date(Date.parse(r.from + 'T12:00:00Z') + n * 7 * 86400_000).toISOString().slice(0, 10));
  const view = flagged ? { ...r, people: r.people.filter((x: any) => Object.keys(x.flags).length) } : r;
  const cols = `var(--ro-name) repeat(${r.days.length}, var(--ro-cell))`;
  const shortRows = r.demand.filter((d: any) => d.kind === 'people' && d.needed.some((n: number, i: number) => n > d.assigned[i]));
  const fillFor = (d: any) => { const idx = d.needed.map((n: number, i: number) => n > d.assigned[i] ? i : -1).filter((i: number) => i >= 0); return { role: d.what, shift: d.shift, from: r.days[idx[0]], to: r.days[idx[idx.length - 1]], short: Math.max(...idx.map((i: number) => d.needed[i] - d.assigned[i])) }; };
  return <>
    <div className="sheet-b stack" style={{ gap: 10, paddingTop: 0 }}>
      <div className="row wrap ro-controls" style={{ gap: 8 }}>
        <button className="btn ghost sm" aria-label="Earlier week" onClick={() => step(-1)}>‹</button>
        <input type="date" className="input" aria-label="Roster from" value={from} onChange={e => e.target.value && setFrom(e.target.value)} />
        <button className="btn ghost sm" aria-label="Later week" onClick={() => step(1)}>›</button>
        <select className="select" aria-label="Weeks" value={weeks} onChange={e => setWeeks(Number(e.target.value))}>{[2, 4, 6, 8].map(n => <option key={n} value={n}>{n} weeks</option>)}</select>
        <span style={{ flex: 1 }} />
        <Link to={`/roster?project=${p.number}`} className="small">Company roster</Link>
      </div>
      <FlagChips r={r} on={flagged} set={setFlagged} />
      {shortRows.length > 0 && <div className="row wrap small" style={{ gap: 6 }}><span className="mute">Short in these weeks:</span>{shortRows.map((d: any) => { const f = fillFor(d); return <button key={d.what + d.shift} className="btn ghost sm" disabled={!write} title={write ? 'Find people who are free' : ''} onClick={() => onFill(f)}>{ROLE_WORD[d.what] ?? d.what}, {d.shift === 'night' ? 'nights' : 'days'}: up to {f.short}{write ? ' · Fill' : ''}</button>; })}</div>}
    </div>
    {r.demand.length > 0 && <div className="ro-wrap" style={{ maxHeight: 'none' }} role="region" aria-label="Needed against working" tabIndex={0}>
      <div className="ro-demand" style={{ gridTemplateColumns: cols }}>
        <div className="ro-h ro-name">Needed against working</div>
        {r.days.map((d: string, i: number) => <div key={d} className={`ro-h ${isWeekend(d) ? 'we' : ''} ${d === r.today ? 'today' : ''}`}>{(i === 0 || dnum(d) === 1) && <i>{mon(d)}</i>}<span>{wk(d)}</span><b>{dnum(d)}</b></div>)}
        {r.demand.map((d: any) => <div key={d.kind + d.what + d.shift} style={{ display: 'contents' }}>
          <div className="ro-name">{d.kind === 'units' ? typeName(d.what) : ROLE_WORD[d.what] ?? d.what}<span className="tiny mute">{d.shift === 'night' ? 'nights' : 'days'}</span></div>
          {d.needed.map((n: number, i: number) => { const a = d.assigned[i]; const s = n - a; return <div key={i} className={`ro-d ${!n && !a ? '' : s > 0 ? 'short' : 'ok'}`} title={`${shortDay(r.days[i])}: ${a} working of ${n} needed`}>{!n && !a ? '' : s > 0 ? `-${s}` : a}</div>; })}
        </div>)}
      </div>
    </div>}
    {view.people.length === 0 ? <div className="empty small">{flagged ? 'No one on this project has a flag in these weeks.' : 'No one is rostered on this project in these weeks.'}</div> : <RosterGrid r={view} project={p.id} />}
    <div className="sheet-b"><RosterLegend warnRun={r.warnRun} rest={r.restRule} /><div className="tiny mute" style={{ marginTop: 6 }}>Faded cells are this person's days on another project or job. Short numbers count people working the shift: rest days and travel days do not count.</div></div>
  </>;
}

/** Fill a gap from the bench: people free for every working day of the stretch, best fit first. */
export function FillDialog({ p, init, onClose, onDone, Modal }: { p: any; init: { role: string; shift: string; from: string; to: string; short: number }; onClose: () => void; onDone: () => void; Modal: any }) {
  const [f, setF] = useState<any>({ role: init.role, shift: init.shift, start_date: init.from, end_date: init.to, rot_on: '', rot_off: '', mob_days: '0', demob_days: '0', reason: '' });
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const [free, setFree] = useState<any>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setFree(null);
    api(`/api/ops/projects/${p.id}/roster/free?role=${f.role}&shift=${f.shift}&from=${f.start_date}&to=${f.end_date}`).then(x => { setFree(x); setPick(new Set(x.people.filter((y: any) => y.fits).slice(0, init.short).map((y: any) => y.id))); }).catch(e => toastErr(e.message));
  }, [f.role, f.shift, f.start_date, f.end_date]);
  const toggle = (id: string) => setPick(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setBusy(true);
    try { const x = await api(`/api/ops/projects/${p.id}/crew`, { method: 'POST', json: { ...f, person_ids: [...pick] } }); setRes(x); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  };
  if (res) return <Modal title="Rostered" onClose={onDone} foot={<button className="btn sm" onClick={onDone}>Done</button>}>
    <p className="small" style={{ margin: 0 }}><b>{res.added}</b> {res.added === 1 ? 'person' : 'people'} on {p.number} from {shortDay(f.start_date)} to {shortDay(f.end_date)}.</p>
    {res.refused.length > 0 && <div className="stack small"><b>Not added</b>{res.refused.map((x: any) => <div key={x.name} className="ro-flag">{x.why.join(' ')}</div>)}</div>}
    {res.warnings.length > 0 && <div className="stack small"><b>Check these</b>{res.warnings.map((w: string, i: number) => <div key={i}>{w}</div>)}</div>}
  </Modal>;
  return <Modal title={`Fill from the bench, ${p.number}`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={!pick.size || busy} onClick={save}>{busy ? 'Rostering…' : `Roster ${pick.size || ''} ${pick.size === 1 ? 'person' : 'people'}`}</button></>}>
    <div className="two">
      <div className="field"><label htmlFor="fl-role">Role</label><select id="fl-role" className="select" value={f.role} onChange={set('role')}>{Object.keys(ROLE_WORD).map(k => <option key={k} value={k}>{ROLE_WORD[k].slice(0, -1)}</option>)}</select></div>
      <div className="field"><label htmlFor="fl-shift">Shift</label><select id="fl-shift" className="select" value={f.shift} onChange={set('shift')}><option value="day">Day</option>{p.shifts === 'day_night' && <option value="night">Night</option>}</select></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="fl-from">From</label><input id="fl-from" type="date" className="input" min={p.start_date} max={p.end_date} value={f.start_date} onChange={set('start_date')} /></div>
      <div className="field"><label htmlFor="fl-to">To</label><input id="fl-to" type="date" className="input" min={p.start_date} max={p.end_date} value={f.end_date} onChange={set('end_date')} /></div>
    </div>
    <StretchExtras f={f} set={set} />
    <div className="small"><b>{free ? `${free.total} free for every working day` : 'Looking…'}</b>{free && <span className="mute">, {free.fits} with the position {ROLE_WORD[f.role]?.slice(0, -1).toLowerCase()}. Fewest days worked in the last four weeks first.</span>}</div>
    {free && free.people.length > 0 && <div className="ro-pick">{free.people.map((x: any) => <label key={x.id}><input type="checkbox" checked={pick.has(x.id)} onChange={() => toggle(x.id)} /><span style={{ flex: 1 }}>{x.name} <span className="tiny mute">{x.position || 'no position'}</span></span><span className="tiny mute">{x.worked_28} days in 4 weeks{x.run_before ? ` · ${x.run_before} in a row before` : ''}</span></label>)}</div>}
    {free && free.people.length === 0 && <div className="empty small">No one is free for every working day. Shorten the dates, add a rotation, or check the company roster.</div>}
  </Modal>;
}

/** Rotation, travel days and the reason field, shared by the fill and assign dialogs. */
export function StretchExtras({ f, set }: { f: any; set: (k: string) => (e: any) => void }) {
  return <>
    <div className="two">
      <div className="field"><label htmlFor="sx-on">Rotation: days on</label><input id="sx-on" className="input" inputMode="numeric" placeholder="none" value={f.rot_on ?? ''} onChange={set('rot_on')} /></div>
      <div className="field"><label htmlFor="sx-off">Days off</label><input id="sx-off" className="input" inputMode="numeric" placeholder="none" value={f.rot_off ?? ''} onChange={set('rot_off')} /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="sx-mob">Travel days in (mob)</label><select id="sx-mob" className="select" value={String(f.mob_days ?? 0)} onChange={set('mob_days')}>{[0, 1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
      <div className="field"><label htmlFor="sx-demob">Travel days out (demob)</label><select id="sx-demob" className="select" value={String(f.demob_days ?? 0)} onChange={set('demob_days')}>{[0, 1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
    </div>
    <div className="field"><label htmlFor="sx-reason">Reason, only if this goes past the rest rule where you work</label><input id="sx-reason" className="input" value={f.reason ?? ''} onChange={set('reason')} placeholder="Permit varies the rest days for this camp" /></div>
  </>;
}
