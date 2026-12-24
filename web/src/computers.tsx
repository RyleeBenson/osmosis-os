// This computer, for Ops (worker/src/ops/computers.ts). The Mac and Windows app does the work and asks the person; this page
// links it, shows what was asked and done, and lets an owner set how far each person may go. Nothing here can open a folder
// or answer an Allow: that only happens in the app's own windows (12-desktop-app src-tauri/src/desk.rs).
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { toastErr, toast } from './ui';
import { useMeta, roleWord } from './ops';
import { AGENT, PRODUCT } from '../../worker/src/brand';

/** A step that didn't happen never reads as one that did: "Change Vans.csv: you said no". */
const BASE: Record<string, string> = { Checked: 'Check', Looked: 'Look', Searched: 'Search', Read: 'Read', Wrote: 'Write', Changed: 'Change', Made: 'Make', Copied: 'Copy', Moved: 'Move', Deleted: 'Delete', Ran: 'Run' };
const undone = (w: string) => w.replace(/^\w+/, v => BASE[v] ?? v);
const WHO: Record<string, string> = { dispatcher: 'Dispatchers', office: 'Office staff', field: 'Field crew', sales: 'Sales', supervisor: 'Supervisors', manager: 'Managers' };

type Level = 'off' | 'look' | 'change' | 'full';
interface Limit { level: Level; whole: boolean; skip: boolean }
interface Pc { id: string; name: string; os: string; version: string; who: string; here: boolean; seen_at: string | null; mine: boolean }
interface Data { limit: Limit; computers: Pc[]; rules?: ({ kind: 'role' | 'person'; who: string } & Limit)[]; people?: { id: string; name: string; role: string }[]; roles?: string[] }
interface Desk { linked: boolean; id: string; name: string; chosen: boolean; open: boolean; whole: boolean; folders: number; trouble: string; limits?: { level: Level | null } }
export interface Scan { files: { path: string; bytes: number; changed: number; shut: boolean }[]; folders: number; seen: number; closed: number; projects?: number; more: boolean }

const LEVEL: Record<Level, string> = { off: 'Off', look: 'Look only', change: 'Look and change', full: 'Full access' };
const STANDARD: Limit = { level: 'look', whole: false, skip: false };
/** True in an app that can work on this computer (desktop 0.1.13 and later). */
export const hasDesk = () => (window as any).__SR_DESKTOP__?.desk === true && !!(window as any).__TAURI_INTERNALS__;
export const desk = <T = any,>(cmd: string, args?: Record<string, unknown>): Promise<T> => (window as any).__TAURI_INTERNALS__.invoke(cmd, args).catch((e: any) => { throw new Error(String(e?.message ?? e)); });

/** Link this computer to the workspace on screen, unless it already is. The key never leaves the app; Ops gets its fingerprint. */
export async function linkComputer(): Promise<Desk> {
  let s = await desk<Desk>('desk_state');
  if (s.linked) {
    // Taken off in Ops since: the app finds out on its next call, a few seconds later than this page.
    const d = await api<Data>('/api/ops/computers');
    if (d.computers.some(x => x.id === s.id && x.mine)) return s;
  }
  const k = await desk('desk_link');
  await api('/api/ops/computers/link', { method: 'POST', json: k });
  await desk('desk_linked');
  return desk<Desk>('desk_state');
}
/** Link, then the app's own window: what may be opened, and how far. False when the person closed it with nothing open. */
export async function openComputer(): Promise<boolean> { await linkComputer(); return desk<boolean>('desk_open'); }

const ago = (s: string | null) => { if (!s) return 'Not seen yet'; const m = Math.round((Date.now() - Date.parse(s)) / 60000); return m < 2 ? 'Seen just now' : m < 60 ? `Seen ${m} minutes ago` : m < 1440 ? `Seen ${Math.round(m / 60)} h ago` : `Seen ${new Date(s).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}`; };

export function Computers() {
  const { meta } = useMeta();
  const [d, setD] = useState<Data | null>(null), [s, setS] = useState<Desk | null>(null), [busy, setBusy] = useState(false), [sure, setSure] = useState(''), [bad, setBad] = useState('');
  const load = () => Promise.all([api<Data>('/api/ops/computers').then(x => { setD(x); setBad(''); }), hasDesk() ? desk<Desk>('desk_state').then(setS) : null]).catch(e => setBad(e.message));
  // Just after the app starts it hasn't heard the owner's limits yet, so it can't say what is open: ask again soon, don't guess.
  const asking = !!s?.linked && !s.limits?.level && !!d && d.limit.level !== 'off';
  useEffect(() => { load(); }, [meta?.company.id]);
  useEffect(() => { const i = setInterval(load, asking ? 3_000 : 15_000); return () => clearInterval(i); }, [meta?.company.id, asking]);
  if (bad && !d) return <div className="sheet"><div className="sheet-h"><h2>Computers</h2></div><div className="empty small">{bad}</div></div>;
  if (!d) return <div className="sheet"><div className="sheet-h"><h2>Computers</h2></div><div className="sheet-b"><span className="spinner" /></div></div>;
  const off = d.limit.level === 'off', linked = !!s?.linked && d.computers.some(x => x.id === s.id);
  const go = async () => { setBusy(true); try { await openComputer(); await load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  const remove = async (x: Pc) => { if (sure !== x.id) { setSure(x.id); return; } setSure(''); try { await api(`/api/ops/computers/${x.id}`, { method: 'DELETE' }); toast(`${x.name} is off. Nothing on it is open to ${PRODUCT} now.`); load(); } catch (e: any) { toastErr(e.message); } };
  return <>
    <div className="stack">
      <div className="sheet" id="computers">
        <div className="sheet-h"><div><h2>Computers</h2><div className="tiny mute">{AGENT} can find, read and change files on a computer you link. You pick what it may open there.</div></div></div>
        <div className="sheet-b stack">
          {off ? <div className="small">An owner has turned computer access off for you.</div> : hasDesk() ? <div className="pc-this">
            <div><b className="small">{s?.name ?? 'This computer'}</b><div className="tiny mute">{!linked ? 'Not linked yet.' : asking ? 'Linked. Checking what is open…' : s?.whole ? `The whole computer is open to ${AGENT}.` : s?.open ? `${s.folders} ${s.folders === 1 ? 'folder is' : 'folders are'} open to ${AGENT}.` : 'Linked, with nothing open.'}{s?.trouble && linked ? ` ${s.trouble}` : ''}</div></div>
            {linked && s && <button className="btn sm ghost" onClick={() => remove(d.computers.find(x => x.id === s.id)!)} onBlur={() => setSure('')}>{sure === s.id ? 'Press again to take it off' : 'Take off'}</button>}
            <button className={`btn sm ${linked ? 'ghost' : ''}`} disabled={busy} onClick={go}>{busy ? 'Waiting for you in the other window…' : linked ? 'Change what’s open' : 'Link this computer'}</button>
          </div> : <div className="small mute">To link a computer, open Settings in the {PRODUCT} app for Mac or Windows on that computer. <a href="https://serviceroad.ca/download" target="_blank" rel="noreferrer">Get the app</a></div>}
          {d.computers.filter(x => !(hasDesk() && x.id === s?.id)).map(x => <div key={x.id} className="pc-row">
            <div><b className="small">{x.name}</b><div className="tiny mute">{[x.mine ? '' : x.who, x.os === 'windows' ? 'Windows' : 'Mac', x.here ? '' : ago(x.seen_at).replace(/^./, m => m.toLowerCase())].filter(Boolean).join(', ')}</div></div>
            {x.here && <span className="pill green">On</span>}
            <button className="btn sm ghost" onClick={() => remove(x)} onBlur={() => setSure('')}>{sure === x.id ? 'Press again to take it off' : 'Take off'}</button>
          </div>)}
        </div>
      </div>
      {d.rules && <Log />}
    </div>
    <div className="stack">{d.rules && <Rules d={d} onSaved={load} />}</div>
  </>;
}

/** Owner: the most each role, or one person, may allow on their own computer. The person still picks folders under it. */
function Rules({ d, onSaved }: { d: Data; onSaved: () => Promise<unknown> }) {
  const [adding, setAdding] = useState('');
  // A press shows at once and the next press builds on it; the server's copy takes over when the last save is back.
  const [mine, setMine] = useState<NonNullable<Data['rules']> | null>(null), open = useRef(0), rules = mine ?? d.rules!, line = useRef<Promise<unknown>>(Promise.resolve());
  const rule = (kind: string, who: string) => rules.find(r => r.kind === kind && r.who === who);
  const put = (kind: string, who: string, v: Limit | null) => {
    const skip = !!v?.skip && (v.level === 'change' || v.level === 'full'), whole = !!v?.whole && v.level !== 'off';
    setMine([...rules.filter(r => !(r.kind === kind && r.who === who)), ...(v ? [{ kind, who, level: v.level, whole, skip }] : [])] as NonNullable<Data['rules']>); open.current++;
    line.current = line.current.then(() => api('/api/ops/computers/rules', { method: 'PUT', json: v ? { kind, who, level: v.level, whole, skip } : { kind, who } })).catch((e: any) => toastErr(e.message)).then(async () => { if (!--open.current) { await onSaved(); if (!open.current) setMine(null); } });
  };
  const row = (kind: 'role' | 'person', who: string, label: string, sub = '') => {
    const v = rule(kind, who) ?? STANDARD, set = (p: Partial<Limit>) => put(kind, who, { level: v.level, whole: v.whole, skip: v.skip, ...p });
    return <div key={kind + who} className="pc-rule">
      <div className="pc-rule-h"><div><b className="small">{label}</b>{sub && <div className="tiny mute">{sub}</div>}</div>
        <select className="input sm" aria-label={`The most ${label} may allow`} value={v.level} onChange={e => set({ level: e.target.value as Level })}>{(Object.keys(LEVEL) as Level[]).map(l => <option key={l} value={l}>{LEVEL[l]}</option>)}</select></div>
      {v.level !== 'off' && <div className="pc-ticks tiny">
        <label><input type="checkbox" checked={v.whole} onChange={e => set({ whole: e.target.checked })} /> May open the whole computer</label>
        {(v.level === 'change' || v.level === 'full') && <label><input type="checkbox" checked={v.skip} onChange={e => set({ skip: e.target.checked })} /> May let it work without asking first</label>}
      </div>}
      {kind === 'person' && <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => put(kind, who, null)}>Same as their role</button>}
    </div>;
  };
  const own = rules.filter(r => r.kind === 'person'), free = (d.people ?? []).filter(p => !own.some(r => r.who === p.id));
  return <div className="sheet">
    <div className="sheet-h"><div><h2>How far each person may go</h2><div className="tiny mute">Everyone picks what to open on their own computer, up to what you allow here. Owners can open everything.</div></div></div>
    <div className="sheet-b">
      {(d.roles ?? []).map(r => row('role', r, WHO[r] ?? roleWord(r, true)))}
      {own.map(r => { const p = d.people?.find(x => x.id === r.who); return p ? row('person', r.who, p.name, roleWord(p.role)) : null; })}
      {!!free.length && <div className="row wrap" style={{ gap: 8, paddingTop: 12 }}>
        <select className="input sm" aria-label="Set one person" value={adding} onChange={e => setAdding(e.target.value)}><option value="">Set one person differently</option>{free.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {adding && <button className="btn sm" onClick={() => { const p = free.find(x => x.id === adding); put('person', adding, (p && rule('role', p.role)) ?? STANDARD); setAdding(''); }}>Add</button>}
      </div>}
    </div>
  </div>;
}

/** The log's own words; a request the server turned away has only the plain verb and area. */
const said = (s: string) => / \(refused\)$/.test(s) ? (/ tasks/.test(s) ? 'Asked for something on a computer, but it was not started' : 'A change here was refused') : s.split(' · ').slice(-1)[0];
/** Owner: every step on every linked computer. Names and answers, never what was inside a file. */
function Log() {
  const [rows, setRows] = useState<any[] | null>(null), [all, setAll] = useState(false);
  useEffect(() => { const load = () => api(`/api/ops/audit?area=computers&from=${new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)}`).then(r => setRows(r.rows)).catch(() => setRows([])); load(); const i = setInterval(load, 15_000); return () => clearInterval(i); }, []);
  return <div className="sheet">
    <div className="sheet-h"><div><h2>What was done</h2><div className="tiny mute">Every file opened or changed, the last 30 days. Names and answers, not what’s inside.</div></div></div>
    {!rows ? <div className="sheet-b"><span className="spinner" /></div> : !rows.length ? <div className="sheet-b small mute">Nothing yet.</div> : <div className="sheet-b">
      {rows.slice(0, all ? 300 : 12).map(r => <div key={r.id} className="pc-log"><div className="small">{said(String(r.summary))}</div><div className="tiny mute">{r.actor}, {new Date(r.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div></div>)}
      {rows.length > 12 && !all && <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => setAll(true)}>Show more</button>}
    </div>}
  </div>;
}

interface Task { id: string; ask: string; status: 'running' | 'done' | 'stopped'; why: string; steps: { what: string; state: 'done' | 'denied' | 'failed'; at?: string }[]; answer: string; computer?: string }
/** In Ask: work on the person's computer, step by step, then its answer. */
export function ComputerCard({ x, md }: { x: { id: string; ask: string }; md: (s: string) => any }) {
  const [t, setT] = useState<Task | null>(null), [all, setAll] = useState(false), going = !t || t.status === 'running';
  useEffect(() => { if (!going) return; let n = 0; const look = () => api<Task>(`/api/ops/computers/tasks/${x.id}`).then(r => { n = 0; setT(r); }).catch(e => { if (++n > 4) setT(v => v ?? { id: x.id, ask: x.ask, status: 'stopped', why: e.message, steps: [], answer: '' }); }); look(); const i = setInterval(look, 2000); return () => clearInterval(i); }, [x.id, going]);
  // The last file it made or changed, when this is the computer it was made on.
  const [here, setHere] = useState<Desk | null>(null), at = going ? '' : t?.steps.filter(s => s.at).pop()?.at ?? '';
  useEffect(() => { if (at && hasDesk()) desk<Desk>('desk_state').then(setHere).catch(() => {}); }, [at]);
  const steps = t?.steps ?? [], shown = all ? steps : steps.slice(-6);
  const stop = () => api(`/api/ops/computers/tasks/${x.id}/stop`, { method: 'POST' }).then(() => api<Task>(`/api/ops/computers/tasks/${x.id}`)).then(setT).catch((e: any) => toastErr(e.message));
  return <div className="prop" aria-label="Work on your computer">
    <div className="prop-h"><span className="eyebrow">{going ? 'Working on your computer' : t?.status === 'stopped' ? 'Stopped' : 'Done on your computer'}</span>{going && <span className="spinner" />}</div>
    {!!steps.length && <div className="pc-steps">
      {steps.length > shown.length && <button className="btn sm ghost" onClick={() => setAll(true)}>Show all {steps.length} steps</button>}
      {shown.map((s, i) => <div key={steps.length - shown.length + i} className={`pc-step small ${s.state}`}><span aria-hidden="true">{s.state === 'done' ? '✓' : '–'}</span><span>{s.state === 'done' ? s.what : s.state === 'failed' && s.what.startsWith('Ran ') ? `${s.what}: it ended with an error` : `${undone(s.what)}${s.state === 'denied' ? ': you said no' : ': didn’t work'}`}</span></div>)}
    </div>}
    <div role="status">{going ? <div className="small mute">{steps.length ? 'If it needs your OK, a window opens on this computer.' : 'Starting.'}</div> : t?.status === 'stopped' ? <div className="small">{t.why}</div> : null}</div>
    {t?.answer && <div className="pc-answer">{md(t.answer)}</div>}
    {at && here?.linked && here.id === t?.computer && <div><button className="btn sm ghost" onClick={() => desk('desk_show', { path: at }).catch((e: any) => toastErr(e.message))}>Show {at.split(/[\\/]/).pop()} in {/Mac/.test(navigator.userAgent) ? 'Finder' : 'File Explorer'}</button></div>}
    {going && <div><button className="btn sm ghost" onClick={stop}>Stop</button></div>}
  </div>;
}
