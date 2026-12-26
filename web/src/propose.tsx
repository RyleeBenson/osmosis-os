// Propose-and-confirm scheduling (2026-12-15): a booking the AI proposed, with Book it. The press goes to POST
// /api/ops/bookings, which runs every booking rule again before it saves; a refusal shows the rule that stopped it.
import { roleWord } from './ops';
import { useState } from 'react';
import { api } from './api';
import { toast } from './ui';
import { AGENT, PRODUCT } from '../../worker/src/brand';

export interface Proposal { job_id: string; number: string; customer: string; title: string; site: string; unit_id: string; unit_no: string; unit_type: string; start_at: string; end_at: string; crew: { person_id: string; name: string; role: string }[]; reasons: string[]; blocks: string[]; warns: string[] }
const when = (a: string, b: string) => {
  const d = new Date(a + ':00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${d}, ${a.slice(11, 16)}–${a.slice(0, 10) === b.slice(0, 10) ? b.slice(11, 16) : `${b.slice(5, 10)} ${b.slice(11, 16)}`}`;
};

export function ProposalCard({ p, go }: { p: Proposal; go: (to: string) => void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'booked'>('idle');
  const [refused, setRefused] = useState<string[]>([]);
  async function book() {
    setState('busy'); setRefused([]);
    try {
      const r = await api('/api/ops/bookings', { method: 'POST', json: { job_id: p.job_id, unit_id: p.unit_id, kind: 'job', start_at: p.start_at, end_at: p.end_at, crew: p.crew.map(x => ({ person_id: x.person_id, role: x.role })), note: `Proposed by ${AGENT}` } });
      setState('booked'); toast(`${p.unit_no} booked on ${p.number}.${r.conflicts?.length ? ' Warnings kept on the booking.' : ''}`);
    } catch (e: any) {
      setState('idle'); setRefused(e.data?.conflicts?.filter((x: any) => x.level === 'block').map((x: any) => x.msg) ?? [e.message]);
    }
  }
  const blocked = p.blocks.length > 0;
  return (
    <div className={`prop ${state === 'booked' ? 'done' : ''}`} aria-label={`Proposed booking for ${p.number}`}>
      <div className="prop-h"><span className="eyebrow">{state === 'booked' ? 'Booked' : 'Proposed booking'}</span><a href={`/jobs/${p.job_id}`} onClick={e => { e.preventDefault(); go(`/jobs/${p.job_id}`); }}>{p.number}</a></div>
      <div className="prop-what"><b>{p.unit_no}</b> <span className="mute">{p.unit_type}</span></div>
      <div className="small">{when(p.start_at, p.end_at)} · {p.customer}{p.site ? ` · ${p.site}` : ''}</div>
      <div className="small">{p.crew.length ? p.crew.map(x => `${x.name} (${roleWord(x.role).toLowerCase()})`).join(', ') : <span className="mute">No staff yet</span>}</div>
      {p.reasons.length > 0 && <details className="prop-why"><summary className="tiny">Why this one</summary><ul className="tiny">{p.reasons.slice(0, 6).map((r, i) => <li key={i}>{r}</li>)}</ul></details>}
      {p.warns.length > 0 && state !== 'booked' && <ul className="prop-warn tiny">{p.warns.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      {(blocked || refused.length > 0) && state !== 'booked' && <div className="prop-block tiny" role="status">{(refused.length ? refused : p.blocks).map((b, i) => <div key={i}>{b}</div>)}</div>}
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {state === 'booked'
          ? <button className="btn sm ghost" onClick={() => go(`/board?d=${p.start_at.slice(0, 10)}`)}>Open the board</button>
          : <button className="btn sm" disabled={blocked || state === 'busy'} onClick={book}>{state === 'busy' ? 'Booking…' : 'Book it'}</button>}
        <span className="tiny mute">{state === 'booked' ? 'Saved on the board. Change or remove it there.' : blocked ? 'A rule stops this one. Ask for another vehicle, person or time.' : 'Nothing is booked until you press it. The rules are checked again then.'}</span>
      </div>
    </div>
  );
}

// A change a team agent prepared for the team's lead (2026-12-15). The browser sends only which one; the server holds what
// it does, checks the record hasn't moved, and saves it through the same route the screen uses.
export interface Change { id: string; team: string; title: string; lines: { label: string; from?: string; to: string }[] }
export function ChangeCard({ c, go: open, onDone, company }: { c: Change; /** Opened from a link: the company it belongs to, which may not be the one this browser has open. */ company?: string; go?: (to: string) => void; /** Where it was asked from takes over once it is answered. */ onDone?: (saved: boolean, opens?: string) => void }) {
  const [made, setMade] = useState<{ opens?: string; number?: string }>({});
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'dropped' | 'closed'>('idle');
  const [why, setWhy] = useState('');
  async function press(go: boolean) {
    setState('busy'); setWhy('');
    try { const r = await api(`/api/ask/change/${c.id}`, { method: 'POST', json: { go }, ...(company ? { headers: { 'x-company': company } } : {}) }); setMade(r); setState(go ? 'done' : 'dropped'); if (go) toast(`Saved: ${c.title}.`); setWhy(r.needs ?? ''); onDone?.(go, r.opens); }
    catch (e: any) { setWhy(e.message); setState('closed'); }
  }
  const take = /^(Remove|Cancel|Retire)/.test(c.title);
  return (
    <div className={`prop ${state === 'done' ? 'done' : ''}`} aria-label={c.title}>
      <div className="prop-h"><span className="eyebrow">{({ done: 'Saved', dropped: 'Not saved', closed: 'Not saved' } as any)[state] ?? 'Ready to confirm'}</span></div>
      <div className="prop-what"><b>{c.title}</b></div>
      {c.lines.length > 0 && <dl className="chg">{c.lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd>{l.from !== undefined && <><s>{l.from || 'blank'}</s> </>}<span>{l.to}</span></dd></div>)}</dl>}
      {why && <div className={state === 'closed' ? 'prop-block tiny' : 'tiny mute'} role="status">{why}</div>}
      {state === 'closed' && onDone && <div className="row"><button className="btn sm" onClick={() => onDone(false)}>Close</button></div>}
      {state === 'done' && made.opens && open && <div className="row"><button className="btn sm" onClick={() => open(made.opens!)}>Open {made.number?.split(', ')[0] || 'it'}</button></div>}
      {(state === 'idle' || state === 'busy') && <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className={`btn sm ${take ? 'danger' : ''}`} disabled={state === 'busy'} onClick={() => press(true)}>{state === 'busy' ? 'Saving…' : 'Confirm'}</button>
        <button className="btn sm ghost" disabled={state === 'busy'} onClick={() => press(false)}>Not now</button>
        <span className="tiny mute">Nothing is saved until you confirm.</span>
      </div>}
    </div>
  );
}

// Something to be done in a tool the owner linked (worker/src/ops/outside.ts). The server holds exactly what goes out, and
// all of it is shown here. It goes once: a failure after it left says so, and is never tried again on its own.
export interface Out { id: string; tool: string; title: string; lines: { label: string; to: string }[]; /** Went out on its own: auto-approve is on for the link. */ auto?: boolean; status?: string; by?: string; said?: string; opens?: string; error?: string; /** Why it waits for Confirm when auto-approve is on. */ why?: string; /** Posts to the company’s own account: can take minutes. */ posts?: boolean }
/** `whole`: a built tool asked, so it gets the service's whole answer too. */
export function OutCard({ o, onDone, whole }: { o: Out; whole?: boolean; onDone?: (sent: boolean, said: string, answer?: { data: unknown; passes: Record<string, string> }) => void }) {
  if (o.auto) return <AutoDone o={o} />;
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'dropped' | 'closed'>('idle');
  const [why, setWhy] = useState('');
  const [opens, setOpens] = useState('');
  async function press(go: boolean) {
    setState('busy'); setWhy('');
    try { const r = await api(`/api/ops/outside/do/${o.id}`, { method: 'POST', json: { go, ...(whole ? { whole } : {}) } }); setState(go ? 'done' : 'dropped'); if (go) { toast(`Sent to ${o.tool}.`); setWhy(r.said ?? ''); setOpens(/^https:\/\//i.test(r.opens ?? '') ? r.opens : ''); } onDone?.(go, r.raw ?? r.said ?? '', whole && go ? { data: r.data ?? null, passes: r.passes ?? {} } : undefined); }
    catch (e: any) { setWhy(e.message); setState('closed'); }
  }
  return (
    <div className={`prop ${state === 'done' ? 'done' : ''}`} aria-label={`${o.title} in ${o.tool}`}>
      <div className="prop-h"><span className="eyebrow">{({ done: `Sent to ${o.tool}`, dropped: 'Not sent', closed: 'Not finished' } as any)[state] ?? `Goes to ${o.tool}`}</span></div>
      <div className="prop-what"><b>{o.title}</b></div>
      {o.lines.length > 0 && <dl className="chg out">{o.lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd><span>{l.to || 'blank'}</span></dd></div>)}</dl>}
      {why && <div className={state === 'closed' ? 'prop-block tiny' : 'tiny mute'} role="status">{state === 'done' ? `${o.tool} answered. ${why}` : why}</div>}
      {state === 'done' && opens && <div className="row"><a className="btn sm ghost" href={opens} target="_blank" rel="noopener noreferrer">{o.posts ? 'Open it' : `Open it in ${o.tool}`}</a></div>}
      {state === 'closed' && onDone && <div><button className="btn sm" onClick={() => onDone(false, why)}>Close</button></div>}
      {(state === 'idle' || state === 'busy') && <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn sm" disabled={state === 'busy'} onClick={() => press(true)}>{state === 'busy' ? 'Sending…' : 'Confirm'}</button>
        <button className="btn sm ghost" disabled={state === 'busy'} onClick={() => press(false)}>Not now</button>
        <span className="tiny mute">{state === 'busy' && o.posts ? 'Sending. A long video can take a few minutes; keep this open.' : `This is exactly what ${o.tool} gets. Nothing goes out until you confirm.`}</span>
      </div>}
      {o.why && o.why !== 'off' && (state === 'idle' || state === 'busy') && <div className="tiny mute">Auto-approve is on, but this one waits: {o.why === 'stopped' ? 'you pressed Stop' : o.why}.</div>}
    </div>
  );
}

// Something that went to a linked tool without a Confirm, because an owner turned auto-approve on for it (2026-12-22). It is
// already done (or failed); the card says so, shows exactly what went, and who turned auto-approve on.
function AutoDone({ o }: { o: Out }) {
  const ok = o.status === 'done', opens = /^https:\/\//i.test(o.opens ?? '') ? o.opens : '';
  return (
    <div className={`prop ${ok ? 'done' : ''}`} aria-label={`${o.title} in ${o.tool}`}>
      <div className="prop-h"><span className="eyebrow">{ok ? `Sent to ${o.tool} without Confirm` : o.status === 'unsure' ? 'May not have gone through' : `${o.tool} refused it`}</span></div>
      <div className="prop-what"><b>{o.title}</b></div>
      {o.lines.length > 0 && <dl className="chg out">{o.lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd><span>{l.to || 'blank'}</span></dd></div>)}</dl>}
      {!ok && o.error && <div className="prop-block tiny" role="status">{o.error}</div>}
      {ok && o.said && <div className="tiny mute" role="status">{o.tool} answered. {o.said}</div>}
      {ok && opens && <div className="row"><a className="btn sm ghost" href={opens} target="_blank" rel="noopener noreferrer">{o.posts ? 'Open it' : `Open it in ${o.tool}`}</a></div>}
      <div className="tiny mute">Auto-approve for {o.tool} was turned on by {o.by || 'an owner'}. This is in the record of changes, marked auto-approved.</div>
    </div>
  );
}

// A check-in the person told Ask to make (2026-12-16). It's already saved: their words were the press. The card says what
// was saved and opens the pre-trip, filled in and waiting for their own checks.
export interface CheckedIn { action?: string; title: string; notes: string[]; own_vehicle: boolean; job: { id: string; number: string; customer: string; site: string } | null; pretrip: { unit_id: string; unit_no: string } | null; timesheet: { status: string; start: string; end: string; hours: number } | null; location: 'taken' | 'none' | null }
export function CheckinCard({ x, go, onPretrip }: { x: CheckedIn; go: (to: string) => void; onPretrip: (u: { unit_id: string; unit_no: string }) => void }) {
  return (
    <div className="prop done" aria-label="Check-in saved">
      <div className="prop-h"><span className="eyebrow">Saved</span>{x.job && <a href={`/jobs/${x.job.number}`} onClick={e => { e.preventDefault(); go(`/jobs/${x.job!.number}`); }}>{x.job.number}</a>}</div>
      <div className="prop-what"><b>{x.title}</b></div>
      {x.job && <div className="small">{[x.job.customer, x.job.site].filter(Boolean).join(' · ')}</div>}
      {x.notes.length > 0 && <ul className="prop-warn tiny">{x.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {x.own_vehicle && <div className="small">In your own vehicle, so no pre-trip.</div>}
      {x.pretrip && <div className="small">Pre-trip on {x.pretrip.unit_no} is filled in. The checks are yours to do.</div>}
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {x.pretrip && <button className="btn sm" onClick={() => onPretrip(x.pretrip!)}>Do the pre-trip</button>}
        {x.action !== 'late' && <button className="btn sm ghost" onClick={() => go('/time')}>My timesheet</button>}
        <span className="tiny mute">{x.timesheet?.status === 'draft' ? 'Your timesheet is a draft until you check it and send it in.' : ''}{x.location === 'none' ? ' Saved without your location.' : ''}</span>
      </div>
    </div>
  );
}

// An alert or timed message Ask filled in (2026-12-16). Nothing is on until the person presses; the server checks it again then.
export interface AlertReady { alert?: any; stop?: string; title: string; lines: { label: string; to: string }[]; notes: string[] }
export function AlertCard({ x, go }: { x: AlertReady; go: (to: string) => void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'dropped'>('idle');
  const [why, setWhy] = useState('');
  async function press() {
    setState('busy'); setWhy('');
    try { x.stop ? await api(`/api/ops/alerts/${x.stop}`, { method: 'PATCH', json: { active: false } }) : await api('/api/ops/alerts', { method: 'POST', json: x.alert }); setState('done'); toast(x.stop ? 'Alert turned off.' : 'Alert is on.'); dispatchEvent(new Event('sr-alerts-changed')); }
    catch (e: any) { setWhy(e.message); setState('idle'); }
  }
  return (
    <div className={`prop ${state === 'done' ? 'done' : ''}`} aria-label={x.title}>
      <div className="prop-h"><span className="eyebrow">{state === 'done' ? (x.stop ? 'Off' : 'On') : state === 'dropped' ? 'Not saved' : x.stop ? 'Ready to turn off' : 'Ready to turn on'}</span></div>
      <div className="prop-what"><b>{x.title}</b></div>
      <dl className="chg">{x.lines.filter(l => l.to !== x.title).map((l, i) => <div key={i}><dt>{l.label}</dt><dd>{l.to}</dd></div>)}</dl>
      {x.notes.length > 0 && state !== 'dropped' && <ul className="prop-warn tiny">{x.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {why && <div className="prop-block tiny" role="status">{why}</div>}
      {state === 'done' ? <div className="row"><button className="btn sm ghost" onClick={() => go('/alerts')}>See your alerts</button></div>
        : state !== 'dropped' && <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn sm" disabled={state === 'busy'} onClick={press}>{state === 'busy' ? 'Saving…' : x.stop ? 'Turn it off' : 'Turn it on'}</button>
          <button className="btn sm ghost" disabled={state === 'busy'} onClick={() => setState('dropped')}>Not now</button>
        </div>}
    </div>
  );
}

export interface PageReady { name: string; page: any; new_lists: any[]; opens: { who: string; sees: string[]; sends: string[]; checks: string[] }; missing: string; asked: string; page_id?: string }
/** A page for people outside, drafted by Ask. Save keeps a draft; an owner opens it from its own screen. */
export function PageCard({ x, go }: { x: PageReady; go: (to: string) => void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'dropped'>('idle'), [why, setWhy] = useState(''), [id, setId] = useState(x.page_id ?? '');
  async function press() {
    setState('busy'); setWhy('');
    try { const json = { name: x.page_id ? undefined : x.name, page: x.page, new_lists: x.new_lists, asked: x.asked }; const r = x.page_id ? await api(`/api/ops/pages/${x.page_id}`, { method: 'PATCH', json }) : await api('/api/ops/pages', { method: 'POST', json }); if (r.id) setId(r.id); setState('done'); toast('Saved as a draft.'); if (x.new_lists.length) dispatchEvent(new Event('custom-nav')); }
    catch (e: any) { setWhy(e.message); setState('idle'); }
  }
  const rows: [string, string][] = [['Opens for', x.opens.who], ...x.opens.sees.map(v => ['They see', v] as [string, string]), ...x.opens.sends.map(v => ['They send', v] as [string, string]), ...x.opens.checks.map(v => [`${PRODUCT} checks`, v] as [string, string]), ...x.new_lists.map(l => ['New list', `${l.name}: ${l.fields.map((f: any) => f.label).join(', ')}`] as [string, string])];
  return (
    <div className={`prop ${state === 'done' ? 'done' : ''}`} aria-label={x.name}>
      <div className="prop-h"><span className="eyebrow">{state === 'done' ? 'Draft saved, not open yet' : state === 'dropped' ? 'Not saved' : x.page_id ? 'Page change, ready to save' : 'Page draft, ready to save'}</span></div>
      <div className="prop-what"><b>{x.name}</b></div>
      <dl className="chg">{rows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {x.missing && state !== 'dropped' && <ul className="prop-warn tiny"><li>Left out: {x.missing}</li></ul>}
      {why && <div className="prop-block tiny" role="status">{why}</div>}
      {state === 'done' ? <div className="row"><button className="btn sm" onClick={() => go(`/pages/${id}`)}>Look at it and publish</button></div>
        : state !== 'dropped' && <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn sm" disabled={state === 'busy'} onClick={press}>{state === 'busy' ? 'Saving…' : 'Save the draft'}</button>
          <button className="btn sm ghost" disabled={state === 'busy'} onClick={() => setState('dropped')}>Not now</button>
        </div>}
    </div>
  );
}
