// Services Ask found that could feed what an owner wants (worker/src/ops/find-service.ts). They pick one, follow its steps in
// their own account, and paste the key here: it goes straight to the server, sealed, and never through the chat.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { LinkInline, Waiting, backWords, openLink } from './LinkTools';
import { signInWindow } from '../linkin';
import { AGENT, PRODUCT, SIGN_IN_NAME } from '../../../worker/src/brand';

interface Service { /** One press: Service Road's own app there (shared-apps.ts). */ shared?: string; oauth?: { token: string }; mcp?: string; known?: string; signin?: 'google' | 'microsoft'; name: string; gives: string; misses: string; price: string; price_url: string; free: boolean; docs: string; key_page: string; steps: string[]; base: string; host: string; key: string; as: string; parts: any[]; requests: string[]; others: { title: string; url: string }[]; warn: string[]; blanks: { name: string; label: string; about?: string }[]; renew?: object }
export interface Found { need: string; services: Service[] }
/** The question that led here, so turning the service on can go straight back to it. */
export const CARRY = 'sr-carry-on';
const at = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

export function ServiceCards({ found, asked, readOnly, go }: { found: Found; /** What they asked for, to carry on with once it is on. */ asked: string; readOnly: string; go: (to: string) => void }) {
  const [pick, setPick] = useState(found.services.length === 1 ? 0 : -1);
  return <div className="prop" aria-label="Services that could do it">
    <div className="prop-h"><span className="eyebrow">{found.services.length > 1 ? 'Services that could do it' : 'A service that could do it'}</span></div>
    <div className="svc-list">{found.services.map((s, i) => <One key={s.name} s={s} on={pick === i} pick={() => setPick(pick === i ? -1 : i)} asked={asked} readOnly={readOnly} go={go} />)}</div>
    <p className="tiny mute" style={{ margin: 0 }}>Service Road doesn’t run or resell these. You sign up with them, under their terms, and anything they charge goes to you.</p>
  </div>;
}
function One({ s, on, pick, asked, readOnly, go }: { asked: string; s: Service; on: boolean; pick: () => void; readOnly: string; go: (to: string) => void }) {
  const [started, setStarted] = useState<ReturnType<typeof openLink> | null>(null), [key, setKey] = useState(''), [cid, setCid] = useState(''), [filled, setFilled] = useState<Record<string, string>>({}), [base, setBase] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState(''), open = s.key === 'none', renews = !!s.renew, signs = !!s.oauth, needsId = renews || signs;
  // A service signed in to with the owner's own app: they add Ops's return address to that app, so it is shown to copy.
  const [back, setBack] = useState(''), [waiting, setWaiting] = useState<ReturnType<typeof signInWindow> | null>(null);
  useEffect(() => { if (on && signs && !back) api<{ back: string }>('/api/ops/outside').then(d => setBack(d.back)).catch(() => null); }, [on, signs]);
  // Where the secret goes, with what they typed in place of each blank: "northbound-parts.myshopify.com".
  const to = (s.host || at(base)).replace(/\{(\w+)\}/g, (_m, n) => (filled[n] ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^admin\.shopify\.com\/store\//, '').replace(/[./].*$/, '') || 'your-store'), ready = s.blanks.every(b => (filled[b.name] ?? '').trim()) && (!needsId || cid.trim());
  async function link() {
    setBusy(true); setErr('');
    if (signs) {   // the window opens on the press, then goes to the service's own sign-in page
      let made = '';
      try {
        const w = signInWindow(async () => { const r = await api('/api/ops/outside/api', { method: 'POST', json: { name: s.name, base: s.base || base.trim(), key: s.key, as: s.as, parts: s.parts, docs: s.docs, blanks: s.blanks, filled, oauth: s.oauth, client_id: cid.trim(), client_secret: key } }); made = r.id; return r.go; });
        setWaiting(w); const r = await w.result.finally(() => setWaiting(null));
        if (r?.outside === 'linked' && made) { setKey(''); setDone(made); try { sessionStorage.setItem(CARRY, JSON.stringify({ id: made, q: asked })); } catch { /* they can ask again */ } }
        else if (r) setErr(backWords(r));
      } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
      return;
    }
    try { const r = await api('/api/ops/outside/api', { method: 'POST', json: { name: s.name, base: s.base || base.trim(), key: s.key, as: s.as, key_value: key, parts: s.parts, docs: s.docs, blanks: s.blanks, filled, ...(renews ? { renew: s.renew, client_id: cid.trim() } : {}) } }); setKey(''); setDone(r.id); try { sessionStorage.setItem(CARRY, JSON.stringify({ id: r.id, q: asked })); } catch { /* they can ask again */ } }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return <section className={`svc ${on ? 'on' : ''}`}>
    <button className="svc-h" aria-expanded={on} onClick={pick}><span><b>{s.name}</b><span className="small">{s.gives}</span></span>{s.free && <span className="pill green">Free level</span>}</button>
    {on && <div className="stack svc-b">
      {s.misses && <p className="small"><b>It doesn’t give:</b> {s.misses}</p>}
      {(!s.mcp || s.price) && <p className="small"><b>Price:</b> {s.price ? <>{s.price} <a href={s.price_url} target="_blank" rel="noreferrer">{at(s.price_url)}</a></> : 'not found on a page'}</p>}
      {s.warn.map(w => <p key={w} className="prop-block small">{w}</p>)}
      {s.shared ? <div className="stack"><details className="small"><summary>What {PRODUCT} can use ({s.requests.length})</summary><ul className="svc-req">{s.requests.map(r => <li key={r}>{r}</li>)}</ul></details>
        {readOnly ? <p className="small">{readOnly}</p> : <LinkInline known={s.shared} name={s.name} form onChange={() => { try { sessionStorage.setItem(CARRY, JSON.stringify({ id: s.shared, q: asked })); } catch { /* they can ask again */ } }} />}</div>
      : s.mcp && !s.signin ? <div className="stack"><p className="small">{readOnly || <>{s.name} runs its own connection for AI tools at <b>{at(s.mcp)}</b>. Pick how far {AGENT} may go, then sign in on {s.name}’s own page, or paste a key if it asks for one. {PRODUCT} never sees your password.</>}</p>
        {s.docs && <p className="tiny" style={{ margin: 0 }}><a href={s.docs} target="_blank" rel="noreferrer">Their documents</a></p>}
        {!readOnly && <LinkInline known={s.known ?? ''} name={s.name} form address={s.known ? undefined : s.mcp} onChange={() => { try { sessionStorage.setItem(CARRY, JSON.stringify({ id: s.known || s.name, q: asked })); } catch { /* they can ask again */ } }} />}</div>
      : s.signin ? <div className="stack"><p className="small">{readOnly || <>You sign in on {s.signin === 'google' ? 'Google' : 'Microsoft'}’s own page, and {PRODUCT} never sees your password. {s.signin === 'google' ? `Google warns that it hasn’t checked ${PRODUCT} yet: press Advanced, then Go to ${SIGN_IN_NAME}, and tick every box.` : 'If Microsoft says an admin has to approve it, whoever runs your Microsoft 365 account approves it once.'}</>}</p>
        <details className="small"><summary>What {PRODUCT} will read ({s.requests.length})</summary><ul className="svc-req">{s.requests.map(r => <li key={r}>{r}</li>)}</ul></details>
        {err && <div className="prop-block small" role="alert">{err}</div>}
        {started ? <LinkInline known={s.signin} name={s.signin === 'google' ? 'Google' : 'Microsoft'} started={started} /> : <div><button className="btn sm" disabled={!!readOnly} onClick={() => { try { sessionStorage.setItem(CARRY, JSON.stringify({ id: s.signin, q: asked })); } catch { /* they can ask again */ } setStarted(openLink(s.signin!)); }}>{`Sign in with ${s.signin === 'google' ? 'Google' : 'Microsoft'}`}</button></div>}</div>
      : done ? <div className="stack" role="status"><p className="small"><b>{open ? `${s.name} answered.` : signs ? `Signed in to ${s.name}.` : `${s.name} took the key.`}</b> Read what {PRODUCT} may do with it, pick who can use it, and turn it on.</p><LinkInline known="" id={done} name={s.name} /></div> : <>
        <div>{open ? <p className="small" style={{ marginBottom: 6 }}>It’s public, so there is no account or key.</p> : <><b className="small">{signs ? 'Make your own app there' : renews ? 'Get your client ID and secret' : 'Get your key'}</b><ol className="svc-steps small">{s.steps.map(x => <li key={x}>{x}</li>)}</ol></>}<p className="tiny" style={{ margin: 0 }}>{s.key_page && <><a href={s.key_page} target="_blank" rel="noreferrer">Open the key page</a> · </>}<a href={s.docs} target="_blank" rel="noreferrer">Their documents</a>{s.others.map(o => <span key={o.url}> · <a href={o.url} target="_blank" rel="noreferrer">{at(o.url)} on them</a></span>)}</p></div>
        <details className="small"><summary>What {PRODUCT} will ask {s.name} for ({s.requests.length})</summary><ul className="svc-req">{s.requests.map(r => <li key={r}>{r}</li>)}</ul></details>
        <form className="stack" onSubmit={e => { e.preventDefault(); if (!busy) link(); }}>
          {!s.base && <div className="field"><label htmlFor={`sv-b-${s.name}`}>API address, from their documents</label><input id={`sv-b-${s.name}`} className="input mono" inputMode="url" placeholder="https://" value={base} onChange={e => setBase(e.target.value)} /></div>}
          {s.blanks.map(b => <div key={b.name} className="field"><label htmlFor={`sv-f-${s.name}-${b.name}`}>{b.label}</label><input id={`sv-f-${s.name}-${b.name}`} className="input mono" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} value={filled[b.name] ?? ''} disabled={!!readOnly} onChange={e => setFilled({ ...filled, [b.name]: e.target.value })} />{b.about && <span className="tiny mute">{b.about}</span>}</div>)}
          {signs && <div className="field"><span className="small">Redirect address to add to your app</span><code className="mono small" style={{ wordBreak: 'break-all', userSelect: 'all' }}>{back || '…'}</code></div>}
          {needsId && <div className="field"><label htmlFor={`sv-c-${s.name}`}>Client ID</label><input id={`sv-c-${s.name}`} className="input mono" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" value={cid} disabled={!!readOnly} onChange={e => setCid(e.target.value)} /></div>}
          {!open && <div className="field"><label htmlFor={`sv-k-${s.name}`}>{needsId ? 'Client secret' : `Your ${s.name} key`}</label><input id={`sv-k-${s.name}`} className="input mono" type="password" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" value={key} disabled={!!readOnly} onChange={e => setKey(e.target.value)} />
            <span className="tiny mute">{readOnly || <>{needsId ? 'Both go' : 'It goes'} only to <b>{signs && s.oauth ? at(s.oauth.token) : to || 'the address above'}</b>. Stored encrypted, never shown again, and the AI never sees {needsId ? 'them' : 'it'}.{renews && ` ${PRODUCT} uses them to get a new key from ${s.name} each day.`}{signs && ` You sign in on ${s.name}’s own page next; ${PRODUCT} never sees your password, and keeps the sign-in sealed the same way.`}</>}</span></div>}
          {err && <div className="prop-block small" role="alert">{err}</div>}
          {waiting ? <Waiting name={s.name} w={waiting} /> : <div><button className="btn sm" disabled={busy || !!readOnly || (!open && !key.trim()) || !to || !ready}>{busy ? 'Trying it…' : signs ? `Sign in to ${s.name}` : `Connect ${s.name}`}</button></div>}
        </form></>}
    </div>}
  </section>;
}
