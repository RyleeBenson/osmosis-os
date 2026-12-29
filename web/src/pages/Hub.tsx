// The first screen of a company that started from sign-up (Rylee, 2026-12-23): one page of its own categories, with a card
// for each thing it made. Nothing it has no use for. Server: worker/src/ops/hub.ts.
//   /          the page. An owner can rename, move, add, resize, restyle and take off cards, build a tool or write a skill
//   /premade   "Can't think of anything? Try our premade options": everything ready-made, on its own screen
import { price } from '../../../worker/src/ops/currency';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { api } from '../api';
import { useMeta, dayLabel, isCrew, roleGroup } from '../ops';
import { Icon, Link, toast, toastErr, toastUndo, useRoute } from '../ui';
import { openAsk } from '../ask';
import { ToolCover } from './Builder';
import { noAi, NoAiLine } from '../aikey';
import { Art, hasArt, MarkIcon } from './HubArt';
import { Face } from './HubFace';
import { LOOK, ringOf } from '../room';
import { AGENT, PRODUCT } from '../../../worker/src/brand';
import type { Card } from '../../../worker/src/ops/hub';
import type { PageLook, Size, Style } from '../../../worker/src/ops/page';
import { colsOf, fit, lay, photoAt, place, SIZE, useHubLook, usePaper, type Spot } from '../hublook';
import { Screen } from '../screen';
import { fromCard } from '../grow';
import { HubEdit, type Draft } from './HubEdit';
import { Invite, mayShareAll, WhoButton } from '../access';

export interface Cat { id: string; name: string; cards: Card[] }
interface Need { text: string; to: string; kind?: string }
interface ConnectedSum { id: string; name: string; known: string; status: string; fresh: number; toolCount: number }
interface Page { on: boolean; look?: PageLook; owner: boolean; name: string; cats: Cat[]; hidden: Card[]; needs: Need[]; connected?: ConnectedSum[]; stoppedCount?: number; /** Their own arrangement, not the company's. */ mine?: true; arrange?: boolean; people?: number }
interface Match { kind: 'extend' | 'connected' | 'screen' | 'connect'; ref: string; title: string; why: string; to: string }

const cash = (n: unknown) => { const v = Number(n ?? 0); return `${v < 0 ? '-' : ''}${price(Math.abs(v))}`; };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
const ROLES = ['manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'];
const connLabel = (xs?: Card['connected']) => !xs?.length ? '' : xs.length === 1 ? `Uses ${xs[0].name}` : `${xs[0].name} +${xs.length - 1}`;

// ---------------- speech input (Web Speech API, push-to-talk) ----------------
function useSpeech(onText: (t: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<any>(null);
  const ok = typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  useEffect(() => () => { try { rec.current?.stop(); } catch { /* ignore */ } }, []);
  const toggle = () => {
    if (!ok) { toast('Voice typing isn’t available in this browser.'); return; }
    if (listening) { try { rec.current?.stop(); } catch { /* ignore */ } setListening(false); return; }
    try {
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const r = new SR();
      r.lang = navigator.language || 'en-CA';
      r.interimResults = false;
      r.maxAlternatives = 1;
      r.onresult = (e: any) => { const t = String(e.results?.[0]?.[0]?.transcript ?? '').trim(); if (t) onText(t); };
      r.onerror = () => { setListening(false); };
      r.onend = () => { setListening(false); };
      rec.current = r;
      setListening(true);
      r.start();
    } catch { setListening(false); toast('Could not start the microphone.'); }
  };
  return { listening, ok, toggle };
}
const MicSvg = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></svg>;
const DotsSvg = () => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.75" /><circle cx="12" cy="12" r="1.75" /><circle cx="19" cy="12" r="1.75" /></svg>;
const PlusSvg = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

// ---------------- the pictures on the cards ----------------
// Drawn from the company's own names, prices, dates and words, so no two companies have the same page.
export const lookOf = (c: Card) => c.look?.tone && c.kind !== 'build' ? c.look.tone : c.kind === 'screen' ? LOOK[c.to] ?? ringOf(c.title) : c.kind === 'conn' ? 'sky' : c.kind === 'skill' ? 'sun' : c.kind === 'dash' || c.kind === 'view' ? 'ink' : c.kind === 'build' ? 'making' : ringOf(c.title);

export function Cover({ c, sample, style = 'clean' }: { c: Card; sample?: boolean; style?: Style }) {
  const [bad, setBad] = useState(''), photo = c.look?.photo;
  const illustrated = style === 'illustrated';
  if (photo && bad !== photo && c.kind !== 'build') return <div className="hc-art hc-photo" aria-hidden="true"><img src={photoAt(photo)} alt="" draggable={false} onError={() => setBad(photo)} /></div>;
  if (c.cover) return <ToolCover at={c.cover} name={c.title} />;
  const xs = c.peek ?? [], look = lookOf(c), badge = connLabel(c.connected); let inside: ReactNode;
  if (c.kind === 'skill') inside = xs.length ? <div className="hc-steps">{xs.map((x, i) => <span key={i}><i>{i + 1}</i><b>{x.name}</b></span>)}</div> : <p className={`hc-say ${(c.line ?? '').length < 46 ? 'big' : (c.line ?? '').length < 100 ? 'mid' : ''}`}>{c.line}</p>;
  else if (c.kind === 'build') inside = c.pic ? <><img src={c.pic} alt="" draggable={false} /><p className="hc-now" role={c.state === 'building' ? 'status' : undefined}>{c.line}</p></> : <><span className={`hc-ring ${c.state ?? ''}`} /><p className="hc-now" role={c.state === 'building' ? 'status' : undefined}>{c.line}</p></>;
  else if (c.kind === 'conn') {
    const st = c.connected?.[0]?.status;
    inside = <div className="hc-conn"><div className="hc-conn-h"><span className={`cx-mono sm`} aria-hidden="true">{initials(c.title) || '•'}</span><span className={`cx-pill ${st === 'live' ? 'green' : st === 'signin' ? 'red' : 'gray'}`}>{st === 'live' ? 'Live' : st === 'signin' ? 'Sign in again' : 'Finish setup'}</span></div>
      <ul>{xs.slice(0, 3).map((x, i) => <li key={i}>{x.name}</li>)}</ul></div>;
  }
  else if (!xs.length) {
    const emptyHint = !sample && c.count === 0 ? (badge ? `Connect or sync via ${c.connected![0].name}` : 'Nothing in it yet') : '';
    inside = illustrated
      ? <>{hasArt(c.to) ? <Art to={c.to} illustrated /> : <span className="hc-word" aria-hidden="true">{c.title}</span>}{emptyHint && <span className="hc-none">{emptyHint}</span>}</>
      : <div className="hc-clean-empty"><span className="hc-ico-wrap">{hasArt(c.to) ? <Art to={c.to} /> : <span className="hc-ico-txt">{initials(c.title)}</span>}</span>
        {emptyHint && <span className="hc-empty-say">{emptyHint}</span>}
        {sample && c.line && <span className="hc-sample-line">{c.line}</span>}</div>;
  }
  else if (c.to === '/people') inside = <div className="hc-people">{xs.slice(0, 6).map((x, i) => <span key={i}><i>{initials(x.name)}</i><b>{x.name.split(' ')[0]}</b></span>)}</div>;
  else if (c.to === '/files') inside = <div className="hc-paper">{xs.slice(0, 5).map((x, i) => <span key={i}><b>{x.name}</b></span>)}</div>;
  else if (c.to === '/jobs' || xs[0].day) inside = <div className="hc-days">{xs.slice(0, 4).map((x, i) => <span key={i}><i>{x.day ? dayLabel(x.day, { day: 'numeric' }) : ''}</i><b>{x.name}</b><em>{x.day ? dayLabel(x.day, Date.parse(x.day) - Date.now() < 21 * 864e5 ? { weekday: 'long' } : { month: 'long' }) : 'No date yet'}</em></span>)}</div>;
  else if (xs.some(x => x.amount !== undefined && x.amount !== null)) inside = <div className={`hc-price ${xs.slice(0, 4).some(x => x.name.length > 22) ? 'long' : ''}`}>{xs.slice(0, 5).map((x, i) => <span key={i}><b>{x.name}</b><i /><em>{x.amount == null ? '' : cash(x.amount)}{x.amount != null && x.per ? <small> a {x.per}</small> : null}</em></span>)}</div>;
  else if (c.kind === 'dash' || c.kind === 'view') inside = <div className="hc-tiles">{xs.slice(0, 5).map((x, i) => <span key={i}><b>{x.name}</b></span>)}</div>;
  else { const long = xs.some(x => x.name.length > 15); const n = Math.min(xs.length, long ? 8 : 12), words = xs.some(x => x.name.length > 7), rows = Math.min(4, words && n <= 4 ? n : Math.ceil(n / (words ? 2 : 3))); inside = <div className={`hc-names ${long ? 'long' : n > 6 ? 'many' : ''}`} style={{ '--rows': rows, '--half': Math.ceil(n / 2) } as CSSProperties}>{xs.slice(0, n).map((x, i) => <span key={i}>{x.name}</span>)}</div>; }
  return <div className={`hc-art ${look} ${c.kind === 'conn' ? 'conn-card' : ''} ${!xs.length && !illustrated && c.kind === 'screen' ? 'is-empty' : ''}`} aria-hidden={c.kind === 'build' ? undefined : true}>{inside}</div>;
}
const STATE = { building: 'Being built', waiting: 'Waiting for you', stopped: 'Stopped', new: 'New, only you see it', next: 'Next in line' } as const;
const under = (c: Card) => c.online ? 'Online' : c.state ? STATE[c.state] : c.kind === 'skill' ? c.count ? `${c.count} steps` : 'Skill' : c.kind === 'conn' ? (c.count ? `${c.count} actions` : 'Connected') : c.count ? c.count.toLocaleString('en-CA') : '';

// ---------------- the page ----------------
let kept: { of: string; page: Page } | null = null;
export default function Hub() {
  const { meta, reload } = useMeta(), { go } = useRoute(), mine = [meta?.company.id, meta?.role, meta?.viewing].join();
  const [d, setD] = useState<Page | null>(kept?.of === mine ? kept.page : null), [err, setErr] = useState(''), [draft, setDraft] = useState<Draft | null>(null), [picked, setPicked] = useState(''), [just, setJust] = useState(false), [inviting, setInviting] = useState(false), edit = !!draft;
  const [make, setMake] = useState<null | { what: 'tool' | 'skill' | 'cat'; cat?: Cat; skill?: Card }>(null);
  const [addOpen, setAddOpen] = useState(false), [catMenu, setCatMenu] = useState(''), [trayOpen, setTrayOpen] = useState(false);
  const q = useRef<HTMLInputElement>(null), addRef = useRef<HTMLDivElement>(null);
  const load = () => api<Page>('/api/ops/hub').then(x => { kept = { of: mine, page: x }; setD(x); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const out = (e: PointerEvent) => { if (!addRef.current?.contains(e.target as Node)) setAddOpen(false); if (!(e.target as HTMLElement)?.closest?.('.hub-sec-add')) setCatMenu(''); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAddOpen(false); setCatMenu(''); } };
    addEventListener('pointerdown', out); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc); };
  }, []);
  const states = d?.cats.flatMap(x => x.cards.map(c => c.state)) ?? [], building = states.includes('building'), waits = !building && !!d?.owner && states.includes('next'), tried = useRef(false);
  useEffect(() => { if (!building || edit) return; const i = setInterval(load, 5000); return () => clearInterval(i); }, [building, edit]);
  useEffect(() => { if (!waits || tried.current) return; tried.current = true; api('/api/ops/hub/next', { method: 'POST', json: {} }).then(load).catch(() => {}); }, [waits]);
  const look = (draft ?? d)?.look ?? {};
  usePaper(look.paper ?? '');
  useHubLook(look);
  const speech = useSpeech(txt => { if (q.current) { q.current.value = q.current.value ? `${q.current.value} ${txt}` : txt; q.current.focus(); } });
  if (err && !d) return <div className="hub"><div className="empty"><h2>{err}</h2><button className="btn" onClick={load}>Try again</button></div></div>;
  if (!d || !meta) return <div className="hub" aria-busy="true" />;

  // Once there is somebody else here, what a person changes on their page is theirs unless they say it is for everyone.
  const arrange = d.arrange ?? d.owner, forMe = !d.owner || !!d.mine || !!d.people;
  const savePage = async (x: Draft, silent = false, me = !!d.mine) => {
    try {
      const next = await api<Page>('/api/ops/hub', { method: 'PUT', json: { ...(me ? { for: 'me' } : {}), cats: x.cats.map(y => ({ id: y.id, name: y.name, items: y.cards.map(c => c.ref) })), off: x.off.map(c => c.ref), look: x.look, cards: Object.fromEntries([...x.cats.flatMap(y => y.cards), ...x.off].filter(c => c.look).map(c => [c.ref, c.look])) } });
      kept = { of: mine, page: next }; setD(next); if (!silent) setDraft(null); reload(); return true;
    } catch (e: any) { toastErr(e.message); return false; }
  };
  const start = () => { setDraft({ cats: d.cats.map(x => ({ ...x, cards: [...x.cards] })), off: d.hidden, look: d.look ?? {} }); setPicked(''); setJust(forMe); };
  const toCompany = async () => { try { const next = await api<Page>('/api/ops/hub/mine/reset', { method: 'POST', json: {} }); kept = { of: mine, page: next }; setD(next); setDraft(null); } catch (e: any) { toastErr(e.message); } };
  const removeCard = async (c: Card) => {
    const prev: Draft = { cats: d.cats.map(x => ({ ...x, cards: [...x.cards] })), off: [...d.hidden], look: d.look ?? {} };
    const next: Draft = { ...prev, cats: prev.cats.map(x => ({ ...x, cards: x.cards.filter(y => y.ref !== c.ref) })), off: [...prev.off.filter(y => y.ref !== c.ref), c] };
    if (await savePage(next, true, forMe)) toastUndo(`${c.title} removed from ${forMe && d.owner ? 'your Home' : 'Home'}.`, () => { if (forMe && !d.mine) toCompany(); else savePage(prev, true, forMe); });
  };
  const resizeCard = async (c: Card, size: Size) => {
    const next: Draft = { cats: d.cats.map(x => ({ ...x, cards: x.cards.map(y => y.ref === c.ref ? { ...y, look: { ...y.look, size: y.look?.size === size ? undefined : size } } : y) })), off: [...d.hidden], look: d.look ?? {} };
    await savePage(next, true, forMe);
  };
  const dismissSetup = async () => {
    try { await api('/api/ops/hub/dismiss-setup', { method: 'POST', json: {} }); load(); } catch (e: any) { toastErr(e.message); }
  };
  const discardBuild = async (c: Card) => {
    const id = c.ref.slice(6);
    try { await api(`/api/ops/hub/builds/${encodeURIComponent(id)}/discard`, { method: 'POST', json: {} }); toast(`Discarded “${c.title}”`); load(); } catch (e: any) { toastErr(e.message); }
  };

  const title = look.title || d.name, style = look.style ?? 'clean';
  const stopped = d.cats.flatMap(x => x.cards.filter(c => c.state === 'stopped'));
  const activeCats = d.cats.map(x => ({ ...x, cards: x.cards.filter(c => c.state !== 'stopped') }));
  const totalActive = activeCats.reduce((k, x) => k + x.cards.length, 0);
  const list = d.owner ? activeCats.filter(x => x.cards.length || !['work', 'customers', 'team'].includes(x.id) || (totalActive === 0 && x.id === activeCats[0]?.id)) : activeCats;
  const crew = isCrew(meta.role), few = !edit && d.owner && !!meta.ai?.free && totalActive < 3, fresh = !edit && d.owner && !totalActive, begins = !crew && meta.role !== 'customer' && !meta.viewing;
  const defaultCat = activeCats[0] ?? d.cats[0];
  return <div className={`hub ${edit ? 'edit' : ''} ${look.corners === 'square' ? 'sq' : ''}`}>
    <header className="hub-top">
      {draft ? <input className="hub-title" value={look.title ?? d.name} maxLength={60} aria-label="What the page is called" placeholder={d.name} onChange={e => setDraft({ ...draft, look: { ...look, title: e.target.value } })} /> : <h1>{title}</h1>}
      {!edit && <div className="hub-do hub-actions">
        {mayShareAll(meta) && <button className="hub-quiet" onClick={() => setInviting(true)}>Invite someone</button>}
        {d.owner && <div className="hub-add-wrap" ref={addRef}>
          <button className="hub-add-btn" aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen(v => !v)}><PlusSvg /><span>Add</span></button>
          {addOpen && <div className="hb-menu hub-add-menu" role="menu">
            <button role="menuitem" onClick={() => { setAddOpen(false); setMake({ what: 'tool', cat: defaultCat }); }}>Build a tool</button>
            <button role="menuitem" onClick={() => { setAddOpen(false); setMake({ what: 'skill', cat: defaultCat }); }}>Create a skill</button>
            <button role="menuitem" onClick={() => { setAddOpen(false); setMake({ what: 'cat' }); }}>Build a category</button>
            <hr />
            <button role="menuitem" onClick={() => { setAddOpen(false); go('/premade'); }}>Premade screens</button>
            <button role="menuitem" onClick={() => { setAddOpen(false); go('/connections'); }}>Connect an app</button>
          </div>}
        </div>}
        {arrange && d.cats.some(x => x.cards.length) && <button className="hub-quiet" onClick={start}>Edit layout</button>}
      </div>}
    </header>
    {edit && d.owner && !!d.people && <div className="ax-scope"><span className="ax-seg" role="radiogroup" aria-label="Whose page">{([[true, 'Just my page'], [false, 'Everyone’s page']] as [boolean, string][]).map(([k, l]) => <label key={l} className={just === k ? 'on' : ''}><input type="radio" name="whose" checked={just === k} onChange={() => setJust(k)} />{l}</label>)}</span><span className="ax-note">{just ? 'Nobody else’s Home changes.' : 'Home changes for everyone who hasn’t set out their own.'}</span></div>}
    {edit && d.mine && <button className="ax-more" onClick={toCompany}>Go back to the company’s page</button>}
    {!edit && noAi(meta) && !few && <div className="hub-off"><NoAiLine /></div>}
    {!edit && !noAi(meta) && <form className="hub-ask" onSubmit={e => { e.preventDefault(); const v = q.current!.value.trim(); q.current!.value = ''; openAsk(v || undefined); }}>
      {Icon.spark}<input ref={q} aria-label={`Ask ${AGENT}`} placeholder={`Ask ${AGENT} about anything here`} />
      <button type="button" className={`hub-mic ${speech.listening ? 'on' : ''}`} aria-label={speech.listening ? 'Stop listening' : 'Speak your question'} aria-pressed={speech.listening} title="Voice input" onClick={speech.toggle}><MicSvg /></button>
      <button type="submit" aria-label="Ask"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h13M12.5 6l6 6-6 6" /></svg></button></form>}
    {!edit && d.needs.length > 0 && <nav className="hub-needs" aria-label="Waiting for you">{d.needs.map(x => <span key={x.text} className="hub-need"><Link to={x.to}>{x.text}</Link>{d.owner && x.kind === 'setup' && <button type="button" className="hub-need-x" aria-label={`Dismiss ${x.text}`} title="Dismiss" onClick={dismissSetup}>×</button>}</span>)}</nav>}
    {!edit && look.photo && <img className="hub-photo" src={photoAt(look.photo)} alt="" onError={e => e.currentTarget.remove()} />}
    {draft ? <HubEdit own={d.owner} d={draft} set={f => setDraft(x => x && f(x))} picked={picked} pick={setPicked} stop={() => setDraft(null)} done={() => savePage({ ...draft, look: { ...look, title: look.title?.trim() === d.name ? undefined : look.title } }, false, just)} />
      : (fresh ? activeCats.filter(x => !['work', 'customers', 'team'].includes(x.id)) : list).map(x => <section key={x.id} className="hub-cat" id={`c-${x.id}`} aria-label={x.name}>
        <div className="hub-h"><h2>{x.name}</h2>{d.owner && x.cards.length > 0 && <div className="hub-sec-add">
          <button className="hub-sec-plus" aria-label={`Add to ${x.name}`} aria-haspopup="menu" aria-expanded={catMenu === x.id} onClick={() => setCatMenu(m => m === x.id ? '' : x.id)}><PlusSvg /></button>
          {catMenu === x.id && <div className="hb-menu hub-sec-menu" role="menu">
            <button role="menuitem" onClick={() => { setCatMenu(''); setMake({ what: 'tool', cat: x }); }}>Build a tool</button>
            <button role="menuitem" onClick={() => { setCatMenu(''); setMake({ what: 'skill', cat: x }); }}>Create a skill</button>
            <button role="menuitem" onClick={() => { setCatMenu(''); go(`/premade?for=${encodeURIComponent(x.id)}`); }}>Add premade screen</button>
          </div>}
        </div>}</div>
        {x.cards.length ? <Grid cards={x.cards} cols={colsOf(look)} style={style} one={(c, cls, spot) => <One key={c.ref} c={c} fit={cls} spot={spot} style={style} act={arrange} begins={begins} share={mayShareAll(meta) ? load : undefined} open={() => setMake({ what: 'skill', skill: c })} onEdit={start} onResize={s => resizeCard(c, s)} onRemove={() => removeCard(c)} />} />
          : <Starts of={[{ icon: 'tool', name: 'Build a tool', line: `Say what it should do. ${AGENT} checks what you already have first.`, on: () => setMake({ what: 'tool', cat: x }) }, { icon: 'skill', name: 'Create a skill', line: `Save a rule ${AGENT} follows by himself.`, on: () => setMake({ what: 'skill', cat: x }) }]} />}
      </section>)}
    {fresh && !noAi(meta) && <section className="hub-cat hub-begin" aria-label="Set it up"><div className="hub-h"><h2>Make it yours</h2></div>
      <Starts big of={[{ icon: 'setup', name: `Set it up with ${AGENT}`, line: `Tell him about ${d.name} or drop in your files, and he sets this page up.`, on: () => go('/setup') }, { icon: 'tool', name: 'Build a tool', line: `Describe anything your business needs. ${AGENT} designs it, builds it and tests it.`, on: () => setMake({ what: 'tool', cat: defaultCat }) }, { icon: 'skill', name: 'Create a skill', line: `Teach ${AGENT} how something is done here.`, on: () => setMake({ what: 'skill', cat: defaultCat }) }]} /></section>}
    {(few || fresh || !edit && d.owner && !!meta.ai?.free && totalActive < 7) && <FreeStart more={totalActive > 0} off={noAi(meta)} style={style} cols={colsOf(look)} />}
    {few && noAi(meta) && <div className="hub-off"><NoAiLine fresh={!totalActive} /></div>}
    {!edit && d.owner && stopped.length > 0 && <section className="hub-tray" aria-label="Stopped builds and drafts">
      <button type="button" className="hub-tray-h" aria-expanded={trayOpen} onClick={() => setTrayOpen(v => !v)}><b>Stopped &amp; drafts</b><span>{stopped.length}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={trayOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg></button>
      {trayOpen && <ul className="hub-tray-l">{stopped.map(c => <li key={c.ref}><div className="hub-tray-t"><b>{c.title}</b><span>{c.line}</span></div><div className="hub-tray-a"><Link to={c.to} className="btn sm ghost">Resume</Link><button type="button" className="btn sm ghost" onClick={() => discardBuild(c)}>Discard</button></div></li>)}</ul>}
    </section>}
    {!d.owner && !list.length && <div className="empty"><h2>Nothing here for you yet</h2><p>{crew ? <Link to="/sheets">Open my day</Link> : 'An owner adds what you need, and it shows up here.'}</p></div>}
    {d.owner && !edit && <footer className="hub-end"><button className="hub-cat-new" onClick={() => setMake({ what: 'cat' })}>Build a category</button><Link to="/premade" className="hub-idea">Want something ready-made? <u>Browse premade options</u></Link></footer>}
    {inviting && <Invite done={x => { setInviting(false); if (x) load(); }} />}
    {make?.what === 'tool' && <MakeTool cat={make.cat!} done={x => { setMake(null); if (x) load(); }} />}
    {make?.what === 'skill' && <Skill cat={make.cat} skill={make.skill} owner={d.owner} done={x => { setMake(null); if (x) load(); }} />}
    {make?.what === 'cat' && <MakeCat done={async name => { if (!name) return setMake(null); if (await savePage({ off: d.hidden, look, cats: [...d.cats, { id: `hc-${crypto.randomUUID().slice(0, 8)}`, name, cards: [] }] })) { setMake(null); setTimeout(() => document.querySelector('.hub-end')?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 60); } }} />}
  </div>;
}

const FIRST_PICKS = ['/customers', '/jobs', '/quotes', '/invoices', '/files', '/people'];
/** The ways to begin, where there is nothing yet. */
function Starts({ of, big }: { of: { icon: string; name: string; line: string; on: () => void }[]; big?: boolean }) {
  return <div className={`hub-starts ${big ? 'big' : ''}`}>{of.map(x => <button key={x.name} onClick={x.on}><span className="hf-i" aria-hidden="true"><MarkIcon kind={x.icon} /></span><span><b>{x.name}</b><em>{x.line}</em></span></button>)}</div>;
}
function FreeStart({ more, off, style, cols }: { more: boolean; off: boolean; style: Style; cols: number }) {
  const { go } = useRoute(), [xs, setXs] = useState<Ready[] | null>(null), [busy, setBusy] = useState('');
  useEffect(() => { api<{ groups: { items: Ready[] }[] }>('/api/ops/hub/premade').then(r => { const all = r.groups.flatMap(g => g.items); setXs(FIRST_PICKS.map(to => all.find(x => x.ref === `screen:${to}`)).filter((x): x is Ready => !!x && !x.have)); }).catch(() => setXs([])); }, [more]);
  const pick = async (x: Ready) => { if (busy) return; setBusy(x.ref); try { go((await api<{ to: string }>('/api/ops/hub/add', { method: 'POST', json: { ref: x.ref, cat: '' } })).to); } catch (e: any) { toastErr(e.message); setBusy(''); } };
  if (xs && !xs.length) return null;
  return <section className="hub-cat hub-picks" aria-label={more ? 'Add another' : 'Start with one of these'} aria-busy={!xs}><div className="hub-h"><div><h2>{more ? 'Add another' : 'What do you want to start with?'}</h2>{!more && <p className="hub-picks-say">Pick one. It opens now and stays on this page.</p>}</div>{!more && off && <div className="hub-make"><Link to="/setup">Turn on {AGENT}, your AI</Link></div>}</div>
    {style === 'illustrated' ? <div className="hub-grid">{(xs ?? []).map(x => <button key={x.ref} className="hub-card screen" disabled={!!busy} onClick={() => pick(x)}><Cover sample style={style} c={ready(x)} /><span className="hub-name"><b>{x.title}</b><i>{busy === x.ref ? 'Opening' : ''}</i></span></button>)}</div>
      : <Grid cards={(xs ?? []).map(ready)} cols={cols} style={style} one={(c, cls, spot) => { const x = xs!.find(y => y.ref === c.ref)!; return <button key={c.ref} className={`hub-card screen ${cls}`} style={spot && place(spot)} disabled={!!busy} onClick={() => pick(x)}><Face c={{ ...c, count: 0 }} style={style} spot={spot} first under={busy === c.ref ? 'Opening' : undefined} /></button>; }} />}</section>;
}
const ready = (x: Ready): Card => ({ ref: x.ref, kind: x.ref.startsWith('screen:') ? 'screen' : 'tool', title: x.title, line: x.line, to: x.ref.slice(7), cover: x.cover, connected: x.connected });
function Grid({ cards, cols, style, one }: { cards: Card[]; cols: number; style: Style; one: (c: Card, cls: string, spot?: Spot) => ReactNode }) {
  const { own, at } = lay(cards, cols, style);
  return <div className={`hub-grid ${own}`}>{cards.map((c, i) => one(c, at[i].cls, at[i].spot))}</div>;
}
/** A card's menu opens from its button: down from the top of a card, up from the foot of a drawn one. On a phone the first card in a row
 *  can be narrower than the menu, and one near an edge of the screen has no room: the menu moves in, and the page moves to show it. */
function onScreen(el: HTMLElement | null) {
  const at = el?.offsetParent?.getBoundingClientRect(); if (!el || !at) return;
  const left = at.left + el.offsetLeft, top = at.top + el.offsetTop - 72, over = at.top + el.offsetTop + el.offsetHeight + 16 - innerHeight; if (left < 12) el.style.marginRight = `${left - 12}px`;
  const by = top < 0 ? top : over > 0 ? Math.min(over, top) : 0; if (by) scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function One({ c, fit, spot, style, act, begins, share, open, onEdit, onResize, onRemove }: { c: Card; fit: string; spot?: Spot; style: Style; act: boolean; begins: boolean; share?: () => void; open: () => void; onEdit: () => void; onResize: (s: Size) => void; onRemove: () => void }) {
  const [menu, setMenu] = useState(false), menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const out = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    addEventListener('pointerdown', out); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc); };
  }, [menu]);
  const badge = c.kind !== 'conn' ? connLabel(c.connected) : '';
  const drawn = style === 'illustrated', face = (title?: ReactNode, right?: ReactNode) => <Face c={c} style={style} spot={spot} first={begins} title={title} right={right} />;
  const goes = c.kind === 'skill' ? <button className="hub-go" onClick={open}>{c.title}</button> : <Link className="hub-go" to={c.to} onClick={e => fromCard(e.currentTarget.closest('.hub-card')!.firstElementChild as HTMLElement)}>{c.title}</Link>;
  const inside = !drawn ? face() : <><Cover c={c} style={style} /><span className={`hub-name ${act ? 'has-act' : ''}`}><span className="hub-nt"><b>{c.title}</b>{badge && <span className="hc-conn-tag">{badge}</span>}</span><i>{under(c)}</i></span></>;
  const cls = `hub-card ${c.kind} ${c.state ?? ''} ${fit}`;
  // For an owner a card says who can open it, and pressing that changes it. The card's own link covers the rest of it.
  const said = share && c.who ? <div className={cls} data-card={c.ref}>{!drawn ? face(goes, <WhoButton of={c.ref} title={c.title} who={c.who} changed={share} />) : <><Cover c={c} style={style} /><span className={`hub-name ${act ? 'has-act' : ''}`}><span className="hub-nt"><b>{goes}</b>{badge && <span className="hc-conn-tag">{badge}</span>}</span><WhoButton of={c.ref} title={c.title} who={c.who} changed={share} /></span></>}</div> : null;
  return <div className={`hub-slot ${fit} ${act && !drawn ? 'acts' : ''}`} style={spot && place(spot)}>
    {said ?? (c.kind === 'skill' ? <button className={cls} onClick={open}>{inside}</button> : <Link to={c.to} card={c.ref} onClick={e => fromCard(e.currentTarget.firstElementChild as HTMLElement)} className={cls}>{inside}</Link>)}
    {act && <div className={`hub-card-act ${menu ? 'open' : ''}`} ref={menuRef}>
      <button type="button" className="hub-card-more" aria-label={`Options for ${c.title}`} aria-haspopup="menu" aria-expanded={menu} onClick={e => { e.preventDefault(); e.stopPropagation(); setMenu(v => !v); }}><DotsSvg /></button>
      {menu && <div className="hb-menu hub-card-menu" role="menu" ref={onScreen}>
        <div className="hub-cm-lbl">Card size</div>
        <div className="hub-cm-sizes">{SIZE.map(([s, l]) => <button key={s} role="menuitem" className={c.look?.size === s ? 'on' : ''} onClick={() => { setMenu(false); onResize(s); }}>{l}</button>)}</div>
        <hr />
        <button role="menuitem" onClick={() => { setMenu(false); onEdit(); }}>Edit layout</button>
        <button role="menuitem" className="danger" onClick={() => { setMenu(false); onRemove(); }}>Remove from Home</button>
      </div>}
    </div>}
  </div>;
}

// ---------------- making something ----------------
const MATCH_LBL: Record<Match['kind'], string> = { extend: 'Extend existing', connected: 'Already connected', screen: 'Built-in screen', connect: 'Connect first' };
function MakeTool({ cat, done }: { cat: Cat; done: (made: boolean) => void }) {
  const { go } = useRoute(), { meta } = useMeta(), [ask, setAsk] = useState(''), [busy, setBusy] = useState(false), [matches, setMatches] = useState<Match[]>([]);
  useEffect(() => {
    const q = ask.trim();
    if (q.length < 4) { setMatches([]); return; }
    const t = setTimeout(() => {
      api<{ matches: Match[] }>(`/api/ops/hub/matches?q=${encodeURIComponent(q)}`).then(r => setMatches(r.matches ?? [])).catch(() => {});
    }, 220);
    return () => clearTimeout(t);
  }, [ask]);
  if ((meta?.settings as any)?.sandbox) return <Screen label="Build a tool" close={() => done(false)}><p className="mk-in-cat">{cat.name}</p><h2>{AGENT} builds these in your own workspace</h2><p className="mk-how">This is a practice one, wiped after a day. The premade ones all work here, and so do your own lists and skills.</p>
    <div className="mk-go"><Link to={`/premade?for=${cat.id}`} className="btn primary">Pick a premade one</Link></div></Screen>;
  if (meta?.ai?.free) return <Screen label="Build a tool" close={() => done(false)}><p className="mk-in-cat">{cat.name}</p><h2>Your own tools come with a plan</h2><p className="mk-how">Everything ready-made is yours on the free account. On a plan you describe anything your business needs, and {AGENT} designs it, builds it and tests it.</p>
    <div className="mk-go"><Link to={`/premade?for=${cat.id}`} className="btn primary">Pick a premade one</Link><Link to="/settings#billing">See the plans</Link></div></Screen>;
  const send = async () => { setBusy(true); try { const r = await api('/api/ops/builder/plan', { method: 'POST', json: { ask, then: 'build' } }); await api('/api/ops/hub/place', { method: 'POST', json: { ref: `build:${r.id}`, cat: cat.id } }); if (r.notice) toast(r.notice); done(true); } catch (e: any) { if (e.status === 402) go('/build'); toastErr(e.message); setBusy(false); } };
  return <Screen label="Build a tool" close={() => done(false)}><p className="mk-in-cat">{cat.name}</p><h2>What should it do?</h2>
    <textarea value={ask} onChange={e => setAsk(e.target.value)} rows={4} placeholder="Describe the workflow — we’ll check existing tools and connected apps first." onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ask.trim().length > 11) send(); }} />
    {matches.length > 0 && <div className="mk-matches" role="region" aria-label="Use what you already have">
      <div className="mk-mh">Before building from scratch</div>
      {matches.map(m => <Link key={`${m.kind}-${m.ref}`} to={m.to} className={`mk-match ${m.kind}`} onClick={() => done(false)}>
        <span className="mk-mtag">{MATCH_LBL[m.kind]}</span><div><b>{m.title}</b><p>{m.why}</p></div><span className="mk-mgo" aria-hidden="true">→</span>
      </Link>)}
    </div>}
    <div className="mk-go"><button className="btn primary" disabled={busy || ask.trim().length < 12} onClick={send}>{busy ? 'Starting' : matches.length ? 'Build new anyway' : 'Build it'}</button><Link to={`/premade?for=${cat.id}`}>Or pick a premade one</Link></div></Screen>;
}
function MakeCat({ done }: { done: (name: string) => void }) {
  const [name, setName] = useState('');
  return <Screen label="Build a category" close={() => done('')}><h2>What do you want to call it?</h2><form onSubmit={e => { e.preventDefault(); if (name.trim()) done(name.trim()); }}><input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="Anything you like" aria-label="Category name" /><div className="mk-go"><button className="btn primary" disabled={!name.trim()}>Add it</button></div></form></Screen>;
}
function Skill({ cat, skill, owner, done }: { cat?: Cat; skill?: Card; owner: boolean; done: (changed: boolean) => void }) {
  const [edit, setEdit] = useState(!skill), [name, setName] = useState(skill?.title ?? ''), [how, setHow] = useState(skill?.body ?? ''), [roles, setRoles] = useState<string[]>([]), [busy, setBusy] = useState(false), id = skill?.ref.slice(6);
  const save = async () => { setBusy(true); try { await api(`/api/ops/hub/skills${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', json: { name, how, ...(id ? {} : { cat: cat?.id, roles }) } }); toast(id ? 'Saved' : `${AGENT} knows it now`); done(true); } catch (e: any) { toastErr(e.message); setBusy(false); } };
  if (!edit) return <Screen label={name} close={() => done(false)}><h2>{name}</h2><p className="mk-how">{how}</p><div className="mk-go"><button className="btn primary" onClick={() => { done(false); openAsk(`Use our skill “${name}”. `); }}>Use it now</button>{owner && <button className="btn ghost" onClick={() => setEdit(true)}>Change it</button>}{owner && <button className="btn ghost" onClick={async () => { if (!confirm(`Remove “${name}”? ${AGENT} stops following it.`)) return; try { await api(`/api/ops/hub/skills/${id}`, { method: 'DELETE' }); done(true); } catch (e: any) { toastErr(e.message); } }}>Remove</button>}</div></Screen>;
  const allShared = ROLES.every(r => roles.includes(r));
  return <Screen label={id ? 'Change a skill' : 'Create a skill'} close={() => done(false)}>{cat && <p className="mk-in-cat">{cat.name}</p>}<h2>{id ? 'Change the skill' : `Teach ${AGENT} how you do it`}</h2>
    <p className="mk-sub">A skill is a rule {AGENT} follows automatically. A tool is a whole app of your own, on your records.</p>
    <input value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="Name it" aria-label="Name" /><textarea value={how} onChange={e => setHow(e.target.value)} rows={6} maxLength={6000} placeholder="Say how it’s done here, step by step. It follows this whenever someone asks for it." aria-label="How it is done" />
    {!id && <fieldset className="mk-who"><legend>Who can use it <span className="mk-who-state">({roles.length === 0 ? 'Owner only' : allShared ? 'Everyone' : `${roles.length} role${roles.length === 1 ? '' : 's'}`})</span> <button type="button" className="mk-who-all" onClick={() => setRoles(allShared ? [] : ROLES)}>{allShared ? 'Set to owner only' : 'Share with everyone'}</button></legend>{ROLES.map(r => <label key={r}><input type="checkbox" checked={roles.includes(r)} onChange={e => setRoles(e.target.checked ? [...roles, r] : roles.filter(x => x !== r))} />{roleGroup(r)}</label>)}</fieldset>}
    <div className="mk-go"><button className="btn primary" disabled={busy || !name.trim() || how.trim().length < 10} onClick={save}>{id ? 'Save' : 'Create it'}</button></div></Screen>;
}

// ---------------- the ready-made ones ----------------
interface Ready { ref: string; title: string; line: string; cover?: string; have: string; connected?: { id: string; name: string; known: string; status: string }[] }
export function Premade() {
  const { meta } = useMeta(), want = new URLSearchParams(location.search).get('for') ?? '', [d, setD] = useState<{ cats: { id: string; name: string }[]; connected?: ConnectedSum[]; groups: { id: string; name: string; items: Ready[] }[] } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [at, setAt] = useState('');
  const look: PageLook = (meta?.settings as any)?.hub?.look ?? {}, style = look.style ?? 'clean';
  usePaper(look.paper ?? '');
  useHubLook(look);
  const load = () => api('/api/ops/hub/premade').then(setD).catch(e => setErr(e.message)); useEffect(() => { load(); }, []);
  useEffect(() => { if (!d) return; const o = new IntersectionObserver(es => { const x = es.filter(e => e.isIntersecting)[0]; if (x) setAt(x.target.id); }, { rootMargin: '-20% 0px -70% 0px' }); document.querySelectorAll('.pre-g').forEach(x => o.observe(x)); return () => o.disconnect(); }, [d]);
  useEffect(() => { const n = document.querySelector<HTMLElement>('.pre-nav'), a = n?.querySelector<HTMLElement>('[aria-current]'); if (n && a) n.scrollTo({ left: a.offsetLeft - (n.clientWidth - a.offsetWidth) / 2, behavior: 'smooth' }); }, [at]);
  const add = async (x: Ready) => { setBusy(x.ref); try { await api('/api/ops/hub/add', { method: 'POST', json: { ref: x.ref, cat: want } }); toast(`${x.title} is on your page`); await load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } };
  if (err) return <div className="hub"><div className="empty"><h2>{err}</h2><Link to="/" className="btn">Home</Link></div></div>;
  return <div className="hub pre" aria-busy={!d}>
    <header className="hub-top"><h1>Premade options</h1></header><p className="pre-lead">Pick one and it’s on your page. Connected apps are highlighted so you never rebuild something twice.</p>
    {d && <nav className="pre-nav" aria-label="Kinds">{d.groups.map(g => <a key={g.id} href={`#g-${g.id}`} aria-current={at === `g-${g.id}` ? 'true' : undefined} onClick={e => { e.preventDefault(); document.getElementById(`g-${g.id}`)?.scrollIntoView({ behavior: 'smooth' }); }}>{g.name}</a>)}<Link to="/connections" className="pre-nav-cx">Connected apps</Link></nav>}
    {d?.groups.map(g => <section key={g.id} id={`g-${g.id}`} className="hub-cat pre-g" aria-label={g.name}><div className="hub-h"><h2>{g.name}</h2></div>
      {style !== 'illustrated' ? <Grid cards={g.items.map(ready)} cols={3} style={style} one={(c, cls, spot) => { const x = g.items.find(y => y.ref === c.ref)!; return <article key={c.ref} className={`hub-card ${x.cover ? 'tool' : 'screen'} ${cls}`} style={spot && place(spot)}><Face c={c} style={style} spot={spot} line right={x.have ? <Link to={x.have} className="btn ghost sm">Open</Link> : <button className="btn sm" disabled={!!busy} onClick={() => add(x)}>{busy === x.ref ? 'Adding' : 'Add'}</button>} /></article>; }} />
      : <div className="hub-grid">{g.items.map((x, i) => <article key={x.ref} className={`hub-card ${x.cover ? 'tool' : 'screen'} ${fit(g.items, i)}`}><Cover sample style={style} c={{ ref: x.ref, kind: 'screen', title: x.title, line: x.line, to: x.ref.slice(7), cover: x.cover, connected: x.connected }} />
        <div className="pre-b"><div><b>{x.title}</b>{!!x.connected?.length && <span className="pre-conn">Uses your {x.connected.map(c => c.name).join(', ')}</span>}<p>{x.line}</p></div>{x.have ? <Link to={x.have} className="btn ghost sm">Open</Link> : <button className="btn sm" disabled={!!busy} onClick={() => add(x)}>{busy === x.ref ? 'Adding' : 'Add'}</button>}</div></article>)}</div>}</section>)}
  </div>;
}

// ---------------- the bar over every other screen ----------------
export function HubBar({ sign, alerts, view }: { sign: () => void; alerts: ReactNode; view?: ReactNode }) {
  const { meta } = useMeta(), { path, go } = useRoute(), [open, setOpen] = useState(false), at = useRef<HTMLDivElement>(null), home = path === '/' || path === '/home', perms = meta?.permissions ?? [], [far, setFar] = useState(false);
  const look: PageLook | undefined = (meta?.settings as any)?.hub?.look;
  useHubLook(look);
  useEffect(() => { const s = () => setFar(scrollY > 40); s(); addEventListener('scroll', s, { passive: true }); return () => removeEventListener('scroll', s); }, []);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); }, o = (e: PointerEvent) => { if (!at.current?.contains(e.target as Node)) setOpen(false); }; addEventListener('keydown', k); addEventListener('pointerdown', o); return () => { removeEventListener('keydown', k); removeEventListener('pointerdown', o); }; }, []);
  const to = (l: string, label: ReactNode) => <button role="menuitem" onClick={() => go(l)}>{label}</button>;
  return <header className={`hb ${far ? 'far' : ''}`}><Link to="/" className="hb-home" aria-label={`${meta?.company.name}, home`}><img src="/logo.svg" alt="" />{!home && <><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg><b>{meta?.company.name}</b></>}</Link>
    <div className="hb-me" ref={at}><button className="hb-menu-btn" aria-haspopup="menu" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(x => !x)}>{alerts}<span className="hb-menu-lbl">Menu</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M4 8h16M4 16h16" /></svg></button>
      {open && <div className="hb-menu" role="menu">{perms.includes('alerts') && to('/alerts', <>Alerts{alerts}</>)}{to('/team', 'Messages')}{perms.includes('connect') && to('/connections', 'Connections')}{mayShareAll(meta) && to('/access', 'People and access')}{meta?.role === 'owner' && !meta.viewing && to('/setup', 'Setup assistant')}{to('/more', 'All screens')}<hr />{to('/settings', 'Settings')}{to('/help', 'Help')}{view}<button role="menuitem" onClick={sign}>Sign out</button></div>}</div></header>;
}
