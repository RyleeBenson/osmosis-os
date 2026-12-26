// Alerts and timed messages (2026-12-16): what came in, what is on, and a plain form for anyone who would rather not ask.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useRoute, toast, toastErr, Skeleton } from '../ui';
import { useMeta, isCrew } from '../ops';
import { openAsk } from '../ask';
import { AGENT } from '../../../worker/src/brand';

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const when = (iso: string) => { const d = new Date(iso), t = d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? `Today, ${t}` : `${d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}, ${t}`; };
const SAY = { crew: ['Text me at 6 every morning with my jobs for the day', 'Remind me at 5 to send in my timesheet'], desk: ['Text me at 6 on weekdays with today’s jobs and what still needs a team', 'Tell me when a vehicle goes down', 'If someone hasn’t started their day 30 minutes after their job, text them'] };

export default function Alerts() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [d, setD] = useState<any>(null); const [edit, setEdit] = useState<any>(null);
  const load = () => api('/api/ops/alerts').then(setD).catch(e => toastErr(e.message));
  // Opening the screen marks them read; the marks on this visit stay so you can see what was new.
  useEffect(() => { load().then(() => api('/api/ops/alerts/read', { method: 'POST' }).then(() => dispatchEvent(new Event('sr-alerts')), () => {})); const h = () => load(); addEventListener('sr-alerts-changed', h); return () => removeEventListener('sr-alerts-changed', h); }, []);
  if (!meta || !d) return <Skeleton rows={8} />;
  const mine = d.alerts.filter((a: any) => a.mine), rest = d.alerts.filter((a: any) => !a.mine), look = !!meta.viewing;
  async function act(a: any, json: any, said: string) { try { await api(`/api/ops/alerts/${a.id}`, { method: 'PATCH', json }); toast(said); load(); } catch (e: any) { toastErr(e.message); } }
  async function del(a: any) { if (!confirm(`Remove "${a.title}"?`)) return; try { await api(`/api/ops/alerts/${a.id}`, { method: 'DELETE' }); load(); } catch (e: any) { toastErr(e.message); } }
  const row = (a: any) => (
    <div key={a.id} className={`al-row ${a.active ? '' : 'off'}`}>
      <div className="al-t"><b className="small">{a.title}</b>
        <div className="tiny mute">{a.when} · to {a.who} · {a.by_text ? 'text and app' : 'app'}{a.mine ? '' : ` · set by ${a.by || 'someone who left'}`}</div>
        {a.message && a.message !== a.title && <div className="tiny">“{a.message}”</div>}</div>
      <div className="al-b">
        {a.sample ? <span className="tiny mute">Example</span> : !look && <>
          {(a.active || a.mine) && <button className="btn ghost sm" onClick={() => act(a, { active: !a.active }, a.active ? 'Turned off' : 'Turned on')}>{a.active ? 'Turn off' : 'Turn on'}</button>}
          {a.mine && <button className="btn ghost sm" onClick={() => setEdit(a)}>Edit</button>}
          <button className="btn ghost sm" onClick={() => del(a)}>Remove</button></>}
      </div>
    </div>);
  return (
    <>
      <div className="head">
        <div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Alerts</h1><p>Get told when something happens, or at a time you pick. Say it to {AGENT}, or fill it in here.</p></div>
        {!look && !edit && <button className="btn" onClick={() => setEdit({})}>New alert</button>}
      </div>
      {edit && <Form d={d} a={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
      {!look && !edit && <div className="al-say"><span className="tiny mute">Try saying</span>{SAY[isCrew(meta.role) || meta.role === 'sales' ? 'crew' : 'desk'].map(s => <button key={s} className="chip" onClick={() => openAsk(s)}>{s}</button>)}</div>}
      <div className="sheet">
        <div className="sheet-h"><h2>Latest</h2></div>
        {!d.runs.length ? <div className="sheet-b small mute">Nothing yet. What your alerts tell you is kept here, even if your phone’s notifications are off.</div> : d.runs.map((r: any) => (
          <button key={r.id} className={`al-run ${r.read_at ? '' : 'new'}`} onClick={() => r.url && r.url !== '/alerts' && go(r.url)} disabled={!r.url || r.url === '/alerts'}>
            <span className="al-t"><b className="small">{r.title}</b>{r.body && <span className="small al-body">{r.body}</span>}{r.texted && r.texted !== 'sent' && <span className="tiny al-warn">{r.texted}</span>}</span>
            <span className="tiny mute al-at">{when(r.created_at)}{r.texted === 'sent' ? ' · texted' : ''}</span>
          </button>))}
      </div>
      <div className="sheet" style={{ marginTop: 14 }}>
        <div className="sheet-h"><h2>Your alerts</h2><span className="tiny mute">{mine.length || ''}</span></div>
        {mine.length ? mine.map(row) : <div className="sheet-b small mute">None yet.</div>}
      </div>
      {rest.length > 0 && <div className="sheet" style={{ marginTop: 14 }}><div className="sheet-h"><h2>Set by other people</h2><span className="tiny mute">{rest.length}</span></div>{rest.map(row)}</div>}
    </>
  );
}

function Form({ d, a, onClose, onDone }: { d: any; a: any; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<string>(a.kind ?? 'time');
  const [ev, setEv] = useState<string>(a.event || d.events[0]?.key || ''); const e = d.events.find((x: any) => x.key === ev);
  const [only, setOnly] = useState<string>(a.only ?? '');
  const hrs = e?.wait?.unit === 'hours';
  const [wait, setWait] = useState<number>(a.minutes ? (a.event === 'still_on' ? a.minutes / 60 : a.minutes) : 0);
  const [cadence, setCadence] = useState(a.cadence || 'weekdays'), [dow, setDow] = useState<number>(a.dow ?? 1), [once, setOnce] = useState(a.once_on || new Intl.DateTimeFormat('en-CA').format(new Date()));
  const [at, setAt] = useState(a.kind === 'time' ? a.at_time : '06:00'), [evAt, setEvAt] = useState(a.event ? a.at_time : '');
  const [what, setWhat] = useState(a.kind === 'time' && a.message && !a.question ? 'words' : 'question');
  const [words, setWords] = useState(a.message ?? ''), [question, setQuestion] = useState(a.question ?? '');
  const start: string[] = a.recipients ?? [`u:${d.me}`];
  const [to, setTo] = useState<string[]>(start), [about, setAbout] = useState(!!a.about), [text, setText] = useState(!!a.by_text);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const flip = (k: string) => setTo(l => l.includes(k) ? l.filter(x => x !== k) : [...l, k]);
  async function save() {
    setBusy(true); setErr('');
    const b: any = { to, by_text: text, title: a.id && a.kind === kind && a.event === (kind === 'event' ? ev : '') && a.only === only && a.question === question ? a.title : undefined };
    if (kind === 'event') Object.assign(b, { event: ev, only: e?.ref ? only : '', message: words, about: !!e?.person && about, minutes: e?.wait ? (wait || e.wait.d) * (hrs ? 60 : 1) : undefined, at_time: e?.at ? evAt || e.at : undefined });
    else Object.assign(b, { cadence, at_time: at, dow, once_on: cadence === 'once' ? once : undefined, question: what === 'question' ? question : '', message: what === 'words' ? words : a.question ? a.message : '' });
    try { const r = await api(a.id ? `/api/ops/alerts/${a.id}` : '/api/ops/alerts', { method: a.id ? 'PATCH' : 'POST', json: b }); toast(r.notes?.length ? `Alert is on. ${r.notes[0]}` : 'Alert is on.'); onDone(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <div className="sheet al-form">
      <div className="sheet-h"><h2>{a.id ? 'Change this alert' : 'New alert'}</h2><button className="x" onClick={onClose} aria-label="Close">×</button></div>
      <div className="sheet-b stack" style={{ gap: 14 }}>
        <div className="seg" role="group" aria-label="What sets it off"><button className={kind === 'time' ? 'on' : ''} aria-pressed={kind === 'time'} onClick={() => setKind('time')}>At a time</button><button className={kind === 'event' ? 'on' : ''} aria-pressed={kind === 'event'} onClick={() => setKind('event')} disabled={!d.events.length}>When something happens</button></div>
        {kind === 'time' ? <>
          <div className="al-line">
            <select className="input" aria-label="How often" value={cadence} onChange={x => setCadence(x.target.value)}><option value="daily">Every day</option><option value="weekdays">Weekdays</option><option value="weekly">Every week</option><option value="once">Once</option></select>
            {cadence === 'weekly' && <select className="input" aria-label="Day" value={dow} onChange={x => setDow(Number(x.target.value))}>{DOW.map((n, i) => <option key={n} value={i}>{n}</option>)}</select>}
            {cadence === 'once' && <input className="input" type="date" aria-label="Date" value={once} onChange={x => setOnce(x.target.value)} />}
            <input className="input mono" type="time" aria-label="Time" value={at} onChange={x => setAt(x.target.value)} />
          </div>
          <label className="field"><span className="small">It should</span><select className="input" value={what} onChange={x => setWhat(x.target.value)}><option value="question">Answer a question, fresh each time</option><option value="words">Say the words I write</option></select></label>
          {what === 'question' ? <label className="field"><span className="small">Question</span><textarea className="input" rows={2} maxLength={100000} value={question} placeholder="What jobs are on today, and which still need a team?" onChange={x => setQuestion(x.target.value)} /></label>
            : <label className="field"><span className="small">Words</span><textarea className="input" rows={2} maxLength={100000} value={words} placeholder="Fuel up before you leave the location." onChange={x => setWords(x.target.value)} /></label>}
        </> : <>
          <label className="field"><span className="small">When</span><select className="input" value={ev} onChange={x => { setEv(x.target.value); setOnly(''); setWait(0); setAbout(false); }}>{d.events.map((x: any) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
          {e?.ref && <label className="field"><span className="small">Only this {e.ref === 'job' ? 'job' : 'unit'} (leave blank for all)</span><input className="input" value={only} placeholder={e.ref === 'job' ? 'J-24202' : 'V-104'} onChange={x => setOnly(x.target.value)} /></label>}
          {e?.wait && <label className="field"><span className="small">{hrs ? 'Hours clocked in' : 'Minutes after their start time'}</span><input className="input" type="number" min={e.wait.min} max={e.wait.max} value={wait || e.wait.d} onChange={x => setWait(Number(x.target.value))} /></label>}
          {e?.at && <label className="field"><span className="small">Check at</span><input className="input mono" type="time" value={evAt || e.at} onChange={x => setEvAt(x.target.value)} /></label>}
          <label className="field"><span className="small">Add your own words (optional)</span><input className="input" maxLength={100000} value={words} onChange={x => setWords(x.target.value)} /></label>
        </>}
        {d.others && <fieldset className="al-who"><legend className="small">Who gets it</legend>
          {kind === 'event' && e?.person && <label><input type="checkbox" checked={about} onChange={x => { setAbout(x.target.checked); if (x.target.checked && !a.id && to.length === 1 && to[0] === `u:${d.me}`) setTo([]); }} />The team member it’s about</label>}
          <label><input type="checkbox" checked={to.includes(`u:${d.me}`)} onChange={() => flip(`u:${d.me}`)} />You</label>
          {d.roles.map((r: any) => <label key={r.key}><input type="checkbox" checked={to.includes(`r:${r.key}`)} onChange={() => flip(`r:${r.key}`)} />{r.label[0].toUpperCase() + r.label.slice(1)}</label>)}
          {to.filter(x => x.startsWith('u:') && x !== `u:${d.me}`).map(x => <label key={x}><input type="checkbox" checked onChange={() => flip(x)} />{d.people.find((p: any) => `u:${p.id}` === x)?.name ?? 'Someone who left'}</label>)}
          <select className="input sm" aria-label="Add a person" value="" onChange={x => x.target.value && flip(x.target.value)}><option value="">Add a person…</option>{d.people.filter((p: any) => p.id !== d.me && !to.includes(`u:${p.id}`)).map((p: any) => <option key={p.id} value={`u:${p.id}`}>{p.name}</option>)}</select>
        </fieldset>}
        <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={text} onChange={x => setText(x.target.checked)} /><span>Text it too<span className="tiny mute" style={{ display: 'block' }}>{d.sandbox ? 'A practice workspace never sends texts. It still shows here.' : !d.phone && to.includes(`u:${d.me}`) ? 'There’s no cell number on file for you yet. The office can add it to your People record.' : 'Goes to the cell number on file. The app copy always arrives.'}</span></span></label>
        {err && <div className="cf block" role="alert"><i>!</i>{err}</div>}
        <div className="row" style={{ gap: 8 }}><button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : a.id ? 'Save' : 'Turn it on'}</button><button className="btn ghost" onClick={onClose}>Cancel</button><span className="tiny mute">Goes out within about five minutes of the time.</span></div>
      </div>
    </div>
  );
}
