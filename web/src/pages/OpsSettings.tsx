// Settings for operations: who has which role, what each unit type needs, sample data and deleting the workspace.
import { MENU_GROUPS, MENU_FIXED, menuHides, menuRank, shortMenu, type MenuPrefs } from '../menu';
import { screenOf } from '../../../worker/src/ops/screens';
import { useEffect, useState } from 'react';
import { api, setViewAs, leaveCompany, viewHeaders } from '../api';
import { toast, Link, toastErr } from '../ui';
import { useMeta, can, cap, ow, say, vw, inCanada, onTheRoad, addressHint } from '../ops';
import { INDUSTRIES } from './SetUpCompany';
import { ZonePick } from '../zonepick';
import { placeTo } from '../place';
import { restore } from '../history';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

const ROLES: [string, string][] = [['owner', 'Owner'], ['dispatcher', 'Scheduler'], ['office', 'Office'], ['field', 'Staff'], ['sales', 'Sales'], ['supervisor', 'Supervisor'], ['manager', 'Manager']];

export function TypeRules() {
  const { meta, reload } = useMeta();
  const [edit, setEdit] = useState<string>('');
  const [f, setF] = useState<any>({});
  // The type's pre-trip checklist, one check per line. Sent only when someone changed it, so an untouched type keeps the standard list.
  const [list, setList] = useState(''); const [listWas, setListWas] = useState('');
  useEffect(() => { if (!edit) return; setList(''); setListWas(''); api(`/api/ops/pretrip-items?type=${encodeURIComponent(edit)}`).then(r => { setList(r.items.join('\n')); setListWas(r.items.join('\n')); }).catch(() => {}); }, [edit]);
  if (!meta) return null;
  const write = can(meta, 'fleet.write');
  async function save() {
    try { await api(`/api/ops/types/${edit}`, { method: 'PATCH', json: { ...f, pretrip_items: list === listWas ? undefined : list, tickets: String(f.tickets).split(',').map((s: string) => s.trim()).filter(Boolean) } }); toast('Saved. The board and pre-trips use this now.'); setEdit(''); reload(); } catch (e: any) { toastErr(e.message); }
  }
  async function remove() {
    if (!confirm(`Remove ${f.label} from your unit types? You can add it back any time.`)) return;
    try { await api(`/api/ops/setup/types/${edit}`, { method: 'DELETE' }); toast(`${f.label} removed.`); setEdit(''); reload(); } catch (e: any) { toastErr(e.message); }
  }
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Unit types and who can run them</h2></div>
      <table className="log"><tbody>{meta.types.map(t => edit === t.code ? (
        <tr key={t.code}><td colSpan={3}>
          <div className="stack" style={{ gap: 8 }}>
            <div className="two"><div className="field"><label>Name</label><input className="input" value={f.label} onChange={e => setF({ ...f, label: e.target.value })} /></div>
              <div className="field"><label>Licence class</label><select className="select" value={f.licence_class} onChange={e => setF({ ...f, licence_class: Number(e.target.value) })}><option value={0}>Any licence</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>Class {n}</option>)}</select></div></div>
            <div className="field"><label>Required certificates (comma separated)</label><input className="input" value={f.tickets} onChange={e => setF({ ...f, tickets: e.target.value })} /></div>
            <label className="row small"><input type="checkbox" checked={!!f.pretrip} onChange={e => setF({ ...f, pretrip: e.target.checked ? 1 : 0 })} /> Needs a pre-trip every day it goes out</label>
            {!!f.pretrip && <div className="field"><label htmlFor="ty-list">Pre-trip checklist (one check per line)</label><textarea id="ty-list" className="input" rows={8} value={list} onChange={e => setList(e.target.value)} /></div>}
            {!f.pretrip && <div className="tiny mute">Teams won’t be asked for one on this type. Check your local rules first: many places require a daily inspection on heavier vehicles.</div>}
            <div className="row wrap small"><label className="row"><input type="checkbox" checked={!!f.air_brake} onChange={e => setF({ ...f, air_brake: e.target.checked ? 1 : 0 })} /> Air brake (Q)</label>
              <label className="row"><input type="checkbox" checked={!!f.powered} onChange={e => setF({ ...f, powered: e.target.checked ? 1 : 0 })} /> Needs a driver</label>
              <label className="row">Staff <input className="input" style={{ width: 60 }} type="number" min={0} max={6} value={f.crew_size} onChange={e => setF({ ...f, crew_size: Number(e.target.value) })} /></label>
              <span className="sp" /><button className="btn ghost sm" onClick={remove}>Remove type</button><button className="btn ghost sm" onClick={() => setEdit('')}>Cancel</button><button className="btn sm" onClick={save}>Save</button></div>
          </div>
        </td></tr>
      ) : (
        <tr key={t.code} className={write ? 'click' : ''} onClick={() => { if (!write) return; setEdit(t.code); setF({ ...t, tickets: JSON.parse(t.tickets).join(', ') }); }}>
          <td><b>{t.label}</b><div className="tiny mute">{t.powered ? `staff of ${t.crew_size}` : 'towed / no driver'}{(t as any).pretrip === 0 && ' · no pre-trip'}</div></td>
          <td className="small">{t.powered ? `${t.licence_class ? `Class ${t.licence_class}` : 'Any licence'}${t.air_brake ? ' + Q' : ''}` : '—'}</td>
          <td className="small mute">{JSON.parse(t.tickets).join(', ') || '—'}</td>
        </tr>
      ))}</tbody></table>
      {write && <AddType onDone={reload} />}
      <div className="sheet-b tiny mute">The board only offers people who hold the licence class and every certificate listed, valid on the day of the job. Tap a type to change it, or to remove one you do not run.</div>
    </div>
  );
}

function AddType({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ label: '', licence_class: inCanada() ? 5 : 0, tickets: '', crew_size: 1, powered: true, air_brake: false });
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try { await api('/api/ops/setup/types', { method: 'POST', json: f }); toast(`${f.label} added. Pick it when you add a vehicle.`); setF({ ...f, label: '', tickets: '' }); onDone(); } catch (err: any) { toastErr(err.message); }
  }
  return (
    <form className="sheet-b row wrap" style={{ gap: 8, borderTop: '1px solid var(--line)' }} onSubmit={add}>
      <input className="input sm" style={{ flex: 2, minWidth: 160 }} required aria-label="New unit type" placeholder="New unit type, like Service van" value={f.label} onChange={e => setF({ ...f, label: e.target.value })} />
      <select className="select sm" aria-label="Licence class" value={f.licence_class} onChange={e => setF({ ...f, licence_class: Number(e.target.value) })}><option value={0}>Any licence</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>Class {n}</option>)}</select>
      <input className="input sm" style={{ flex: 2, minWidth: 160 }} aria-label="Required certificates, comma separated" placeholder="Required certificates (comma separated)" value={f.tickets} onChange={e => setF({ ...f, tickets: e.target.value })} />
      <label className="row small"><input type="checkbox" checked={!f.powered} onChange={e => setF({ ...f, powered: !e.target.checked })} /> Towed, no driver</label>
      <button className="btn sm">Add type</button>
    </form>
  );
}

/** Sample data: one tap takes it out (Rylee, 2026-12-19: "get rid of the stupid sample data that nobody wants"). New
 *  workspaces start without it; loading it is a quiet choice here, never pushed on Home. Every sample row is marked, so
 *  removing it never touches what the company added itself, and it can be loaded again. */
export function SampleData() {
  const { meta, reload } = useMeta();
  const [busy, setBusy] = useState(''), [sure, setSure] = useState(false);
  if (!meta || !can(meta, 'admin')) return null;
  async function load() { setBusy('load'); try { const r = await api('/api/ops/admin/sample', { method: 'POST' }); toast(`Sample loaded: ${r.units} vehicles, ${r.people} people.`); setSure(false); reload(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function clear() { setBusy('clear'); try { await api('/api/ops/admin/sample', { method: 'DELETE' }); toast('Sample data removed. Everything you added yourself is still here.'); reload(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  return (
    <div className="sheet" id="sample">
      <div className="sheet-h"><h2>Sample data</h2><span className="sp" />{meta.sample ? <span className="sample-flag">In this workspace</span> : <span className="pill">None</span>}</div>
      <div className="sheet-b stack small">
        {meta.sample ? <>
          <p style={{ margin: 0 }}>Made-up people, vehicles, customers and jobs are mixed in with your own. Take them all out in one step: anything you added yourself stays.</p>
          <div className="row wrap" style={{ gap: 8 }}><button className="btn primary sm" onClick={clear} disabled={!!busy}>{busy === 'clear' ? 'Removing…' : 'Remove sample data'}</button></div>
        </> : <>
          <p style={{ margin: 0 }}>This workspace has only your own records.</p>
          {!sure ? <div><button className="btn ghost sm" onClick={() => setSure(true)} disabled={!!busy}>Load sample data to try things out</button></div>
            : <div className="note-box stack small" style={{ gap: 8 }} role="group" aria-label="Load sample data">
              <span>Add a made-up set of people, vehicles, customers and a week of jobs next to your own? Every sample row is marked and comes out in one step here.</span>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><button className="btn sm" onClick={load} disabled={!!busy}>{busy === 'load' ? 'Loading…' : 'Load sample data'}</button><button className="btn ghost sm" onClick={() => setSure(false)} disabled={!!busy}>Not now</button></div>
            </div>}
        </>}
      </div>
    </div>
  );
}

/** Delete the whole workspace (Rylee, 2026-12-19). Owner only; the server checks it too (workspace.ts). Asked in place, not in a
 *  browser dialog, so it works in the Mac app. The name has to be typed, and an export is offered first. */
export function DeleteWorkspace() {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null), [open, setOpen] = useState(false), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState('');
  const ok = !!meta && meta.role === 'owner' && !meta.viewing && !meta.settings.presentation;
  useEffect(() => { if (ok) api('/api/ops/leave').then(setD).catch(() => {}); }, [meta?.company.id, ok]);
  if (!ok || !d) return null;
  const others = (meta!.workspaces ?? []).filter(w => w.id !== meta!.company.id);
  async function del() {
    setBusy(true);
    try { const r = await api('/api/ops/leave', { method: 'POST', json: { confirm: typed } }); setDone(r.delete_by); leaveCompany(); }
    catch (e: any) { toastErr(e.message); setBusy(false); }
  }
  if (done) return (
    <div className="sheet" id="delete">
      <div className="sheet-h"><h2>Workspace deleted</h2></div>
      <div className="sheet-b stack small" role="status">
        <p style={{ margin: 0 }}><b>{d.name}</b> is deleted. Nobody can open it now and nothing more is charged. Its records and files are removed for good by {new Date(done + 'T12:00:00').toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}.</p>
        <div><button className="btn sm" onClick={() => { location.href = '/'; }}>{others.length ? `Open ${others[0].name}` : 'Continue'}</button></div>
      </div>
    </div>
  );
  return (
    <div className="sheet danger-zone" id="delete">
      <div className="sheet-h"><h2>Delete workspace</h2></div>
      <div className="sheet-b stack small">
        {!d.can ? <p className="mute" style={{ margin: 0 }}>{d.why.join(' ')}</p> : <>
          <p style={{ margin: 0 }}>Close <b>{d.name}</b> for good. The plan is cancelled, everyone loses access right away, and its pages and links stop working. Service Road removes its records and files within {d.days} days; until then, ask at serviceroad.ca/#contact if it was a mistake.</p>
          {!open ? <div><button className="btn ghost sm danger-t" onClick={() => setOpen(true)}>Delete workspace…</button></div> : <div className="stack small" style={{ gap: 8 }}>
            <p className="tiny mute" style={{ margin: 0 }}>Want a copy first? Use Export company data on this page before you delete.</p>
            <label htmlFor="del-name" className="small">Type <b>{d.name}</b> to confirm</label>
            <input id="del-name" className="input sm" autoComplete="off" spellCheck={false} value={typed} onChange={e => setTyped(e.target.value)} style={{ maxWidth: 320 }} />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn danger sm" disabled={busy || typed.trim() !== d.name} onClick={del}>{busy ? 'Deleting…' : 'Delete this workspace'}</button>
              <button className="btn ghost sm" disabled={busy} onClick={() => { setOpen(false); setTyped(''); }}>Keep it</button>
            </div>
          </div>}
        </>}
      </div>
    </div>
  );
}

/** Owner tool: preview the app as any role, as a specific employee or customer. The server enforces it. */
export function ViewAsPicker() {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState('dispatcher');
  const [people, setPeople] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [who, setWho] = useState('');
  useEffect(() => { if (open) { api('/api/ops/people').then(r => setPeople(r.people)); api('/api/ops/customers').then(r => setCustomers(r.customers)); } }, [open]);
  if (!open) return <button className="navlink" style={{ border: 0, background: 'transparent', width: '100%', textAlign: 'left' }} onClick={() => setOpen(true)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>View as…</button>;
  const list = role === 'field' ? people : role === 'customer' ? customers : [];
  const go = () => {
    const label = role === 'field' ? `Field · ${people.find(p => p.id === who)?.name ?? 'no person'}` : role === 'customer' ? `Customer · ${customers.find(c => c.id === who)?.name}` : role[0].toUpperCase() + role.slice(1);
    setViewAs({ role, ...(role === 'field' && who ? { person: who } : {}), ...(role === 'customer' ? { customer: who } : {}), label });
  };
  return (
    <div className="viewas">
      <div className="eyebrow">See the app as</div>
      <select className="select" style={{ fontSize: 13 }} value={role} onChange={e => { setRole(e.target.value); setWho(''); }}>
        {ROLES.filter(([k]) => k !== 'owner').map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="customer">Customer</option>
      </select>
      {list.length > 0 && <select className="select" style={{ fontSize: 13 }} value={who} onChange={e => setWho(e.target.value)}><option value="">{role === 'field' ? 'Which employee?' : 'Which customer?'}</option>{list.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
      <div className="row"><button className="btn ghost sm" onClick={() => setOpen(false)}>Cancel</button><button className="btn sm" disabled={(role === 'customer' || role === 'field') && !who} onClick={go}>View</button></div>
    </div>
  );
}

export function CompanyRules() {
  const { meta, reload } = useMeta();
  if (!meta || !can(meta, 'admin')) return null;
  const s = meta.settings;
  async function save(patch: any) { try { await api('/api/ops/settings', { method: 'PATCH', json: patch }); toast('Saved.'); reload(); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Dispatch rules</h2></div>
      <div className="sheet-b stack small">
        {vw().oil && <label className="row"><input type="checkbox" checked={!!(s as any).teamLock} onChange={e => save({ teamLock: e.target.checked }).then(() => { location.href = '/'; })} /><span><b>Turn off market screens for everyone</b>. Market activity, the market map, operators and AI market reports are switched off for the whole company, on the server. Everything about your own vehicles, people and work stays.</span></label>}
        <label className="row"><input type="checkbox" checked={!!s.autoSheets} onChange={e => save({ autoSheets: e.target.checked })} /><span><b>Send tomorrow's day sheets automatically</b> every evening at 7 PM (8 PM in summer). People linked to an employee get a phone notification; everyone else's sheet is ready to print.</span></label>
        <div className="row wrap">
          <label className="row">Warn above <input className="input" style={{ width: 64 }} type="number" defaultValue={s.warnHours} onBlur={e => save({ warnHours: e.target.value })} /> h/day</label>
          <label className="row">Block above <input className="input" style={{ width: 64 }} type="number" defaultValue={s.maxHours} onBlur={e => save({ maxHours: e.target.value })} /> h/day</label>
          <label className="row">{'Certificate warning'} <input className="input" style={{ width: 64 }} type="number" defaultValue={s.expiryWarnDays} onBlur={e => save({ expiryWarnDays: e.target.value })} /> days</label>
        </div>
        <div className="row wrap" id="pretrip-photos">
          <label className="row" htmlFor="ptp-mode"><b>Pre-trip photos</b> (front, back, left, right)</label>
          <select id="ptp-mode" className="select" style={{ width: 'auto' }} value={s.pretripPhotos ?? 'off'} onChange={e => save({ pretripPhotos: e.target.value })}><option value="off">Optional</option><option value="all">Required on every {vw().vehicle}</option><option value="weight">Required over a weight</option></select>
          {s.pretripPhotos === 'weight' && <label className="row">over <input className="input" style={{ width: 88 }} type="number" defaultValue={s.pretripPhotoKg ?? 4500} onBlur={e => save({ pretripPhotoKg: e.target.value })} /> kg registered gross weight</label>}
        </div>
        {s.pretripPhotos === 'weight' && <div className="tiny mute">Set each vehicle's registered gross weight on its Edit screen. Vehicles with no weight entered are not asked for photos.</div>}
      </div>
    </div>
  );
}

/** What an area of the AI's access is called: a company nobody drives for has no vehicles or day sheets. */
const areaName = (k: string, l: string) => onTheRoad() ? say(l) : ({ fleet: 'Board and day sheets', people: 'People, certificates and hours', billing: 'Work orders and invoices', safety: 'Safety checks and incidents' } as Record<string, string>)[k] ?? say(l);
const PROFILE: [string, string, string][] = [
  ['about', 'What the company does', 'What you do, for whom, and where. For example: short videos and podcasts for restaurants, or commercial landscaping and snow removal.'],
  ['services', 'Services and units', 'The work and what you run it with. For example: plowing and sanding; 4 pickups with plows, 2 skid steers; 24-hour call-out.'],
  ['areas', 'Areas and locations', 'Towns and areas you cover, and where your locations are.'],
  ['terms', 'Words you use', 'Names your team uses. For example: "the north lot" is the back lot at the hospital.'],
  ['customers', 'Customers’ short names (never shown to customers)', 'For example: North Ridge Property Management is "NRPM".'],
  ['tone', 'How written things should sound', 'Short, plain, field words.'],
];

const BRAND: [string, string, string, number][] = [
  ['tagline', 'Tagline', 'The line under your name, if you have one.', 1],
  ['describes', 'How you describe yourselves', 'A sentence or two, the way you would say it to a customer.', 2],
  ['examples', 'Lines in your own voice', 'Two or three sentences you have written that sound like you.', 3],
  ['useWords', 'Words you use', 'For example: tune-up, call-out, first look.', 1],
  ['avoidWords', 'Words to avoid', 'For example: solutions, synergy, world-class.', 1],
  ['colours', 'Colours', 'For example: #1a4d8f, #f2a900', 1],
  ['fonts', 'Fonts', 'For example: Roboto Condensed', 1],
  ['social', 'Social pages', 'One link on each line.', 3],
];
/** Owner: how the company presents itself. Ads, email replies and customer reports are drafted to sound like this. */
export function BrandCard() {
  const { meta, reload } = useMeta();
  const [b, setB] = useState<Record<string, string> | null>(null);
  useEffect(() => { if (meta) setB({ ...((meta.settings as any).brand ?? {}) }); }, [meta?.company.id]);
  if (!meta || !can(meta, 'admin') || !b) return null;
  async function save() { try { await api('/api/ops/settings', { method: 'PATCH', json: { brand: b } }); toast('Saved. New drafts use it from now on.'); reload(); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="sheet" id="brand">
      <div className="sheet-h"><h2>Brand and voice</h2></div>
      <div className="sheet-b stack small">
        <p className="mute" style={{ margin: 0 }}>Ads, email replies and customer reports are drafted to sound like this. It only guides the wording: a claim in an ad still needs its own proof. How it should sound is in the company profile above.</p>
        {BRAND.map(([k, label, ph, n]) => <label key={k} className="stack" style={{ gap: 4 }}><b>{label}</b>{n > 1 ? <textarea className="input" rows={n} maxLength={100000} placeholder={ph} value={b[k] ?? ''} onChange={e => setB({ ...b, [k]: e.target.value })} /> : <input className="input" maxLength={1000} placeholder={k === 'useWords' ? ow(ph, 'For example: call-out, walkthrough, as found.') : ph} value={b[k] ?? ''} onChange={e => setB({ ...b, [k]: e.target.value })} />}</label>)}
        <div className="row"><button className="btn sm" onClick={save}>Save brand</button></div>
      </div>
    </div>
  );
}

/** Owner: describe the company once; every AI prompt (Ask, the brief, reports, inbox, capture) uses it. */
export function CompanyProfileCard() {
  const { meta, reload } = useMeta();
  const [p, setP] = useState<Record<string, string> | null>(null);
  useEffect(() => { if (meta) setP({ ...((meta.settings as any).profile ?? {}) }); }, [meta?.company.id]);
  if (!meta || !can(meta, 'admin') || !p) return null;
  async function save() { try { await api('/api/ops/settings', { method: 'PATCH', json: { profile: p } }); toast(`Saved. ${AGENT} uses it from the next question.`); reload(); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="sheet" id="profile">
      <div className="sheet-h"><h2>Company profile for the AI</h2></div>
      <div className="sheet-b stack small">
        <p className="mute" style={{ margin: 0 }}>{AGENT}, the morning brief, reports, the inbox and Capture read this so they know your company. Facts only, no prices. Leave it empty and they only know your company's name.</p>
        {PROFILE.map(([k, label, ph]) => <label key={k} className="stack" style={{ gap: 4 }}><b>{label}</b><textarea className="input" rows={2} maxLength={100000} placeholder={ph} value={p[k] ?? ''} onChange={e => setP({ ...p, [k]: e.target.value })} /></label>)}
        <div className="row"><button className="btn sm" onClick={save}>Save profile</button></div>
      </div>
    </div>
  );
}

/** Owner tool: real test sign-ins for every role, to check exactly what each person can see and do. */
export function TestAccounts() {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Record<string, string>>({});
  const load = () => api('/api/ops/test-accounts').then(setD).catch(() => setD({ accounts: [] }));
  useEffect(() => { if (can(meta, 'admin') && !meta?.viewing) load(); }, []);
  if (!meta || !can(meta, 'admin') || meta.viewing) return null;
  async function create() { setBusy(true); try { await api('/api/ops/test-accounts', { method: 'POST', json: {} }); toast('Test accounts ready.'); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  async function link(id: string) { try { const r = await api(`/api/ops/test-accounts/${id}/link`, { method: 'POST' }); setLinks(l => ({ ...l, [id]: r.url })); await navigator.clipboard?.writeText(r.url).catch(() => {}); toast('Sign-in link copied. Open it in a private window or on another phone.'); } catch (e: any) { toastErr(e.message); } }
  async function remove() { if (!confirm('Remove all test accounts and their sign-ins?')) return; await api('/api/ops/test-accounts', { method: 'DELETE' }); setLinks({}); load(); }
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Test accounts</h2><span className="tiny mute">one real sign-in per role</span></div>
      {!d ? <div className="sheet-b small mute">Loading…</div> : d.accounts.length === 0 ? (
        <div className="sheet-b stack small"><div className="mute">Create a scheduler, office, staff, sales and customer login to check exactly what each role can see and do, with the server's real access rules. They use addresses that never receive email.</div><button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={create} disabled={busy}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Creating</> : 'Create test accounts'}</button></div>
      ) : <>
        <table className="log"><tbody>{d.accounts.map((a: any) => (
          <tr key={a.id}><td><b className="small">{a.role[0].toUpperCase() + a.role.slice(1)}</b><div className="tiny mute">{a.linked ? `as ${a.linked}` : a.name}</div>{links[a.id] && <input className="input" style={{ marginTop: 6, fontSize: 11.5 }} readOnly value={links[a.id]} onFocus={e => e.currentTarget.select()} />}</td>
            <td className="n"><button className="btn sm ghost" onClick={() => link(a.id)}>Copy sign-in link</button></td></tr>))}</tbody></table>
        <div className="sheet-b row small"><span className="mute" style={{ flex: 1 }}>Links last 7 days. Open one in a private window, another browser or a phone, so you stay signed in here.</span><button className="btn sm ghost" onClick={create} disabled={busy}>Refresh</button><button className="btn sm ghost" style={{ color: 'var(--red)' }} onClick={remove}>Remove</button></div>
      </>}
    </div>
  );
}

/** Owner tool: what the AI assistant may look at, per role, with per-person overrides. Enforced on the server. */
export function AiAccess() {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null);
  const load = () => api('/api/ops/ai-policy').then(setD).catch(() => {});
  useEffect(() => { if (can(meta, 'admin') && !meta?.viewing) load(); }, []);
  if (!meta || !can(meta, 'admin') || meta.viewing || !d) return null;
  async function save(scope: string, key: string, enabled: boolean, areas: string[]) { await api('/api/ops/ai-policy', { method: 'PUT', json: { scope, key, enabled, areas } }); load(); }
  async function clear(key: string) { await api('/api/ops/ai-policy', { method: 'PUT', json: { scope: 'user', key, clear: true } }); load(); }
  const flip = (list: string[], a: string) => list.includes(a) ? list.filter(x => x !== a) : [...list, a];
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>AI access</h2><span className="tiny mute">what {AGENT} may look at for each person</span></div>
      <div className="scroll-x"><table className="log ai-grid"><thead><tr><th>Role</th><th>On</th>{d.areas.map(([k, l]: any) => <th key={k} title={l}>{l.split(' ')[0].replace(/,$/, '')}</th>)}</tr></thead>
        <tbody>{d.roles.map((r: any) => (
          <tr key={r.role}><td><b className="small">{r.role[0].toUpperCase() + r.role.slice(1)}</b></td>
            <td><input type="checkbox" checked={r.enabled} onChange={() => save('role', r.role, !r.enabled, r.areas)} /></td>
            {d.areas.map(([k]: any) => <td key={k}><input type="checkbox" disabled={!r.enabled} checked={r.areas.includes(k)} onChange={() => save('role', r.role, r.enabled, flip(r.areas, k))} /></td>)}
          </tr>))}</tbody></table></div>
      <div className="sheet-b stack small">
        <div className="eyebrow">Per person</div>
        {d.users.filter((u: any) => u.role !== 'owner').map((u: any) => (
          <div key={u.id} className="row"><span style={{ flex: 1 }}>{u.name} <span className="tiny mute">{u.role}</span></span>
            {u.override ? <><span className={`pill ${u.override.enabled ? 'amber' : 'red'}`}>{u.override.enabled ? 'Custom access' : `${AGENT} off`}</span><button className="btn sm ghost" onClick={() => clear(u.id)}>Use role setting</button></>
              : <button className="btn sm ghost" onClick={() => save('user', u.id, false, [])}>Turn off for {u.name.split(' ')[0]}</button>}
          </div>))}
        <div className="tiny mute">{AGENT} can never see more than the person's role allows; these settings narrow it further. Changes apply to the next question.</div>
      </div>
    </div>
  );
}

/** Owner tool: the audit log. Every change anyone made, and every question asked of the AI, newest first. */
export function AuditLog() {
  const { meta } = useMeta();
  const [rows, setRows] = useState<any[] | null>(null);
  const [days, setDays] = useState(7);
  const from = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  useEffect(() => { if (can(meta, 'admin') && !meta?.viewing) api(`/api/ops/audit?from=${from}`).then(d => setRows(d.rows)).catch(() => setRows([])); }, [days]);
  if (!meta || !can(meta, 'admin') || meta.viewing || !rows) return null;
  const when = (s: string) => new Date(s).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Audit log</h2><span className="tiny mute">every change and every AI question</span><span className="sp" />
        <select className="input sm" value={days} onChange={e => setDays(+e.target.value)} aria-label="How far back"><option value={1}>Today</option><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select>
        <a className="btn ghost sm" href={`/api/ops/audit/csv?from=${from}`}>Export CSV</a></div>
      {rows.length ? <div className="scroll-x"><table className="log"><thead><tr><th>When</th><th>Who</th><th>What</th><th>By</th></tr></thead>
        <tbody>{rows.slice(0, 300).map(r => <tr key={r.id}><td className="tiny nowrap">{when(r.at)}</td><td className="small">{r.actor}<div className="tiny mute">{r.role}{r.viewing ? ` · as ${r.viewing}` : ''}</div></td><td className="small">{r.summary}</td><td className="tiny">{r.via === 'ai' ? 'AI' : 'Person'}</td></tr>)}</tbody></table></div>
        : <p className="mute small" style={{ padding: '4px 16px 16px' }}>Nothing in this period yet.</p>}
    </div>
  );
}

/** Owner: the company's own name, address, GST number and terms for invoices, its logo and its time zone. */
export function CompanyDetailsCard() {
  const { meta, reload } = useMeta();
  const [d, setD] = useState<Record<string, string> | null>(null);
  const [tz, setTz] = useState('');
  const [ind, setInd] = useState('');
  const [logoV, setLogoV] = useState(0);
  useEffect(() => { if (meta) { setD({ ...(meta.settings.details ?? {}) }); setTz(meta.company.timezone); setInd(meta.settings.industry ?? ''); } }, [meta?.company.id]);
  if (!meta || !can(meta, 'admin') || !d) return null;
  async function save() {
    try { await api('/api/ops/settings', { method: 'PATCH', json: { details: d, ...(tz !== meta!.company.timezone ? { timezone: tz } : {}), ...(ind && ind !== meta!.settings.industry ? { industry: ind } : {}) } }); toast(ind && ind !== meta!.settings.industry ? 'Saved. Starter unit types for that kind of work are on Fleet; remove any you don\'t run.' : 'Saved. Invoices use these details now.'); reload(); } catch (e: any) { toastErr(e.message); }
  }
  async function logo(file: File) {
    if (file.size > 220_000) { toast('That image is too large. Use one under 200 KB.'); return; }
    const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(file); });
    try { await api('/api/ops/setup/logo', { method: 'PUT', json: { data } }); toast('Logo saved.'); setLogoV(v => v + 1); reload(); } catch (e: any) { toastErr(e.message); }
  }
  async function dropLogo() { await api('/api/ops/setup/logo', { method: 'DELETE' }); setLogoV(v => v + 1); reload(); }
  const F: [string, string, string][] = [
    ['legalName', 'Legal business name', meta.company.name],
    ['address', 'Mailing address', addressHint()],
    ['phone', 'Office phone', '212-555-0100'],
    ['email', 'Billing email', 'office@yourcompany.ca'],
    ['gst', 'GST number', '123456789 RT0001'],
    ['website', 'Website', 'yourcompany.ca'],
    ['terms', 'Payment terms and remit-to note', 'Net 30. E-transfer to office@yourcompany.ca or cheque to the address above.'],
  ];
  return (
    <div className="sheet" id="company">
      <div className="sheet-h"><h2>Company details</h2><span className="tiny mute">printed on invoices</span><span className="sp" />{meta.role === 'owner' && !meta.viewing && !meta.settings.presentation && <a className="btn ghost sm" href="/setup">Set up with {AGENT}</a>}</div>
      <div className="sheet-b stack small">
        <div className="two">{F.slice(0, 4).map(([k, label, ph]) => <label key={k} className="field"><span>{label}</span><input className="input" maxLength={300} placeholder={ph} value={d[k] ?? ''} onChange={e => setD({ ...d, [k]: e.target.value })} /></label>)}</div>
        <div className="two">{F.slice(4).map(([k, label, ph]) => <label key={k} className="field"><span>{label}</span><input className="input" maxLength={k === 'terms' ? 400 : 120} placeholder={ph} value={d[k] ?? ''} onChange={e => setD({ ...d, [k]: e.target.value })} /></label>)}</div>
        <div className="two">
        <label className="field"><span>Kind of work</span><select className="select" value={ind} disabled={!!meta.settings.presentation} onChange={e => setInd(e.target.value)}>{!ind && <option value="">Not said yet</option>}{INDUSTRIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="field"><span>Time zone</span><ZonePick value={tz} onChange={setTz} /></label>
        </div>
        <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
          {meta.settings.hasLogo ? <img src={`/api/ops/setup/logo?v=${logoV}`} alt="Company logo" style={{ maxHeight: 44, maxWidth: 160, background: '#fff', padding: 4, borderRadius: 4 }} /> : <span className="mute">No logo yet.</span>}
          <label className="btn ghost sm">{meta.settings.hasLogo ? 'Change logo' : 'Add logo'}<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={e => e.target.files?.[0] && logo(e.target.files[0])} /></label>
          {meta.settings.hasLogo && <button className="btn ghost sm" onClick={dropLogo}>Remove</button>}
        </div>
        <div className="row"><button className="btn sm" onClick={save}>Save details</button></div>
      </div>
    </div>
  );
}

/** Where vehicles and teams start from. A location needs a location for drive times, suggestions and nearby work. */
export function YardsCard() {
  const { meta, reload } = useMeta();
  const [f, setF] = useState({ name: '', address: '' });
  const [edit, setEdit] = useState<string>('');
  const [e, setE] = useState({ name: '', address: '' });
  const [busy, setBusy] = useState(false);
  if (!meta || !can(meta, 'fleet.write')) return null;
  const yards = meta.yards;
  async function add(ev: React.FormEvent) {
    ev.preventDefault(); setBusy(true);
    try { const r = await api('/api/ops/setup/yards', { method: 'POST', json: f }); toast(r.located ? `${r.name} added.${r.found ? ` On the map at ${r.found}.` : ''}` : `${r.name} added, but that address wasn't found on the map. ${'Try the town, with its country.'}`); setF({ name: '', address: '' }); reload(); } catch (err: any) { toastErr(err.message); } finally { setBusy(false); }
  }
  async function save(id: string) {
    setBusy(true);
    try { const r = await api(`/api/ops/setup/yards/${id}`, { method: 'PATCH', json: e }); toast(r.located ? 'Saved.' : "Saved, but that address wasn't found on the map."); setEdit(''); reload(); } catch (err: any) { toastErr(err.message); } finally { setBusy(false); }
  }
  async function remove(id: string, name: string) {
    if (!confirm(`Remove ${name}?`)) return;
    try { await api(`/api/ops/setup/yards/${id}`, { method: 'DELETE' }); toast('Removed.'); reload(); } catch (err: any) { toastErr(err.message); }
  }
  return (
    <div className="sheet" id="yards">
      <div className="sheet-h"><h2>{onTheRoad() ? cap(vw().yards) : 'Places you work from'}</h2><span className="tiny mute">{yards.length || 'none yet'}</span></div>
      {yards.length > 0 && <table className="log"><tbody>{yards.map(y => edit === y.id ? (
        <tr key={y.id}><td colSpan={3}><div className="row wrap" style={{ gap: 8 }}>
          <input className="input sm" style={{ flex: 1, minWidth: 140 }} aria-label="Location name" value={e.name} onChange={x => setE({ ...e, name: x.target.value })} />
          <input className="input sm" style={{ flex: 2, minWidth: 200 }} aria-label={vw().oil ? 'Address, town or legal land location' : 'Address or town'} value={e.address} onChange={x => setE({ ...e, address: x.target.value })} />
          <button className="btn ghost sm" onClick={() => setEdit('')}>Cancel</button><button className="btn sm" disabled={busy} onClick={() => save(y.id)}>Save</button>
        </div></td></tr>
      ) : (
        <tr key={y.id}>
          <td><b>{y.name}</b>{y.sample ? <span className="sample-flag" style={{ marginLeft: 6 }}>Sample</span> : null}<div className="tiny mute">{y.address || '—'}</div></td>
          <td className="small">{y.lat != null ? <Link to={placeTo('yard', y.id)}>On the map</Link> : <span className="pill amber">No location</span>}</td>
          <td className="n"><button className="btn ghost sm" onClick={() => { setEdit(y.id); setE({ name: y.name, address: y.address ?? '' }); }}>Change</button>{!y.sample && <button className="btn ghost sm" onClick={() => remove(y.id, y.name)}>Remove</button>}</td>
        </tr>
      ))}</tbody></table>}
      <form className="sheet-b row wrap" style={{ gap: 8 }} onSubmit={add}>
        <input className="input sm" style={{ flex: 1, minWidth: 140 }} required aria-label={onTheRoad() ? 'Location name' : 'Name of the place'} placeholder={onTheRoad() ? 'Location or shop name, like Main shop' : 'What you call it, like Main Street'} value={f.name} onChange={x => setF({ ...f, name: x.target.value })} />
        <input className="input sm" style={{ flex: 2, minWidth: 200 }} aria-label={vw().oil ? 'Address, town or legal land location' : 'Address or town'} placeholder="Address or town" value={f.address} onChange={x => setF({ ...f, address: x.target.value })} />
        <button className="btn sm" disabled={busy}>{onTheRoad() ? 'Add location' : 'Add place'}</button>
      </form>
      <div className="sheet-b tiny mute">{!onTheRoad() ? 'Your studio, shop or office. An address or a town is enough, and it puts the place on the map. For one in another country, end with the country.' : <>Vehicles and teams start from a location. Drive times, {vw().oil ? 'vehicle suggestions, the sales list and the morning brief' : 'and vehicle suggestions'} measure distance from here, so each location needs a place on the map. {vw().oil ? 'An address, a town or a legal land location all work.' : 'An address or a town is enough.'}</>}</div>
    </div>
  );
}

const AREA_LIST: [string, string][] = [
  ['rentals', 'Rentals and the booking page'], ['quotes', 'Quotes'], ['crm', 'Sales pipeline and follow-ups'],
  ['safety', 'Safety: safety checks, incidents, trips'], ['time', 'Timesheets and payroll export'], ['finance', 'Finance'],
  ['reports', 'Scheduled reports'], ['inbox', 'Email inbox and card spend'], ['calls', 'Calls and text messages'],
  ['live', 'Live location of people on shift'],
];

/** Owner: how long live location points are kept. Each person still turns sharing on for their own shift. */
export function LiveCard() {
  const { meta, reload } = useMeta();
  if (!meta || !can(meta, 'admin') || meta.settings.presentation || meta.settings.areasOff?.includes('live')) return null;
  const keep = [1, 3, 7, 30].includes(Number(meta.settings.liveKeepDays)) ? Number(meta.settings.liveKeepDays) : 3;
  async function set(v: number) { try { await api('/api/ops/settings', { method: 'PATCH', json: { liveKeepDays: v } }); reload(); toast(`Live location kept for ${v} day${v === 1 ? '' : 's'}`); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="sheet" id="live">
      <div className="sheet-h"><h2>Live location</h2></div>
      <div className="sheet-b stack small">
        <p className="mute" style={{ margin: 0 }}>People on shift can share where their phone is with owners and schedulers. Each person turns it on for their own shift after reading a plain notice, can turn it off any time, and it stops at End day. Office, staff and customers never see positions.</p>
        <label className="row" style={{ gap: 8 }}>Delete positions after
          <select value={keep} onChange={e => set(Number(e.target.value))}>{[1, 3, 7, 30].map(v => <option key={v} value={v}>{v} day{v === 1 ? '' : 's'}</option>)}</select>
        </label>
        <p className="tiny mute" style={{ margin: 0 }}>Keep it short unless you have a reason. Timesheets and clock taps are kept separately with pay records.</p>
      </div>
    </div>
  );
}

/** Owner: what is on the menu and its order inside each group. Menu only: access stays with roles and areas. Adding is on /add. */
export function MenuCard() {
  const { meta, reload } = useMeta();
  const [busy, setBusy] = useState(false);
  if (!meta || !can(meta, 'admin') || meta.settings.presentation || meta.settings.shell === 'lifecycle') return null;
  const m = meta.settings.menu as MenuPrefs, short = shortMenu(m), order = m?.order ?? [];
  const rank = (a: [string, string], b: [string, string]) => menuRank(m, a[0]) - menuRank(m, b[0]);
  const offHere = (to: string) => { const x = screenOf(to); return (!!x?.area && !!meta.settings.areasOff?.includes(x.area)) || (to === '/agents' && !meta.settings.aiSeats) || (to === '/sales' && !!meta.settings.teamLock); };
  const groups = MENU_GROUPS.map(([name, items]) => [say(name), items.map(([to, n]) => [to, say(n)] as [string, string]).filter(i => !menuHides(m, i[0]) && !offHere(i[0])).sort(rank)] as const).filter(g => g[1].length);
  async function save(json: any) { setBusy(true); try { await api('/api/ops/settings', { method: 'PATCH', json }); await reload(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  function move(items: readonly [string, string][], i: number, d: -1 | 1) {
    const g = items.map(x => x[0]); [g[i], g[i + d]] = [g[i + d], g[i]];
    save({ menu: { hidden: m?.hidden ?? [], order: groups.flatMap(x => x[1] === items ? g : x[1].map(y => y[0])) } });
  }
  return (
    <div className="sheet" id="menu">
      <div className="sheet-h"><h2>Menu</h2><div className="row" style={{ gap: 6 }}>{order.length > 0 && <button className="btn ghost sm" disabled={busy} onClick={() => save({ menu: { hidden: m?.hidden ?? [], order: [] } })}>Back to the standard order</button>}{short && <Link to="/add" className="btn ghost sm">Add a screen</Link>}</div></div>
      <div className="sheet-b stack small">
        <p className="mute" style={{ margin: 0 }}>What is on the menu for everyone in the company. Move a screen up or down, or take it off: it still opens from a link, its records are kept, and {short ? 'it waits under Add' : 'you can put it back below'}. Each role sees only what it is allowed to. Board, Jobs, Help and Settings always show.</p>
        {groups.map(([label, items]) => <div key={label}><div className="eyebrow" style={{ margin: '6px 0 4px' }}>{label}</div>
          {items.map(([to, name], i) => <div key={to} className="row menu-row" style={{ gap: 8, minHeight: 32 }}>
            <span style={{ flex: 1, minWidth: 0 }}>{name}</span>
            {!MENU_FIXED.includes(to) && <button type="button" className="btn ghost sm" disabled={busy} aria-label={`Take ${name} off the menu`} onClick={() => save({ menuRemove: to })}>Take off</button>}
            <button type="button" className="btn ghost sm" aria-label={`Move ${name} up`} disabled={busy || i === 0} onClick={() => move(items, i, -1)}>Up</button>
            <button type="button" className="btn ghost sm" aria-label={`Move ${name} down`} disabled={busy || i === items.length - 1} onClick={() => move(items, i, 1)}>Down</button>
          </div>)}</div>)}
        {!short && (m?.hidden ?? []).filter(x => !offHere(x)).length > 0 && <div><div className="eyebrow" style={{ margin: '6px 0 4px' }}>Off the menu</div>
          {MENU_GROUPS.flatMap(g => g[1]).filter(([to]) => m!.hidden!.includes(to) && !offHere(to)).map(([to, n]) => [to, say(n)]).map(([to, name]) => <div key={to} className="row" style={{ gap: 8, minHeight: 32 }}><span className="mute" style={{ flex: 1 }}>{name}</span><button type="button" className="btn ghost sm" disabled={busy} aria-label={`Put ${name} back on the menu`} onClick={() => save({ menuAdd: to })}>Put back</button></div>)}</div>}
      </div>
    </div>
  );
}

/** Owner: turn off parts of Ops the company doesn't use. Hidden for everyone and refused on the server. */
export function AreasCard() {
  const { meta, reload } = useMeta();
  const [off, setOff] = useState<string[] | null>(null);
  useEffect(() => { if (meta) setOff(meta.settings.areasOff ?? []); }, [meta?.company.id]);
  if (!meta || !off || !can(meta, 'admin') || meta.settings.presentation) return null;
  async function flip(k: string) {
    const prev = off!, next = prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k];
    setOff(next);
    try { await api('/api/ops/settings', { method: 'PATCH', json: { areasOff: next } }); reload(); } catch (e: any) { setOff(prev); toastErr(e.message); }
  }
  return (
    <div className="sheet" id="areas">
      <div className="sheet-h"><h2>Areas you use</h2></div>
      <div className="sheet-b stack small">
        <p className="mute" style={{ margin: 0 }}>Turn off what your company doesn't do, and it disappears for everyone. {`Scheduling, ${vw().vehicles}, people, jobs, ${vw().workOrders} and invoices are always on.`} Nothing is deleted: turn an area back on and its records are still there.</p>
        {AREA_LIST.map(([k, l]) => <label key={k} className="row"><input type="checkbox" checked={!off.includes(k)} onChange={() => flip(k)} /><span>{say(l)}</span></label>)}
        {vw().oil && <label className="row"><input type="checkbox" aria-label="Oil and gas market screens" checked={!(meta.settings as any).teamLock} onChange={e => api('/api/ops/settings', { method: 'PATCH', json: { teamLock: !e.target.checked } }).then(() => { location.href = '/settings#areas'; location.reload(); }).catch((err: any) => toastErr(err.message))} /><span>Oil and gas market screens: AER licences and drilling activity, the market map, operators and facilities</span></label>}
      </div>
    </div>
  );
}

/** Records removed by mistake (edits keep history, 2026-12-07): each one's copy, who removed it and when. */
const TBL_LABEL: Record<string, string> = { units: 'Vehicle', people: 'Person', customers: 'Customer', jobs: 'Job', sites: 'Site', quotes: 'Quote', inspections: 'Inspection', load_checks: 'Load confirmation', safety_actions: 'Safety action', contacts: 'Contact', tasks: 'Follow-up', documents: 'Document', ticket_photos: 'Work order photo', bookings: 'Booking', certifications: 'Certificate or certification', time_off: 'Time off', job_log: 'Job log entry', attachments: 'File', posts: 'Team post', yards: 'Yard', report_schedules: 'Scheduled report', calculators: 'Calculator', loadout_items: 'Load-out item', price_items: 'Price book rate' };
export function RemovedRecords() {
  const { meta } = useMeta();
  const [rows, setRows] = useState<any[] | null>(null); const [open, setOpen] = useState('');
  useEffect(() => { if (meta && ['owner', 'office'].includes(meta.role) && !meta.viewing) api('/api/ops/history/removed').then(d => setRows(d.removed)).catch(() => setRows([])); }, [meta?.role]);
  if (!rows) return null;
  const when = (s: string) => new Date(s).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Removed records</h2><span className="tiny mute">a copy of everything removed by mistake</span></div>
      {rows.length ? <div className="scroll-x"><table className="log"><thead><tr><th>When</th><th>What</th><th>Removed by</th><th /></tr></thead>
        <tbody>{rows.map(r => [<tr key={r.id}><td className="tiny nowrap">{when(r.at)}</td><td className="small"><span className="mute">{TBL_LABEL[r.tbl] ?? r.tbl}</span> {r.name}{r.note ? <div className="tiny mute">{r.note}</div> : null}</td><td className="small">{r.actor}</td>
          <td className="n nowrap">{r.restored ? <span className="tiny mute">Restored</span> : <button className="linkish tiny" aria-label={`Restore ${r.name}`} onClick={async () => { if (await restore(r.id, r.name)) setRows(rs => rs!.map(x => x.row_id === r.row_id && x.tbl === r.tbl ? { ...x, restored: true } : x)); }}>Restore</button>} <button className="linkish tiny" aria-expanded={open === r.id} aria-label={`Show the copy of ${r.name}`} onClick={() => setOpen(open === r.id ? '' : r.id)}>{open === r.id ? 'Hide' : 'Show'}</button></td></tr>,
          open === r.id && <tr key={r.id + '-d'}><td colSpan={4}><dl className="facts tiny">{Object.entries(r.data).filter(([k, v]) => v !== '' && v !== null && !['company_id', 'sample', 'signature', 'photo'].includes(k)).slice(0, 30).map(([k, v]) => [<dt key={k}>{k.replace(/_/g, ' ')}</dt>, <dd key={k + 'v'}>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>])}</dl></td></tr>])}</tbody></table></div>
        : <p className="mute small" style={{ padding: '4px 16px 16px' }}>Nothing removed yet.</p>}
    </div>
  );
}

/** Owner: a copy of everything the company keeps in Ops, as one .zip (privacy promise, 2026-12-07). */
export function ExportCard() {
  const { meta } = useMeta();
  const [busy, setBusy] = useState(false); const [done, setDone] = useState('');
  if (!meta || meta.role !== 'owner' || meta.viewing || meta.settings.presentation) return null;
  async function go() {
    setBusy(true); setDone('');
    try {
      const r = await fetch('/api/ops/settings/export', { credentials: 'same-origin', headers: viewHeaders() });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d as any).error ?? `Export failed (${r.status})`); }
      const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'service-road-ops-export.zip';
      const blob = await r.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const mb = blob.size / 1_048_576;
      setDone(`${name} · ${mb < 0.1 ? '<0.1' : mb.toFixed(1)} MB`); toast('Export downloaded');
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="sheet" id="export">
      <div className="sheet-h"><h2>Export company data</h2></div>
      <div className="sheet-b stack small">
        <p className="mute" style={{ margin: 0 }}>Download everything {meta.company.name} keeps in {PRODUCT} as one .zip: every kind of record as a spreadsheet file (CSV) and as JSON, your stored photos and documents, call recordings, texts, team and roles, and earlier versions of edited and removed records. Sign-in codes and connection keys are left out.</p>
        <div className="row" style={{ gap: 10 }}>
          <button className="btn sm" disabled={busy} onClick={go}>{busy ? 'Building the export…' : 'Export company data'}</button>
          {done && <span className="tiny mute" role="status">Downloaded {done}</span>}
        </div>
        <p className="tiny mute" style={{ margin: 0 }}>Only owners see this. A company with many photos can take a minute.</p>
      </div>
    </div>
  );
}
