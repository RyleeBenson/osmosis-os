// Who can open what, chosen where it comes up (Rylee, 2026-12-28): when somebody is invited, on a person, and on the thing itself.
//   Invite   who they are, then what they can open, then what they will see. Or invite now and choose later
//   Person   the same choice for somebody already here, and looking at it as them
//   Share    pressed on a card, a tool, a list or a dashboard: who can open this one
// The server decides and enforces all of it: worker/src/ops/share.ts, given.ts.
import { useEffect, useId, useRef, useState } from 'react';
import { api, setViewAs } from './api';
import { can, roleGroup, roleOne, useMeta } from './ops';
import { Link, toast, toastErr } from './ui';
import { Screen } from './screen';
import { Cover } from './pages/Hub';
import { CostWords, SUGGESTED, TIERS, useCost, teamChanged } from './tiers';
import type { Card } from '../../worker/src/ops/hub';

export type Level = 'look' | 'change';
type Kind = '' | 'same' | 'team' | 'customer' | 'outside';
export interface Pick { kind: Kind; partner: boolean; role: string; seat: string; all: boolean; things: Record<string, Level>; /** What each shared tool shows them that they can't open by themselves. */ inside: Record<string, string[]>; customer: string }
export interface Thing extends Card { outside: boolean }
export interface Mate { key: string; name: string; email: string; role: string; joined: boolean; me: boolean; customer_id: string | null; access: { partner?: true; all?: true; later?: true; things?: Record<string, Level>; inside?: Record<string, string[]> }; says: string; waiting: boolean; seat?: string }
export interface AccessData { people: Mate[]; things: Thing[]; customers: { id: string; name: string }[] }
/** Something a shared tool reads that they can't open by themselves. */
export interface Along { ref: string; name: string; personal: boolean; on: boolean; /** The tools that read it. */ by: string[]; /** Only ever for teammates. */ team?: true }
interface Seen { can: string[]; cant: string[]; cards: (Card & { level: Level })[]; screens: string[]; hidden: Card[]; along: Along[]; shut: string[]; free: boolean }

const ROLES: [string, string][] = [['manager', 'Projects, money and the people on them'], ['office', 'Customers, quotes, invoices and staff records'], ['sales', 'Customers, quotes and follow-ups'], ['dispatcher', 'Who does what and when'], ['supervisor', 'Their team’s day and hours'], ['field', 'Their own jobs, hours and photos']];
const KIND: Record<string, string> = { tool: 'Tool', list: 'List', view: 'View', dash: 'Dashboard', skill: 'Skill' };
export const first = (n: string) => n.split(/[\s@]/)[0] || 'them';
const blank = (x: Partial<Pick> = {}): Pick => ({ kind: '', partner: false, role: 'office', seat: '', all: false, things: {}, inside: {}, customer: '', ...x });
const pickOf = (m: Mate): Pick => blank({ kind: m.waiting ? '' : m.role === 'owner' ? 'same' : m.role !== 'customer' ? 'team' : m.customer_id ? 'customer' : 'outside', partner: !!m.access.partner, role: ['owner', 'customer'].includes(m.role) ? 'office' : m.role, seat: m.seat ?? '', all: !!m.access.all || !!m.access.partner, customer: m.customer_id ?? '',
  things: { ...m.access.things }, inside: { ...m.access.inside } });
/** What a choice is on the server. A move out of the team leaves behind what only a teammate can have. */
const bodyOf = (p: Pick, d: AccessData) => {
  const role = p.kind === 'same' ? 'owner' : p.kind === 'team' ? p.role : 'customer', out = role === 'customer', things = Object.fromEntries(Object.entries(p.things).filter(([r]) => !out || d.things.find(x => x.ref === r)?.outside).sort(([a], [b]) => a < b ? -1 : 1)), inside = Object.fromEntries(Object.entries(p.inside).filter(([r, v]) => v.length && (!out || things[r])).sort(([a], [b]) => a < b ? -1 : 1).map(([r, v]) => [r, [...v].sort()]));
  return { role, seat: out ? '' : p.seat || SUGGESTED[role], customer_id: p.kind === 'customer' ? p.customer || null : null, access: role === 'owner' ? (p.partner ? { partner: true } : p.all ? { all: true } : { things: Object.fromEntries(Object.entries(things).filter(([r]) => r.startsWith('dash:'))) }) : { ...(p.all && !out ? { all: true } : {}), things, inside } };
};
const ready = (p: Pick, d: AccessData) => p.kind === 'same' || p.kind === 'team' || p.kind === 'customer' && !!p.customer || p.kind === 'outside' && Object.keys(p.things).some(r => d.things.find(x => x.ref === r)?.outside);
export const loadAccess = async (): Promise<AccessData> => { const [a, m] = await Promise.all([api<AccessData>('/api/ops/access'), api('/api/ops/members').catch(() => null)]); const seat = new Map<string, string>([...(m?.members ?? []).map((x: any) => [`u:${x.id}`, x.seat]), ...(m?.invites ?? []).map((x: any) => [`e:${x.email}`, x.seat])]); return { ...a, people: a.people.map(p => ({ ...p, seat: seat.get(p.key) ?? '' })) }; };

// ---------------- choosing ----------------
/** A few answers side by side; one is always on. */
function Seg({ value, set, of, label, off }: { value: string; set: (v: string) => void; of: [string, string][]; label: string; off?: boolean }) {
  const name = useId();
  return <span className="ax-seg" role="radiogroup" aria-label={label}>{of.map(([k, l]) => <label key={k} className={value === k ? 'on' : ''}><input type="radio" name={name} checked={value === k} disabled={off} onChange={() => set(k)} />{l}</label>)}</span>;
}
const LEVELS = (kind: string): [string, string][] => kind === 'tool' || kind === 'list' ? [['', 'No'], ['look', 'Look'], ['change', 'Use it']] : [['', 'No'], ['look', 'Yes']];
function Things({ things, p, set, by }: { things: Thing[]; p: Pick; set: (p: Pick) => void; by: Set<string> }) {
  const [all, setAll] = useState(false), n = 6, few = things.length > n + 2 && !all, has = (r: string) => p.things[r] ?? '', on = (x: Thing) => !!has(x.ref), order = useRef(new Set(Object.keys(p.things).filter(has))), xs = [...things].sort((a, b) => Number(order.current.has(b.ref)) - Number(order.current.has(a.ref)));
  const put = (ref: string, l: string) => { const t = { ...p.things }; if (l) t[ref] = l as Level; else delete t[ref]; set({ ...p, things: t }); };
  if (!things.length) return <p className="ax-note">You haven’t made any tools or lists yet. Come back here once you have, or share one from its card.</p>;
  return <div className="ax-things">{(few ? xs.filter((x, i) => i < n || on(x)) : xs).map(x => <div key={x.ref} className={on(x) ? 'on' : ''}><span><b>{x.title}</b><i>{KIND[x.kind]}</i></span>
    {by.has(x.ref) && !on(x) ? <em>{p.all ? 'Included' : 'Comes with the role'}</em> : <Seg label={x.title} of={LEVELS(x.kind)} value={LEVELS(x.kind).length === 2 && on(x) ? 'look' : has(x.ref)} set={l => put(x.ref, l)} />}</div>)}
    {few && <button type="button" className="ax-more" onClick={() => setAll(true)}>Show all {things.length}</button>}</div>;
}
/** What a shared tool reads. Unticked, that part of it stays empty for them. */
function Inside({ of, on, set }: { of: { ref: string; name: string; personal: boolean; team?: true }[]; on: (ref: string) => boolean; set: (ref: string, y: boolean) => void }) {
  return <div className="mk-who">{of.map(x => <label key={x.ref}><input type="checkbox" checked={on(x.ref)} onChange={e => set(x.ref, e.target.checked)} />{x.name}{x.ref === 'core:price_book' ? <span className="ax-note">your standard prices</span> : x.ref === 'saved' ? <span className="ax-note">they always see what they typed themselves</span> : x.ref.startsWith('core:') ? <span className="ax-note">{x.team ? 'all of them, for teammates only' : 'all of them'}</span> : x.personal && <span className="ax-note">holds personal details</span>}</label>)}<p className="ax-note">Without {of.length > 1 ? 'these' : 'this'}, that part stays empty for them.</p></div>;
}
function Choose({ d, p, set, name, seen }: { d: AccessData; p: Pick; set: (p: Pick) => void; name: string; seen: Seen | null }) {
  const { meta } = useMeta(), who = name ? first(name) : 'They', group = useId(), by = new Set(p.kind === 'team' ? (seen?.cards ?? []).map(x => x.ref) : []), out = d.things.filter(x => x.outside), staff = p.kind === 'same' || p.kind === 'team', role = p.kind === 'same' ? 'owner' : p.role;
  const kinds: [Kind, string, string][] = [['same', 'Same as me', 'Everything you see, your dashboards and tools included'], ['team', 'On the team', 'What their work needs, and anything else you add'], ['customer', 'A customer', 'Only their own quotes, invoices and jobs. No charge'], ['outside', 'Someone outside', 'Only the one or two things you pick. No charge']];
  return <div className="ax-pick">
    <div className="ax-kinds" role="radiogroup" aria-label="How they join">{kinds.map(([k, t, s]) => <label key={k} className={p.kind === k ? 'on' : ''}><input type="radio" name={group} checked={p.kind === k} onChange={() => set({ ...p, kind: k, all: k === 'same' || p.kind !== 'same' && p.all })} /><b>{t}</b><span>{s}</span></label>)}</div>
    {p.kind === 'same' && <section><h3>Billing and people too?</h3><Seg label="Billing and people too" value={p.partner ? 'no' : 'yes'} set={v => set({ ...p, partner: v === 'no' })} of={[['yes', 'Yes, exactly like me'], ['no', 'No, just what I see']]} />
      <p className="ax-note">{p.partner ? 'They see and change everything in the business. The plan, the card, who is on the team and closing the workspace stay with you.' : 'They can change the plan and the card, add and remove people, you included, and close the workspace.'}</p>
      {!p.partner && d.things.some(x => x.kind === 'dash') && <><h3>Your dashboards too?</h3><Seg label="Your dashboards too" value={p.all ? 'all' : ''} set={v => set({ ...p, all: v === 'all' })} of={[['all', 'Yes, all of them'], ['', 'Only ones I share']]} /></>}</section>}
    {p.kind === 'team' && <><section><h3>Their work</h3><div className="ax-roles" role="radiogroup" aria-label="Their work">{ROLES.map(([k, s]) => <label key={k} className={p.role === k ? 'on' : ''}><input type="radio" name={`${group}r`} checked={p.role === k} onChange={() => set({ ...p, role: k, seat: '' })} /><b>{roleOne(k)}</b><span>{s}</span></label>)}</div></section>
      <section><h3>What you’ve built</h3><Seg label="What you’ve built" value={p.all ? 'all' : ''} set={v => set({ ...p, all: v === 'all' })} of={[['all', 'All of it, new things too'], ['', 'Only what I pick']]} />{!p.all && <Things things={d.things} p={p} set={set} by={by} />}</section></>}
    {p.kind === 'customer' && <section><h3>Which customer?</h3><select className="select" aria-label="Which customer" value={p.customer} onChange={e => set({ ...p, customer: e.target.value })}><option value="">Pick one</option>{d.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{!d.customers.length && <p className="ax-note"><Link to="/customers">Add the customer</Link> first, or pick “Someone outside”.</p>}</section>}
    {(p.kind === 'customer' || p.kind === 'outside') && <section><h3>{p.kind === 'customer' ? 'Anything else?' : 'What to share'}</h3><Things things={out} p={p} set={set} by={by} /></section>}
    {p.kind !== 'same' && !!p.kind && !!seen?.along.length && <section className="ax-in"><h3>Show what’s in {seen.cards.filter(x => x.kind === 'tool' || x.kind === 'view').length > 1 ? 'them' : 'it'}?</h3><Inside of={seen.along} on={r => held(p, seen.along.find(x => x.ref === r)!)} set={(r, y) => set(put(p, seen.along.filter(x => x.ref === r), y))} /></section>}
    {staff && !meta?.ai?.free && <section><h3>Their plan</h3><Seg label="Their plan" value={p.seat || SUGGESTED[role]} set={v => set({ ...p, seat: v })} of={TIERS.map(([k, l]) => [k, l])} /><p className="ax-note">{TIERS.find(([k]) => k === (p.seat || SUGGESTED[role]))?.[2]}. It never changes what they can see.</p></section>}
  </div>;
}
/** What the server says they would see, asked again as the choice changes. An answer to an older choice is dropped. */
function useSeen(d: AccessData | null, p: Pick) {
  const [x, setX] = useState<{ of: string; seen: Seen | null }>({ of: '', seen: null }), body = d && p.kind ? JSON.stringify((({ role, access, customer_id }) => ({ role, access, customer_id }))(bodyOf(p, d))) : '', last = useRef('');
  useEffect(() => { last.current = body; if (!body) return; const t = setTimeout(() => api<Seen>('/api/ops/access/preview', { method: 'POST', json: JSON.parse(body) }).then(seen => { if (last.current === body) setX({ of: body, seen }); }).catch(() => {}), 120); return () => clearTimeout(t); }, [body]);
  return { seen: body ? x.seen : null, fresh: x.of === body };
}
/** On a phone what they will see is below the choices, so the foot has a way down to it. */
const look = () => document.querySelector('.ax-see')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
const held = (p: Pick, x: Along) => x.by.every(by => p.inside[by]?.includes(x.ref));
const put = (p: Pick, xs: Along[], on: boolean): Pick => { const inside = { ...p.inside }; for (const x of xs) for (const by of x.by) { const rest = (inside[by] ?? []).filter(r => r !== x.ref); inside[by] = on ? [...rest, x.ref] : rest; } return { ...p, inside }; };
/** A tool newly picked comes with the lists it needs ticked, except ones about people, customers or money. What was decided before stays. */
function useInside(p: Pick, set: (f: (p: Pick) => Pick) => void, seen: Seen | null, fresh: boolean, settled: boolean) {
  const met = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!seen || !fresh) return; const first = !met.current; met.current ??= new Set(); const pairs = seen.along.flatMap(x => x.by.map(by => ({ ...x, by: [by], key: `${by} ${x.ref}` }))), now = new Set(pairs.map(x => x.key)), add = pairs.filter(x => !met.current!.has(x.key) && !(first && settled) && !x.personal && !held(p, x)), gone = Object.entries(p.inside).some(([by, v]) => v.some(r => !now.has(`${by} ${r}`)));
    for (const r of [...met.current]) if (!now.has(r)) met.current.delete(r); for (const r of now) met.current.add(r);
    if (add.length || gone) set(q => put({ ...q, inside: Object.fromEntries(Object.entries(q.inside).map(([by, v]) => [by, v.filter(r => now.has(`${by} ${r}`))])) }, add, true));
  }, [seen, fresh]);
}
function Sees({ name, seen, fresh, kind }: { name: string; seen: Seen | null; fresh: boolean; kind: Kind }) {
  const [all, setAll] = useState(false), n = 6;
  if (!kind) return <aside className="ax-see none"><p>Pick how they join, and what they’ll see shows up here.</p></aside>;
  if (!seen) return <aside className="ax-see" aria-busy="true" />;
  const more = seen.cards.length - n;
  return <aside className={`ax-see ${fresh ? '' : 'old'}`} aria-label="What they will see"><h3>{name ? `${first(name)} will see` : 'They’ll see'}</h3>
    {seen.cards.length > 0 && <div className="ax-cards">{(all ? seen.cards : seen.cards.slice(0, n)).map(c => <div key={c.ref} className={`hub-card ${c.kind}`}><Cover sample c={c as Card} /><b>{c.title}</b>{c.level === 'look' && kind !== 'same' && (c.kind === 'tool' || c.kind === 'list') && <i>Look only</i>}</div>)}</div>}
    {more > 0 && !all && <button type="button" className="ax-more" onClick={() => setAll(true)}>and {more} more</button>}
    {!seen.cards.length && kind === 'outside' && <p className="ax-note">Nothing yet. Pick at least one thing.</p>}
    <ul className="ax-yes">{seen.can.map(x => <li key={x}>{x}</li>)}{seen.along.some(x => x.on) && <li>Inside {seen.cards.length > 1 ? 'those' : 'it'}: {seen.along.filter(x => x.on).map(x => x.name).join(', ')}</li>}</ul>
    {seen.cant.length > 0 && <><h4>Not</h4><ul className="ax-no">{[...seen.along.filter(x => !x.on).map(x => x.name), ...seen.shut].length > 0 && <li>Inside {seen.cards.length > 1 ? 'those' : 'it'}: {[...seen.along.filter(x => !x.on).map(x => x.name), ...seen.shut].join(', ')}</li>}{seen.cant.map(x => <li key={x}>{x}</li>)}{seen.hidden.length > 0 && (kind === 'team' || kind === 'same') && <li>{seen.hidden.slice(0, 4).map(x => x.title).join(', ')}{seen.hidden.length > 4 ? ` and ${seen.hidden.length - 4} more of yours` : ''}</li>}</ul></>}
  </aside>;
}
const Money = ({ x, joins }: { x: { id?: string; role: string; seat: string }[]; joins?: boolean }) => { const c = useCost(x); return <p className="ax-cost" aria-live="polite"><CostWords cost={c.cost} err={c.err} joins={joins} /></p>; };
const suggest = async (about: string, d: AccessData, was: Pick) => {
  const r = await api('/api/ops/access/suggest', { method: 'POST', json: { about } }), named = r.kind === 'customer' ? d.customers.find(c => about.toLowerCase().includes(c.name.toLowerCase())) : undefined;
  return { why: r.why as string, p: { ...was, kind: r.kind === 'partner' ? 'same' : r.kind, partner: r.kind === 'partner', role: r.kind === 'team' ? r.role : was.role, all: r.kind === 'same' || r.kind === 'partner', seat: '', things: r.things, customer: named?.id ?? '' } as Pick };
};

// ---------------- inviting ----------------
/** give: opened from one thing's Share, so that thing is already picked. */
export function Invite({ done, give }: { done: (sent: boolean) => void; give?: string }) {
  const { meta } = useMeta(), [d, setD] = useState<AccessData | null>(null), [err, setErr] = useState(''), [name, setName] = useState(''), [email, setEmail] = useState(''), [about, setAbout] = useState(''), [step, setStep] = useState<1 | 2>(1), [why, setWhy] = useState(''), [busy, setBusy] = useState(''), [p, setP] = useState<Pick>(blank(give ? { kind: 'outside', things: { [give]: 'look' } } : {}));
  useEffect(() => { loadAccess().then(setD).catch(e => setErr(e.message)); }, []);
  const { seen, fresh } = useSeen(step === 2 ? d : null, p); useInside(p, setP, seen, fresh, false);
  const ok = /^\S+@\S+\.\S+$/.test(email.trim()), b = d && p.kind ? bodyOf(p, d) : null, him = name || email.split('@')[0], thing = give && d?.things.find(x => x.ref === give);
  const next = async () => { if (!ok || !d) return; if (about.trim().length > 2) { setBusy('ask'); try { const r = await suggest(about, d, p); setP(give ? { ...r.p, things: { [give]: 'look', ...r.p.things } } : r.p); setWhy(r.why); } catch (e: any) { toastErr(e.message); } setBusy(''); } setStep(2); };
  const send = async (later: boolean) => {
    if (!b && !later) return; setBusy(later ? 'later' : 'send');
    try { await api('/api/ops/members/invite', { method: 'POST', json: { email: email.trim(), name: name.trim(), ...(later ? { role: 'customer', access: { later: true, ...(about.trim() ? { about: about.trim() } : {}) } } : b) } }); toast(later ? `${first(him)} is invited. They can’t open anything until you choose.` : `${first(him)} is invited.`); teamChanged(); done(true); } catch (e: any) { toastErr(e.message); setBusy(''); }
  };
  if (err) return <Screen label="Invite someone" close={() => done(false)}><h2>{err}</h2></Screen>;
  if (step === 1) return <Screen label="Invite someone" close={() => done(false)}><h2>{thing ? `Share ${thing.title} with someone new` : 'Who are you inviting?'}</h2>
    <form className="ax-first" onSubmit={e => { e.preventDefault(); next(); }}><div className="ax-two"><input value={name} onChange={e => setName(e.target.value)} placeholder="Name" aria-label="Name" autoComplete="off" maxLength={80} /><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" aria-label="Email" autoComplete="off" required /></div>
      <textarea value={about} rows={3} maxLength={300} onChange={e => setAbout(e.target.value)} aria-label="Who they are to you" placeholder={`Who are they to you? “My business partner, should see everything I can.” “Does our invoicing.” “A customer who needs the quote form.”`} />
      <div className="mk-go"><button className="btn primary" disabled={!ok || !d || !!busy}>{busy === 'ask' ? 'Working it out' : 'Choose what they see'}</button><button type="button" className="ax-quiet" disabled={!ok || !!busy} onClick={() => send(true)}>{busy === 'later' ? 'Sending' : 'Invite now, choose later'}</button></div>
      <p className="ax-note">Nothing is sent until you’ve seen what they’ll see. “Choose later” sends the invite now; they can’t open anything, and it costs nothing, until you choose.</p></form></Screen>;
  return <Screen label={`What ${him} can open`} close={() => done(false)}><div className="ax-head"><h2>What can {first(him)} open?</h2>{why && <p>{why} Change anything you like.</p>}</div>
    <div className="ax"><Choose d={d!} p={p} set={x => { if (x.kind !== p.kind) setWhy(''); setP(x); }} name={him} seen={seen} /><Sees name={him} seen={seen} fresh={fresh} kind={p.kind} /></div>
    <footer className="ax-foot">{b && b.role !== 'customer' && !meta?.ai?.free ? <Money x={[{ role: b.role, seat: b.seat }]} joins /> : <p className="ax-cost">{b ? 'No charge, and no plan needed. They sign in with their email.' : ''}</p>}<div className="mk-go"><button className="ax-quiet" onClick={() => setStep(1)}>Back</button><button type="button" className="ax-quiet ax-peek" onClick={look}>Preview</button><button className="btn primary" disabled={!!busy || !b || !ready(p, d!)} onClick={() => send(false)}>{busy ? 'Sending' : `Invite ${first(him)}`}</button></div></footer></Screen>;
}

// ---------------- one person ----------------
export function Person({ m, d, done }: { m: Mate; d: AccessData; done: (changed: boolean) => void }) {
  const { meta } = useMeta(), was = useRef(pickOf(m)), [p, setP] = useState(was.current), [about, setAbout] = useState((m.access as any).about ?? ''), [why, setWhy] = useState(''), [busy, setBusy] = useState(''), [sure, setSure] = useState(false), { seen, fresh } = useSeen(d, p); useInside(p, setP, seen, fresh, !m.waiting);
  const b = p.kind ? bodyOf(p, d) : null, same = !!b && !m.waiting && JSON.stringify(b) === JSON.stringify(bodyOf(was.current, d)), who = first(m.name), bill = !!b && (b.role === 'customer') !== (m.role === 'customer') || !!b && b.role !== 'customer' && b.seat !== m.seat;
  const run = async (what: string, f: () => Promise<unknown>, say: string) => { setBusy(what); try { await f(); toast(say); teamChanged(); done(true); } catch (e: any) { toastErr(e.message); setBusy(''); } };
  const save = () => run('save', () => m.joined ? api(`/api/ops/members/${m.key.slice(2)}`, { method: 'PATCH', json: { ...b, ...(b!.role === 'customer' ? { seat: undefined } : {}) } }) : api('/api/ops/members/invite', { method: 'POST', json: { email: m.email, name: m.name === m.email ? '' : m.name, ...b, quiet: true } }), `Saved. ${who} ${m.joined ? 'sees it the next time they open a page' : 'gets this when they join'}.`);
  return <Screen label={`What ${m.name} can open`} close={() => done(false)}><div className="ax-head"><h2>What can {who} open?</h2><p>{m.name === m.email ? '' : `${m.email}${m.joined ? '' : '. '}`}{m.joined ? '' : 'Invited, hasn’t joined yet. '}{why && `${why} Change anything you like.`}</p></div>
    {m.waiting && !p.kind && <form className="ax-say" onSubmit={async e => { e.preventDefault(); if (about.trim().length < 3) return; setBusy('ask'); try { const r = await suggest(about, d, p); setP(r.p); setWhy(r.why); } catch (x: any) { toastErr(x.message); } setBusy(''); }}><input value={about} maxLength={300} onChange={e => setAbout(e.target.value)} placeholder={`Who is ${who} to you?`} aria-label={`Who is ${who} to you?`} /><button className="btn" disabled={about.trim().length < 3 || !!busy}>{busy === 'ask' ? 'Working it out' : 'Suggest it'}</button></form>}
    <div className="ax"><Choose d={d} p={p} set={setP} name={m.name} seen={seen} /><Sees name={m.name} seen={seen} fresh={fresh} kind={p.kind} /></div>
    <footer className="ax-foot">{b && bill && !same && !meta?.ai?.free ? <Money x={[{ ...(m.joined ? { id: m.key.slice(2) } : {}), role: b.role, seat: b.seat }]} joins={!m.joined} /> : <p className="ax-cost" />}
      <div className="mk-go">{sure ? <><span>{m.joined ? `Take ${who} off? They can’t open anything from that moment. What they did stays.` : `Take the invite back?`}</span><button className="ax-quiet" onClick={() => setSure(false)}>Keep</button><button className="btn danger" disabled={!!busy} onClick={() => run('off', () => m.joined ? api(`/api/ops/members/${m.key.slice(2)}`, { method: 'DELETE' }) : api(`/api/ops/members/invite/${encodeURIComponent(m.email)}`, { method: 'DELETE' }), m.joined ? `${who} is off the team.` : 'Invite taken back.')}>{m.joined ? 'Take off' : 'Take it back'}</button></>
        : <><button className="ax-quiet" onClick={() => setSure(true)}>{m.joined ? 'Take off the team' : 'Take the invite back'}</button>{m.role !== 'owner' && !m.waiting && <button className="ax-quiet" onClick={() => setViewAs({ role: m.role, member: m.key, label: m.name })}>See it as {who}</button>}<button className="btn primary" disabled={!!busy || !b || same || !ready(p, d)} onClick={save}>{busy === 'save' ? 'Saving' : 'Save'}</button></>}</div></footer></Screen>;
}

// ---------------- one thing ----------------
interface Sheet { ref: string; kind: string; title: string; ready: boolean; as: 'owner' | 'maker'; me: string; roles: string[]; choices: string[]; outside: boolean; people: { key: string; name: string; role: string; joined: boolean; email?: string; later?: boolean; why: string; level: Level | null }[]; lists: { id: string; name: string; personal: boolean; roles: string[]; on: boolean }[]; lend: Along[]; core: string[]; feeds: string[]; keeps: boolean; saved?: boolean }
const WHY: Record<string, string> = { owner: 'Opens everything', maker: 'Made it', above: 'Works above whoever made it', all: 'Opens everything you’ve built' };
export function Share({ of, done }: { of: string; done: (changed: boolean) => void }) {
  const [s, setS] = useState<Sheet | null>(null), [err, setErr] = useState(''), [roles, setRoles] = useState<string[]>([]), [ppl, setPpl] = useState<Record<string, Level | ''>>({}), [skip, setSkip] = useState<Record<string, boolean>>({}), [busy, setBusy] = useState(false), [fresh, setFresh] = useState(false);
  useEffect(() => { api<Sheet>(`/api/ops/share/${encodeURIComponent(of)}`).then(x => { setS(x); setRoles(x.roles); setSkip(Object.fromEntries([...x.lists.map(l => [l.id, !l.on]), ...x.lend.map(l => [l.ref, !l.on]), ['saved', !x.saved]])); }).catch(e => setErr(e.message)); }, [of]);
  if (fresh) return <Invite give={of} done={x => { setFresh(false); if (x) done(true); }} />;
  if (err || !s) return <Screen label="Who can open this" close={() => done(false)}>{err ? <h2>{err}</h2> : <span className="spinner" />}</Screen>;
  const turned = s.lists.some(l => skip[l.id] === l.on) || s.lend.some(l => skip[l.ref] === l.on) || s.saved !== undefined && skip.saved === s.saved, guests = s.people.some(x => x.role === 'customer' && (ppl[x.key] ?? (x.why === 'given' ? x.level : ''))), now = (x: Sheet['people'][0]) => ppl[x.key] ?? (x.why === 'given' ? x.level ?? '' : ''), changed = turned || Object.keys(ppl).length > 0 || JSON.stringify([...roles].sort()) !== JSON.stringify([...s.roles].sort()), others = s.people.filter(x => x.key !== s.me), named = others.some(x => now(x)), some = roles.length > 0 || others.some(x => now(x));
  const save = async () => { setBusy(true); try { await api(`/api/ops/share/${encodeURIComponent(of)}`, { method: 'PUT', json: { roles, people: Object.fromEntries(Object.entries(ppl).map(([k, v]) => [k, v || null])), with: s.lists.filter(l => !skip[l.id]).map(l => l.id), ...(s.as === 'owner' ? { lend: s.lend.filter(l => !skip[l.ref]).map(l => l.ref), ...(s.saved !== undefined ? { saved: !skip.saved } : {}) } : {}) } }); toast('Saved'); done(true); } catch (e: any) { toastErr(e.message); setBusy(false); } };
  const what = s.kind === 'dash' ? 'dashboard' : s.kind;
  return <Screen label={`Who can open ${s.title}`} close={() => done(false)}><p className="mk-in-cat">{KIND[s.kind]}</p><h2>Who can open {s.title}?</h2>
    {!s.ready ? <><p className="mk-how">It isn’t published yet, so only owners can open it.</p><div className="mk-go"><Link to={`/tools/${s.ref.slice(5)}?change`} className="btn primary">Look at it and publish</Link></div></> : <>
      <div className="ax-people">{others.length ? others.map(x => { const role = x.role !== 'customer' && x.role !== 'owner' && roles.includes(x.role), fixed = WHY[x.why] ?? (role && !now(x) ? `All ${roleGroup(x.role).toLowerCase()} can` : ''); return <div key={x.key}><span className="ax-av" aria-hidden="true">{x.name.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase()).join('')}</span><span><b>{x.name}</b><i>{x.later ? 'You haven’t chosen what they see' : x.role === 'customer' ? 'Outside your team' : roleOne(x.role)}{x.joined ? '' : ', invited'}</i></span>{fixed ? <em>{fixed}</em> : <Seg label={x.name} value={LEVELS(s.kind).length === 2 && now(x) ? 'look' : now(x)} of={LEVELS(s.kind)} set={v => setPpl({ ...ppl, [x.key]: v as Level | '' })} />}</div>; }) : <p className="ax-note">Nobody else is here yet.</p>}
        {s.as === 'owner' && <button className="ax-more" onClick={() => setFresh(true)}>Someone who isn’t here yet</button>}</div>
      <fieldset className="mk-who"><legend>{s.kind === 'dash' ? 'Or everyone in one role' : 'Or everyone in a role, new people too'}</legend>{s.choices.map(r => <label key={r}><input type="checkbox" checked={roles.includes(r)} onChange={e => setRoles(e.target.checked ? s.kind === 'dash' ? [r] : [...roles, r] : roles.filter(y => y !== r))} />{roleGroup(r)}</label>)}</fieldset>
      {some && s.lists.length > 0 && <fieldset className="mk-who"><legend>It shows what’s in {s.lists.length > 1 ? 'these lists' : 'this list'}. Let them see {s.lists.length > 1 ? 'them' : 'it'} there?</legend>{s.lists.map(l => <label key={l.id}><input type="checkbox" checked={!skip[l.id]} onChange={e => setSkip({ ...skip, [l.id]: !e.target.checked })} />{l.name}{l.personal && <span className="ax-note">holds personal details</span>}</label>)}</fieldset>}
      {named && s.lend.length > 0 && <fieldset className="mk-who"><legend>It also reads {s.lend.length > 1 ? 'these' : 'this'}. Show {s.lend.length > 1 ? 'them' : 'it'} to the people you picked?</legend><Inside of={s.lend} on={r => !skip[r]} set={(r, y) => setSkip({ ...skip, [r]: !y })} /></fieldset>}
      {guests && s.saved !== undefined && <fieldset className="mk-who"><legend>It keeps what people type into it. People outside your team see only their own. Show them your team’s too?</legend><label><input type="checkbox" checked={!skip.saved} onChange={e => setSkip({ ...skip, saved: !e.target.checked })} />What your team typed into it</label></fieldset>}
      {some && <p className="ax-note">{s.core.length > 0 && `It also reads ${s.core.join(', ').toLowerCase()}: those parts stay empty for people whose role doesn’t open them. `}{s.keeps && `Teammates who can open this ${what} see what others typed in it. `}{guests && s.kind === 'list' && 'People outside your team see every row in this list. '}{s.feeds.length > 0 && `It shows what comes back from ${s.feeds.join(' and ')}. `}{roles.length > 0 && s.kind !== 'list' && s.lists.some(l => !skip[l.id]) && 'Everyone in a role you ticked can open those lists by themselves too. '}Conversations are never shared this way.</p>}
      <div className="mk-go"><button className="btn primary" disabled={busy || !changed} onClick={save}>{busy ? 'Saving' : 'Save'}</button></div></>}
  </Screen>;
}
/** The word on a card or beside a heading that says who can open it, and opens the choice. */
export function WhoButton({ of, who, title, changed, className = 'ax-who' }: { of: string; who?: string; title: string; changed: () => void; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className={className} aria-label={`Who can open ${title}${who ? `: ${who}` : ''}`} title="Who can open it" onClick={e => { e.stopPropagation(); e.preventDefault(); setOpen(true); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="8.5" r="3.4" /><path d="M2.8 19.5c.6-3.4 3-5.3 6.2-5.3s5.6 1.9 6.2 5.3M16 5.4a3.2 3.2 0 0 1 0 6.2M17.8 14.6c1.9.7 3 2.3 3.4 4.9" /></svg><span>{who ?? 'Share'}</span></button>{open && <Share of={of} done={x => { setOpen(false); if (x) changed(); }} />}</>;
}
export const mayShareAll = (meta: any) => can(meta, 'admin') && meta?.role === 'owner' && !meta?.viewing && !meta?.partner && !meta?.settings?.presentation;
