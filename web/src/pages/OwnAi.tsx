// People's own AI (Claude, ChatGPT, Rylee 2026-12-23): the page where a person allows it, the page where they confirm a change it
// prepared, and where an owner sets how far it may go. The rules are the server's (worker/src/ops/own-ai.ts); this only shows them.
import { useEffect, useState } from 'react';
import { api, rememberCompany, when } from '../api';
import { useMeta, roleWord } from '../ops';
import { Skeleton, toast, toastErr, Toaster, useSession } from '../ui';
import { ChangeCard, type Change } from '../propose';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

type Level = 'look' | 'change' | 'full';
type Reach = Level | 'off';
type Words = Record<Level, { label: string; says: string }>;
const LEVELS: Level[] = ['look', 'change', 'full'];
const upTo = (most: Reach) => most === 'off' ? [] : LEVELS.slice(0, LEVELS.indexOf(most) + 1);
const roleName = (r: string) => ({ owner: 'Owners', office: 'Office', sales: 'Sales', field: 'Field staff' } as Record<string, string>)[r] ?? roleWord(r, true);

/** What an owner agrees to. Change these words, change OWN_AI_VERSION in own-ai.ts too. */
const NOTICE = [
  `What someone’s AI looks up here goes to the company that runs that AI, under that person’s own account and terms with them. ${PRODUCT} can’t take it back afterwards.`,
  'Each person’s AI sees only what that person can already see here.',
  `It can’t save anything. A change waits until the person it was prepared for reads it and presses Confirm in ${PRODUCT}.`,
  'You can see what was looked up and prepared, disconnect anyone, or turn it off for everyone at any time.',
];
function Notice({ agreed, onAgree }: { agreed: boolean; onAgree: (v: boolean) => void }) {
  return <div className="mail-consent stack" role="group" aria-label="Before you turn this on">
    <b>Before you turn this on</b>
    <ul className="small own-ai-list">{NOTICE.map(n => <li key={n}>{n}</li>)}</ul>
    <label className="row mail-consent-ok small"><input type="checkbox" checked={agreed} onChange={e => onAgree(e.target.checked)} /><span>I’ve read this and agree for the company.</span></label>
  </div>;
}
function Pick({ words, most, value, name, legend, disabled, onPick }: { words: Words; most: Reach; value: Reach | ''; name: string; legend: string; disabled?: boolean; onPick: (v: Level) => void }) {
  return <fieldset className="link-levels" disabled={disabled}><legend className="small"><b>{legend}</b></legend>
    {upTo(most).map(v => <label key={v} className={`link-lv ${value === v ? 'on' : ''}`}><input type="radio" name={name} checked={value === v} onChange={() => onPick(v)} /><span><b className="small">{words[v].label}</b><span className="tiny mute">{words[v].says}</span></span></label>)}
  </fieldset>;
}

// ---------------- pages on their own, outside the app's frame ----------------
function Alone({ children }: { children: React.ReactNode }) {
  return <main className="own-ai-page"><div className="own-ai-box stack"><div className="own-ai-brand"><img src="/logo.svg" width="28" height="28" alt="" /><b>{PRODUCT}</b></div>{children}</div><Toaster /></main>;
}
const WHY: Record<string, string> = {
  app: 'The app that sent you here couldn’t prove who it is, so nothing was connected.',
  address: 'The app asked to be answered at an address that isn’t its own, so nothing was connected.',
  asked: 'The app asked in a way this can’t answer safely, so nothing was connected. The people who make it can fix that.',
  busy: 'Too many connection requests came from this network in the last hour. Wait a while, then start again from your AI app.',
};
interface Asking { app: { name: string; host: string; known: boolean; here: boolean; to: string }; me: { name: string; email: string }; companies: { id: string; name: string; role: string; most: Reach; off: boolean; opens: Level; owner: boolean; app_ok: boolean }[]; words: Words; agree: string }

export function AllowAi() {
  const q = new URLSearchParams(location.search), id = q.get('r') ?? '', bad = q.get('why');
  const { setUser } = useSession();
  const [d, setD] = useState<Asking | null>(null), [err, setErr] = useState(bad ? WHY[bad] ?? WHY.app : id ? '' : 'Start from your AI app: add the connection there and it brings you back here.');
  const [co, setCo] = useState(''), [level, setLevel] = useState<Level>('look'), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState(''), [no, setNo] = useState('');
  useEffect(() => { document.title = `Connect your AI · ${PRODUCT}`; if (bad || !id) return; api<Asking>(`/api/me/ai-request/${encodeURIComponent(id)}`).then(x => { setD(x); setCo((x.companies.find(c => c.most !== 'off') ?? x.companies.find(c => c.owner) ?? x.companies[0])?.id ?? ''); }).catch(e => setErr(e.message)); }, []);
  if (err) return <Alone><h1>Nothing was connected</h1><p role="alert">{err}</p><a className="btn ghost" href="/">Open {PRODUCT}</a></Alone>;
  if (!d) return <Alone><Skeleton rows={5} /></Alone>;
  const c = d.companies.find(x => x.id === co), turnOn = !!c?.off && c.owner, most: Reach = !c ? 'off' : turnOn ? c.opens : c.most, can = most !== 'off';
  const send = async (go: boolean) => {
    setBusy(go ? 'yes' : 'no'); setNo('');
    try { const r = await api<{ to: string }>(`/api/me/ai-request/${encodeURIComponent(id)}`, { method: 'POST', json: go ? { go, company: co, level, ...(turnOn ? { agree: d.agree } : {}) } : { go } }); location.assign(r.to); }
    catch (e: any) { setNo(e.message); setBusy(''); if (e.status === 410) setErr(e.message); }
  };
  return <Alone>
    <h1>Let {d.app.name} use {PRODUCT} as you?</h1>
    <p className="small mute">Asked by <b>{d.app.host}</b>. You’re signed in as {d.me.email}. <button className="linkish" onClick={async () => { await api('/api/auth/signout', { method: 'POST' }).catch(() => {}); setUser(null); }}>Not you?</button></p>
    <p className="small">When you answer, you go back to <b>{d.app.here ? 'the app on this computer' : d.app.to}</b>.</p>
    {d.app.here && <p className="prop-block small">This app runs on a computer. Allow it only if you started connecting it on this computer just now.</p>}
    {!d.app.known && <p className="prop-block small">{PRODUCT} doesn’t know this app. Allow it only if you recognise {d.app.host} and just started connecting it.</p>}
    {!d.companies.length ? <p>You’re not on a company’s team here, so there is nothing to connect.</p> : <>
      {d.companies.length > 1 ? <div className="field"><label htmlFor="oa-co">Which company</label><select id="oa-co" className="select" value={co} onChange={e => { setCo(e.target.value); setLevel('look'); setAgreed(false); setNo(''); }}>{d.companies.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        : <p>Company: <b>{c!.name}</b></p>}
      {can ? <>
        <Pick words={d.words} most={most} value={level} name="oa-level" legend="How far it may go" disabled={!!busy} onPick={setLevel} />
        {turnOn ? <><p className="small">This is off at {c!.name}. As an owner you can turn it on now. It starts with owners only; open it to other roles in Connections.{!d.app.known && ' It also lets people here connect AI apps other than Claude and ChatGPT.'}</p><Notice agreed={agreed} onAgree={setAgreed} /></>
          : <p className="small mute">It sees what you can see at {c!.name}. What it looks up goes to {d.app.known ? `the company behind ${d.app.name}` : 'the company behind that app'} under your own account with them. An owner can see what it looked up.</p>}
      </> : <p className="prop-block small" role="status">{c!.off ? `An owner at ${c!.name} has to turn this on first, in Connections.` : !c!.app_ok ? `${c!.name} doesn’t allow this app. An owner can allow other AI apps in Connections.` : `An owner at ${c!.name} hasn’t opened this to your role yet.`}</p>}
    </>}
    {no && <div className="prop-block small" role="alert">{no}</div>}
    <div className="row wrap" style={{ gap: 8 }}>
      {can && <button className="btn" disabled={!!busy || (turnOn && !agreed)} onClick={() => send(true)}>{busy === 'yes' ? 'Connecting…' : turnOn ? 'Turn on and allow' : 'Allow'}</button>}
      <button className="btn ghost" disabled={!!busy} onClick={() => send(false)}>{can ? 'Don’t allow' : 'Go back'}</button>
    </div>
  </Alone>;
}

/** /confirm/<company>/<change>: the link their AI gives them. */
export function ConfirmAi() {
  const [, , company = '', id = ''] = location.pathname.split('/').map(x => { try { return decodeURIComponent(x); } catch { return ''; } });
  const [d, setD] = useState<(Change & { status: string; by: string; why?: string }) | null>(null), [err, setErr] = useState(''), [done, setDone] = useState<'' | 'saved' | 'not'>('');
  useEffect(() => { document.title = `Confirm a change · ${PRODUCT}`; api(`/api/ops/own-ai/change/${encodeURIComponent(id)}`, { headers: { 'x-company': company } }).then(setD).catch(e => setErr(e.message)); }, []);
  const open = (to: string) => { rememberCompany(company); location.assign(to); };
  if (err) return <Alone><h1>Nothing to confirm</h1><p role="alert">{err}</p><p className="small mute">The link works only for the person it was prepared for, signed in as themselves.</p><button className="btn ghost" onClick={() => open('/')}>Open {PRODUCT}</button></Alone>;
  if (!d) return <Alone><Skeleton rows={4} /></Alone>;
  const over = d.status !== 'waiting';
  return <Alone>
    <h1>{over ? (d.status === 'old' ? 'This one ran out' : d.status === 'cut' ? 'This can’t be confirmed any more' : 'Already answered') : done === 'saved' ? 'Saved' : done ? 'Not saved' : `${d.by} prepared a change`}</h1>
    {over ? <><p><b>{d.title}</b></p><p className="small">{d.status === 'old' ? 'This waited more than a day, so it can’t be confirmed any more. Ask your AI to prepare it again.' : d.status === 'cut' ? d.why : d.status === 'done' ? 'It was confirmed and saved.' : 'It was not saved.'}</p></>
      : <>{!done && <p className="small mute">Read it before you confirm. It is saved as you.</p>}<ChangeCard c={d} company={company} go={open} onDone={saved => setDone(saved ? 'saved' : 'not')} /></>}
    {(over || done) && <button className="btn ghost" onClick={() => open('/')}>Open {PRODUCT}</button>}
  </Alone>;
}

// ---------------- in the app: Connections (owners) and Settings, You (everyone else) ----------------
interface Conn { id: string; app: string; host: string; level: Reach; since: string; used: string; who: string }
interface Data { allowed: boolean; why?: string; owner: boolean; on: boolean; most: Reach; levels: Record<string, Reach>; any: boolean; roles: string[]; words: Words; agree: string; address: string; mine: Conn[]; team: Conn[]; waiting: (Change & { by: string })[] }

export function OwnAiSheet({ readOnly = '', settings }: { readOnly?: string; /** In Settings: only a person's own connections. */ settings?: boolean }) {
  const { meta } = useMeta();
  const [d, setD] = useState<Data | null>(null), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false), [agreed, setAgreed] = useState(false), [log, setLog] = useState<any[] | null>(null);
  const load = () => api<Data>('/api/ops/own-ai').then(setD).catch(() => setD(null));
  useEffect(() => { load(); }, []);
  if (!d?.allowed || (settings && d.most === 'off' && !d.mine.length)) return null;
  const run = async (fn: () => Promise<Data>) => { if (busy) return; setBusy(true); try { setD(await fn()); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  const save = (json: object) => run(() => api<Data>('/api/ops/own-ai', { method: 'PUT', json }));
  const drop = (c: Conn, mine: boolean) => { if (confirm(mine ? `Disconnect ${c.app}? It stops working with ${PRODUCT} right away.` : `Disconnect ${c.who}’s ${c.app}? It stops right away.`)) run(() => api<Data>(`/api/ops/own-ai/grants/${c.id}`, { method: 'DELETE' })); };
  const copy = async () => { try { await navigator.clipboard.writeText(d.address); toast('Address copied.'); } catch { toast('Select the address and copy it.'); } };
  const off = !!readOnly || busy, boss = d.owner && !settings;
  const line = (c: Conn, mine: boolean) => <div key={c.id} className="own-ai-row">
    <div style={{ minWidth: 0 }}><b>{mine ? c.app : `${c.who} · ${c.app}`}</b><div className="tiny mute">{c.app === c.host ? '' : `${c.host} · `}connected {when(c.since)}{c.used ? ` · last used ${when(c.used)}` : ' · not used yet'}</div></div>
    {mine ? <select className="select sm" aria-label={`How far ${c.app} may go`} disabled={off || d.most === 'off'} value={c.level} onChange={e => run(() => api<Data>(`/api/ops/own-ai/grants/${c.id}`, { method: 'PATCH', json: { level: e.target.value } }))}>{c.level === 'off' && <option value="off">Off</option>}{upTo(d.most).map(v => <option key={v} value={v}>{d.words[v].label}</option>)}</select>
      : <span className="tiny mute">{c.level === 'off' ? 'Off' : d.words[c.level].label}</span>}
    <button className="btn sm ghost" disabled={off} onClick={() => drop(c, mine)}>Disconnect</button>
  </div>;
  return <div className="sheet own-ai" style={{ marginBottom: 14 }}>
    <div className="sheet-h"><div><h2>Use {PRODUCT} in your own AI</h2><div className="tiny mute">Ask Claude about the company, with answers from your records here.</div></div>
      {boss ? <button type="button" role="switch" aria-checked={d.on} aria-label={`Use ${PRODUCT} in your own AI`} className={`switch ${d.on ? 'on' : ''}`} disabled={off} onClick={() => d.on ? confirm('Turn this off for everyone? Connected AI apps stop right away. Turn it back on and they work again.') && save({ on: false }) : setAsking(a => !a)}><span /></button> : <span className={`pill ${d.on ? 'green' : ''}`}>{d.on ? 'On' : 'Off'}</span>}</div>
    <div className="sheet-b stack">
      {readOnly && boss && <p className="tiny mute">{readOnly}</p>}
      {!d.on && !asking && <p className="small">Off. Each person connects the AI they already have and signs in as themselves. It can look things up and prepare changes, and a person confirms every change here. It uses their own AI plan and takes nothing from your building credits.</p>}
      {asking && !d.on && <><Notice agreed={agreed} onAgree={setAgreed} /><div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={off || !agreed} onClick={() => { save({ on: true, agree: d.agree }); setAsking(false); setAgreed(false); }}>Turn it on</button><button className="btn sm ghost" onClick={() => setAsking(false)}>Not now</button></div></>}
      {d.waiting.length > 0 && <div className="stack" style={{ gap: 8 }}><b className="small">Waiting for your Confirm</b>{d.waiting.map(c => <ChangeCard key={c.id} c={c} onDone={() => setTimeout(load, 1500)} />)}</div>}
      {d.on && <>
        {d.mine.length > 0 && <div><b className="small">Your AI</b>{d.mine.map(c => line(c, true))}</div>}
        <details open={!d.mine.length}><summary className="small"><b>{d.mine.length ? 'Connect another' : 'Connect yours'}</b></summary>
          <div className="stack" style={{ gap: 10, marginTop: 8 }}>
            <div className="row wrap" style={{ gap: 8 }}><input className="input mono own-ai-addr" readOnly aria-label="Address to paste in your AI app" value={d.address} onFocus={e => e.target.select()} /><button className="btn sm" onClick={copy}>Copy address</button></div>
            <div className="own-ai-how">
              <div><b className="small">Claude</b><ol className="small own-ai-list"><li>Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors in Claude</a>.</li><li>Press Add, then Add custom connector. Paste the address and press Continue.</li><li>Keep the sign-in settings Claude picked and press Add.</li><li>Press Connect, then Allow on the {PRODUCT} page.</li></ol><p className="tiny mute">On a Claude Team or Enterprise plan, an Owner there adds it first. The Free plan allows one custom connector.</p></div>
              {/* ChatGPT’s steps come back once it has worked with a real ChatGPT account (docs/OWN-AI-LIVE-CHECK.md). */}
            </div></div></details>
        {boss && <>
          <fieldset className="own-ai-roles" disabled={off}><legend className="small"><b>The most each role may allow</b></legend>
            {['owner', ...d.roles].map(r => <label key={r} className="own-ai-role small"><span>{roleName(r)}</span><select className="select sm" value={d.levels[r]} onChange={e => save({ levels: { ...d.levels, [r]: e.target.value } })}>{r !== 'owner' && <option value="off">Off</option>}{LEVELS.map(v => <option key={v} value={v}>{d.words[v].label}</option>)}</select></label>)}
            <p className="tiny mute">{d.words.look.label}: it looks things up. {d.words.change.label}: it also prepares things to add or change. {d.words.full.label}: also removals, cancellations, draft invoices and purchase orders. A person confirms every change here.</p></fieldset>
          <label className="row small mail-consent-ok"><input type="checkbox" checked={d.any} disabled={off} onChange={e => save({ any: e.target.checked })} /><span>Allow AI apps other than Claude and ChatGPT<span className="tiny mute" style={{ display: 'block' }}>{PRODUCT} shows the app’s own web address before anyone allows it.</span></span></label>
          {d.team.length > 0 && <div><b className="small">Your team’s</b>{d.team.map(c => line(c, false))}</div>}
        </>}
        <div>{log ? <><b className="small">What was looked up and prepared</b>{log.length ? <div className="own-ai-log" tabIndex={0} role="group" aria-label="What was looked up and prepared">{log.map(x => <div key={x.id} className="tiny"><span className="mute">{when(x.at)}</span> {boss ? `${x.who}’s ` : ''}{x.app}: {x.kind === 'change' ? 'prepared' : 'looked up'} <b>{x.title}</b>{x.error ? <span className="mute"> · didn’t work: {x.error}</span> : ''}</div>)}</div> : <p className="small mute">Nothing yet.</p>}</>
          : <button className="btn sm ghost" onClick={() => api('/api/ops/own-ai/log').then(r => setLog(r.rows)).catch(e => toastErr(e.message))}>See what was looked up</button>}</div>
      </>}
    </div>
  </div>;
}
