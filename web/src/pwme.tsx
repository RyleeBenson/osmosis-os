// Being unlocked: the person's own key, held by this page only while they use it. It is never written down on the device, and this page
// can use it but not read it back (pwlock.ts). It goes after 15 quiet minutes, when they press Lock, when they sign out or change
// company, and when the page is loaded again.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { apiRaw } from './api';
import { toastErr, useSession } from './ui';
import { useMeta } from './ops';
import { changePassword, isCode, mark, openKnown, phrase, prove, setUp, shutKnown, unlock, weak, type Kept, type Known, type Me } from './pwlock';

const QUIET = 15 * 60_000, subs = new Set<() => void>();
let me: Me | null = null, known: Known = {}, known_n = 0, broken = false, seen = 0, clock: ReturnType<typeof setInterval> | undefined;
const say = () => subs.forEach(f => f()), touch = () => { seen = Date.now(); };
export function lockUp() { if (!me) return; me = null; known = {}; broken = false; clearInterval(clock); for (const e of ['pointerdown', 'keydown']) removeEventListener(e, touch, true); say(); }
async function hold(m: Me, k: { known?: string; known_n?: number } = {}) { const l = k.known ? await openKnown(m, k.known) : null; lockUp(); me = m; known = l ?? {}; known_n = k.known_n ?? 0; broken = !l; shownIt = null; touch(); for (const e of ['pointerdown', 'keydown']) addEventListener(e, touch, true); clock = setInterval(() => { if (Date.now() - seen > QUIET) lockUp(); }, 10_000); say(); }
if (typeof window !== 'undefined') addEventListener('sr:company', lockUp);   // another company has another vault
/** Who has unlocked, or null. Asked at the moment of use too, so a laptop opened after an hour asleep is locked before its clock ticks. */
export const nowMe = () => { if (me && Date.now() - seen > QUIET) lockUp(); return me; };
export const useMe = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => me);

/** For anything that carries something locked or answers with it: no repeat key, and the plain reason when it is refused. */
export async function pw<T = any>(path: string, o: { method?: string; json?: unknown } = {}): Promise<T> {
  const r = await apiRaw(path, { method: o.method ?? (o.json === undefined ? 'GET' : 'POST'), json: o.json }), d = await r.json().catch(() => ({})) as any;
  if (!r.ok) throw Object.assign(new Error(d.error || 'That did not work. Try again.'), { status: r.status }); return d;
}
const K = '/api/ops/passwords/key';
const proof = async (m: Me, was = ''): Promise<Proof> => { const t = await pw<{ from: string; ticket: string }>(`${K}/prove`, { json: { was } }); return { ticket: t.ticket, proof: await prove(m, t.from) }; };
/** What goes with every change to a sign-in: that the vault is open here, not only that somebody is signed in. Good for a few minutes. */
interface Proof { ticket: string; proof: string }
let shownIt: { m: Me; till: number; p: Promise<Proof> } | null = null;
export function signed(m: Me): Promise<Proof> { if (!shownIt || shownIt.m !== m || shownIt.till < Date.now()) { const x = { m, till: Date.now() + 180_000, p: proof(m) }; shownIt = x; x.p.catch(() => { if (shownIt === x) shownIt = null; }); } return shownIt.p; }

// ---------- whose key is whose ----------
export interface Someone { id: string; name: string; role: string; pub: string; again_at: string }
/** Who among these this person hasn't shared with before, whose key isn't the one it was, and who has become an owner since. broken: their
 *  own list doesn't open, or isn't there though every vault starts with one, so nobody in it can be gone by. */
export async function strangers(people: Someone[]): Promise<{ broken: boolean; list: { p: Someone; why: 'new' | 'changed' | 'owner' }[] }> {
  const list: { p: Someone; why: 'new' | 'changed' | 'owner' }[] = []; for (const p of people) { if (!p.pub || p.id === me?.id) continue; const [k, owner] = (known[p.id] ?? '').split('|'); if (k !== await mark(p.id, p.pub)) list.push({ p, why: k ? 'changed' : 'new' }); else if (p.role === 'owner' && !owner) list.push({ p, why: 'owner' }); }
  return { broken, list };
}
/** These are who they say they are: this person said so. Two screens at once: the later one adds to what the first one wrote. */
export async function vouch(people: Someone[]) {
  const m = me; if (!m || !people.length) return; const add: Known = {}; for (const p of people) add[p.id] = `${await mark(p.id, p.pub)}${p.role === 'owner' ? '|owner' : ''}`;
  for (let i = 0; ; i++) { const next = { ...known, ...add }; try { await pw(`${K}/known`, { method: 'PUT', json: { pub: m.pub, n: known_n, known: await shutKnown(m, next), ...await signed(m) } }); known = next; known_n++; broken = false; return; }
    catch (e: any) { if (e.status !== 409 || i > 2) throw e; const k = await pw<{ pub: string; known: string; known_n: number }>(K); if (k.pub !== m.pub) throw e; known = (k.known ? await openKnown(m, k.known) : null) ?? {}; known_n = k.known_n; } }
}

const Secret = ({ label, value, set, auto, hint, name, focus }: { label: string; value: string; set: (s: string) => void; auto: string; hint?: ReactNode; name: string; focus?: boolean }) => { const [show, setShow] = useState(false); return <label className="field"><span>{label}</span>
  <span className="pw-in"><input className="input" name={name} aria-label={label} type={show ? 'text' : 'password'} value={value} onChange={e => set(e.target.value)} autoComplete={auto} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus={focus} /><button type="button" className="btn ghost sm" aria-label={`${show ? 'Hide' : 'Show'} what you typed`} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span>{hint}</label>; };

/** The code that opens the vault if the password is forgotten. Shown once: nobody here has it. */
function Code({ code, onDone }: { code: string; onDone: () => void }) {
  const [ok, setOk] = useState(false), save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`OSMOSIS Passwords, recovery code\r\n\r\n${code}\r\n\r\nIt opens your vault if you forget your vault password. Print it or keep it somewhere safe that isn't your email.\r\nWhoever has it, and your OSMOSIS sign-in, can open everything in your vault.\r\n`], { type: 'text/plain' })); a.download = 'osmosis-recovery-code.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  return <div className="pw-code"><h2>Save your recovery code</h2><p>If you forget your vault password, this code is the only way back in. We don’t have it and can’t send it to you, and it isn’t shown again.</p>
    <code className="pw-rc" aria-label="Recovery code">{code}</code>
    <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn" onClick={() => navigator.clipboard.writeText(code).catch(() => toastErr('Select the code and copy it.'))}>Copy</button><button type="button" className="btn" onClick={save}>Save as a file</button></div>
    <label className="fl-check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> I’ve put it somewhere safe</label>
    <div><button type="button" className="btn primary" disabled={!ok} onClick={onDone}>Carry on</button></div></div>;
}

/** A first vault password, or a new one. */
function Pick({ go, make, back }: { go: (p: string) => Promise<void>; make: string; back?: () => void }) {
  const { user } = useSession(), { meta } = useMeta(), [p, setP] = useState(''), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [made, setMade] = useState(''), about = [user?.name ?? '', user?.email ?? '', meta?.company.name ?? ''], why = p ? weak(p, about) : '';
  const think = async () => { let w = await phrase(); while (weak(w, about)) w = await phrase(); setMade(w); setP(w); setQ(''); };
  return <form className="pw-form" onSubmit={async e => { e.preventDefault(); if (busy || !p || why || p !== q) return; setBusy(true); try { await go(p); } catch (x: any) { toastErr(x.message); } setBusy(false); }}>
    <input type="text" name="username" value={user?.email ?? ''} autoComplete="username" readOnly hidden />
    <Secret name="new-vault" label="Vault password" value={p} set={setP} auto="new-password" focus hint={<span className={`tiny ${why ? 'pw-bad' : 'mute'}`}>{why || 'Different from the one you sign in with. Four or five ordinary words works well.'}</span>} />
    {made && p === made ? <div className="note small pw-made"><span className="tiny">Write this down before you go on:</span><b>{made}</b></div> : <button type="button" className="linkish small" style={{ alignSelf: 'flex-start' }} onClick={think}>Make one for me</button>}
    <Secret name="new-vault-2" label="Type it again" value={q} set={setQ} auto="new-password" hint={q && p !== q && q.length >= p.length ? <span className="tiny pw-bad">These two are different.</span> : undefined} />
    <div className="row wrap" style={{ gap: 8 }}><button className="btn primary" disabled={busy || !p || !!why || p !== q}>{busy ? 'Locking…' : make}</button>{back && <button type="button" className="btn ghost" onClick={back}>Back</button>}</div></form>;
}

/** The six figures we email. It is sent when this opens, and nothing has changed until it is typed. */
function Mailed({ what, go, back }: { what: 'set' | 'again' | 'undo'; go: (code: string) => Promise<void>; back: () => void }) {
  const { user } = useSession(), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [sent, setSent] = useState(''), once = useRef(false);
  const send = async () => { setBad(''); setSent(''); try { await pw(`${K}/code`, { json: { for: what } }); setSent('Sent. It can take a minute.'); } catch (e: any) { setBad(e.message); } };
  useEffect(() => { if (!once.current) { once.current = true; send(); } }, []);
  return <form className="pw-form" onSubmit={async e => { e.preventDefault(); if (busy || code.length !== 6) return; setBusy(true); setBad(''); try { await go(code); } catch (x: any) { setBad(x.message); setBusy(false); } }}>
    <h2>Check your email</h2><p>We’ve sent a code to <b>{user?.email}</b>, to be sure this is you and not somebody at your screen.</p>
    <label className="field"><span>The six figures</span><input className="input pw-six" name="vault-code" aria-label="The six figures" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={7} value={code} onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setBad(''); }} />{bad ? <span className="tiny pw-bad" role="alert">{bad}</span> : <span className="tiny mute" role="status">{sent || 'Sending…'}</span>}</label>
    <div className="row wrap" style={{ gap: 8 }}><button className="btn primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Go on'}</button><button type="button" className="btn ghost" onClick={send}>Send another</button><button type="button" className="btn ghost" onClick={back}>Back</button></div></form>;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' });
/** Unlock, set up for the first time, use the recovery code, change the password, start over, or put an older vault back. mine: how many
 *  private ones starting over would put away. was: vaults put away in the last 30 days. */
export function Unlock({ set, onIn, change, mine = 0, small, was = [] }: { set: boolean; onIn?: () => void; change?: boolean; mine?: number; small?: boolean; was?: { id: string; at: string }[] }) {
  const { user } = useSession(), [mode, setMode] = useState<'in' | 'code' | 'over' | 'first' | 'undo'>(set ? 'in' : 'first'), [p, setP] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [code, setCode] = useState<{ code: string; me: Me; known?: string; known_n?: number } | null>(null), [next, setNext] = useState<null | { id: string; pub: string; kept: Kept; known: string; known_n: number; by: 'pw' | 'rc'; secret: string }>(null), [sure, setSure] = useState(''), [mail, setMail] = useState<null | { what: 'set' | 'again' | 'undo'; go: (code: string) => Promise<void> }>(null), [old, setOld] = useState('');
  useEffect(() => { setMode(set ? 'in' : 'first'); setMail(null); }, [set]);
  const to = (m: typeof mode) => { setMode(m); setP(''); setBad(''); setSure(''); };
  if (code) return <Code code={code.code} onDone={async () => { await hold(code.me, code); setCode(null); onIn?.(); }} />;
  if (mail) return <Mailed what={mail.what} go={mail.go} back={() => setMail(null)} />;
  if (next) return <><h2>{next.by === 'rc' ? 'Pick a new vault password' : 'Change your vault password'}</h2><p className="small mute">You get a new recovery code with it. The old ones stop working here. If somebody may have known the old password, change the passwords that matter in your vault as well: a copy made earlier would still open with it.</p>
    <Pick make="Change it" go={async np => { const r = await changePassword(next.id, next.pub, next.kept, next.secret, next.by, np); if (!r) throw new Error('That did not work. Load the page and try again.'); await pw(K, { method: 'PUT', json: { pub: next.pub, kept: r.kept, ...await proof(r.me) } }); setCode({ code: r.code, me: r.me, known: next.known, known_n: next.known_n }); setNext(null); }} /></>;
  const back = was.length > 0 && !small && <button type="button" className="linkish small" style={{ alignSelf: 'flex-start', marginTop: 14 }} onClick={() => to('undo')}>Put my old vault back</button>;
  if (mode === 'first' || mode === 'over' && sure === 'yes') return <><h2>{mode === 'over' ? 'Start over' : 'Pick a vault password'}</h2>
    <p>{mode === 'over' ? 'A new vault, with a new password and recovery code.' : 'It locks your team’s sign-ins on this device before anything is saved. We never get it, so we can’t open your vault or reset it for you.'}</p>
    <Pick make={mode === 'over' ? 'Start over' : 'Lock my vault'} back={mode === 'over' ? () => to('in') : undefined} go={async np => { const r = await setUp(user!.id, np), what = mode === 'over' ? 'again' as const : 'set' as const; setMail({ what, go: async c => { const known = await shutKnown(r.me, {}); await pw(what === 'again' ? `${K}/again` : K, { json: { pub: r.pub, kept: r.kept, known, code: c } }); setCode({ code: r.code, me: r.me, known, known_n: 0 }); setMail(null); } }); }} />{mode === 'first' && back}</>;
  if (mode === 'over') return <><h2>Start over?</h2><p>Only do this if you’ve lost both your vault password and your recovery code. We’ll email you a code first.</p><ul className="pw-ul"><li>Sign-ins shared with you come back once someone who has them gives you access again.</li><li>{mine ? <b>{mine === 1 ? 'The one sign-in only you have goes away with your old vault.' : `The ${mine} sign-ins only you have go away with your old vault.`}</b> : 'You have no private sign-ins to lose.'}</li><li>Your old vault is kept for 30 days, still locked. If you find the password or the recovery code by then, you can put it back. After that it’s deleted.</li><li>If you are the only person who can open a shared one, nobody can open it any more.</li></ul>
    <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn danger" onClick={() => setSure('yes')}>Start over</button><button type="button" className="btn ghost" onClick={() => to('in')}>Back</button></div></>;
  if (mode === 'undo') { const id = old || was[0]?.id; return <form className="pw-form" onSubmit={async e => { e.preventDefault(); if (!p || busy) return; setBusy(true); setBad('');
    try { const k = await pw<{ id: string; pub: string; kept: Kept }>(`${K}/was/${id}`), m = await unlock(k.id, k.pub, k.kept, p, 'pw') ?? (isCode(p) ? await unlock(k.id, k.pub, k.kept, p, 'rc') : null); if (!m) setBad('That doesn’t open your old vault.'); else { setP(''); setMail({ what: 'undo', go: async c => { await pw(`${K}/undo`, { json: { id, code: c, ...await proof(m, id) } }); const now = await pw<{ known: string; known_n: number }>(K); await hold(m, now); setMail(null); onIn?.(); } }); } } catch (x: any) { setBad(x.message); } setBusy(false); }}>
    <h2>Put your old vault back</h2><p>{set ? 'The vault you have now is put away in its place for 30 days, and what only you have saved since goes with it.' : 'It was put away when you left the team. What was shared with you comes back once someone gives you access again.'}</p>
    {was.length > 1 && <label className="field"><span>Which one</span><select className="select" value={id} onChange={e => setOld(e.target.value)}>{was.map(w => <option key={w.id} value={w.id}>Put away on {day(w.at)}, {new Date(w.at).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })}</option>)}</select></label>}
    <Secret name="old-vault" label="Its vault password or recovery code" value={p} set={s => { setP(s); setBad(''); }} auto="off" focus hint={bad ? <span className="tiny pw-bad" role="alert">{bad}</span> : undefined} />
    <div className="row wrap" style={{ gap: 8 }}><button className="btn primary" disabled={busy || !p}>{busy ? 'Opening…' : 'Next'}</button><button type="button" className="btn ghost" onClick={() => to(set ? 'in' : 'first')}>Back</button></div></form>; }
  const by = mode === 'code' ? 'rc' as const : 'pw' as const;
  return <><form className="pw-form" onSubmit={async e => { e.preventDefault(); if (!p || busy) return; if (by === 'rc' && !isCode(p)) { setBad('A recovery code has 26 letters and numbers.'); return; } setBusy(true); setBad('');
    try { const k = await pw<{ id: string; pub: string; kept: Kept; known: string; known_n: number }>(K), m = await unlock(k.id, k.pub, k.kept, p, by); if (!m) setBad(by === 'rc' ? 'That isn’t your recovery code.' : 'That isn’t your vault password.'); else { if (change || by === 'rc') setNext({ ...k, by, secret: p }); else { await hold(m, k); onIn?.(); } setP(''); } } catch (x: any) { setBad(x.message); } setBusy(false); }}>
    {small ? <b>Unlock Passwords</b> : <h2>{change ? 'Change your vault password' : by === 'rc' ? 'Use your recovery code' : 'Unlock your vault'}</h2>}
    <input type="text" name="username" value={user?.email ?? ''} autoComplete="username" readOnly hidden />
    <Secret name="vault" label={by === 'rc' ? 'Recovery code' : change ? 'The one you have now' : 'Vault password'} value={p} set={s => { setP(s); setBad(''); }} auto={by === 'rc' ? 'off' : 'current-password'} focus={!small} hint={bad ? <span className="tiny pw-bad" role="alert">{bad}</span> : undefined} />
    <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button className="btn primary" disabled={busy || !p}>{busy ? 'Opening…' : change || by === 'rc' ? 'Next' : 'Unlock'}</button>
      {!small && <>{by === 'pw' ? <button type="button" className="btn ghost" onClick={() => to('code')}>I forgot it</button> : <><button type="button" className="btn ghost" onClick={() => to('in')}>Use my password</button><button type="button" className="btn ghost" onClick={() => to('over')}>I don’t have the code</button></>}</>}</div></form>{!change && back}</>;
}
