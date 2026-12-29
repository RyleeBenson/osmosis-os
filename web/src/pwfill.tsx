// Under the live browser when its page wants a sign-in (livecard.tsx): the person's saved ones for that very website. One press fills one
// in. What they hold of it is locked, here on their device, to that one browser for that one press (pwlock.ts toBrowser, live-page.ts).
import { useEffect, useState } from 'react';
import { Link } from './ui';
import { nowMe, pw, Unlock, useMe } from './pwme';
import { toBrowser, type Level } from './pwlock';
import { AGENT } from '../../worker/src/brand';

interface Item { id: string; name: string; kind: string; ready: boolean }
/** url: the browser's own path. at: its page now, so the list follows it. */
export function SavedSignIns({ url, at, done }: { url: string; at: string; done: (live: any) => void }) {
  const me = useMe(), [d, setD] = useState<{ host: string; items: Item[] | null; near?: { name: string; hosts: string[]; manage: boolean }[] } | null>(null), [ask, setAsk] = useState<Item | null>(null), [busy, setBusy] = useState(''), [said, setSaid] = useState('');
  useEffect(() => { let off = false; pw(`${url}/signins`).then(x => { if (!off) setD(x); }).catch(() => { if (!off) setD(null); }); return () => { off = true; }; }, [url, at]);
  if (!d?.items || !d.host) return null;
  const use = async (i: Item) => {
    const who = nowMe(); if (!who) { setAsk(i); return; } setAsk(null); setBusy(i.id); setSaid('');
    try { const k = await pw<{ pub: string; life: string; ver: number; level: Level; locked: string }>(`${url}/fill-key`, { json: { item: i.id } }), sealed = await toBrowser(who, k.pub, k.life, i.id, k.ver, k.level, k.locked).catch(() => { throw new Error('Your vault has changed since you unlocked it. Lock it and unlock it again.'); });
      const r = await pw<{ done: boolean; said: string; live: any }>(`${url}/fill`, { json: { item: i.id, ver: k.ver, life: k.life, sealed } }); setSaid(r.said); done(r.live); }
    catch (e: any) { setSaid(e.message); } finally { setBusy(''); } };
  const have = d.items.filter(i => i.kind === 'password'), can = have.filter(i => i.ready), late = have.filter(i => !i.ready), other = d.items.filter(i => i.kind !== 'password');
  return <div className="pw-fill small">
    {ask && !me ? <Unlock set small onIn={() => { const i = ask; setTimeout(() => use(i), 0); }} /> : can.length ? <>
      <div className="row wrap" style={{ gap: 8 }}>{can.map(i => <button key={i.id} type="button" className="btn sm primary" disabled={!!busy} onClick={() => use(i)}>{busy === i.id ? <><span className="spinner" /> Signing in…</> : `Sign in with ${i.name}`}</button>)}</div>
      <span className="tiny mute">From Passwords. It is typed into {d.host} for you. {AGENT} isn’t shown it.</span></>
      : !have.length && !other.length ? <span className="tiny mute">Nothing saved for {d.host}. Check that address is right before you type a password there. <Link to={`/passwords?new=${encodeURIComponent(d.host)}`}>Save a sign-in for it</Link></span> : null}
    {!have.length && d.near?.map(n => <span key={n.name} className="tiny mute">{n.name} is saved for {n.hosts.join(', ')}, and this page is {d.host}, so it isn’t offered here. {n.manage ? <>If you know this address belongs to them too, <Link to="/passwords">add it to {n.name}</Link>.</> : 'If this address is right too, ask whoever shared it to add it.'}</span>)}
    {!can.length && late.length > 0 && <span className="tiny mute">{late.map(i => i.name).join(', ')} {late.length === 1 ? 'is' : 'are'} shared with you, but not open to you yet. Whoever shared {late.length === 1 ? 'it' : 'them'} has to press Give access in Passwords.</span>}
    {other.map(i => <span key={i.id} className="tiny mute">{i.name} is saved as another kind of sign-in. <Link to="/passwords">See it in Passwords</Link>, then take over and use it.</span>)}
    {said && <div role="status">{said}</div>}
  </div>;
}
