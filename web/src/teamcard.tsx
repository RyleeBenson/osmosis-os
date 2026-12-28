// Settings, Team: everyone in the company, adding people by email (one, several, or a pasted list), their role and their AI
// tier (two separate picks, with the new monthly cost shown before anything is saved), and taking someone off. Server: POST /members/invite, PATCH and DELETE /members/:id (routes.ts), invites.ts.
import { useEffect, useState } from 'react';
import { api } from './api';
import { toast, toastErr } from './ui';
import { useMeta, can } from './ops';
import { TIERS, TIER_NOTE, SUGGESTED, tierName, useCost, CostWords, teamChanged, day, type Change } from './tiers';
import { PRODUCT } from '../../worker/src/brand';

/** Each role, what it is called, and what it opens in plain words. The server enforces it (worker/src/ops/tenant.ts). */
export const ROLE_INFO: [string, string, string][] = [
  ['field', 'Field', 'Their own day, work orders, time and photos'],
  ['dispatcher', 'Scheduler', 'The board, vehicles, teams and bookings'],
  ['office', 'Office', 'Jobs, customers, people and invoices'],
  ['sales', 'Sales', 'Customers, quotes and follow-ups'],
  ['supervisor', 'Supervisor', 'Their staff’s day, work orders and time'],
  ['manager', 'Manager', 'Large projects and their controls'],
  ['owner', 'Owner', 'Everything, with settings and billing'],
  ['customer', 'Customer', 'Only their own jobs, sites and work orders. No charge'],
];
const roleName = (r: string) => ROLE_INFO.find(([k]) => k === r)?.[1] ?? r;
type Row = { name: string; email: string; role: string; seat: string };
const blank = (role = 'field'): Row => ({ name: '', email: '', role, seat: '' });

/** "Sam Field, sam@x.ca", "Sam Field <sam@x.ca>", a row copied out of a spreadsheet, or just the email. */
export function readList(text: string): { name: string; email: string }[] {
  const seen = new Set<string>(), out: { name: string; email: string }[] = [];
  for (const line of text.split(/[\n;]+/)) {
    const m = line.match(/[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+/); if (!m) continue;
    const email = m[0].toLowerCase(); if (seen.has(email)) continue; seen.add(email);
    const name = line.replace(m[0], ' ').replace(/[<>"\t,]+/g, ' ').replace(/\s+/g, ' ').trim();
    out.push({ email, name: name.slice(0, 80) });
  }
  return out;
}

export function TeamCard() {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null), [people, setPeople] = useState<any[]>([]), [customers, setCustomers] = useState<any[]>([]), [bill, setBill] = useState<any>(null);
  const [rows, setRows] = useState<Row[]>([blank()]), [paste, setPaste] = useState<string | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState<{ email: string; why: string }[]>([]), [sure, setSure] = useState(''), [draft, setDraft] = useState<{ id: string; role?: string; seat?: string } | null>(null);
  const admin = can(meta, 'admin') && !meta?.viewing;
  const load = () => api('/api/ops/members').then(setD).catch(() => {});
  useEffect(() => {
    if (!can(meta, 'people.write')) return; load();
    api('/api/ops/people').then(r => setPeople(r.people)).catch(() => {}); api('/api/ops/customers').then(r => setCustomers(r.customers)).catch(() => {});
    if (admin) api('/api/ops/billing').then(setBill).catch(() => {});
  }, [meta?.company.id]);
  if (!can(meta, 'people.write')) return null;
  const price = (s: string) => bill?.prices?.[s] ? ` $${bill.prices[s]}` : '';
  const put = (i: number, x: Partial<Row>) => setRows(rows.map((r, j) => j === i ? { ...r, ...x } : r));
  const ready = rows.filter(r => r.email.trim()), tiers = !!d?.tiers, tierOf = (r: { role: string; seat: string }) => r.role === 'customer' ? '' : r.seat || SUGGESTED[r.role];
  const adding = useCost(bill?.on && tiers && ready.some(r => r.role !== 'customer') ? ready.map(r => ({ role: r.role, seat: tierOf(r) || undefined })) : []);
  async function send(list: Row[]) {
    setBusy(true); setBad([]);
    try {
      const r = await api('/api/ops/members/invite', { method: 'POST', json: { people: list.map(x => ({ ...x, seat: tierOf(x) })) } });
      setBad(r.problems);
      const left = list.filter(x => r.problems.some((p: any) => p.email.toLowerCase() === x.email.trim().toLowerCase()));
      setRows(left.length ? left : [blank(list[0]?.role)]);
      if (r.added.length) toast(r.added.length === 1 ? `${r.added[0]} was added and emailed.` : `${r.added.length} people were added and emailed.`);
      await load();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  async function act(f: () => Promise<any>, msg: string) { try { await f(); toast(msg); setSure(''); setDraft(null); await load(); teamChanged(); } catch (e: any) { toastErr(e.message); } }
  const patch = (id: string, body: any) => act(() => api(`/api/ops/members/${id}`, { method: 'PATCH', json: body }), 'Saved.');
  /** What the two pickers show: the change being thought about, or what is saved. */
  const pick = (m: any) => { const x = draft?.id === m.id ? draft : null, role = x?.role ?? m.role; return { role, seat: x?.seat ?? (m.seat || SUGGESTED[role] || '') }; };
  const change = (m: any, x: { role?: string; seat?: string }) => { const n = { ...(draft?.id === m.id ? draft : {}), id: m.id, ...x }; if (n.role === m.role) delete n.role; if (n.seat === m.seat) delete n.seat; setSure(''); setDraft(n.role || n.seat ? n : null); };
  const words = (i: any) => `I added you to ${meta!.company.name} on ${PRODUCT}. Open ${location.origin} and sign in with ${i.email}. There is no password, it emails you a code.`;
  async function copy(i: any) { try { await navigator.clipboard.writeText(words(i)); toast('Copied. Paste it into a text.'); } catch { toastErr(words(i)); } }
  return (
    <div className="sheet" id="team">
      <div className="sheet-h"><h2>Team</h2><span className="tiny mute">{d ? `${d.members.length} joined${d.invites?.length ? `, ${d.invites.length} invited` : ''}` : ''}</span></div>
      {admin && <form className="sheet-b stack tm-add" onSubmit={e => { e.preventDefault(); if (ready.length) send(ready); }}>
        {paste !== null ? <>
          <div className="field"><label htmlFor="tm-paste">One person per line: name and email, in any order</label>
            <textarea id="tm-paste" className="input" rows={6} autoFocus placeholder={'Sam Field, sam@yourcompany.ca\nKit Lowe, kit@yourcompany.ca'} value={paste} onChange={e => setPaste(e.target.value)} /></div>
          <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn sm" disabled={!readList(paste).length} onClick={() => { setRows([...rows.filter(r => r.email.trim()), ...readList(paste).map(p => ({ ...blank(rows[0]?.role), ...p }))]); setPaste(null); }}>{readList(paste).length ? `Use these ${readList(paste).length}` : 'Use these'}</button><button type="button" className="btn ghost sm" onClick={() => setPaste(null)}>Cancel</button></div>
        </> : <>
          {rows.map((r, i) => <div key={i} className="tm-row">
            <input className="input sm" aria-label="Name" placeholder="Name" autoComplete="off" value={r.name} onChange={e => put(i, { name: e.target.value })} />
            <input className="input sm" type="email" aria-label="Email" placeholder="Email" autoComplete="off" required={i === 0} value={r.email} onChange={e => put(i, { email: e.target.value })} />
            <select className="select sm" aria-label="Role" value={r.role} onChange={e => put(i, { role: e.target.value })}>{ROLE_INFO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {r.role === 'customer' ? <span className="tiny mute tm-free">No charge</span> : tiers ? <select className="select sm" aria-label="AI tier" value={tierOf(r)} onChange={e => put(i, { seat: e.target.value })}>{TIERS.map(([k, l]) => <option key={k} value={k}>{l} AI{price(k)}</option>)}</select> : <span />}
            <span className="tiny mute tm-what">{ROLE_INFO.find(([k]) => k === r.role)![2]}.</span>
            {rows.length > 1 && <button type="button" className="linkish tiny tm-x" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}
          </div>)}
          {bad.length > 0 && <div className="err">{bad.map(b => <div key={b.email + b.why}>{b.email || 'A row with no email'}: {b.why}</div>)}</div>}
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary sm" disabled={busy || !ready.length}>{busy ? 'Adding…' : ready.length > 1 ? `Add ${ready.length} people` : 'Add to the team'}</button>
            <button type="button" className="btn ghost sm" onClick={() => setRows([...rows, blank(rows.at(-1)?.role)])}>Another person</button>
            <button type="button" className="btn ghost sm" onClick={() => setPaste('')}>Paste a list</button>
          </div>
          {adding.key !== '[]' && <div className="small tm-cost" aria-live="polite"><CostWords cost={adding.cost} err={adding.err} joins /></div>}
          <span className="tiny mute">Each person gets an email and signs in with a code, no password.</span>
        </>}
      </form>}
      {admin && tiers && <details className="sheet-b small tm-key"><summary>What role and AI tier mean</summary>
        <p><b>Role</b> is what someone can see, approve and do. <b>AI tier</b> is what they cost a month and which AI answers their everyday questions. {TIER_NOTE}</p>
        {TIERS.map(([k, l, what]) => <div key={k}><b>{l}{price(k)}</b> <span className="mute">{what}.</span></div>)}
      </details>}
      <div className="tm-list">
        {(d?.invites ?? []).map((i: any) => <div key={i.email ?? `${i.created_at} ${i.name}`} className="tm-p">
          <div className="tm-who"><b className="small">{i.name || i.email}</b><div className="tiny mute">{i.name && i.email && `${i.email} · `}{roleName(i.role)}{tiers && i.seat && `, ${tierName(i.seat)} AI`}</div></div>
          <span className="pill amber">Invited</span>
          {admin && <div className="tm-do"><button className="btn ghost sm" onClick={() => copy(i)}>Copy message</button><button className="btn ghost sm" disabled={busy} onClick={() => act(() => api('/api/ops/members/invite', { method: 'POST', json: i }), `Emailed ${i.email} again.`)}>Send again</button><button className="btn ghost sm" onClick={() => act(() => api(`/api/ops/members/invite/${encodeURIComponent(i.email)}`, { method: 'DELETE' }), 'Invite taken back.')}>Take back</button></div>}
        </div>)}
        {(d?.members ?? []).map((m: any) => <div key={m.id} className="tm-p">
          <div className="tm-who"><b className="small">{m.name || m.email}</b>{m.name && m.email && <div className="tiny mute">{m.email}</div>}{m.role === 'customer' && !m.customer_id && <span className="pill amber">Pick which customer</span>}
            {tiers && m.next_seat && <div className="tiny mute">{tierName(m.next_seat)} AI from {day(m.next_at)}, with your next bill. {admin && <button className="linkish" onClick={() => patch(m.id, { seat: m.seat })}>Keep {tierName(m.seat)}</button>}</div>}</div>
          {!admin ? <span className="pill">{roleName(m.role)}</span> : <div className="tm-do">
            <select className="select sm" aria-label={`Role for ${m.name || m.email}`} value={pick(m).role} onChange={e => change(m, { role: e.target.value })}>{ROLE_INFO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {tiers && pick(m).role !== 'customer' && <select className="select sm" aria-label={`AI tier for ${m.name || m.email}`} value={pick(m).seat} onChange={e => change(m, { seat: e.target.value })}>{TIERS.map(([k, l]) => <option key={k} value={k}>{l} AI{price(k)}</option>)}</select>}
            {m.role === 'customer' ? <select className="select sm" aria-label={`Customer for ${m.name || m.email}`} value={m.customer_id ?? ''} onChange={e => patch(m.id, { customer_id: e.target.value || null })}><option value="">Which customer?</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              : <select className="select sm" aria-label={`People record for ${m.name || m.email}`} value={m.person_id ?? ''} onChange={e => patch(m.id, { person_id: e.target.value || null })}><option value="">No staff record</option>{people.map(p => <option key={p.id} value={p.id}>Is {p.name}</option>)}</select>}
            <button className="btn ghost sm" onClick={() => { setDraft(null); setSure(sure === m.id ? '' : m.id); }}>Take off</button></div>}
          {draft?.id === m.id && <Confirm m={m} to={pick(m)} tiers={tiers} save={b => act(() => api(`/api/ops/members/${m.id}`, { method: 'PATCH', json: b }).then(r => { if (r.billing_late) toastErr('Saved. Stripe did not answer, so the bill catches up tonight.'); }), 'Saved.')} cancel={() => setDraft(null)} />}
          {sure === m.id && <div className="note-box small tm-sure" role="group" aria-label="Take off the team"><span>Take {m.name || m.email} off {meta!.company.name}? They can't open it from this moment. Everything they did stays. {bill?.on && m.role !== 'customer' && <Cost changes={[{ id: m.id, role: 'customer' }]} />}</span><div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={() => act(() => api(`/api/ops/members/${m.id}`, { method: 'DELETE' }), `${m.name || m.email} is off the team.`)}>Take off the team</button><button className="btn ghost sm" onClick={() => setSure('')}>Keep</button></div></div>}
        </div>)}
      </div>
    </div>
  );
}

function Cost({ changes }: { changes: Change[] }) { const c = useCost(changes); return <CostWords cost={c.cost} err={c.err} />; }

/** A new role, a new AI tier, or both, said in words with the new monthly cost. Nothing is saved until the button is pressed. */
function Confirm({ m, to, tiers, save, cancel }: { m: any; to: { role: string; seat: string }; tiers: boolean; save: (b: { role?: string; seat?: string }) => Promise<void>; cancel: () => void }) {
  const role = to.role !== m.role, staff = to.role !== 'customer', seat = tiers && staff && to.seat !== m.seat, who = m.name || m.email, [busy, setBusy] = useState(false);
  const body = { ...(role ? { role: to.role } : {}), ...(seat ? { seat: to.seat } : {}) }, c = useCost([{ id: m.id, ...body }]);
  return (
    <div className="note-box small tm-sure" role="group" aria-label={`Change ${who}`}>
      {role && <span><b>Role: {roleName(m.role)} to {roleName(to.role)}.</b> {ROLE_INFO.find(([k]) => k === to.role)![2]}.{tiers && staff && m.seat && !seat ? ` Their AI tier stays ${tierName(m.seat)}.` : ''}</span>}
      {seat && <span><b>AI tier: {m.seat ? `${tierName(m.seat)} to ${tierName(to.seat)}` : tierName(to.seat)}.</b> {TIERS.find(([k]) => k === to.seat)![2]}, {c.cost?.when === 'waits' ? `from ${day(c.cost.next_bill)}. Until then they stay on ${tierName(m.seat)}, which you’ve paid for` : 'from their next question'}.{role ? '' : ` They stay ${roleName(m.role)} and can do everything they can now.`}</span>}
      <span aria-live="polite"><CostWords cost={c.cost} err={c.err} /></span>
      <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={busy || (!c.cost && !c.err)} onClick={async () => { setBusy(true); await save(body); setBusy(false); }}>{busy ? 'Saving…' : 'Confirm the change'}</button><button className="btn ghost sm" disabled={busy} onClick={cancel}>Keep as it is</button></div>
    </div>
  );
}
