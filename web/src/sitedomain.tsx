// A website on the company's own domain (worker/src/ops/builder/domain.ts): pick the domain, read what that name shows today and what is
// left alone, and allow exactly that. Afterwards: how far along it is, and the way back.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { signInWindow } from './linkin';

export type SiteDomain = { may: boolean; at?: { hosts: string[]; state: 'connecting' | 'live' | 'off' | 'broken'; free: string; old: string[]; says: string } };
type Zones = { again?: boolean; zones: { name: string; ready: boolean; ns?: string[] }[] };
type Points = { name: string; hosts: string[]; now: { host: string; type: string; at: string }[]; mail: number; allow: string; byhand?: string };
type Move = { name: string; ns: string[]; at: string; missing: { type: string; name: string; content: string; priority?: number; mail: boolean }[]; kept: number; locked: boolean; switched: boolean; from: string; unsure: string[]; proxied: string[] };
const both = (h: string[]) => h.join(' and '), KIND: Record<string, string> = { SITE: 'Another site on your account:' };

/** On their Cloudflare, but the company they bought it from still answers for it. Checked first, because whatever Cloudflare's copy is
 *  missing stops the moment they switch, and that is usually email. */
function Waiting({ url, x, again }: { url: string; x: Zones['zones'][0]; again: () => void }) {
  const [m, setM] = useState<Move | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const check = async () => { setBusy(true); setErr(''); try { setM(await api<Move>(`${url}/move?name=${encodeURIComponent(x.name)}`)); } catch (e: any) { setErr(e.message); setM(null); if (e.data?.again || /is ready now/.test(e.message)) again(); } finally { setBusy(false); } };
  const old = m?.from || 'the company you bought it from', mail = m?.missing.some(r => r.mail), n = m?.missing.length ?? 0, cloud = m?.proxied.length ?? 0;
  return <section className="prop sp-move" aria-label={`Moving ${x.name}`}>
    <div className="prop-what"><b>{x.name}</b></div>
    {!m ? <><p className="small">It is on your Cloudflare account, but {x.name} is still answered for by the company you bought it from. Check it before you change anything there: whatever Cloudflare’s copy of the records is missing stops working when you switch, and that is usually email.</p>
      <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn primary" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check it first'}</button></div></>
    : m.switched ? <><p className="small" role="status">The nameservers are changed. Cloudflare notices by itself, which can take up to a day. Then the domain can be picked here.</p>{n > 0 && <Missing m={m} />}<div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn sm" disabled={busy} onClick={again}>Look again</button></div></>
    : <ol className="sp-steps">
      <li>{n ? <Missing m={m} /> : <p className="small" role="status"><b>Everything found is in Cloudflare’s copy{m.kept ? `, ${m.kept === 1 ? 'the 1 email record' : `all ${m.kept} email records`} included` : ''}.</b></p>}
        <p className="small">Only the usual names can be looked up from outside, so compare Cloudflare’s list with the one at {old} too.{m.unsure.length > 0 && ` These didn’t answer just now: ${m.unsure.join(', ')}.`}</p></li>
      {cloud > 0 && <li><p className="bd-warn small"><b>Turn the proxy off for {both(m.proxied)}</b> in <a href={m.at} target="_blank" rel="noreferrer">Cloudflare’s list</a>: set Proxy status to DNS only. Email doesn’t work through the proxy.</p></li>}
      {m.locked && <li><p className="small"><b>Turn off DNSSEC at {old}, then wait a day.</b> It is on for {m.name}. If you switch while it is on, the website and email stop for many people.</p></li>}
      <li><p className="small"><b>{n || m.locked || cloud ? 'Only then, change' : 'Change'} the nameservers at {old}</b> to these, and remove the ones that are there:</p><ul className="small sp-was">{m.ns.map(s => <li key={s}><code>{s}</code></li>)}</ul>{m.from === 'GoDaddy' && <p className="small"><a href="https://www.godaddy.com/help/change-nameservers-664" target="_blank" rel="noreferrer">GoDaddy’s steps for that</a></p>}</li>
      <li><p className="small"><b>Come back here.</b> It can take up to a day. Your website stays at its free address until then.</p></li></ol>}
    {m && !m.switched && <div className="row wrap" style={{ gap: 8 }}><button type="button" className={mail || m.locked ? 'btn sm primary' : 'btn sm'} disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check again'}</button></div>}
    {err && <p className="bd-warn small" role="alert">{err}</p>}</section>;
}
const Missing = ({ m }: { m: Move }) => <><p className={m.missing.some(r => r.mail) ? 'bd-warn small' : 'small'}><b>Cloudflare’s copy is missing {m.missing.length === 1 ? '1 record' : `${m.missing.length} records`}{m.missing.some(r => r.mail) ? ', and email needs some of them' : ''}.</b> <a href={m.at} target="_blank" rel="noreferrer">Add {m.missing.length === 1 ? 'it' : 'them'} on Cloudflare</a>, exactly as written here:</p>
  <dl className="chg">{m.missing.map(r => <div key={r.type + r.name + r.content}><dt>{r.type} for {r.name}</dt><dd><code>{r.content}</code>{r.priority !== undefined && `, priority ${r.priority}`}{r.mail && ['A', 'AAAA', 'CNAME'].includes(r.type) && ', with Proxy status set to DNS only'}</dd></div>)}</dl></>;

export function OwnDomain({ at, d, set }: { at: string; d: SiteDomain; set: (s: any) => void }) {
  const [open, setOpen] = useState(false), [z, setZ] = useState<Zones | null>(null), [name, setName] = useState(''), [front, setFront] = useState(''), [part, setPart] = useState(false), [p, setP] = useState<Points | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [leave, setLeave] = useState(false), win = useRef<ReturnType<typeof signInWindow> | null>(null);
  const url = `${at}/domain`, on = d.at;
  const run = async (what: string, f: () => Promise<any>) => { setBusy(what); setErr(''); try { return await f(); } catch (e: any) { setErr(e.message); if (e.data?.again) setZ({ again: true, zones: [] }); await api(at).then(set).catch(() => null); } finally { setBusy(''); } };
  const list = () => run('list', async () => { const r = await api<Zones>(url); setZ(r); const ready = r.zones.filter(x => x.ready); setName(n => ready.some(x => x.name === n) ? n : ready.length === 1 ? ready[0].name : ''); });
  useEffect(() => () => win.current?.cancel(), []);
  // Looked at again while it connects, for as long as the page is open.
  useEffect(() => { if (on?.state !== 'connecting') return; const h = setInterval(() => { if (!document.hidden) api(`${at}?look=1`).then(set).catch(() => null); }, 6000); return () => clearInterval(h); }, [on?.state, at]);
  const signIn = () => {
    win.current?.cancel(); setBusy('sign'); setErr(''); const w = win.current = signInWindow(() => api('/api/ops/outside/signin/cloudflare', { method: 'POST', json: { access: 'change', domains: true } }).then(r => r.go));
    w.result.then(async r => { if (win.current !== w) return; setBusy(''); if (!r) return; if (r.outside !== 'linked') { setErr(r.outside === 'declined' ? 'Nothing changed. Press Allow on Cloudflare’s page to go ahead.' : 'That sign-in didn’t finish. Try it again.'); return; } if (on) set(await api(at)); else await list(); }, e => { if (win.current === w) { setBusy(''); setErr(e.message); } });
  };
  const point = (allow?: string) => run('point', async () => { const r = await api(url, { method: 'POST', json: { name, front: part ? front : '', ...(allow ? { allow } : {}) } }); if (r.point) { setP(r.point); if (allow) setErr('What that name points at changed a moment ago. Look at it again before you allow it.'); } else { setP(null); setOpen(false); set(r); } });
  const back = (old: boolean) => run('back', async () => { set(await api(`${url}${old ? '?old=1' : ''}`, { method: 'DELETE' })); setLeave(false); setOpen(false); setP(null); });
  const sign = (label: string) => <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn primary" onClick={signIn}>{label}</button>{busy === 'sign' && <span className="small" role="status">Finish on Cloudflare’s page, and this carries on by itself.</span>}</div>;
  const wrong = err && <p className="bd-warn small" role="alert">{err}</p>;

  if (on) return <div className="sp-dom">
    {on.state === 'live' ? <p className="small">On your own domain, {both(on.hosts)}. It also answers at <a href={on.free} target="_blank" rel="noreferrer">{on.free.replace('https://', '')}</a>.</p>
      : <><p role="status">{on.state === 'connecting' && <span className="spinner" />}<b>{on.state === 'connecting' ? `Connecting ${both(on.hosts)}` : both(on.hosts)}</b></p><p className={on.state === 'broken' ? 'bd-warn small' : 'small'} role={on.state === 'broken' ? 'alert' : undefined}>{on.state === 'broken' && err ? err : on.says}</p></>}
    {z?.again && sign('Sign in to Cloudflare again')}
    {on.state === 'broken' ? <button type="button" className="btn" disabled={!!busy} onClick={() => back(true)}>Put the old website back</button>
      : !leave ? <button type="button" className="linkish small" onClick={() => setLeave(true)}>Take the domain off</button>
      : <div className="prop" role="group" aria-label="Take the domain off"><div className="prop-what"><b>Take {both(on.hosts)} off this website?</b></div>
        <p className="small">The website stays at its free address. {on.old.length ? 'You can put back what was there before:' : 'Nothing was there before, so the name will show nothing.'}</p>
        {on.old.length > 0 && <ul className="small sp-was">{on.old.map(x => <li key={x}>{x}</li>)}</ul>}
        <div className="row wrap" style={{ gap: 8 }}>{on.old.length > 0 && <button type="button" className="btn sm primary" disabled={!!busy} onClick={() => back(true)}>{busy === 'back' ? 'Working…' : 'Put the old website back'}</button>}<button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => back(false)}>{on.old.length ? 'Leave the name empty' : 'Take it off'}</button><button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setLeave(false)}>Keep it on</button></div></div>}
    {on.state !== 'broken' && wrong}</div>;
  if (!d.may) return null;
  if (!open) return <button type="button" className="btn ghost" onClick={() => { setOpen(true); list(); }}>Use your own domain</button>;
  const ready = z?.zones.filter(x => x.ready) ?? [], waiting = z?.zones.filter(x => !x.ready) ?? [];
  return <div className="sp-dom">
    <div className="row wrap sp-dom-h"><h4>Your own domain</h4><button type="button" className="linkish small" onClick={() => { win.current?.cancel(); setOpen(false); setP(null); setErr(''); }}>Close</button></div>
    {!z ? !err && <p role="status"><span className="spinner" />Looking at your domains on Cloudflare</p>
      : z.again ? <><p className="small">Cloudflare asks you once more, because this needs three things it hasn’t allowed yet: seeing your domains, reading what a name points at, and changing that. The change is only ever made to the names you allow here, never to email. You can untick it, and take the old record off yourself.</p>{sign('Sign in with Cloudflare')}</>
      : p ? <div className="prop" role="group" aria-label="Allow this change to your domain">
        <div className="prop-h"><span className="eyebrow">Allow this change?</span></div><div className="prop-what"><b>{both(p.hosts)} will show this website</b></div>
        <dl className="chg">{p.now.map(n => <div key={n.host + n.type + n.at}><dt>{n.host} now</dt><dd>{n.type === 'SITE' ? `${KIND.SITE} ${n.at}` : `${n.type} record to ${n.at}`}. {p.byhand && n.type !== 'SITE' ? 'You take this off.' : 'This goes, and is saved.'}</dd></div>)}
          <div><dt>Old website</dt><dd>{p.now.length ? `Stops showing at ${both([...new Set(p.now.map(n => n.host))])}. ${p.byhand && p.now.some(n => n.type !== 'SITE') ? 'To get it back, you add those records again yourself.' : 'One press puts it back.'}` : 'Nothing is on that name today.'}</dd></div>
          <div><dt>Email</dt><dd>{p.mail ? `Not touched. ${p.mail === 1 ? 'The mail record' : `The ${p.mail} mail records`} on ${p.name} stay${p.mail === 1 ? 's' : ''} as ${p.mail === 1 ? 'it is' : 'they are'}.` : `Not touched. ${p.name} has no mail records.`}</dd></div>
          <div><dt>Everything else</dt><dd>Every other name and record on {p.name} stays as it is.</dd></div></dl>
        {p.byhand ? <><p className="small">This sign-in can’t change records. Either sign in again with that box ticked, or <a href={p.byhand} target="_blank" rel="noreferrer">open the records on Cloudflare</a>, delete {p.now.filter(n => n.type !== 'SITE').length === 1 ? 'the one above' : 'the ones above'} and nothing else, and check again. Write down what {p.now.length === 1 ? 'it says' : 'they say'} first: it can’t be saved for you that way.</p>
          <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn sm primary" disabled={!!busy} onClick={() => point()}>{busy === 'point' ? 'Checking…' : 'Check again'}</button><button type="button" className="btn sm ghost" onClick={signIn}>Sign in again</button><button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setP(null)}>Back</button></div></>
        : <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button type="button" className="btn sm primary" disabled={!!busy} onClick={() => point(p.allow)}>{busy === 'point' ? 'Connecting…' : 'Allow'}</button><button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setP(null)}>No</button><span className="tiny mute">Nothing changes until you allow it.</span></div>}</div>
      : <>{ready.length > 0 && <form className="sp-dom-f" onSubmit={e => { e.preventDefault(); if (name) point(); }}>
          <label className="field"><span>Domain</span><select className="input" value={name} onChange={e => setName(e.target.value)}><option value="">Pick one</option>{ready.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}</select></label>
          <label className="sp-auto"><input type="checkbox" checked={part} onChange={e => setPart(e.target.checked)} /> <span>Only a part of it, like shop.{name || 'yourcompany.com'}<span className="tiny mute">Your main website stays where it is.</span></span></label>
          {part && <label className="field"><span>In front of {name || 'the domain'}</span><input className="input" value={front} onChange={e => setFront(e.target.value)} placeholder="shop" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>}
          <button className="btn primary" disabled={!name || !!busy || (part && !front.trim())}>{busy === 'point' ? 'Looking…' : 'See what changes'}</button></form>}
        {waiting.map(x => <Waiting key={x.name} url={url} x={x} again={list} />)}
        {!ready.length && !waiting.length && <p className="small">There is no domain on this Cloudflare account yet.</p>}
        <details className="small"><summary>{ready.length || waiting.length ? 'My domain isn’t here' : 'How to get one here'}</summary>
          <p><b>You have one with another company.</b> <a href="https://dash.cloudflare.com/?to=/:account/add-site" target="_blank" rel="noreferrer">Add it to Cloudflare</a> on the free plan, and stop when Cloudflare asks you to change the nameservers. Then press Look again here. Your email records get checked first, and the next steps are written out for you.</p>
          <p><b>You don’t have one.</b> You buy it yourself, for a yearly fee. <a href="https://dash.cloudflare.com/?to=/:account/domains/register" target="_blank" rel="noreferrer">Cloudflare sells them</a>, and one bought there shows up here right away. Nothing is ever bought for you.</p>
          <button type="button" className="btn sm ghost" disabled={!!busy} onClick={list}>{busy === 'list' ? 'Looking…' : 'Look again'}</button></details></>}
    {wrong}{err && !z && <button type="button" className="btn sm ghost" onClick={list}>Try again</button>}
  </div>;
}
