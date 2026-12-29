import { useEffect, useMemo, useState } from 'react';
import { ops, type Me, type Saved } from 'ops';
import { fraunces, useFonts } from 'film/fonts';
useFonts(fraunces);

interface Plan { who: string; what: string; where: string; date: string; from: string; to: string }
interface Bar { id: string; what: string; where: string; a: number; b: number; plan?: Plan }
const A = 6, B = 21;   // the hours drawn, 6 a.m. to 9 p.m.
const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const clock = (m: number) => { const h = Math.floor(m / 60) % 24, r = m % 60; return `${h % 12 || 12}${r ? `:${String(r).padStart(2, '0')}` : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`; };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const at = (m: number) => Math.max(0, Math.min(100, (m / 60 - A) / (B - A) * 100));
const shift = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const say = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { ...o, timeZone: 'UTC' });
const nowIn = (tz?: string) => { try { return mins(new Date().toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' })); } catch { return new Date().getHours() * 60 + new Date().getMinutes(); } };
const light = (m: number) => m < 330 || m >= 1290 ? 'night' : m < 480 ? 'dawn' : m < 960 ? 'noon' : m < 1140 ? 'gold' : 'dusk';
/** Puts bars that overlap on their own rows. */
const rowsOf = (xs: Bar[]) => { const ends: number[] = []; return xs.slice().sort((x, y) => x.a - y.a).map(x => { let r = ends.findIndex(e => e <= x.a); if (r < 0) r = ends.length; ends[r] = x.b; return { ...x, r }; }); };

export default function App() {
  const [me, setMe] = useState<Me | null>(null), [date, setDate] = useState(''), [now, setNow] = useState(720), [people, setPeople] = useState<string[]>([]), [jobs, setJobs] = useState<any[]>([]), [plans, setPlans] = useState<Saved[] | null>(null);
  const [open, setOpen] = useState<{ id?: string; p: Plan } | null>(null), [err, setErr] = useState('');
  useEffect(() => {
    ops.me().then(m => { setMe(m); setDate(m.today); setNow(nowIn(m.timezone)); });
    ops.read('core:people').then(r => setPeople(r.filter(x => x.status !== 'inactive').map(x => String(x.name)))).catch(() => { /* names come from the plans, then */ });
    ops.read('core:jobs').then(setJobs).catch(() => { /* not for this role */ });
    ops.list('plans').then(setPlans).catch(e => { setErr(e.message); setPlans([]); });
  }, []);
  useEffect(() => { const i = setInterval(() => setNow(nowIn(me?.timezone)), 30_000); return () => clearInterval(i); }, [me]);
  const lanes = useMemo(() => {
    const mine = (plans ?? []).map(s => ({ s, p: s.data as Plan })).filter(x => x.p.date === date), names = [...new Set([...people, ...mine.map(x => x.p.who)])];
    const out = names.map(n => ({ name: n, bars: rowsOf(mine.filter(x => x.p.who === n).map(({ s, p }) => ({ id: s.id, what: p.what, where: p.where, a: mins(p.from), b: Math.max(mins(p.to), mins(p.from) + 15), plan: p }))) }));
    return out;
  }, [plans, people, date]);
  const work = jobs.filter(j => j.req_date === date && j.status !== 'cancelled');
  if (!me || !plans || !date) return <div className="sky noon" aria-busy="true" />;
  const isToday = date === me.today, all = lanes.flatMap(l => l.bars.map(b => ({ ...b, who: l.name }))).sort((x, y) => x.a - y.a), on = isToday ? all.filter(b => b.a <= now && b.b > now) : [], next = isToday ? all.find(b => b.a > now) : all[0];
  const x = at(now) / 100, sun = isToday ? { left: `${x * 100}%`, bottom: `${Math.sin(Math.PI * Math.max(.02, Math.min(.98, x))) * 100}%` } : { left: '50%', bottom: '100%' };
  const start = (who: string, m = isToday ? Math.min(Math.ceil(now / 60) * 60, 19 * 60) : 9 * 60) => setOpen({ p: { who, what: '', where: '', date, from: hhmm(m), to: hhmm(m + 60) } });
  return <div className={`sky ${isToday ? light(now) : 'noon'}`}>
    <div className="air">
      <div className="top"><nav aria-label="Day"><button onClick={() => setDate(shift(date, -1))} aria-label="The day before">‹</button><button onClick={() => setDate(me.today)} aria-pressed={isToday}>Today</button><button onClick={() => setDate(shift(date, 1))} aria-label="The day after">›</button></nav><button className="add" onClick={() => start(lanes[0]?.name ?? '')}>Plan something</button></div>
      <div className="say"><h1>{say(date, { weekday: 'long' })}</h1><p className="md">{say(date, { month: 'long', day: 'numeric' })}{isToday && <>, {clock(now)}</>}</p>
        <p className="line">{on.length > 0 ? <>On now: <b>{on.map(b => `${b.who.split(' ')[0]}, ${b.what}`).join('. ')}.</b></> : next ? <>{isToday ? 'Next' : 'First'}: <b>{next.who.split(' ')[0]}, {next.what}, {clock(next.a)}.</b></> : all.length ? <b>That was the day.</b> : <b>A wide open day.</b>}</p></div>
      {err && <p className="err" role="alert">{err}</p>}
    </div>
    <div className="track"><div className="arc" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d={`M0 100 ${Array.from({ length: 41 }, (_, i) => `L${i * 2.5} ${100 - Math.sin(Math.PI * i / 40) * 100}`).join(' ')}`} /></svg><i className="sun" style={sun} /></div></div>
    <main className="land">
      <div className="hours" aria-hidden="true">{Array.from({ length: (B - A) / 3 + 1 }, (_, i) => A + i * 3).map(h => <span key={h} style={{ left: `${at(h * 60)}%` }}>{clock(h * 60).replace('.m.', '')}</span>)}</div>
      {isToday && x > 0 && x < 1 && <div className="beam" aria-hidden="true"><i style={{ left: `${x * 100}%` }} /></div>}
      {lanes.map(l => { const n = Math.max(1, ...l.bars.map(b => b.r + 1)); return <section key={l.name} className="lane" aria-label={l.name}><h2>{l.name}</h2>
        <div className="run" style={{ '--rows': n } as React.CSSProperties} onClick={e => { if (e.target !== e.currentTarget) return; const r = e.currentTarget.getBoundingClientRect(); start(l.name, Math.round(((e.clientX - r.left) / r.width * (B - A) + A) * 2) * 30); }}>
          {l.bars.map(b => <button key={b.id} className={`bar ${isToday && b.a <= now && b.b > now ? 'now' : isToday && b.b <= now ? 'done' : ''}`} style={{ '--a': `${at(b.a)}%`, '--w': `${at(b.b) - at(b.a)}%`, '--r': b.r } as React.CSSProperties} onClick={() => setOpen({ id: b.id, p: b.plan! })}><b>{b.what}</b><span>{clock(b.a)} to {clock(b.b)}{b.where && `, ${b.where}`}</span></button>)}
          {!l.bars.length && <button className="free" onClick={() => start(l.name)}>Free all day</button>}
        </div></section>; })}
      {!lanes.length && <section className="none"><h2>Who is in today?</h2><p>Add one thing for one person and the day takes shape.</p><button className="add" onClick={() => start('')}>Plan something</button></section>}
      {work.length > 0 && <section className="work" aria-label="Jobs today"><h2>Jobs</h2><div>{work.map(j => <button key={j.id} onClick={() => ops.open(`/jobs/${j.id}`)}><b>{j.title}</b><span>{[j.customer, j.site_name].filter(Boolean).join(', ')}</span></button>)}</div></section>}
    </main>
    {open && <Edit {...open} people={people} close={() => setOpen(null)} save={async p => { const s = await ops.save('plans', { ...p }, open.id); setPlans(v => [s, ...(v ?? []).filter(r => r.id !== s.id)]); setOpen(null); }} drop={open.id ? async () => { await ops.remove('plans', open.id!); setPlans(v => (v ?? []).filter(r => r.id !== open.id)); setOpen(null); } : undefined} />}
  </div>;
}

function Edit({ id, p, people, close, save, drop }: { id?: string; p: Plan; people: string[]; close: () => void; save: (p: Plan) => Promise<void>; drop?: () => Promise<void> }) {
  const [x, setX] = useState(p), [busy, setBusy] = useState(false), [err, setErr] = useState(''), set = (v: Partial<Plan>) => setX(o => ({ ...o, ...v }));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [close]);
  const go = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f(); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  return <div className="over" role="dialog" aria-modal="true" aria-label={id ? 'Change this' : 'Plan something'} onClick={e => { if (e.target === e.currentTarget) close(); }}><form onSubmit={e => { e.preventDefault(); if (x.to <= x.from) { setErr('It has to end after it starts.'); return; } go(() => save({ ...x, who: x.who.trim(), what: x.what.trim(), where: x.where.trim() })); }}>
    <h2>{id ? 'Change this' : 'Plan something'}</h2>
    <label>Who<input required list="who" maxLength={60} value={x.who} onChange={e => set({ who: e.target.value })} /></label><datalist id="who">{people.map(n => <option key={n} value={n} />)}</datalist>
    <label>What<input autoFocus required maxLength={90} value={x.what} onChange={e => set({ what: e.target.value })} /></label><label>Where<input maxLength={90} value={x.where} onChange={e => set({ where: e.target.value })} /></label>
    <div className="three"><label>Day<input type="date" required value={x.date} onChange={e => set({ date: e.target.value })} /></label><label>From<input type="time" required value={x.from} onChange={e => set({ from: e.target.value })} /></label><label>To<input type="time" required value={x.to} onChange={e => set({ to: e.target.value })} /></label></div>
    {err && <p role="alert">{err}</p>}
    <div className="end"><button className="go" disabled={busy}>Save</button><button type="button" onClick={close}>Close</button>{drop && <button type="button" disabled={busy} onClick={() => go(drop)}>Take it off the day</button>}</div>
  </form></div>;
}
