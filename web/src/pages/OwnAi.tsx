// People's own AI (Claude, ChatGPT): the page where a person allows it, the page where they confirm a change it
// prepared, and where an owner sets how far it may go. The rules are the server's (worker/src/ops/own-ai.ts); this only shows them.
import { useEffect, useState } from 'react';
import { api, rememberCompany, when } from '../api';
import { useMeta, roleGroup } from '../ops';
import { Skeleton, toast, toastErr, Toaster, useSession } from '../ui';
import { ChangeCard, type Change } from '../propose';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

type Level = 'look' | 'change' | 'full';
type Reach = Level | 'off';
type Words = Record<Level, { label: string; says: string }>;
const LEVELS: Level[] = ['look', 'change', 'full'];
const upTo = (most: Reach) => most === 'off' ? [] : LEVELS.slice(0, LEVELS.indexOf(most) + 1);
const roleName = roleGroup;

/** What an owner agrees to. Change these words, change OWN_AI_VERSION in own-ai.ts too. */
const NOTICE = [
  `What someone’s AI looks up here goes to the company that runs that AI, under that person’s own account and terms with them. ${PRODUCT} can’t take it back afterwards, and cannot see pages or tools read directly inside Claude.`,
  'Each person’s AI sees only what that person can already see here.',
  `Changes wait for a person to press Allow (inline in Claude when supported, or on a link in ${PRODUCT}), unless an owner and that person both turn on auto-approve for low-risk edits. Deletes, money papers, external publishing, and paid builds always wait for Allow.`,
  'Connected outside tools follow your workspace permissions; Google Drive/Sheets/Calendar and YouTube stay off on /mcp until Google’s review completes.',
  'You can see what was looked up, uploaded, and changed, undo auto-approved batches, disconnect anyone, or turn it off for everyone at any time.',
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
interface Asking { app: { name: string; host: string; known: boolean; here: boolean; to: string }; me: { name: string; email: string }; companies: { id: string; name: string; role: string; most: Reach; off: boolean; opens: Level; owner: boolean; app_ok: boolean; auto_low_risk_open?: boolean }[]; words: Words; agree: string }

export function AllowAi() {
  const q = new URLSearchParams(location.search), id = q.get('r') ?? '', bad = q.get('why');
  const { setUser } = useSession();
  const [d, setD] = useState<Asking | null>(null), [err, setErr] = useState(bad ? WHY[bad] ?? WHY.app : id ? '' : 'Start from your AI app: add the connection there and it brings you back here.');
  const [co, setCo] = useState(''), [level, setLevel] = useState<Level>('look'), [autoLow, setAutoLow] = useState(false), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState(''), [no, setNo] = useState('');
  useEffect(() => { document.title = `Connect your AI · ${PRODUCT}`; if (bad || !id) return; api<Asking>(`/api/me/ai-request/${encodeURIComponent(id)}`).then(x => { setD(x); setCo((x.companies.find(c => c.most !== 'off') ?? x.companies.find(c => c.owner) ?? x.companies[0])?.id ?? ''); }).catch(e => setErr(e.message)); }, []);
  if (err) return <Alone><h1>Nothing was connected</h1><p role="alert">{err}</p><a className="btn ghost" href="/">Open {PRODUCT}</a></Alone>;
  if (!d) return <Alone><Skeleton rows={5} /></Alone>;
  const c = d.companies.find(x => x.id === co), turnOn = !!c?.off && c.owner, most: Reach = !c ? 'off' : turnOn ? c.opens : c.most, can = most !== 'off';
  const send = async (go: boolean) => {
    setBusy(go ? 'yes' : 'no'); setNo('');
    try { const r = await api<{ to: string }>(`/api/me/ai-request/${encodeURIComponent(id)}`, { method: 'POST', json: go ? { go, company: co, level, auto_low_risk: autoLow && level !== 'look' && !!c?.auto_low_risk_open, ...(turnOn ? { agree: d.agree } : {}) } : { go } }); location.assign(r.to); }
    catch (e: any) { setNo(e.message); setBusy(''); if (e.status === 410) setErr(e.message); }
  };
  return <Alone>
    <h1>Let {d.app.name} use {PRODUCT} as you?</h1>
    <p className="small mute">Asked by <b>{d.app.host}</b>. You’re signed in as {d.me.email}. <button className="linkish" onClick={async () => { await api('/api/auth/signout', { method: 'POST' }).catch(() => {}); setUser(null); }}>Not you?</button></p>
    <p className="small">When you answer, you go back to <b>{d.app.here ? 'the app on this computer' : d.app.to}</b>.</p>
    {d.app.here && <p className="prop-block small">This app runs on a computer. Allow it only if you started connecting it on this computer just now.</p>}
    {!d.app.known && <p className="prop-block small">{PRODUCT} doesn’t know this app. Allow it only if you recognise {d.app.host} and just started connecting it.</p>}
    {!d.companies.length ? <p>You’re not on a company’s team here, so there is nothing to connect.</p> : <>
      {d.companies.length > 1 ? <div className="field"><label htmlFor="oa-co">Which company</label><select id="oa-co" className="select" value={co} onChange={e => { setCo(e.target.value); setLevel('look'); setAutoLow(false); setAgreed(false); setNo(''); }}>{d.companies.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        : <p>Company: <b>{c!.name}</b></p>}
      {can ? <>
        <Pick words={d.words} most={most} value={level} name="oa-level" legend="How far it may go" disabled={!!busy} onPick={v => { setLevel(v); if (v === 'look') setAutoLow(false); }} />
        {c?.auto_low_risk_open && level !== 'look' && <label className="row mail-consent-ok small"><input type="checkbox" checked={autoLow} disabled={!!busy} onChange={e => setAutoLow(e.target.checked)} /><span>Auto-approve low-risk edits (adds and updates saved with undo history; deletes, money, and builds still ask).</span></label>}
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
  useEffect(() => { document.title = `Allow a change · ${PRODUCT}`; api(`/api/ops/own-ai/change/${encodeURIComponent(id)}`, { headers: { 'x-company': company } }).then(setD).catch(e => setErr(e.message)); }, []);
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

/** /confirm-batch/<company>/<batchId>: review and confirm a batch of prepared changes. */
export function ConfirmBatchAi() {
  const [, , company = '', batchId = ''] = location.pathname.split('/').map(x => { try { return decodeURIComponent(x); } catch { return ''; } });
  const [d, setD] = useState<{ batch_id: string; company: string; by: string; items: (Change & { status: string; by: string; why?: string })[] } | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState('');
  const load = () => api<any>(`/api/ops/own-ai/batch/${encodeURIComponent(batchId)}`, { headers: { 'x-company': company } }).then(setD).catch(e => setErr(e.message));
  useEffect(() => { document.title = `Allow batch · ${PRODUCT}`; load(); }, []);
  const open = (to: string) => { rememberCompany(company); location.assign(to); };
  if (err) return <Alone><h1>Nothing to confirm</h1><p role="alert">{err}</p><button className="btn ghost" onClick={() => open('/')}>Open {PRODUCT}</button></Alone>;
  if (!d) return <Alone><Skeleton rows={5} /></Alone>;
  const waiting = d.items.filter(x => x.status === 'waiting');
  const decideAll = async (go: boolean) => {
    setBusy(go ? 'yes' : 'no');
    let ok = 0, bad = 0;
    for (const item of waiting) {
      try { await api(`/api/ask/change/${encodeURIComponent(item.id)}`, { method: 'POST', headers: { 'x-company': company }, json: { go } }); ok++; }
      catch { bad++; }
    }
    toast(bad ? `${ok} updated, ${bad} could not be applied.` : go ? `${ok} change(s) saved.` : `${ok} change(s) declined.`);
    setBusy('');
    load();
  };
  return <Alone>
    <h1>{waiting.length ? `${d.by} prepared ${waiting.length} change(s)` : 'Batch finished'}</h1>
    <p className="small mute">Company: <b>{d.company}</b>. Review every line below before confirming.</p>
    {waiting.length > 0 && <div className="row wrap" style={{ gap: 8 }}>
      <button className="btn" disabled={!!busy} onClick={() => decideAll(true)}>{busy === 'yes' ? 'Saving…' : `Allow all (${waiting.length})`}</button>
      <button className="btn ghost" disabled={!!busy} onClick={() => decideAll(false)}>Not now</button>
    </div>}
    <div className="stack" style={{ gap: 10 }}>
      {d.items.map(item => item.status === 'waiting'
        ? <ChangeCard key={item.id} c={item} company={company} go={open} onDone={() => load()} />
        : <div key={item.id} className="sheet" style={{ padding: 12 }}><b>{item.title}</b><div className="tiny mute">{item.status === 'done' ? 'Saved' : item.status === 'old' ? 'Expired' : item.status === 'cut' ? item.why : 'Not saved'}</div></div>)}
    </div>
    <button className="btn ghost" onClick={() => open('/')}>Open {PRODUCT}</button>
  </Alone>;
}

/** /upload/<token>: browser dropzone for single-use MCP file upload tickets. */
export function UploadAi() {
  const [, , token = ''] = location.pathname.split('/').map(x => { try { return decodeURIComponent(x); } catch { return ''; } });
  const [info, setInfo] = useState<{ name: string; mime: string; size: number; status: string; target_label: string } | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState('');
  useEffect(() => { document.title = `Upload file · ${PRODUCT}`; api<any>(`/api/mcp-upload/${encodeURIComponent(token)}`).then(setInfo).catch(e => setErr(e.message)); }, []);
  const send = async (file: File | null | undefined) => {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch(`/api/mcp-upload/${encodeURIComponent(token)}`, { method: 'PUT', headers: { 'content-type': file.type || info?.mime || 'application/octet-stream' }, body: file });
      const d = await r.json().catch(() => ({})) as any;
      if (!r.ok) throw new Error(d.error || `Upload failed (${r.status}).`);
      setDone(d.attached ? 'Uploaded and attached.' : 'Uploaded. Return to Claude to attach it.');
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <Alone>
    <h1>{done ? 'File uploaded' : `Upload ${info?.name ?? 'file'}`}</h1>
    {err && <p className="prop-block small" role="alert">{err}</p>}
    {done ? <p className="small">{done}</p> : info ? <>
      <p className="small mute">Destination: <b>{info.target_label}</b> · Expected size: {Math.round(info.size / 1024)} KB</p>
      {info.status !== 'waiting' ? <p className="small">This link was already used ({info.status}).</p> : <label className="sheet" style={{ padding: 24, textAlign: 'center', border: '1px dashed var(--line)', cursor: busy ? 'wait' : 'pointer' }}>
        <input type="file" style={{ display: 'none' }} disabled={busy} onChange={e => send(e.target.files?.[0])} />
        <b>{busy ? 'Uploading…' : 'Choose a file to upload'}</b>
        <div className="tiny mute" style={{ marginTop: 4 }}>Uploads straight to {PRODUCT}. Link expires after 15 minutes.</div>
      </label>}
    </> : !err && <Skeleton rows={3} />}
    <a className="btn ghost" href="/">Open {PRODUCT}</a>
  </Alone>;
}

// ---------------- in the app: Connections (owners) and Settings, You (everyone else) ----------------
interface Conn { id: string; app: string; host: string; level: Reach; auto_low_risk?: boolean; since: string; used: string; who: string }
interface Data { allowed: boolean; why?: string; owner: boolean; on: boolean; most: Reach; levels: Record<string, Reach>; any: boolean; auto_low_risk?: boolean; outside_enabled?: boolean; files_enabled?: boolean; builder_enabled?: boolean; batch_limit?: number; roles: string[]; words: Words; agree: string; address: string; mine: Conn[]; team: Conn[]; waiting: (Change & { by: string })[] }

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
    <div style={{ minWidth: 0 }}><b>{mine ? c.app : `${c.who} · ${c.app}`}</b><div className="tiny mute">{c.app === c.host ? '' : `${c.host} · `}connected {when(c.since)}{c.used ? ` · last used ${when(c.used)}` : ' · not used yet'}{c.auto_low_risk && d.auto_low_risk ? ' · auto low-risk on' : ''}</div>
      {mine && d.auto_low_risk && c.level !== 'look' && c.level !== 'off' && <label className="row tiny mute" style={{ gap: 6, marginTop: 4 }}><input type="checkbox" checked={!!c.auto_low_risk} disabled={off} onChange={e => run(() => api<Data>(`/api/ops/own-ai/grants/${c.id}`, { method: 'PATCH', json: { auto_low_risk: e.target.checked } }))} /><span>Auto-approve low-risk edits with undo snapshots</span></label>}
    </div>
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
      {d.waiting.length > 0 && <div className="stack" style={{ gap: 8 }}><b className="small">Waiting for your Allow</b>{d.waiting.map(c => <ChangeCard key={c.id} c={c} onDone={() => setTimeout(load, 1500)} />)}</div>}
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
          <fieldset className="own-ai-roles" disabled={off}><legend className="small"><b>Plugin capabilities</b></legend>
            <label className="row small mail-consent-ok"><input type="checkbox" checked={!!d.auto_low_risk} onChange={e => save({ auto_low_risk: e.target.checked })} /><span>Allow opt-in auto-approve for low-risk edits<span className="tiny mute" style={{ display: 'block' }}>Each person must also opt in on their connection. Saves undo snapshots; deletes, money papers, and paid builds always ask.</span></span></label>
            <label className="row small mail-consent-ok"><input type="checkbox" checked={!!d.outside_enabled} onChange={e => save({ outside_enabled: e.target.checked })} /><span>Share connected outside tools (non-Google)<span className="tiny mute" style={{ display: 'block' }}>Lets Claude read and prepare actions on linked Cloudflare, GitHub, Linear, and Notion accounts. Google Drive/Sheets/Calendar and YouTube stay off until review finishes.</span></span></label>
            <label className="row small mail-consent-ok"><input type="checkbox" checked={d.files_enabled !== false} onChange={e => save({ files_enabled: e.target.checked })} /><span>Allow reading, uploading, and downloading workspace files<span className="tiny mute" style={{ display: 'block' }}>Uses short-lived single-use links; blocks executables and password/key files.</span></span></label>
            <label className="row small mail-consent-ok"><input type="checkbox" checked={d.builder_enabled !== false} onChange={e => save({ builder_enabled: e.target.checked })} /><span>Allow owners to start custom app and website builds<span className="tiny mute" style={{ display: 'block' }}>Every build waits for Allow with a cost notice. Direct dashboards, calculators, pages, alerts, and ad drafts work at no AI credit cost.</span></span></label>
            <label className="own-ai-role small"><span>Max items per batch</span><input className="input sm" type="number" min={1} max={200} style={{ width: 80 }} value={d.batch_limit ?? 50} onChange={e => save({ batch_limit: Math.max(1, Math.min(200, Number(e.target.value) || 50)) })} /></label>
          </fieldset>
          {d.team.length > 0 && <div><b className="small">Your team’s</b>{d.team.map(c => line(c, false))}</div>}
        </>}
        <div>{log ? <><b className="small">What was looked up and changed</b>{log.length ? <div className="own-ai-log" tabIndex={0} role="group" aria-label="What was looked up and prepared">{log.map(x => <div key={x.id} className="tiny"><span className="mute">{when(x.at)}</span> {boss ? `${x.who}’s ` : ''}{x.app}: {x.auto ? 'auto-saved' : x.kind === 'change' ? 'prepared' : x.kind === 'upload' ? 'file' : x.kind === 'build' ? 'build' : x.kind === 'outside' ? 'outside tool' : x.kind === 'direct' ? 'saved' : 'looked up'} <b>{x.title}</b>{x.error ? <span className="mute"> · didn’t work: {x.error}</span> : ''}</div>)}</div> : <p className="small mute">Nothing yet.</p>}</>
          : <button className="btn sm ghost" onClick={() => api('/api/ops/own-ai/log').then(r => setLog(r.rows)).catch(e => toastErr(e.message))}>See what was looked up</button>}</div>
      </>}
    </div>
  </div>;
}
