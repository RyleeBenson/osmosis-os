// Cards and certificates that run out: the reminder ready to send, the renewed card to check, and what was renewed.
// Server: worker/src/ops/renewals.ts and auditor.ts. Also the two pages people outside Ops open from a private link:
// RenewalSend (/renew/<key>, one photo of one card) and AuditorPage (/auditor/<key>, read only).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useRoute, toast, toastErr, Skeleton, Link } from '../ui';
import { useMeta, can, plural } from '../ops';
import { readAttachment, type Pending } from '../attach';
import { PRODUCT } from '../../../worker/src/brand';

const day = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// A gauge is due; a card or an insurance certificate runs out.
const Due = ({ date, today, what }: { date: string; today: string; what: string }) => { const due = /\bdue\b|calibrat/i.test(what); return <span className={`pill ${date < today ? 'red' : 'amber'}`}>{date < today ? (due ? 'Was due' : 'Ran out') : due ? 'Due' : 'Runs out'} {day(date)}</span>; };
const copy = async (text: string, said: string) => { try { await navigator.clipboard.writeText(text); toast(said); return true; } catch { return false; } };
const HOW: Record<string, string> = { email: 'Emailed', text: 'Texted', copy: 'Message copied for', desk: 'Added by' };

export default function Renewals() {
  const { meta } = useMeta(); const { go } = useRoute(); const q = new URLSearchParams(location.search).get('tab');
  const [d, setD] = useState<any>(null), [err, setErr] = useState(''), [tab, setTab] = useState(q ?? ''), [open, setOpen] = useState('');
  const load = () => api('/api/ops/renewals').then(x => { setD(x); setErr(''); setTab(t => t || (x.to_check.length ? 'check' : 'send')); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  // A card being read by the AI finishes in a few seconds, so keep looking only while one is.
  const reading = !!d?.to_check.some((r: any) => r.read_state === 'reading'); useEffect(() => { if (!reading) return; const i = setInterval(load, 4000); return () => clearInterval(i); }, [reading]);
  if (err && !d) return <div className="empty"><h2>{err}</h2><button className="btn" onClick={load}>Try again</button></div>;
  if (!d || !meta) return <Skeleton rows={8} />;
  const look = !!meta.viewing, tabs: [string, string, number?][] = [['check', 'To check', d.to_check.length], ['send', 'Ready to send', d.to_send.length], ['waiting', 'Waiting on a photo', d.waiting.length], ['done', 'Renewed'], ...(d.can_audit ? [['auditor', 'Auditor links'] as [string, string]] : [])];
  const pickTab = (t: string) => { setTab(t); setOpen(''); history.replaceState(null, '', `/renewals?tab=${t}`); };
  const stop = async (r: any, ask: string, said: string) => { if (!confirm(ask)) return; try { await api(`/api/ops/renewals/${r.id}/cancel`, { method: 'POST' }); toast(said); } catch (e: any) { toastErr(e.message); } load(); };
  return <>
    <div className="head"><div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Renewals</h1><p>Certificates, licences, inspections and calibrations that have run out or will in the next {d.days} days. Send the reminder, check the new card, and the record is up to date.</p></div></div>
    <div className="seg tabs" role="tablist" aria-label="Renewals" style={{ marginBottom: 14 }}>{tabs.map(([k, l, n]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => pickTab(k)}>{l}{n ? ` ${n}` : ''}</button>)}</div>
    {tab === 'check' && (!d.to_check.length ? <div className="sheet sheet-b rn-none"><b>No new cards to check.</b> When someone sends a photo from their link, it lands here with the date read off it.</div>
      : <div className="rn-checks">{d.to_check.map((r: any, i: number) => <Check key={r.id} r={r} today={d.today} look={look} first={i === 0} onDone={load} onWrong={() => stop(r, 'Delete this photo and go back to the reminder?', 'Photo deleted. The reminder is ready to send again.')} />)}</div>)}
    {tab === 'send' && (!d.to_send.length ? <div className="sheet sheet-b rn-none"><b>Nothing to send.</b> Nothing on file has run out or will in the next {d.days} days{d.waiting.length ? ', apart from the ones you are waiting on' : ''}.</div>
      : <div className="sheet rn-list">{d.to_send.map((x: any) => <div key={x.id} className={`rn-item ${open === x.id ? 'on' : ''}`}>
          <button className="rn-row" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? '' : x.id)}><span className="rn-t"><b>{x.name}</b><span className="small mute">{x.what}{x.note ? ` · ${x.note}` : ''}</span></span><Due date={x.date} today={d.today} what={x.what} /></button>
          {open === x.id && <Send x={x} d={d} look={look} onDone={(to: string) => { setOpen(''); load().then(() => to && pickTab(to)); }} />}</div>)}</div>)}
    {tab === 'waiting' && (!d.waiting.length ? <div className="sheet sheet-b rn-none"><b>Not waiting on anyone.</b></div>
      : <div className="sheet rn-list">{d.waiting.map((r: any) => <div key={r.id} className="rn-item"><div className="rn-row still"><span className="rn-t"><b>{r.name}</b><span className="small mute">{r.what} · {HOW[r.sent_how]} {r.to_name || 'someone'}, {when(r.sent_at)}. {r.link_until < new Date().toISOString() ? 'The link has run out.' : `The link works until ${day(r.link_until)}.`}</span></span><Due date={r.old_date} today={d.today} what={r.what} />
          {!look && <button className="btn ghost sm" onClick={() => stop(r, 'Close this link? You can send a new reminder after.', 'Link closed. The reminder is ready to send again.')}>Close the link</button>}</div></div>)}</div>)}
    {tab === 'done' && (!d.done.length ? <div className="sheet sheet-b rn-none"><b>Nothing renewed in the last 60 days.</b></div>
      : <div className="sheet rn-list">{d.done.map((r: any) => <div key={r.id} className="rn-item"><div className="rn-row still"><span className="rn-t"><b>{r.link ? <Link to={r.link}>{r.name}</Link> : r.name}</b><span className="small mute">{r.what} · confirmed by {r.done_by}, {when(r.done_at)}{r.has_file && <> · <a href={`/api/ops/renewals/${r.id}/file`} target="_blank" rel="noreferrer">See the card</a></>}</span></span>{r.now ? <span className="pill amber">The record now says {day(r.now)}</span> : <span className="pill green">Good until {day(r.new_date)}</span>}</div></div>)}</div>)}
    {tab === 'auditor' && d.can_audit && <Auditor />}
    {tab !== 'auditor' && can(meta, 'admin') && <p className="tiny mute" style={{ marginTop: 12 }}>The {d.days} days comes from <button className="linkish tiny" onClick={() => go('/settings')}>Settings, Scheduling rules</button>.</p>}
  </>;
}

function Send({ x, d, look, onDone }: { x: any; d: any; look: boolean; onDone: (tab: string) => void }) {
  const [to, setTo] = useState<any>(x.to ?? { id: '', name: '', email: '', phone: '' }), [msg, setMsg] = useState<string>(x.message), [busy, setBusy] = useState(''), [made, setMade] = useState<any>(null); const touched = useRef(false);
  const pick = (id: string) => { const p = d.people.find((p: any) => p.id === id) ?? { id: '', name: '', email: '', phone: '' }; setTo(p); if (!touched.current) setMsg(x.message.replace(/^Hi[^,]*,/, p.name ? `Hi ${p.name.split(' ')[0]},` : 'Hi,')); };
  const send = async (how: string) => {
    setBusy(how);
    try {
      const r = await api('/api/ops/renewals/send', { method: 'POST', json: { item: x.id, how, to: how === 'email' ? to.email : how === 'text' ? to.phone : '', to_name: to.name, subject: x.subject, message: msg } });
      if (how === 'copy') { const ok = await copy(r.message, 'Copied. Paste it into a text or an email.'); setMade({ ...r, ok }); } else { toast(how === 'email' ? `Emailed to ${to.name || to.email}` : `Texted to ${to.name || to.phone}`); onDone('waiting'); }
    } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  };
  const add = async (f?: File) => { if (!f) return; setBusy('file'); try { const a = await readAttachment(f); await api('/api/ops/renewals/upload', { method: 'POST', json: { item: x.id, file: a.data } }); toast('Added. Check the date.'); onDone('check'); } catch (e: any) { toastErr(e.message); setBusy(''); } };
  if (made) return <div className="rn-body"><p className="small">{made.ok ? <><b>Copied.</b> Paste it into a text or an email to {to.name || 'them'}.</> : <><b>Copy this message</b> and send it to {to.name || 'them'}.</>} The link is shown once. If you lose it, send a new reminder.</p><textarea className="input" rows={5} readOnly value={made.message} onFocus={e => e.target.select()} aria-label="Message with the link" /><div className="rn-go"><button className="btn primary" onClick={() => onDone('waiting')}>Done</button><button className="btn ghost" onClick={() => copy(made.message, 'Copied')}>Copy again</button></div></div>;
  return <div className="rn-body">
    <div className="rn-who">
      <label className="field"><span>Who to ask</span><select className="select" value={to.id} onChange={e => pick(e.target.value)} disabled={!!x.person_id}><option value="">Pick someone</option>{d.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="field"><span>Email</span><input className="input" type="email" value={to.email} onChange={e => setTo({ ...to, email: e.target.value })} /></label>
      <label className="field"><span>Mobile</span><input className="input" type="tel" value={to.phone} onChange={e => setTo({ ...to, phone: e.target.value })} /></label></div>
    <label className="field"><span>Message</span><textarea className="input" rows={5} value={msg} onChange={e => { touched.current = true; setMsg(e.target.value); }} /></label>
    <p className="tiny mute">{d.link_mark} becomes their own upload link when you send it. It takes one photo and works for 30 days. No sign-in.</p>
    {!look && <div className="rn-go">
      <button className="btn primary" disabled={!!busy || !to.email} onClick={() => send('email')}>{busy === 'email' ? 'Sending…' : 'Email it'}</button>
      {d.texting && <button className="btn" disabled={!!busy || !to.phone} onClick={() => send('text')}>{busy === 'text' ? 'Sending…' : 'Text it'}</button>}
      <button className="btn" disabled={!!busy} onClick={() => send('copy')}>{busy === 'copy' ? 'Making the link…' : 'Copy message'}</button>
      {x.can_check && <label className={`btn ghost op-add rn-add ${busy ? 'off' : ''}`}>{busy === 'file' ? 'Reading the card…' : 'I have the new card'}<input type="file" accept="image/*,application/pdf" disabled={!!busy} onChange={e => { add(e.target.files?.[0]); e.target.value = ''; }} /></label>}
    </div>}</div>;
}

function Check({ r, today, look, first, onDone, onWrong }: { r: any; today: string; look: boolean; first: boolean; onDone: () => void; onWrong: () => void }) {
  const [date, setDate] = useState<string>(r.read?.expires ?? ''), [busy, setBusy] = useState(false), [pdf, setPdf] = useState(false); const src = `/api/ops/renewals/${r.id}/file`;
  useEffect(() => { if (r.read?.expires) setDate(x => x || r.read.expires); }, [r.read?.expires]);
  const save = async () => { setBusy(true); try { await api(`/api/ops/renewals/${r.id}/confirm`, { method: 'POST', json: { date } }); toast(`${r.name} is good until ${day(date)}`); onDone(); } catch (e: any) { toastErr(e.message); setBusy(false); } };
  const again = async () => { setBusy(true); try { await api(`/api/ops/renewals/${r.id}/read`, { method: 'POST' }); } catch (e: any) { toastErr(e.message); } setBusy(false); onDone(); };
  if (!r.can_check) return <article className="sheet rn-check plain"><div><h2>{r.name}</h2><p className="small">{r.what}. The new card came in {when(r.received_at)}. {r.item.startsWith('lic-') ? 'An owner checks driver’s licences.' : 'Someone who can change this record checks it.'}</p></div></article>;
  return <article className="sheet rn-check">
    {pdf ? <a className="rn-pdf" href={src} target="_blank" rel="noreferrer">Open the PDF</a> : <a href={src} target="_blank" rel="noreferrer" className="rn-photo" aria-label="Open the photo full size"><img src={src} alt={`The card sent in for ${r.name}`} onError={() => setPdf(true)} /></a>}
    <div className="rn-read"><h2>{r.link ? <Link to={r.link}>{r.name}</Link> : r.name}</h2><p className="small mute">{r.what} · came in {when(r.received_at)}</p>
      {r.read_state === 'reading' ? <p className="small" role="status">Reading the card…</p> : <dl><div><dt>On file now</dt><dd>{r.on_file ? day(r.on_file) : 'No date'}</dd></div><div><dt>The card says</dt><dd>{r.read.expires ? day(r.read.expires) : 'Not read'}</dd></div>{r.read.holder && <div><dt>Name on it</dt><dd>{r.read.holder}</dd></div>}{r.read.document && <div><dt>What it is</dt><dd>{r.read.document}</dd></div>}</dl>}
      {(r.read.notes ?? []).length > 0 && <ul className="rn-notes">{r.read.notes.map((n: string) => <li key={n}>{n}</li>)}</ul>}
      {!look && <><label className="field rn-date"><span>New expiry date</span><input className="input" type="date" min={today} value={date} onChange={e => setDate(e.target.value)} /></label>
        <div className="rn-go"><button className={`btn ${first ? 'primary' : ''}`} disabled={busy || !date} onClick={save}>{busy ? 'Saving…' : 'It matches, update the record'}</button><button className="btn ghost" disabled={busy} onClick={onWrong}>Wrong card</button>{r.read_state === 'failed' && <button className="btn ghost" disabled={busy} onClick={again}>Read it again</button>}</div></>}</div></article>;
}

// ---------------- auditor links (owner) ----------------
function Auditor() {
  const [d, setD] = useState<any>(null), [f, setF] = useState<any>(null), [pv, setPv] = useState<any>(null), [made, setMade] = useState<any>(null), [busy, setBusy] = useState(false);
  const load = () => api('/api/ops/auditor').then(setD).catch(e => toastErr(e.message)); useEffect(() => { load(); }, []);
  useEffect(() => { if (!f) return; if (!f.scope.kinds.length) return setPv(null); let on = true; const i = setTimeout(() => api('/api/ops/auditor/preview', { method: 'POST', json: { scope: f.scope } }).then(x => on && setPv(x)).catch(e => on && setPv({ err: e.message })), 250); return () => { on = false; clearTimeout(i); }; }, [JSON.stringify(f?.scope)]);
  if (!d) return <Skeleton rows={4} />;
  const scope = (v: any) => setF((x: any) => ({ ...x, scope: { ...x.scope, ...v } })), flip = (l: string[], id: string) => l.includes(id) ? l.filter(x => x !== id) : [...l, id];
  const make = async () => { setBusy(true); try { const r = await api('/api/ops/auditor', { method: 'POST', json: f }); setMade({ ...r, label: f.label, ok: await copy(r.url, 'Link copied') }); setF(null); setPv(null); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  const cancel = async (l: any) => { if (!confirm(`Cancel the link for ${l.label}? It stops working right away.`)) return; try { await api(`/api/ops/auditor/${l.id}/cancel`, { method: 'POST' }); toast('Cancelled'); } catch (e: any) { toastErr(e.message); } load(); };
  const Pick = ({ k, label, rows }: { k: 'people' | 'units'; label: string; rows: any[] }) => <fieldset className="rn-pick"><legend>{label}</legend><label className="small"><input type="radio" name={k} checked={!f.scope[k]} onChange={() => scope({ [k]: null })} /> All {rows.length}</label><label className="small"><input type="radio" name={k} checked={!!f.scope[k]} onChange={() => scope({ [k]: [] })} /> Only these</label>
    {f.scope[k] && <div className="rn-names">{rows.map(p => <label key={p.id} className="small"><input type="checkbox" checked={f.scope[k].includes(p.id)} onChange={() => scope({ [k]: flip(f.scope[k], p.id) })} /> {p.name}</label>)}</div>}</fieldset>;
  return <div className="stack" style={{ gap: 14 }}>
    {made && <div className="sheet sheet-b" role="status"><b>The link for {made.label} {made.ok ? 'is copied' : 'is ready'}.</b><p className="small mute">It is shown once. Send it to them yourself.</p><input className="input mono" readOnly value={made.url} onFocus={e => e.target.select()} aria-label="Auditor link" /><div className="rn-go"><button className="btn" onClick={() => copy(made.url, 'Copied')}>Copy</button><a className="btn ghost" href={made.url} target="_blank" rel="noreferrer">See what they see</a></div></div>}
    {!f ? <div className="sheet sheet-b rn-start"><p>Give an auditor or a prime contractor a page that shows what is on file today. They can only look. You pick what is on it and when it stops working.</p><button className="btn primary" onClick={() => { setMade(null); setF({ label: '', days: 30, scope: { kinds: ['cert', 'cvip'], people: null, units: null } }); }}>New auditor link</button></div>
      : <div className="sheet sheet-b rn-make"><div className="rn-form">
          <label className="field"><span>Who it is for</span><input className="input" autoFocus maxLength={300} placeholder="Company or auditor" value={f.label} onChange={e => setF({ ...f, label: e.target.value })} /></label>
          <fieldset className="rn-pick"><legend>What to show</legend>{d.kinds.map((k: any) => <label key={k.id} className="small"><input type="checkbox" checked={f.scope.kinds.includes(k.id)} onChange={() => scope({ kinds: flip(f.scope.kinds, k.id) })} /> {k.label}</label>)}</fieldset>
          {f.scope.kinds.some((k: string) => ['cert', 'lic'].includes(k)) && Pick({ k: 'people', label: 'People', rows: d.people })}
          {f.scope.kinds.some((k: string) => ['cvip', 'reg'].includes(k)) && Pick({ k: 'units', label: 'Vehicles and equipment', rows: d.units })}
          <label className="field"><span>Works for</span><select className="select" value={f.days} onChange={e => setF({ ...f, days: Number(e.target.value) })}>{d.days.map((n: number) => <option key={n} value={n}>{plural(n, 'day')}</option>)}</select></label>
          <div className="rn-go"><button className="btn primary" disabled={busy || f.label.trim().length < 2 || !pv || pv.err} onClick={make}>{busy ? 'Making it…' : 'Make the link'}</button><button className="btn ghost" onClick={() => setF(null)}>Cancel</button></div></div>
        <div className="rn-prev"><h3>What they will see</h3>{!pv ? <p className="small mute">Pick at least one thing to show.</p> : pv.err ? <p className="small mute">{pv.err}</p> : <><Groups p={pv} />{pv.bare.length > 0 && <p className="small rn-bare"><b>{plural(pv.bare.length, 'name')} left off</b> because nothing with a date is on file: {pv.bare.slice(0, 8).join(', ')}{pv.bare.length > 8 ? ` and ${pv.bare.length - 8} more` : ''}.</p>}</>}</div></div>}
    {d.links.length > 0 && <div className="sheet rn-list">{d.links.map((l: any) => <div key={l.id} className="rn-item"><div className="rn-row still"><span className="rn-t"><b>{l.label}</b><span className="small mute">{l.opens ? `Opened ${plural(l.opens, 'time')}, last ${when(l.last_open_at)}` : 'Not opened yet'} · made by {l.by}, {day(l.created_at)}</span></span><span className={`pill ${l.state === 'open' ? 'green' : ''}`}>{l.state === 'open' ? `Works until ${day(l.expires_at)}` : l.state === 'ended' ? 'Ended' : 'Cancelled'}</span>{l.state === 'open' && <button className="btn ghost sm" onClick={() => cancel(l)}>Cancel it</button>}</div></div>)}</div>}
  </div>;
}

const STATE: Record<string, [string, string]> = { expired: ['red', 'Expired'], 'within 30 days': ['amber', 'Due soon'], later: ['green', 'Current'], 'no expiry': ['', 'No expiry'] };
function Groups({ p }: { p: any }) {
  if (!p.groups.length) return <p className="small mute">Nothing with a date is on file for this.</p>;
  return <div className="au">{p.groups.map((g: any) => <section key={g.title}><h2>{g.title}</h2>{g.rows.map((r: any, i: number) => <div key={i} className="au-row"><div className="au-n"><b>{r.name}</b>{r.note && <span className="small mute">{r.note}</span>}</div><ul>{r.items.map((x: any, j: number) => <li key={j}><span>{x.what}</span><span className="au-d">{x.date ? day(x.date) : ''}</span><span className={`pill ${STATE[x.state][0]}`}>{STATE[x.state][1]}</span></li>)}</ul></div>)}</section>)}</div>;
}

// ---------------- what people outside Ops open ----------------
function useOutside(base: string, title: (d: any) => string) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState('');
  const load = () => api(base).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.status ? e.message : 'This page did not load. Check your signal and try again.'));
  useEffect(() => { load(); const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex,nofollow'; document.head.appendChild(m); return () => { document.head.removeChild(m); }; }, [base]);
  useEffect(() => { if (d) document.title = title(d); }, [d]);
  return { d, err, load };
}
const Shut = ({ err, load }: { err: string; load: () => void }) => <main className="book op"><div className="book-wrap">{err ? <div className="sheet op-card" role="alert"><h1>Can't open this page</h1><p>{err}</p><button className="btn" onClick={load}>Try again</button></div> : <p className="mute">Opening…</p>}</div></main>;

export function RenewalSend({ token }: { token: string }) {
  const base = `/api/renew/${encodeURIComponent(token)}`, { d, err, load } = useOutside(base, d => `${d.what} · ${d.company}`);
  const [f, setF] = useState<Pending | null>(null), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), [sent, setSent] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sent || bad) box.current?.focus(); }, [sent, bad]);
  if (!d) return <Shut err={err} load={load} />;
  const add = async (x?: File) => { if (!x) return; setBad(''); try { setF(await readAttachment(x)); } catch (e: any) { setBad(e.message); } };
  const send = async () => { setBusy(true); setBad(''); try { await api(base, { method: 'POST', json: { file: f!.data } }); setSent(true); } catch (e: any) { setBad(e.status ? e.message : 'That did not go through. Check your signal and press Send again. Your photo is still here.'); } finally { setBusy(false); } };
  return <main className="book op"><div className="book-wrap">
    <header className="book-h"><div className="eyebrow">{d.company}</div><h1>{d.hello ? `${d.hello}, send your new card` : 'Send the new certificate'}</h1><p className="op-about">{d.what}</p><p className="mute">The one on file {d.past ? 'ran out' : 'runs out'} {day(d.date)}.</p></header>
    {sent || d.done ? <div ref={box} tabIndex={-1} className="sheet op-card op-thanks" role="status"><b>{sent ? 'Sent.' : 'This one is in.'}</b> {d.company} has it and will check it. You're done.</div>
      : <div className="sheet op-card stack op-form">
        {f ? <div className="rn-shot">{f.thumb ? <img src={f.thumb} alt="The photo you took" /> : <p><b>{f.name}</b></p>}<p className="small">{f.thumb ? 'Can you read the name and the expiry date in the photo?' : 'This PDF will be sent.'}</p></div> : <p>Lay the card flat, fill the photo with it, and keep the expiry date sharp.</p>}
        {bad && <div ref={box} tabIndex={-1} className="cf warn" role="alert"><i>!</i>{bad}</div>}
        {f && <button className="btn primary op-send" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send it'}</button>}
        {!busy && <label className={`btn op-add ${f ? '' : 'primary'}`}>{f ? 'Take it again' : 'Take a photo or choose a file'}<input type="file" accept="image/*,application/pdf" onChange={e => { add(e.target.files?.[0]); e.target.value = ''; }} /></label>}
        <p className="tiny mute" style={{ margin: 0 }}>Only {d.company} sees this photo. Someone there checks it before your record changes.</p></div>}
    <footer className="book-f tiny mute">{d.company} uses {PRODUCT}. This link works until {day(d.until)}.</footer>
  </div></main>;
}

export function AuditorPage({ token }: { token: string }) {
  const { d, err, load } = useOutside(`/api/auditor/${encodeURIComponent(token)}`, d => `What is on file · ${d.company}`), [bad, setBad] = useState(false);
  if (!d) return <Shut err={err} load={load} />;
  const n = d.counts.expired + d.counts.soon, keep = (x: any) => ['expired', 'within 30 days'].includes(x.state);
  const p = !bad ? d : { groups: d.groups.map((g: any) => ({ ...g, rows: g.rows.map((r: any) => ({ ...r, items: r.items.filter(keep) })).filter((r: any) => r.items.length) })).filter((g: any) => g.rows.length) };
  return <main className="book op au-page"><div className="book-wrap">
    <header className="book-h"><div className="eyebrow">{d.company}</div><h1>Certificates and certificates on file</h1><p className="mute">For {d.label}. Read only, as recorded {when(d.at)}</p></header>
    <div className="au-sum"><div><b>{d.counts.total}</b><span>on file</span></div><div className={d.counts.expired ? 'bad' : ''}><b>{d.counts.expired}</b><span>expired</span></div><div className={d.counts.soon ? 'low' : ''}><b>{d.counts.soon}</b><span>due in 30 days</span></div></div>
    {n > 0 && <div className="seg tabs au-seg"><button className={bad ? '' : 'on'} aria-pressed={!bad} onClick={() => setBad(false)}>Everything</button><button className={bad ? 'on' : ''} aria-pressed={bad} onClick={() => setBad(true)}>Expired or due soon {n}</button></div>}
    <div className="sheet op-card"><Groups p={p} /></div>
    <footer className="book-f tiny mute">Dates are as entered by {d.company}. They are not checked by Service Road. This link works until {day(d.until)}.</footer>
  </div></main>;
}

/** Home's compliance card: what is waiting on someone in the office. Nothing is drawn when there is nothing to do. */
export function useRenewalCount(on: boolean) { const [n, setN] = useState<any>(null); useEffect(() => { if (on) api('/api/ops/renewals/count').then(setN).catch(() => {}); }, [on]); return n as { to_send: number; to_check: number; waiting: number } | null; }
