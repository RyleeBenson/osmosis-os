// A website being made (server: worker/src/ops/builder/site.ts and sitehost.ts): what strangers will see, turned on and off by the
// owner before it is built, and the finished site to look at, at the size of a phone and of a desk, and to download.
import { OwnDomain, type SiteDomain } from './sitedomain';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { Link, Skeleton, toastErr, useRoute } from './ui';
import { GiveFile } from './givefile';
import { signInWindow } from './linkin';
import { Terms, type Pay } from './buildterms';
import { AGENT, PRODUCT } from '../../worker/src/brand';

const Lines = ({ h, xs }: { h: string; xs?: ReactNode[] }) => xs?.length ? <div className="bd-lines"><h3>{h}</h3><ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null;

export type Doubt = { id: string; name: string; kind: 'sold' | 'price'; says: string; from: string; shows: string };
/** Two places say different things about something for sale. The owner knows which is right. */
export function Doubts({ xs, busy, said, tell }: { xs: Doubt[]; busy: boolean; said?: Record<string, boolean>; tell: (id: string, keep: boolean) => void }) {
  if (!xs.length) return null;
  return <div className="bd-doubts" role="group" aria-label="Check before it goes online"><h3>{xs.length === 1 ? 'One thing doesn’t match' : `${xs.length} things don’t match`}</h3><ul>{xs.map(d => <li key={d.id}>
    <span><b>{d.name}</b><span className="small">{d.kind === 'sold' ? <>Looks sold. {d.from[0].toUpperCase() + d.from.slice(1)} says {d.says}.</> : <>The site would say {d.shows}. {d.from} says {d.says}.</>}</span></span>
    <span className="row wrap" style={{ gap: 8 }}><button type="button" className="btn ghost" disabled={busy} aria-pressed={said ? said[d.id] === false : undefined} onClick={() => tell(d.id, false)}>Leave it off</button><button type="button" className="btn ghost" disabled={busy} aria-pressed={said ? said[d.id] === true : undefined} onClick={() => tell(d.id, true)}>{d.kind === 'sold' ? 'Still for sale' : `${d.shows} is right`}</button></span></li>)}</ul>
    {xs.some(d => d.kind === 'price') && <p className="tiny mute">If the other price is right, change it in your list. The site follows the list.</p>}</div>;
}

/** Every column of each list on the site, and the company's own details. What is off never reaches the site or the AI making it. */
export function Strangers({ b, setB, busy, setBusy }: { b: any; setB: (b: any) => void; busy: boolean; setBusy: (on: boolean) => void }) {
  const s = b.strangers; if (!s) return null;
  const turn = async (json: any) => { setBusy(true); try { setB((await api(`/api/ops/builder/builds/${b.id}/strangers`, { method: 'POST', json })).build); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  const has = s.details.filter((d: any) => d.value), missing = s.details.filter((d: any) => !d.value);
  return <div className="bd-asks"><h3>What strangers will see</h3>
    <p className="small">Anyone on the internet can read what is ticked here, and the AI making the site reads it too. Nothing else from {PRODUCT} goes on the site.</p>
    <Doubts xs={s.doubts ?? []} busy={busy} tell={(doubt, keep) => turn({ doubt, keep })} />
    {s.looked?.length > 0 && <p className="tiny mute">Compared with {s.looked.slice(0, 6).join(', ')}{s.looked.length > 6 && ` and ${s.looked.length - 6} more`}.{s.unread?.length > 0 && ` Not read: ${s.unread.slice(0, 4).join(', ')}${s.unread.length > 4 ? ` and ${s.unread.length - 4} more` : ''}.`}</p>}
    {s.lists.map((l: any) => { const twice = l.fields.filter((f: any) => f.on && f.twice); return <fieldset key={l.as} className="bd-roles" disabled={busy}><legend>{l.label}<span className="mute">, {l.shown === l.of ? `all ${l.of}` : `${l.shown} of ${l.of}`} right now{l.where && `, only where ${l.where}`}</span></legend>
      {l.of > 0 && !l.shown && <p className="bd-warn small">None of them would show. Say in a new plan how you mark the ones people should see.</p>}
      {l.off?.length > 0 && <p className="small">Left off: {l.off.map((x: any) => <span key={x.row}>{x.name} <button type="button" className="linkish" onClick={() => turn({ list: l.as, back: x.row })}>Put it back</button> </span>)}</p>}
      {l.fields.map((f: any) => <label key={f.key}><input type="checkbox" checked={f.on} onChange={e => turn({ list: l.as, key: f.key, on: e.target.checked })} /> {f.label}{!f.on && f.off_why && <span className="mute">, left off: {f.off_why}</span>}</label>)}
      {twice.length > 0 && <p className="bd-warn small">Look twice at {twice.map((f: any) => f.label).join(', ')}. That is usually kept inside the company.</p>}</fieldset>; })}
    {s.asks && <fieldset className="bd-roles" disabled={busy}><legend>Questions from the site</legend><label><input type="checkbox" checked={s.asks.on} onChange={e => turn({ asks: e.target.checked })} /> People can send a question. It says which one it is about.</label>
      {s.asks.on && <label className="field"><span>Who gets them, in Follow-ups</span><select className="input" value={s.asks.to} onChange={e => turn({ asks_to: e.target.value })}>{s.asks.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}</fieldset>}
    {has.length > 0 && <fieldset className="bd-roles" disabled={busy}><legend>Your details</legend>{has.map((d: any) => <label key={d.key}><input type="checkbox" checked={d.on} onChange={e => turn({ key: d.key, on: e.target.checked })} /> {d.value}</label>)}</fieldset>}
    {missing.length > 0 && <p className="small mute">Not filled in yet: {missing.map((d: any) => d.what).join(', ')}. <Link to="/settings">Add them in Settings</Link> and they can go on the site.</p>}
  </div>;
}

/** Their own photos, many at a time: a dealer has four of each car. */
export function SitePhotos({ b, setB, busy, setBusy }: { b: any; setB: (b: any) => void; busy: boolean; setBusy: (on: boolean) => void }) {
  const [pick, setPick] = useState<'' | 'image' | 'audio'>(''), files: any[] = b.plan.files ?? [], heard = files.filter(g => g.kind === 'sound').length, shots = files.length - heard, bring: string[] = b.plan.bring ?? [], most = b.strangers?.photos_most ?? 120, ids = (xs: any[]) => xs.map(x => `vault:${x.file}`);
  const save = async (ids: string[]) => { setBusy(true); try { setB((await api(`/api/ops/builder/builds/${b.id}/files`, { method: 'POST', json: { ids } })).build); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  const picked = [shots && `${shots} photo${shots === 1 ? '' : 's'}`, heard && `${heard} recording${heard === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
  return <div className="bd-asks"><h3>Your photos</h3>
    <p className="small">{files.length ? `${picked} picked.${files.some(g => g.file.startsWith('record:')) ? ' The photos already on your records are in, best first.' : ' File names that say what each one is help it go in the right place.'}` : 'A site with your own photos beats one without. Pick them from Files.'} A recording, like an engine running, can go in too. It only plays when somebody presses it.</p>
    {bring.length > 0 && <ul className="bd-bring">{bring.map(x => <li key={x}>{x}</li>)}</ul>}
    {files.length > 0 && <details><summary className="small">See what is picked</summary><ul className="bd-files">{files.map(g => <li key={g.file}><span><b>{g.title}</b></span><button type="button" className="linkish small" disabled={busy} aria-label={`Take off ${g.title}`} onClick={() => save(ids(files.filter(x => x !== g)))}>Take off</button></li>)}</ul></details>}
    <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button type="button" className="btn ghost" disabled={busy || files.length >= most} onClick={() => setPick('image')}>{shots ? 'Add more photos' : 'Add photos'}</button><button type="button" className="btn ghost" disabled={busy || files.length >= most} onClick={() => setPick('audio')}>Add a recording</button><span className="tiny mute">{files.length >= most ? `${most} is the most for one website.` : 'The AI sees what you add, and strangers can see the ones it uses.'}</span></div>
    {pick && <GiveFile kind={pick} what="They go on this website. Only files in a company folder can be used." folders many={most - files.length} done={() => setPick('')} doneMany={xs => { setPick(''); if (xs.length) save([...new Set([...ids(files), ...xs.map(x => x.id)])]); }} />}
  </div>;
}

type Wait = { as: string; row: string; name: string; held: boolean; more: boolean; photos: number; good: number; open: string };
/** Something added to the list after the site was made. Its photos are made ready as the next version, without making the site again. */
function NewOnes({ id, v, xs, done }: { id: string; v: string; xs: Wait[]; done: () => void }) {
  const { go } = useRoute(), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [terms, setTerms] = useState<{ x: Wait; pay: Pay } | null>(null), [bare, setBare] = useState('');
  const send = async (x: Wait, json: any = {}) => { setBusy(x.row); setErr(''); try { const r = await api(`/api/ops/builder/tools/${id}/photos`, { method: 'POST', json: { v, as: x.as, row: x.row, ...json } }); if (r.id) return go(`/build?b=${r.id}`); setBare(''); done(); } catch (e: any) { if (e.status === 402) return go('/build'); if (!e.data?.terms) return setErr(e.message); try { setTerms({ x, pay: (await api('/api/ops/builder')).spend }); } catch { setErr(e.message); } } finally { setBusy(''); } };
  if (!xs.length) return null; const shots = (n: number) => `${n} photo${n === 1 ? '' : 's'}`;
  return <section className="sheet sheet-b sp-new" aria-label="Not on the site yet"><h3>{xs.every(x => x.more) ? 'New photos' : 'Not on the site yet'}</h3>
    <ul>{xs.map(x => <li key={`${x.as} ${x.row}`}><span><b>{x.name}</b><span className="small">{x.good ? `${shots(x.good)} ready to go on.${x.photos > x.good ? ` ${shots(x.photos - x.good)} not good enough to use.` : ''}` : x.photos ? `${x.photos === 1 ? 'Its photo is' : `None of its ${x.photos} photos is`} not good enough. Take ${x.photos === 1 ? 'it' : 'one'} again and add it to the record.` : 'No photos yet. Add some to its record.'}</span></span>
      <span className="row wrap" style={{ gap: 8 }}>{x.good > 0 ? <button type="button" className="btn primary" disabled={!!busy} aria-label={`${x.more ? 'Add the photos of' : 'Put on the site:'} ${x.name}`} onClick={() => send(x)}>{busy === x.row ? 'Starting…' : x.more ? 'Add the photos' : 'Put it on the site'}</button> : <Link className="btn ghost" to={x.open}>Open the record</Link>}
        {x.held && (bare === x.row ? <><span className="small">People will see it with no picture.</span><button type="button" className="btn ghost" disabled={!!busy} onClick={() => send(x, { without: true })}>Show it anyway</button><button type="button" className="btn ghost" onClick={() => setBare('')}>Wait for photos</button></> : <button type="button" className="linkish small" onClick={() => setBare(x.row)}>Show it without photos</button>)}</span></li>)}</ul>
    {xs.some(x => x.good > 0) && <p className="tiny mute">{AGENT} covers number plates and faces, picks the best photos and checks every page. The design stays as it is. It takes a few minutes. You look at it before it goes online.</p>}
    {err && <p className="bd-warn small" role="alert">{err}</p>}
    {terms && <><Terms p={terms.pay} /><div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn primary" disabled={!!busy} onClick={() => send(terms.x, { agree: terms.pay.terms })}>Agree and put {terms.x.name} on the site</button><button type="button" className="btn ghost" disabled={!!busy} onClick={() => setTerms(null)}>Not now</button></div></>}</section>;
}
type Page = { path: string; title: string; of?: number };
/** The site itself, walled off: it can't act as the person looking at it, and nothing loads from anywhere else. */
function Look({ id, v, n, was }: { id: string; v: string; n: number; /** The version before this one, to look at beside it. */ was?: { id: string; n: number } }) {
  const [s, setS] = useState<{ at: string; pages: Page[]; of: number; no_photo?: string[]; few_photos?: string[]; waiting?: Wait[]; problems: string[] } | null>(null), [err, setErr] = useState(''), [page, setPage] = useState('/'), [desk, setDesk] = useState(() => innerWidth > 760), box = useRef<HTMLDivElement>(null), [w, setW] = useState(0), [both, setBoth] = useState(false), [old, setOld] = useState<{ at: string; pages: Page[] } | null>(null);
  const load = () => { setErr(''); setS(null); api(`/api/ops/builder/tools/${id}/site`, { method: 'POST', json: { v } }).then(setS).catch(e => setErr(e.message)); };
  useEffect(load, [id, v]); useEffect(() => { setBoth(false); setOld(null); }, [id, v]);
  const beside = () => { if (both || old) return setBoth(!both); api(`/api/ops/builder/tools/${id}/site`, { method: 'POST', json: { v: was!.id } }).then(x => { setOld(x); setBoth(true); }).catch(e => toastErr(e.message)); };
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(el.clientWidth)); o.observe(el); setW(el.clientWidth); return () => o.disconnect(); }, [!!s]);
  if (err) return <div className="sheet sheet-b">{err} <button className="linkish" onClick={load}>Try again</button></div>;
  if (!s) return <Skeleton rows={8} />;
  // Shown at the real width and made to fit, so a desk layout is what a desk shows.
  const wide = desk ? 1440 : 390, high = desk ? 900 : 780, two = both && !!old, stack = two && w < 620, room = two && !stack ? (w - 12) / 2 : w, k = w ? Math.min(1, room / wide) : 1;
  const frame = (at: string, title: string) => <iframe key={`${at}${page}${desk}`} title={title} src={at + page} sandbox="allow-scripts allow-popups" referrerPolicy="no-referrer" style={{ width: wide, height: high, transform: `scale(${k})`, left: Math.max(0, (room - wide * k) / 2) }} />;
  return <div className="sp">
    <div className="row wrap sp-bar"><div className="seg" role="group" aria-label="Size">{([[true, 'Desk'], [false, 'Phone']] as const).map(([d, l]) => <button key={l} type="button" aria-pressed={desk === d} className={desk === d ? 'on' : ''} onClick={() => setDesk(d)}>{l}</button>)}</div>
      {was && <button type="button" className="btn ghost" aria-pressed={both} onClick={beside}>{both ? 'Only this version' : 'Before and after'}</button>}
      {s.pages.length > 1 && <select className="input" aria-label="Page" value={page} onChange={e => setPage(e.target.value)}>{s.pages.map(p => <option key={p.path} value={p.path}>{p.title}{p.of ? ` (1 of ${p.of})` : ''}</option>)}</select>}
      <a className="btn ghost" href={s.at + page} target="_blank" rel="noreferrer">Open in its own tab</a><a className="btn ghost" href={`/api/ops/builder/tools/${id}/site.zip?v=${encodeURIComponent(v)}`} download>Download the website</a></div>
    {s.problems.length > 0 && <p className="bd-warn small">Your records changed since this was built, and something needs a look: {s.problems.slice(0, 3).join(' ')}</p>}
    {!!s.no_photo?.length && <p className="small">No photo yet: {s.no_photo.slice(0, 6).join(', ')}{s.no_photo.length > 6 && ` and ${s.no_photo.length - 6} more`}. Add some to Files, then ask for a change below.</p>}
    {!!s.few_photos?.length && <p className="small">Only one or two photos: {s.few_photos.slice(0, 6).join(', ')}{s.few_photos.length > 6 && ` and ${s.few_photos.length - 6} more`}. More from other sides would help people decide.</p>}
    <NewOnes id={id} v={v} xs={s.waiting ?? []} done={load} />
    <div ref={box} className={two ? 'sp-two' : undefined}>{two && <figure><figcaption>Before, version {was!.n}</figcaption>{old!.pages.some(p => p.path === page) ? <div className="sp-box" style={{ height: high * k }}>{w > 0 && frame(old!.at, `Before, version ${was!.n}`)}</div> : <p className="small">This page is new in version {n}.</p>}</figure>}
      <figure>{two && <figcaption>After, version {n}</figcaption>}<div className="sp-box" style={{ height: high * k }}>{w > 0 && frame(s.at, two ? `After, version ${n}` : 'Your website')}</div></figure></div>
    {two && <p className="tiny mute">Scroll each one by itself. Both are filled from your records as they are now, so only the design differs.</p>}
    <p className="tiny mute">{s.of === 1 ? 'One page' : `${s.of} pages`}, filled from your records as they are now. This preview is only for you and closes after an hour.</p>
  </div>;
}

type GoesUp = { url: string; fresh: boolean; account: string; on: { label: string; n: number }[]; auto: boolean; changes: boolean };
type Online = { asks?: { to: string; people: { id: string; name: string }[] }; host: 'none' | 'again' | 'look' | 'ready'; can: boolean; online?: { url: string; account: string; version: string; auto: boolean; status: 'sending' | 'live' | 'held' | 'failed' | 'down'; why: string; step: string; at: string; by: string; domain?: SiteDomain } };
/** Where the site is online, or how to get it there: their own Cloudflare account, signed in to on Cloudflare's own page. */
function PutOnline({ id, v, n, versions }: { id: string; v: string; n: number; versions?: { id: string; n: number }[] }) {
  const at = `/api/ops/builder/tools/${id}/online`, [s, setS] = useState<Online | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [pick, setPick] = useState<{ id: string; name: string }[] | null>(null), [ask, setAsk] = useState<Doubt[]>([]), [said, setSaid] = useState<Record<string, boolean>>({}), [making, setMaking] = useState(false), [sure, setSure] = useState(false), [goes, setGoes] = useState<GoesUp | null>(null), win = useRef<ReturnType<typeof signInWindow> | null>(null);
  const load = () => api(at).then(x => { setS(x); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); return () => win.current?.cancel(); }, [id]);
  const o = s?.online, sending = o?.status === 'sending';
  useEffect(() => { if (!sending) return; const h = setInterval(load, 1500); return () => clearInterval(h); }, [sending]);
  const run = async (what: string, f: () => Promise<any>) => { setBusy(what); setErr(''); try { const r = await f(); if (r?.doubts) { setAsk(r.doubts); setSaid({}); } else if (r?.pick) setPick(r.pick); else if (r?.ask) { setPick(null); setAsk([]); setGoes(r.ask); } else if (r) { setPick(null); setGoes(null); setAsk([]); setS(r); } } catch (e: any) { setErr(e.message); await api(at).then(setS).catch(() => null); } finally { setBusy(''); } };
  const acct = useRef('');   // which account they picked, kept for the press that follows
  const put = (account?: string, allow?: string) => { if (account) acct.current = account; return run('put', () => api(at, { method: 'POST', json: { v, answers: said, ...(acct.current ? { account: acct.current } : {}), ...(allow ? { allow } : {}) } })); };
  useEffect(() => { setGoes(null); }, [v]);
  const signIn = (fresh: boolean) => {
    win.current?.cancel(); setMaking(fresh); setBusy('sign'); setErr('');
    const w = win.current = signInWindow(() => api('/api/ops/outside/signin/cloudflare', { method: 'POST', json: { access: 'change' } }).then(r => r.go));
    w.result.then(async r => { if (win.current !== w) return; setBusy(''); if (!r) return; setMaking(false); if (r.outside !== 'linked') setErr(r.outside === 'declined' ? 'Nothing was connected. Press Allow on Cloudflare’s page to go ahead.' : 'That sign-in didn’t finish. Try it again.'); await load(); }, e => { if (win.current === w) { setBusy(''); setErr(e.message); } });
  };
  if (!s) return err ? <div className="sheet sheet-b">{err} <button className="linkish" onClick={load}>Try again</button></div> : <Skeleton rows={2} />;
  if (!s.can) return null;   // not on here: the download is the way
  const old = o?.version && o.version !== v ? versions?.find(x => x.id === o.version)?.n : 0, up = o && (o.status === 'live' || o.status === 'held');
  const sign = <><div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn primary" disabled={busy === 'sign' && !making} onClick={() => signIn(false)}>{s.host === 'again' ? 'Sign in to Cloudflare again' : 'Sign in with Cloudflare'}</button>{s.host === 'none' && <button type="button" className="btn ghost" onClick={() => signIn(true)}>Create a free account</button>}</div>
    {busy === 'sign' && <p className="small" role="status">{making ? <>In the window, choose <b>Sign up</b>, and confirm the email Cloudflare sends you. Then come back here: </> : <>Finish on Cloudflare’s page, and this carries on by itself. </>}<button type="button" className="linkish" onClick={() => signIn(false)}>{making ? 'I have my account, connect it' : 'Open the window again'}</button></p>}</>;
  return <section className="sheet sheet-b sp-online" aria-label="Online">
    {sending ? <><h3>Going online</h3><p role="status"><span className="spinner" />{o!.step || 'Starting'}</p></>
      : up ? <><h3>{o!.status === 'live' ? 'Online' : 'Online, and waiting for you'}</h3><p><a href={o!.url} target="_blank" rel="noreferrer">{o!.url.replace('https://', '')}</a></p>
        {o!.why && <p className="bd-warn small">{o!.why}</p>}
        {o!.domain && <OwnDomain at={at} d={o!.domain} set={setS} />}
        {old ? <p className="small">Version {old} is online. You’re looking at version {n}.</p> : null}
        <label className="sp-auto"><input type="checkbox" checked={o!.auto} disabled={!!busy} onChange={e => { const on = e.target.checked; run('auto', () => api(at, { method: 'POST', json: { auto: on } })); }} /> <span>Follow my records<span className="tiny mute">When a price changes or something sells, the site changes within 15 minutes.</span></span></label>
        {s.asks && <label className="field"><span>Questions from the site go to</span><select className="input" value={s.asks.to} disabled={!!busy} onChange={e => { const asks_to = e.target.value; run('asks', () => api(at, { method: 'POST', json: { asks_to } })); }}>{s.asks.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}</>
      : <><h3>Put it on the web</h3><p className="small">{o?.status === 'down' ? 'It is off the web. Putting it back uses the same address.' : 'It goes on your own Cloudflare account, so the site is yours. Hosting it there is free, and Cloudflare doesn’t ask for a card.'}</p>{o?.status === 'failed' && o.why && <p className="bd-warn small">{o.why}</p>}{o?.status === 'down' && o.domain?.at && <OwnDomain at={at} d={o.domain} set={setS} />}</>}
    {!sending && <Doubts xs={ask} busy={!!busy} said={said} tell={(id, keep) => setSaid({ ...said, [id]: keep })} />}
    {!sending && (s.host === 'none' || s.host === 'again' ? sign : s.host === 'look' ? <p className="small">Cloudflare is connected at Look only. <Link to="/connections">Change it to Look and change</Link> to put a site there.</p>
      : pick ? <div role="group" aria-label="Which account"><p className="small">You have more than one Cloudflare account. Which one is this site for?</p><div className="row wrap" style={{ gap: 8 }}>{pick.map(a => <button key={a.id} type="button" className="btn ghost" disabled={!!busy} onClick={() => put(a.id)}>{a.name}</button>)}</div></div>
      : goes ? <div className="prop" role="group" aria-label="Allow this on the web">
        <div className="prop-h"><span className="eyebrow">Allow this on the web?</span></div>
        <div className="prop-what"><b>{goes.changes ? `Version ${n} replaces the one that is online` : 'Your website goes public'}</b></div>
        <dl className="chg out"><div><dt>Address</dt><dd><span>{goes.url.replace('https://', '')}</span></dd></div><div><dt>Who can open it</dt><dd><span>Anyone on the web</span></dd></div>
          {goes.on.map(x => <div key={x.label}><dt>{x.label}</dt><dd><span>{x.n} on the site</span></dd></div>)}
          <div><dt>Cloudflare account</dt><dd><span>{goes.account}</span></dd></div><div><dt>After that</dt><dd><span>{goes.auto ? 'It follows your records: a new price or a sale shows within 15 minutes.' : 'It changes only when you press Update it now.'}</span></dd></div></dl>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><button type="button" className="btn sm primary" disabled={!!busy} onClick={() => put(undefined, goes.url)}>{busy === 'put' ? 'Sending…' : 'Allow'}</button><button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setGoes(null)}>No</button><span className="tiny mute">{goes.fresh ? 'If someone else already has that address, Cloudflare gives you the closest free one. ' : ''}Nothing goes online until you allow it.</span></div></div>
      : <div className="row wrap" style={{ gap: 8 }}><button type="button" className={up && !old && o!.status === 'live' ? 'btn' : 'btn primary'} disabled={!!busy || ask.some(d => !(d.id in said))} onClick={() => put()}>{old ? `Put version ${n} online` : up ? 'Update it now' : o?.status === 'failed' ? 'Try again' : 'Put it online'}</button>
        {up && (sure ? <><span className="small">Visitors will find nothing there.</span><button type="button" className="btn danger" disabled={!!busy} onClick={() => { setSure(false); run('down', () => api(at, { method: 'DELETE' })); }}>Take it down</button><button type="button" className="btn ghost" onClick={() => setSure(false)}>Keep it up</button></> : <button type="button" className="linkish small" onClick={() => setSure(true)}>Take it off the web</button>)}</div>)}
    {err && <p className="bd-warn small" role="alert">{err}</p>}
  </section>;
}

export function SitePage({ id, d, wants, setWants, busy, change, versions }: { id: string; d: any; wants: string; setWants: (s: string) => void; busy: boolean; change: () => void; versions: ReactNode }) {
  const a = d.about;
  return <>
    <div className="bd-note" role="status"><b>Version {d.version.n}, your preview.</b> Only owners can see this one. When a price or a listing changes in {PRODUCT}, it changes with it.</div>
    <Look id={id} v={d.version.id} n={d.version.n} was={(d.versions as { id: string; n: number }[] | undefined)?.filter(x => x.n < d.version.n).sort((a, b) => b.n - a.n)[0]} />
    <PutOnline key={id} id={id} v={d.version.id} n={d.version.n} versions={d.versions} />
    <section className="sheet sheet-b bd-own" aria-label="Check and change" style={{ marginTop: 14 }}>
      <label className="field"><span>Change something</span><textarea className="input" rows={3} value={wants} onChange={e => setWants(e.target.value)} placeholder="Put the phone number at the top, and make the first photo bigger" /></label><div><button className="btn primary" disabled={busy || wants.trim().length < 6} onClick={change}>Change it</button></div>
      <div className="bd-cols"><div><Lines h="What it does" xs={a?.does} /><Lines h="Check these" xs={a?.assumed} /><Lines h="Left out" xs={a?.left_out} /></div><div><Lines h="Strangers can see" xs={a?.touches?.strangers} /><Lines h={`${PRODUCT} checked`} xs={a?.checks} /></div></div>
      {versions}
    </section></>;
}
