// Tools an owner links to Ask themselves (worker/src/ops/outside.ts). Sign in there, pick what Ask may use in it and who may
// use it, read what gets sent, turn it on. Nothing is sent to a linked tool before that, apart from asking what it offers.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { toast, toastErr } from '../ui';
import { openAsk } from '../ask';
import { CARRY } from './Services';
import { signInWindow, type SignInResult } from '../linkin';
import { AGENT, PRODUCT, SIGN_IN_NAME } from '../../../worker/src/brand';

interface Offer { request?: string; name: string; title: string; about: string; says: string; mode: 'free' | 'ask' | 'off'; news?: 'new' | 'changed'; lock: '' | 'ask' | 'off'; /** Would go without Confirm when auto-approve is on. */ auto?: boolean; /** Posts to the company's own account there. */ posts?: boolean }
interface Linked { signed_up_to?: Level; /** The sign-in doesn't cover posting yet. */ posting?: 'signin'; access: '' | 'pick' | Level; role_access: Record<string, Level>; kind?: 'mcp' | 'api' | 'local'; /** A tool server on someone's own computer (desktop app). */ local?: { who: string; here: boolean; gone: boolean; on: boolean }; renews?: boolean; /** Signed in to with an app there (OAuth): the owner's own, or Service Road's when shared. */ oauth?: boolean; shared?: boolean; who?: string; docs?: string; id: string; name: string; host: string; known: string; status: 'ready' | 'live' | 'signin'; error: string; roles: string[]; by: string; tools?: Offer[]; /** Auto-approve: on, and who turned it on. */ auto?: { by: string; at: string } | null }
type Level = 'look' | 'change' | 'full';
interface Data { levels: Record<Level, { label: string; says: string }>; links: Linked[]; owner: boolean; back: string; agree: string; roles: string[]; known: { id: string; name: string; app: boolean; key: string; how?: string; signin?: boolean; covers?: string; /** One press with Service Road's own app there. */ shared?: boolean; first?: string; at?: string }[] }

// Change the words, change OUTSIDE_VERSION in worker/src/ops/outside.ts too: every link then waits until an owner agrees again.
const VERSION = 'outside-2026-12-17-apps';
/** Linked by signing in with Ops's own Google or Microsoft app. */
const SIGNED = ['google', 'microsoft'];
const LEVELS: Level[] = ['look', 'change', 'full'];
const WHO: Record<string, string> = { dispatcher: 'Dispatch', office: 'Office', sales: 'Sales', manager: 'Managers', supervisor: 'Supervisors', field: 'Field crew' };
const STATE: Record<Linked['status'], [string, string]> = { live: ['On', 'green'], ready: ['Not turned on', 'amber'], signin: ['Sign in again', 'amber'] };
const BACK: Record<string, (n: string) => string> = {
  linked: () => `Signed in. Pick what ${PRODUCT} may use, then turn it on.`, expired: () => 'That sign-in ran out or was already used. Start it again.', forbidden: () => 'Only an owner can link tools.',
  short: n => `${n || 'That tool'} only gave a sign-in that ends within hours, so it wasn’t kept. Try again in a few minutes.`,
  declined: n => `${n || 'The sign-in'} was not finished, so nothing is linked.`, failed: n => `${n || 'That tool'} didn’t finish the sign-in. Try again. If it keeps happening, check that your account there allows connected apps.`,
};

export function LinkedSheet({ readOnly }: { readOnly: string }) {
  const [d, setD] = useState<Data | null>(null), [bad, setBad] = useState(''), [open, setOpen] = useState(''), [adding, setAdding] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search), o = q.get('outside') ?? '', link = q.get('link');
    api<Data>('/api/ops/outside').then(r => {
      setD(r);
      const hit = r.links.find(l => l.id === (q.get('id') || o) || (l.known && l.known === o)); if (hit) setOpen(hit.id); if (link) setAdding(link);
      if (BACK[o]) (o === 'linked' ? toast : toastErr)(BACK[o]((q.get('name') ?? '').slice(0, 60)));
      if (o || link) { history.replaceState(history.state, '', '/connections'); setTimeout(() => box.current?.scrollIntoView({ block: 'start' }), 60); }
    }).catch(e => setBad(e.message));
  }, []);
  const can = !!d?.owner && !readOnly;
  return (
    <div className="sheet" style={{ marginBottom: 14, scrollMarginTop: 70 }} ref={box}>
      <div className="sheet-h"><div><h2>Linked tools</h2><div className="tiny mute">Sign in, or paste a key, and {AGENT} and the apps you build can use what’s in it. Changes wait for a person to confirm.</div></div>{can && adding === null && <button className="btn sm" style={{ flex: 'none' }} onClick={() => setAdding('')}>Link a tool</button>}</div>
      <div className="sheet-b">
        {bad ? <div className="empty small">{bad}</div> : !d ? <span className="spinner" /> : <div className="tools">
          {adding !== null && can && <AddTool d={d} first={adding} onClose={() => setAdding(null)} onDone={(x, id) => { setD(x); setAdding(null); setOpen(id); }} />}
          {d.links.map(l => <One key={l.id} l={l} d={d} can={can} on={open === l.id} toggle={() => setOpen(open === l.id ? '' : l.id)} onData={setD} />)}
          {!d.links.length && adding === null && <div className="small mute" style={{ padding: '4px 2px' }}>{can ? 'Nothing is linked yet.' : readOnly || 'Nothing is linked yet. An owner can link a tool here.'}</div>}
        </div>}
      </div>
    </div>
  );
}

function AddTool({ d, first, onClose, onDone, address = '', called = '', only }: { /** On a card about this one tool: nothing to pick from. */ only?: boolean; d: Data; first: string; onClose: () => void; onDone: (d: Data, id: string) => void; /** An MCP server Ask found for a service (find-service.ts): filled in. */ address?: string; called?: string }) {
  const free = d.known.filter(k => !d.links.some(l => l.known === k.id));
  const [pick, setPick] = useState(free.some(k => k.id === first) ? first : address ? 'other' : ''), [x, setX] = useState({ address, name: called, key: '', app_id: '', app_secret: '' });
  const [access, setAccess] = useState<Level | ''>(''), [needApp, setNeedApp] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [waiting, setWaiting] = useState<ReturnType<typeof signInWindow> | null>(null);
  const k = free.find(f => f.id === pick), other = pick === 'other', app = !!k?.app || needApp, token = k?.key ?? '';
  const set = (f: keyof typeof x) => (e: { target: { value: string } }) => setX({ ...x, [f]: e.target.value });
  const secret = { autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false, 'data-1p-ignore': true, 'data-lpignore': 'true' } as const;
  async function send() {
    setBusy(true); setErr('');
    try {
      // Key-only links never open a window; a sign-in opens the service's page in its own small window.
      const body = { ...(other ? { address: x.address, name: x.name, key: x.key } : { known: pick, ...(token ? { key: x.key } : {}) }), ...(app ? { app_id: x.app_id, app_secret: x.app_secret } : {}), ...(access ? { access } : {}) };
      if (token || (other && x.key)) { const r = await api('/api/ops/outside', { method: 'POST', json: body }); onDone(await api<Data>('/api/ops/outside'), r.id); return; }
      let made = '';
      const w = signInWindow(async () => { if (k?.signin) return (await api(`/api/ops/outside/signin/${pick}`, { method: 'POST', json: { access } })).go; const r = await api('/api/ops/outside', { method: 'POST', json: body }); made = r.id; return r.go; });
      setWaiting(w);
      const back = await w.result.finally(() => setWaiting(null));
      if (made && !back) { onDone(await api<Data>('/api/ops/outside'), made); return; }   // linked with no sign-in
      if (back) { const d2 = await api<Data>('/api/ops/outside'); const hit = d2.links.find(l => l.id === back.id || (l.known && l.known === pick)); if (back.outside === 'linked' && hit) { onDone(d2, hit.id); return; } setErr(backWords(back)); }
    } catch (e: any) { if (e.data?.app) setNeedApp(true); setErr(e.message); } finally { setBusy(false); }
  }
  const copy = async () => { try { await navigator.clipboard.writeText(d.back); toast('Address copied.'); } catch { toast('Copying is blocked here. Select the address and copy it.'); } };
  return (
    <form className="link-add stack" onSubmit={e => { e.preventDefault(); if (!busy) send(); }}>
      {!address && !(k?.shared && only) && <div className="field"><label htmlFor="lk-which">Which tool?</label><select id="lk-which" className="select" value={pick} autoFocus={!address} onChange={e => { setPick(e.target.value); setNeedApp(false); setErr(''); }}>
        <option value="">Choose one</option>{[...free].sort((a, b) => a.name.localeCompare(b.name)).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}<option value="other">Another tool</option></select></div>}
      {other && <>
        {!address && <p className="small" style={{ margin: 0 }}>No MCP address? If the service has an API, {AGENT} can find it, show what it costs and walk you through the key. <button type="button" className="linkish" onClick={() => openAsk(x.name.trim() ? `Connect ${x.name.trim()}` : 'Connect a service I use that has an API')}>Ask about it</button></p>}
        <div className="field"><label htmlFor="lk-addr">Its MCP address</label><input id="lk-addr" className="input mono" inputMode="url" placeholder="https://" value={x.address} onChange={set('address')} {...secret} /><span className="tiny mute">{address ? `${AGENT} checked that this address belongs to ${x.name || 'the service'} itself.` : 'The tool’s help pages give this. Search them for “MCP”.'}</span></div>
        <div className="field"><label htmlFor="lk-name">What you call it</label><input id="lk-name" className="input" maxLength={40} value={x.name} onChange={set('name')} /></div>
        <details className="small"><summary>It gave me a key instead of a sign-in</summary><div className="field" style={{ marginTop: 8 }}><label htmlFor="lk-key">Key</label><input id="lk-key" className="input mono" type="password" value={x.key} onChange={set('key')} {...secret} /><span className="tiny mute">Stored encrypted and never shown again.</span></div></details>
      </>}
      {k?.signin && <div className="small stack" style={{ gap: 6 }}><span>You sign in on {k.shared ? k.at : k.id === 'google' ? 'Google' : 'Microsoft'}’s own page, which asks for exactly the level you pick below: {k.covers}.</span>
        {(!k.shared || k.first) && <span className="tiny mute">{k.shared ? k.first : k.id === 'google' ? `Google warns that it hasn’t checked ${PRODUCT} yet. Press Advanced, then Go to ${SIGN_IN_NAME}, and tick every box.` : 'If Microsoft says an admin has to approve it, whoever runs your Microsoft 365 account approves it once.'}</span>}</div>}
      {token && <div className="field"><label htmlFor="lk-tok">Your {k!.name} {token}</label><input id="lk-tok" className="input mono" type="password" value={x.key} onChange={set('key')} {...secret} /><span className="tiny mute">{k!.how || `${k!.name} gives you this in its developer settings.`} Stored encrypted and never shown again.</span></div>}
      {app && <div className="stack link-app">
        <p className="small">{k?.name ?? 'This tool'} asks each company to register an app in its own account first. Make one in its developer settings, give it this return address, then paste what it gives you.</p>
        <div className="field"><label htmlFor="lk-back">Return address</label><div className="row" style={{ gap: 6 }}><input id="lk-back" className="input mono" readOnly value={d.back} onFocus={e => e.target.select()} /><button type="button" className="btn sm ghost" onClick={copy}>Copy</button></div></div>
        <div className="field"><label htmlFor="lk-id">App ID (or client ID)</label><input id="lk-id" className="input mono" value={x.app_id} onChange={set('app_id')} {...secret} /></div>
        <div className="field"><label htmlFor="lk-sec">App secret, if it gave you one</label><input id="lk-sec" className="input mono" type="password" value={x.app_secret} onChange={set('app_secret')} {...secret} /><span className="tiny mute">Stored encrypted and never shown again.</span></div>
      </div>}
      {pick && <Levels d={d} name={k?.name ?? (x.name || 'it')} value={access} onPick={setAccess} />}
      {err && <div className="prop-block small" role="alert">{err}</div>}
      {waiting && <Waiting name={k?.name ?? (x.name || 'the tool')} w={waiting} />}
      <div className="row wrap" style={{ gap: 8, ...(waiting ? { display: 'none' } : {}) }}><button className="btn sm" disabled={busy || !pick || !access || (other && !x.address.trim()) || (app && !x.app_id.trim()) || (!!token && !x.key.trim())}>{busy ? 'Opening…' : (other && x.key) || token ? 'Link it' : 'Continue to sign in'}</button><button type="button" className="btn sm ghost" disabled={busy} onClick={onClose}>Cancel</button>
        {!token && <span className="tiny mute">You sign in on the tool’s own page. {PRODUCT} never sees your password.</span>}</div>
    </form>
  );
}

function One({ l, d, can, on, toggle, onData }: { l: Linked; d: Data; can: boolean; on: boolean; toggle: () => void; onData: (d: Data) => void }) {
  const [busy, setBusy] = useState(''), [drop, setDrop] = useState(false), [log, setLog] = useState<any[] | null>(null), [read, setRead] = useState(false), [carry, setCarry] = useState(() => { try { const x = JSON.parse(sessionStorage.getItem(CARRY) || '{}'); return x.id === l.id || (x.id && x.id === l.known) ? String(x.q ?? '') : ''; } catch { return ''; } });
  const [label, tone] = STATE[l.status], tools = l.tools ?? [], fresh = tools.filter(t => t.news);
  const run = async (key: string, fn: () => Promise<Data | void>) => { if (busy) return; setBusy(key); try { const r = await fn(); if (r) onData(r); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } };
  const patch = (key: string, json: object) => run(key, () => api<Data>(`/api/ops/outside/${l.id}`, { method: 'PATCH', json }));
  const api1 = l.kind === 'api', [key, setKey] = useState(''), [cid, setCid] = useState(''), newKey = () => l.oauth ? inWindow(async () => { const r = await api(`/api/ops/outside/${l.id}/key`, { method: 'POST', json: { key, client_id: cid } }); setKey(''); setCid(''); return r.go; }) : run('key', async () => { await api(`/api/ops/outside/${l.id}/key`, { method: 'POST', json: { key, client_id: cid } }); setKey(''); setCid(''); toast(`${l.name} took the new key.`); return api<Data>('/api/ops/outside'); });
  const keyBox = <div className="field" style={{ maxWidth: 420 }}>{(l.renews || l.oauth) && <><label htmlFor={`lk-cid-${l.id}`}>Client ID, if it changed</label><input id={`lk-cid-${l.id}`} className="input mono" autoComplete="off" data-1p-ignore data-lpignore="true" spellCheck={false} value={cid} onChange={e => setCid(e.target.value)} style={{ marginBottom: 8 }} /></>}<label htmlFor={`lk-new-${l.id}`}>{l.renews || l.oauth ? 'Client secret' : 'New key'}</label><div className="row" style={{ gap: 6 }}><input id={`lk-new-${l.id}`} className="input mono" type="password" autoComplete="off" data-1p-ignore data-lpignore="true" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} /><button className="btn sm" disabled={!key.trim() || !!busy} onClick={newKey}>{busy === 'key' || busy === 'again' ? 'Checking…' : l.oauth ? 'Use it and sign in' : 'Use it'}</button></div><span className="tiny mute">Goes only to {l.host}. Stored encrypted and never shown again.</span></div>;
  const keyed = api1 && !SIGNED.includes(l.known) && !l.oauth;   // a key pasted in, not a sign-in
  const [waiting, setWaiting] = useState<ReturnType<typeof signInWindow> | null>(null);
  const inWindow = (start: () => Promise<string | undefined>) => run('again', async () => { const w = signInWindow(start); setWaiting(w); const back = await w.result.finally(() => setWaiting(null)); if (back && back.outside !== 'linked') toastErr(backWords(back)); return api<Data>('/api/ops/outside'); });
  // When the card asks for a new sign-in, the button sits right under that sentence instead of in the row at the bottom.
  const askAgain = SIGNED.includes(l.known) && l.status !== 'signin' && /sign in again/i.test(l.error);
  const signAgain = <button className={`btn ${askAgain ? '' : 'ghost '}sm`} disabled={!!busy} onClick={() => inWindow(async () => (await api(`/api/ops/outside/signin/${l.known}`, { method: 'POST', json: {} })).go)}>Sign in again</button>;
  const again = () => l.status === 'signin' && !keyed ? inWindow(async () => SIGNED.includes(l.known) ? (await api(`/api/ops/outside/signin/${l.known}`, { method: 'POST', json: {} })).go : (await api(`/api/ops/outside/${l.id}/again`, { method: 'POST', json: {} })).go) : run('again', async () => { const r = await api(`/api/ops/outside/${l.id}/again`, { method: 'POST', json: {} }); if (r.go) { location.href = r.go; return; } toast(`${l.name} answered. The list below is up to date.`); return r as Data; });
  // Google and Microsoft lookups are written by Service Road: the owner sees their plain names, the notes are for the AI.
  const signed = SIGNED.includes(l.known);
  const group = (title: string, list: Offer[]) => list.length > 0 && <div className="link-g"><b className="small">{title}</b>{list.map(t => (
    <div key={t.name} className="link-o"><div title={!signed ? [t.about, t.request].filter(Boolean).join('\n') || undefined : undefined}><span className="small">{t.title}</span>{t.news && <span className="pill amber">{t.news === 'new' ? 'New' : 'Changed'}</span>}</div>
      <select className="select sm" aria-label={`${t.title}: what ${PRODUCT} may do`} value={t.mode} disabled={!can || !!busy || t.lock === 'off'} onChange={e => patch(t.name, { modes: { [t.name]: e.target.value } })}>
        {!t.lock && <option value="free">Look up freely</option>}{t.lock !== 'off' && <option value="ask">Ask me first</option>}<option value="off">{t.lock === 'off' ? 'Do this there' : 'Never'}</option></select></div>))}</div>;
  return (
    <section className={`tool ${on ? 'on' : ''}`}>
      <button className="tool-h" aria-expanded={on} onClick={toggle}><span className="tool-n"><b>{l.name}</b><span className="tiny mute">{l.local ? `On ${l.host}${l.local.who ? ` · ${l.local.who} only` : ''}` : l.who || l.host}</span></span><span className={`pill ${fresh.length && l.status === 'live' ? 'amber' : tone}`}>{fresh.length && l.status === 'live' ? `${fresh.length} to look at` : label}</span></button>
      {on && <div className="tool-b">
        {waiting && <Waiting name={l.name} w={waiting} />}
        {l.status === 'signin' && <div className="tool-way"><p className="small">{keyed ? l.renews ? `${l.name} no longer gives ${PRODUCT} a key for that client ID and secret, so ${PRODUCT} can’t reach it.` : `${l.name} no longer takes the key it was given, so ${PRODUCT} can’t reach it.` : `${l.name} ended its sign-in, so ${PRODUCT} can’t reach it.`}</p>{can && keyed ? keyBox : can && <button className="btn sm" disabled={!!busy} onClick={again}>{busy === 'again' ? 'Opening…' : 'Sign in again'}</button>}</div>}
        {l.local && <div className="tool-way stack" style={{ gap: 6 }}><p className="small">Runs on {l.local.who ? `${l.local.who}’s computer` : 'a computer'} ({l.host}) through the {PRODUCT} app. Only {l.local.who || 'that person'} can use it, asking in {AGENT}, while the app is open there, and the app can ask them before a step goes. Deletes, merges, money, messages, settings and keys are always asked there. Apps your company builds never use it.</p>
          {(l.local.gone || !l.local.on || !l.local.here) && <p className="small" role="status">{l.local.gone ? 'That computer is no longer linked, so it can’t be used.' : !l.local.on ? `Turned off on ${l.host}. Only the person at that computer can turn it back on, in the ${PRODUCT} app.` : `${l.host} isn’t answering right now. It works again when the ${PRODUCT} app is open there.`}</p>}</div>}
        {l.error && l.status !== 'signin' && !l.local && <div className="tool-way"><p className="small" role="status">{l.error}</p>{can && askAgain && signAgain}</div>}
        {!d.owner && <p className="small mute">Linked by {l.by}. An owner picks what {PRODUCT} may use and who can use it.</p>}
        {d.owner && <>
          {<div className="link-level"><Levels d={d} name={l.name} value={l.access === 'pick' || l.access === '' ? (signed && l.access === '' ? 'look' : '') : l.access} disabled={!can || !!busy} onPick={v => (signed || l.signed_up_to) && LEVELS.indexOf(v) > LEVELS.indexOf(l.signed_up_to ?? 'look')
                ? inWindow(async () => (await api(`/api/ops/outside/${l.id}`, { method: 'PATCH', json: { access: v } })).go) : patch('access', { access: v })} />
              {signed && <p className="tiny mute">{l.known === 'google' ? 'Google' : 'Microsoft'} asks you to sign in again when you raise the level, so it can show you what {PRODUCT} will be allowed to do.</p>}
              {!signed && l.signed_up_to === 'look' && l.posting !== 'signin' && <p className="tiny mute">{l.name} asks you to sign in again when you raise the level, so it can show you that {PRODUCT} will be able to {l.known === 'gcal' ? 'change things' : 'post'}.</p>}
              {l.posting === 'signin' && l.status !== 'signin' && <div className="stack" style={{ gap: 6 }}><p className="small" role="status">{AGENT} can’t {l.known === 'gcal' ? 'change things in' : 'post to'} {l.name} yet: your sign-in doesn’t cover it.</p>{can && <div><button className="btn sm" disabled={!!busy} onClick={() => inWindow(async () => (await api(`/api/ops/outside/${l.id}`, { method: 'PATCH', json: { access: l.access } })).go)}>Sign in to allow {l.known === 'gcal' ? 'changes' : 'posting'}</button></div>}</div>}
              {l.access === 'pick' && <p className="small" role="status">Pick how far {AGENT} may go in {l.name} before you turn it on.</p>}
              {l.access === '' && <p className="tiny mute">Linked before access levels: it works as it did. Pick one to set every part at once.</p>}</div>}
          {fresh.length > 0 && <p className="small">{l.name} added or changed {fresh.length === 1 ? 'something' : `${fresh.length} things`} since you last looked. Each stays off until you choose.</p>}
          {group('New or changed', fresh)}
          {/* Every action the tool offers, folded: the line above says what's on, the detail is one click away (studio, 2026-12-18). */}
          {tools.length > fresh.length && <details className="link-all"><summary className="small">What {PRODUCT} may do in {l.name} <span className="mute">{tools.filter(t => t.mode === 'free').length} look up freely · {tools.filter(t => t.lock === 'ask' || (!t.lock && t.mode === 'ask')).length} ask first · {tools.filter(t => t.mode === 'off' || t.lock === 'off').length} off</span></summary>
          {group('Looks things up', tools.filter(t => !t.news && !t.lock && t.mode === 'free'))}
          {group('Can change things', tools.filter(t => !t.news && (t.lock === 'ask' || (!t.lock && t.mode === 'ask'))))}
          {group('Turned off', tools.filter(t => !t.news && !t.lock && t.mode === 'off'))}
          {group(l.access === '' ? 'Trades and money out' : `Not allowed at ${l.access === 'pick' ? 'this level' : d.levels[l.access].label}`, tools.filter(t => !t.news && t.lock === 'off'))}
          </details>}
          {!l.local && <fieldset className="link-who" disabled={!can || !!busy}><legend className="small"><b>Who can use it</b></legend><div className="row wrap" style={{ gap: '6px 14px' }}><label className="row small" style={{ gap: 6 }}><input type="checkbox" checked disabled /> Owners</label>{d.roles.map(r => <span key={r} className="row small" style={{ gap: 6 }}><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={l.roles.includes(r)} onChange={e => patch('roles', { roles: e.target.checked ? [...l.roles, r] : l.roles.filter(x => x !== r) })} /> {WHO[r] ?? r}</label>
              {l.roles.includes(r) && (l.access === 'change' || l.access === 'full') && <select className="select sm" aria-label={`${WHO[r] ?? r}: how far they may go`} value={l.role_access[r] ?? 'look'} onChange={e => patch(`ra-${r}`, { role_access: { [r]: e.target.value } })}>
                {LEVELS.slice(0, LEVELS.indexOf(l.access) + 1).map(v => <option key={v} value={v}>{d.levels[v].label}</option>)}</select>}</span>)}</div>
            <p className="tiny mute" style={{ margin: '6px 0 0' }}>Everyone you tick sees what your sign-in to {l.name} can see, even if they can’t see it there themselves. Each role starts at Look only; raise it if they should change things too, never past the level above.</p></fieldset>}
          {(l.access === 'change' || l.access === 'full') && <AutoApprove l={l} tools={tools} can={can} busy={busy} level={d.levels[l.access].label} patch={patch} />}
          {l.status === 'ready' && <div className="mail-consent stack" role="group" aria-label={`Before ${PRODUCT} uses ${l.name}`}>
            <b>Before {PRODUCT} uses {l.name}</b>
            {l.local ? <><p className="small"><b>What it’s for.</b> {AGENT} can use {l.name} on {l.host} when {l.local.who || 'the person at that computer'} asks for something. The {PRODUCT} app on that computer runs it; {PRODUCT} never sees the command it runs or its settings, only the name of each thing it offers and what comes back. AI reads what comes back to answer. It runs through Microsoft Azure, and may be processed in the United States or another country. Nothing here is used to train AI models.</p>
            <p className="small"><b>Who sees it.</b> Only {l.local.who || 'that person'}, while the app is open on that computer. Not the rest of the team, not you unless it’s your computer, and not the apps your company builds.</p></> : <><p className="small"><b>What it’s for.</b> {AGENT} and the apps your company builds can look things up in {l.name}. {PRODUCT} sends only what a lookup needs, such as a name, a date or a few search words. AI reads what comes back to answer a question or plan an app. It runs through Microsoft Azure, and may be processed in the United States or another country. Nothing here is used to train AI models.</p>
            <p className="small"><b>Who sees it.</b> An app can keep showing the latest from {l.name}. Everyone you let open that app sees it, even without an account there. The apps and the AI never see your {api1 ? 'key' : 'sign-in'}.</p></>}
            <p className="small"><b>Changes wait for a person.</b> {l.access === 'look' ? `Look only: nothing is added, changed or deleted in ${l.name}.` : l.access === 'full' ? `Full access lets ${AGENT} prepare anything ${l.name} and your sign-in allow, deleting and money included.` : l.access === 'change' ? `Look and change lets ${AGENT} prepare additions and changes, never deletes or money.` : ''} Nothing is changed in {l.name} until someone reads exactly what will be sent and presses Confirm. {PRODUCT} keeps a list of every request, with who asked and what was sent. {l.local ? `The person at that computer can turn it off there any time.` : <>Unlink it any time and {PRODUCT} deletes the {api1 && !l.oauth ? 'key' : 'sign-in'}.</>}</p>
            <p className="small"><b>This is experimental.</b> Apps are written by AI and use code libraries made by other people. {l.name} and those libraries aren’t part of Service Road, and we don’t control them. {l.name} handles what it gets under your own agreement with them, and anything they charge goes to you. An app can be wrong, or stop working when {l.name} changes, so check it before you rely on it.</p>
            <label className="row small mail-consent-ok"><input type="checkbox" checked={read} onChange={e => setRead(e.target.checked)} /><span>{l.local ? `I’ve read this, and ${l.local.who || 'that person'} may use ${l.name} for the company.` : <>I’ve read this, and I’m allowed to link this {l.name} account.</>}</span></label>
            <div className="row"><button className="btn sm" disabled={!can || !read || !!busy || l.access === 'pick' || (!!l.local && !l.local.on)} onClick={() => patch('on', { on: true, agree: VERSION })}>{busy === 'on' ? 'Turning on…' : 'Turn it on'}</button></div>
          </div>}
          {l.status === 'live' && carry && <div className="prop-block small stack" role="status" style={{ gap: 8 }}><span><b>{l.name} is on.</b> You asked: “{carry.length > 160 ? `${carry.slice(0, 160)}…` : carry}”</span><div><button className="btn sm" onClick={() => { sessionStorage.removeItem(CARRY); setCarry(''); openAsk(`${l.name} is connected now, so carry on with this: ${carry}`); }}>Carry on with that</button></div></div>}
          {log && <div className="link-log"><b className="small">{log.length > 1 ? `Last ${log.length} requests` : 'Requests'}</b>{log.length ? log.map((x, i) => <details key={i} className="small"><summary>{new Date(x.created_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })} · {x.who} · {x.tool} <span className="mute">{({ done: x.kind === 'look' ? 'looked up' : 'sent', failed: 'didn’t work', unsure: 'may have gone through', dropped: 'not sent', waiting: 'waiting for Confirm', running: 'sending' } as any)[x.status]}{x.auto ? `, auto-approved (turned on by ${x.auto})` : ''}</span></summary><dl className="chg">{x.sent.map((s: any, j: number) => <div key={j}><dt>{s.label}</dt><dd>{s.to || 'blank'}</dd></div>)}{x.result && <div><dt>result</dt><dd>{x.result}</dd></div>}</dl></details>) : <p className="small mute">Nothing has been sent yet.</p>}</div>}
          {can && <div className="row wrap tool-f">
            <button className="btn ghost sm" disabled={!!busy} onClick={() => log ? setLog(null) : run('log', async () => { setLog((await api(`/api/ops/outside/${l.id}/log`)).log); })}>{log ? 'Hide requests' : 'What was sent'}</button>
            {l.status !== 'signin' && !l.local && <button className="btn ghost sm" disabled={!!busy} onClick={again}>{busy === 'again' ? 'Checking…' : api1 ? 'Test it' : 'Check for new things'}</button>}
            {SIGNED.includes(l.known) && !askAgain && signAgain}
            {l.shared && l.status !== 'signin' && <button className="btn ghost sm" disabled={!!busy} onClick={() => inWindow(async () => (await api(`/api/ops/outside/signin/${l.known}`, { method: 'POST', json: {} })).go)}>Sign in again</button>}
            {l.oauth && !l.shared && !SIGNED.includes(l.known) && l.status !== 'signin' && <button className="btn ghost sm" disabled={!!busy} onClick={() => inWindow(async () => (await api(`/api/ops/outside/${l.id}/again`, { method: 'POST', json: { signin: true } })).go)}>Sign in again</button>}
            {api1 && !SIGNED.includes(l.known) && !l.shared && l.status !== 'signin' && <details className="small"><summary>{l.renews || l.oauth ? 'Change the client ID and secret' : 'Change the key'}</summary>{keyBox}</details>}
            {l.docs && <a className="small" href={l.docs} target="_blank" rel="noreferrer">Their documents</a>}
            {l.status === 'live' && <button className="btn ghost sm" disabled={!!busy} onClick={() => patch('off', { on: false })}>Turn it off</button>}
            <span className="sp" />
            {drop ? <><span className="tiny mute">Unlink {l.name}? {l.local ? `It comes back, turned off, while it is still on in the ${PRODUCT} app on ${l.host}.` : `${PRODUCT} deletes its sign-in. Nothing changes in ${l.name}.`}</span><button className="btn ghost sm" disabled={!!busy} onClick={() => run('drop', () => api<Data>(`/api/ops/outside/${l.id}`, { method: 'DELETE' }))}>Unlink it</button><button className="btn ghost sm" onClick={() => setDrop(false)}>Cancel</button></> : <button className="btn ghost sm" onClick={() => setDrop(true)}>Unlink</button>}
          </div>}
        </>}
      </div>}
    </section>
  );
}

/** How far Ask may go in a tool, picked by the owner (Rylee, 2026-12-20: the owner decides, up to the most the service allows). */
function Levels({ d, name, value, disabled, onPick }: { d: Data; name: string; value: Level | ''; disabled?: boolean; onPick: (v: Level) => void }) {
  return <fieldset className="link-levels" disabled={disabled}><legend className="small"><b>How far {AGENT} may go in {name}</b></legend>
    {LEVELS.map(v => <label key={v} className={`link-lv ${value === v ? 'on' : ''}`}><input type="radio" name={`lv-${name}`} checked={value === v} onChange={() => onPick(v)} /><span><b className="small">{d.levels[v].label}</b><span className="tiny mute">{d.levels[v].says}</span></span></label>)}
  </fieldset>;
}

/** What the service sent back, in words, when it wasn't a yes. */
export const backWords = (b: SignInResult) => (BACK[b.outside ?? ''] ?? BACK.failed)(b.name ?? '');

/** Shown while the sign-in window is open. Closing it by hand is fine: Cancel puts the card back. */
export function Waiting({ name, w }: { name: string; w: ReturnType<typeof signInWindow> }) {
  return <div className="link-wait" role="status"><span className="small"><b>Sign in to {name} in the window that opened.</b> This card carries on when you’re done.</span>
    <div className="row"><button type="button" className="btn ghost sm" onClick={w.reopen}>Open it again</button><button type="button" className="btn ghost sm" onClick={w.cancel}>Cancel</button></div></div>;
}

type Handle = ReturnType<typeof signInWindow>;
/** Start linking a known tool: call it from the click itself, so the browser lets the window open. */
export function openLink(known: string): { w: Handle; made: () => string } {
  let made = '';
  const w = signInWindow(async () => {
    if (SIGNED.includes(known)) return (await api(`/api/ops/outside/signin/${known}`, { method: 'POST', json: {} })).go;
    const r = await api('/api/ops/outside', { method: 'POST', json: { known } }); made = r.id; return r.go;
  });
  return { w, made: () => made };
}

/** Linking a tool right where it was offered (setup, Ask, the builder): sign in, key or app, then pick and turn it on,
 *  all in this card. Nothing sends them to the Connections page. */
export function LinkInline({ known, id, name, started, form, onChange, address }: { /** An MCP server found by search, linked by its address. */ address?: string; known: string; /** A link made already (a service with a key). */ id?: string; name: string; /** A window already opened by the press. */ started?: ReturnType<typeof openLink>; /** It needs a key or an app of their own. */ form?: boolean; onChange?: () => void }) {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), [adding, setAdding] = useState(!!form), [waiting, setWaiting] = useState<Handle | null>(started?.w ?? null), [busy, setBusy] = useState(false);
  const hostOf = (u?: string) => { try { return u ? new URL(u).hostname : ''; } catch { return ''; } };
  const mine = d?.links.find(l => (id && l.id === id) || (known && l.known === known) || (!!address && l.host === hostOf(address)));
  const load = () => api<Data>('/api/ops/outside').then(x => { setD(x); return x; });
  const follow = async (s: ReturnType<typeof openLink>) => {
    setWaiting(s.w); setBusy(true); setErr('');
    try {
      const back = await s.w.result.finally(() => setWaiting(null));
      await load(); onChange?.();
      if (back && back.outside !== 'linked' && back.mail !== 'connected') setErr(backWords(back));
    } catch (e: any) { if (e.status === 409 || e.data?.app || e.data?.key) setAdding(true); else setErr(e.message); } finally { setBusy(false); }
  };
  useEffect(() => { load().catch(e => setErr(e.message)); if (started) follow(started); }, []);
  const go = () => { if (!busy) follow(openLink(known)); };
  if (!d) return err ? <p className="small" role="alert">{err}</p> : waiting ? <Waiting name={name} w={waiting} /> : <span className="spinner" />;
  if (mine && !waiting) return <div className="tools link-inline"><One l={mine} d={d} can={d.owner} on toggle={() => {}} onData={x => { setD(x); onChange?.(); }} /></div>;
  if (adding) return <div className="link-inline"><AddTool d={d} first={known} only address={address} called={name} onClose={() => setAdding(false)} onDone={x => { setD(x); setAdding(false); onChange?.(); }} /></div>;
  return <div className="link-inline stack" style={{ gap: 8 }}>
    {waiting ? <Waiting name={name} w={waiting} /> : <div><button type="button" className="btn sm" disabled={busy || !d.owner} onClick={go}>{`Sign in to ${name}`}</button></div>}
    {!d.owner && <p className="small mute">An owner links tools.</p>}
    {err && <p className="prop-block small" role="alert">{err}</p>}
  </div>;
}

// Auto-approve (Rylee, 2026-12-22): off unless an owner turns it on here, for this one link. The server decides each step
// (outside.ts autoBlock); this says plainly what it covers and what never goes without Confirm.
function AutoApprove({ l, tools, can, busy, level, patch }: { l: Linked; tools: Offer[]; can: boolean; busy: string; level: string; patch: (key: string, json: object) => unknown }) {
  const [sure, setSure] = useState(false), covers = tools.filter(t => t.auto), on = !!l.auto, posts = covers.some(t => t.posts);
  return (
    <div className="link-auto stack" role="group" aria-label={`Auto-approve for ${l.name}`} style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}><b className="small">Auto-approve</b><span className={`pill ${on ? 'green' : ''}`}>{on ? 'On' : 'Off'}</span></div>
      {on ? <p className="small">On since {new Date(l.auto!.at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}, turned on by {l.auto!.by}. {AGENT} carries a job through in {l.name} without a Confirm on each step, never past {level}. Each step shows in Ask as it goes, with Stop, and is kept in the record of changes marked auto-approved.</p>
        : <p className="small">Every change in {l.name} waits for Confirm. Turn this on and {AGENT} carries a job through there without asking at each step{posts ? '' : ', such as opening an issue, making a branch, putting files on it and opening the pull request'}. It never goes past {level}.</p>}
      {posts && <p className="prop-block small"><b>Posts go public without a check.</b> {on ? `${AGENT} posts to your ${l.name} account without asking you first.` : `With this on, ${AGENT} posts to your ${l.name} account without asking you first.`} Anyone can see a public post right away, and {PRODUCT} can’t take it back for you.</p>}
      <p className="tiny mute">Always waits for Confirm, even with this on: deleting, merging, money, anything sent to people (messages, emails, comments, invites{posts ? '' : ', publishing'}), reviews and approvals, closing or locking things, changing who can get in, and anything {PRODUCT} can’t clearly name. Built apps always wait for Confirm.</p>
      {covers.length > 0 && <details className="small"><summary>What can go without Confirm <span className="mute">{covers.length}</span></summary><ul className="tiny" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{covers.map(t => <li key={t.name}>{t.title}</li>)}</ul></details>}
      {covers.length === 0 && <p className="tiny mute">Nothing {AGENT} may do in {l.name} right now could go without Confirm.</p>}
      {can && (on ? <div className="row"><button className="btn sm" disabled={!!busy} onClick={() => patch('auto', { auto: false })}>{busy === 'auto' ? 'Turning off…' : 'Turn off auto-approve'}</button></div>
        : <>
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /><span>{posts ? `I understand ${AGENT} will post to ${l.name} publicly without asking each time.` : `I understand ${AGENT} will make these changes in ${l.name} without asking each time.`}</span></label>
          <div className="row"><button className="btn sm" disabled={!!busy || !sure || covers.length === 0} onClick={() => { setSure(false); patch('auto', { auto: true }); }}>{busy === 'auto' ? 'Turning on…' : 'Turn on auto-approve'}</button></div>
        </>)}
    </div>
  );
}
