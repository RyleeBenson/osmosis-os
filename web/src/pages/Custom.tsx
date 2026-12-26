// Your own categories (Layer 2) and experimental views (Layer 3). Server: worker/src/ops/custom.ts.
// /custom: Ask Ops if it can do something (it already does / it can build it here / here is the closest thing it can set up), the
//   company's own categories, the owner's experimental switch, and requests sent to Service Road.
// /custom/<slug>: one category's records (add, change, remove, each keeping the earlier version), its views, and who sees it.
// /custom/view/<id>: a view that is not tied to one category.
import { signed, sym } from '../../../worker/src/ops/currency';
import { AskBox, overLimit } from '../askbox';
import { openAsk } from '../ask';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api';
import { ModelPicker, useModel } from '../modelpick';
import { can, useMeta } from '../ops';
import { AddViewButton } from '../ownviews';
import { Link, useRoute, toast, toastErr, Skeleton } from '../ui';
import { RecordFiles } from '../attach';
import { Comments } from './Team';
import { EditedMark } from '../history';
import { Modal } from './Projects';
import { ListImport } from '../listimport';
import { ViewRender, type Sources } from '../viewrender';
import { isExpiryField, dueOf, daysUntilDate, type Field, type FieldType } from '../../../worker/src/ops/viewspec';
import { MAX_FORMULA, SHOWS, mathOf, sayFormula, sayShown, usable, workOut } from '../../../worker/src/ops/workedout';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

const ROLE: Record<string, string> = { owner: 'Owners', dispatcher: 'Schedulers', office: 'Office', field: 'Staff', supervisor: 'Supervisors', sales: 'Sales', manager: 'Managers' };
const TERMS = 'v2-2026-12-13';
type Cat = { id: string; slug: string; name: string; description: string; fields: Field[]; visibility: string; shared_roles: string[]; keep_days?: number | null; created_by_name: string; made_from: string; records?: number; runs?: boolean; updated_at: string };
type View = { id: string; category_id: string | null; name: string; spec: any; asked: string; visibility: string; shared_roles: string[]; status: string; support_status: string; created_by_name: string; runs?: boolean; updated_at: string };
type Rec = { id: string; title: string; data: Record<string, any>; created_by_name: string; updated_by_name: string; created_at: string; updated_at: string; mine?: boolean; linked_job_id?: string | null; job?: { id: string; number: string } | null; comments?: number };
const day = (s: string) => s ? new Date(s).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const who = (v: { visibility: string; shared_roles: string[] }) => v.visibility === 'shared' ? `Shared with ${v.shared_roles.map(r => ROLE[r] ?? r).join(', ')}` : 'You and the people above you';
const errOf = (e: any) => e?.message ?? String(e);
/** The side menu lists categories: tell it to look again after one is made or archived. */
const navChanged = () => dispatchEvent(new Event('custom-nav'));

/** EXPERIMENTAL, everywhere a view shows. */
export const ExpBadge = () => <span className="yo-exp" title={`Built by ${PRODUCT} for your company. Not part of the regular product.`}>Experimental</span>;

// ---------------- the overview ----------------
export function Custom() {
  const { go } = useRoute();
  const [d, setD] = useState<any | null>(null);
  const [reqs, setReqs] = useState<any[] | null>(null);
  const [making, setMaking] = useState<Partial<Cat> | null>(null);
  const [terms, setTerms] = useState(false);
  const load = () => api('/api/ops/custom').then(r => { setD(r); if (r.canBuild) api('/api/ops/custom/requests').then(x => setReqs(x.requests)).catch(() => setReqs([])); }).catch(e => toastErr(errOf(e)));
  useEffect(() => { load(); }, []);
  if (!d) return <div><Head canBuild={false} /><Skeleton rows={6} /></div>;
  const loose = (d.views as View[]).filter(v => !v.category_id);
  return <div className="yo">
    <Head canBuild={d.canBuild} onMake={() => setMaking({})} />
    <AskOps d={d} onMade={load} />

    <div className="sheet">
      <div className="sheet-h"><h2>Categories</h2><span className="tiny mute">{d.categories.length ? `${d.categories.length} you can open` : ''}</span></div>
      {d.categories.length === 0 ? <div className="sheet-b small mute">{d.canBuild ? `None yet. Ask ${AGENT} above, or make one yourself.` : 'None shared with you yet.'}</div>
        : <div className="yo-list">{(d.categories as Cat[]).map(c => <Link key={c.id} to={`/custom/${c.slug}`} className="yo-row">
          <div style={{ minWidth: 0 }}><b>{c.name}</b>{c.description && <div className="small mute yo-clip">{c.description}</div>}<div className="tiny mute">{who(c)} · made by {c.created_by_name || 'someone'}</div></div>
          <span className="sp" /><span className="small mono">{c.records ?? 0}</span><span className="tiny mute">{c.records === 1 ? 'record' : 'records'}</span>
        </Link>)}</div>}
    </div>

    {loose.length > 0 && <div className="sheet">
      <div className="sheet-h"><h2>Views across your records</h2><ExpBadge /></div>
      <div className="yo-list">{loose.map(v => <Link key={v.id} to={`/custom/view/${v.id}`} className="yo-row"><div><b>{v.name}</b><div className="tiny mute">{v.status === 'off' ? 'Turned off · ' : ''}{who(v)} · made by {v.created_by_name}</div></div></Link>)}</div>
    </div>}

    <div className="sheet">
      <div className="sheet-h"><h2>Experimental views</h2>{d.experimental.on ? <span className="pill green">On</span> : <span className="pill">Off</span>}</div>
      <div className="sheet-b stack" style={{ gap: 10 }}>
        <p className="small" style={{ margin: 0 }}>{PRODUCT} can draw a different way to look at your records, such as a board, a chart or counts, built only from {PRODUCT}’s own blocks. {d.experimental.on ? `Turned on by ${d.experimental.by} on ${day(d.experimental.at)}.` : 'They are off until an owner turns them on.'}</p>
        {d.experimental.on && d.experimental.accepted !== d.experimental.terms && (d.isOwner
          ? <div className="cf"><i>i</i><span><b>The notice changed on December 13.</b> It now says which AI drafts views, where it runs and which record counts. Views you have keep working; {PRODUCT} drafts new ones once an owner accepts it. <button className="linkish" onClick={() => setTerms(true)}>Read and accept</button></span></div>
          : <div className="tiny mute">The experimental views notice changed. New views can be drafted once an owner accepts it.</div>)}
        {d.isOwner ? (d.experimental.on
          ? <div><button className="btn sm ghost" onClick={async () => { try { await api('/api/ops/custom/experimental', { method: 'POST', json: { on: false } }); toast('Experimental views are off. Every category shows its regular list.'); load(); } catch (e) { toastErr(errOf(e)); } }}>Turn them off</button></div>
          : <div><button className="btn sm" onClick={() => setTerms(true)}>Read about it and turn them on</button></div>)
          : <div className="tiny mute">Only an owner can turn these on or off.</div>}
      </div>
    </div>

    {d.canBuild && reqs && reqs.length > 0 && <div className="sheet">
      <div className="sheet-h"><h2>What you told Service Road you want</h2></div>
      <div className="yo-list">{reqs.map(r => <div key={r.id} className="yo-row" style={{ cursor: 'default' }}><div style={{ minWidth: 0 }}><b className="small">{r.title}</b><div className="tiny mute">{r.kind === 'promote_view' ? 'Official support for a view' : r.kind === 'connection' ? 'Live connection' : 'Custom work'} · {r.requested_by_name} · {day(r.created_at)}</div>{r.reply && <div className="small yo-reply">Service Road: {r.reply}</div>}</div><span className="sp" /><span className={`pill ${r.status === 'done' ? 'green' : r.status === 'declined' ? 'red' : r.status === 'open' ? '' : 'blue'}`}>{({ open: 'Noted', talking: 'Talking it over', building: 'Being built', done: 'Done', declined: 'Not now' } as any)[r.status] ?? r.status}</span></div>)}</div>
    </div>}

    {making && <CategoryForm start={making} shareable={d.shareable} onClose={() => setMaking(null)} onSaved={slug => { setMaking(null); navChanged(); go(`/custom/${slug}`); }} />}
    {terms && <Terms again={d.experimental.on} onClose={() => setTerms(false)} onOn={() => { setTerms(false); load(); }} />}
  </div>;
}

/** The Add page's last section: say what is missing, or start from one of the kinds Ops can make. */
export function CreateYourOwn() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [d, setD] = useState<any | null>(null), [making, setMaking] = useState(false);
  const load = () => api('/api/ops/custom').then(setD).catch(e => toastErr(errOf(e)));
  useEffect(() => { load(); }, []);
  if (!d) return null;
  const kinds: [string, string, React.ReactNode][] = [
    ...(d.canBuild ? [['A list', `Records ${PRODUCT} has no screen for: products, applicants, tool loans`, <button type="button" className="btn ghost sm" onClick={() => setMaking(true)}>Make a list</button>],
      ['A view', 'Your own records as a board, chart, count or table', <AddViewButton className="btn ghost sm" onSaved={id => go(`/custom/view/${id}`)} />]] as [string, string, React.ReactNode][] : []),
    ...(can(meta, 'admin') ? [['A calculator', 'The math you do by hand, with your own rates and rules', <Link to="/calculators" className="btn ghost sm">Make a calculator</Link>]] as [string, string, React.ReactNode][] : []),
    ...(meta?.builder ? [['A tool', `A small app of your own, built by ${PRODUCT} and tried by you first`, <Link to="/build" className="btn ghost sm">Build a tool</Link>]] as [string, string, React.ReactNode][] : []),
  ];
  return <section className="yo addp-own" aria-label="Create your own">
    <AskOps d={d} onMade={load} title="Create your own" />
    {kinds.length > 0 && <div className="sheet">{kinds.map(([name, what, b]) => <div key={name} className="addp-row"><div className="addp-t"><b>{name}</b><span className="small mute">{what}</span></div><div className="addp-b">{b}</div></div>)}</div>}
    <p className="tiny mute" style={{ margin: '0 2px' }}><Link to="/custom">Everything your company has made</Link></p>
    {making && <CategoryForm start={{}} shareable={d.shareable} onClose={() => setMaking(false)} onSaved={slug => { setMaking(false); navChanged(); go(`/custom/${slug}`); }} />}
  </section>;
}

function Head({ canBuild, onMake }: { canBuild: boolean; onMake?: () => void }) {
  return <div className="head"><div><div className="eyebrow">Your own</div><h1 style={{ marginTop: 6 }}>Your own categories</h1>
    <p>Lists your company keeps that {PRODUCT} has no screen for, like products to sell, incoming resumes or tool loans. Ask {AGENT} in plain words: it drafts the fields, you check them and make it. Every change keeps the earlier version.</p></div>
    {canBuild && onMake && <button className="btn" onClick={onMake}>Make a category</button>}</div>;
}

/** The owner's switch. Plain words on what an experimental view is, then a tick to accept. */
export function Terms({ onClose, onOn, again }: { onClose: () => void; onOn: () => void; again?: boolean }) {
  const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  async function on() { setBusy(true); try { await api('/api/ops/custom/experimental', { method: 'POST', json: { on: true, accept: TERMS } }); toast(again ? `Accepted. ${PRODUCT} can draft new views again.` : 'Experimental views are on for your company.'); onOn(); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  return <Modal title="Turn on experimental views" onClose={onClose} foot={<div className="row" style={{ gap: 8, justifyContent: 'flex-end', flex: 1 }}><button className="btn ghost sm" onClick={onClose}>Not now</button><button className="btn sm" disabled={!ok || busy} onClick={on}>{busy ? (again ? 'Saving…' : 'Turning on…') : (again ? 'Accept' : 'Turn them on')}</button></div>}>
    <div className="small stack yo-terms" style={{ gap: 8 }}>
      <p>An experimental view is a way of looking at your records that {PRODUCT} draws when someone asks for it, such as a board of resumes by stage or a chart of products sold. Before you turn them on:</p>
      <ul>
        <li>{PRODUCT} draws them only from its own fixed set of blocks (tables, counts, charts, boards). It does not write new software for your company.</li>
        <li>A view shows each person only what their own role can already open. It never widens who sees what.</li>
        <li>A view can open records and, after a person confirms, set a pick-list or yes/no field on your own category records. It cannot change jobs, work orders, invoices, pay or customers.</li>
        <li>Views are not tested by Service Road the way the regular screens are. They can be wrong or awkward. Check what a view shows against the regular list before you rely on it. The regular list is the record that counts.</li>
        <li>Every view has Revert to default, which puts the regular list back, and Request official support, which sends it to Service Road. Sending a request costs nothing.</li>
        <li>Asking {AGENT} to draw a view uses AI. What you type, your company name and the names and choices of your fields are sent to OpenAI's GPT models, with Anthropic's Claude models as backup, both run through Microsoft Azure, and may be processed outside Canada. They are not used to train AI models.</li>
        <li>An owner can turn experimental views off at any time, on the Build with {PRODUCT} page. Your records stay as they are.</li>
      </ul>
      <div className="tiny mute">How we handle AI: <a href="https://serviceroad.ca/privacy" target="_blank" rel="noreferrer">serviceroad.ca/privacy</a></div>
      <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} style={{ marginTop: 3 }} /><span>I read this. Turn on experimental views for the whole company.</span></label>
    </div>
  </Modal>;
}

// ---------------- Ask Ops if it can do it ----------------
function AskOps({ d, onMade, title = `Ask ${AGENT} if it can do it` }: { d: any; onMade: () => void; title?: string }) {
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(false); const [a, setA] = useState<any | null>(null); const mp = useModel('build');
  async function ask() { setBusy(true); setA(null); try { setA(await api('/api/ops/custom/ask', { method: 'POST', json: { q, ...mp.send } })); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  return <div className="sheet yo-ask">
    <div className="sheet-h"><h2>{title}</h2><span className="tiny mute">The AI answers; nothing is made until you say so</span></div>
    <div className="sheet-b stack" style={{ gap: 10 }}>
      <AskBox rows={2} aria-label={`What do you want ${PRODUCT} to do?`} placeholder="Example: We sell used pumps and hose on the side. I want a list of what is for sale, the price and who asked about it." value={q} onText={setQ} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && q.trim().length > 3 && !overLimit(q)) ask(); }} />
      <div className="row"><button className="btn sm" disabled={busy || q.trim().length < 4 || overLimit(q)} onClick={ask}>{busy ? 'Asking…' : `Ask ${AGENT}`}</button><ModelPicker m={mp} disabled={busy} /></div>
      {a && <Answer a={a} d={d} onMade={onMade} />}
    </div>
  </div>;
}

function Answer({ a, d, onMade }: { a: any; d: any; onMade: () => void }) {
  const [form, setForm] = useState(false); const { go } = useRoute();
  const tierLabel = a.tier === 'core' ? `${PRODUCT} already does this` : a.tier === 'build' ? (a.build?.kind === 'view' ? `${PRODUCT} can draw this as an experimental view` : `${PRODUCT} can build this as one of your categories`) : `What ${PRODUCT} can set up for this today`;
  return <div className={`yo-answer t-${a.tier}`} aria-live="polite">
    <div className="eyebrow">{tierLabel}</div>
    <div className="yo-headline">{a.headline}</div>
    {a.tier === 'core' && a.core && <div className="stack" style={{ gap: 8 }}>
      {a.core.how && <div className="small">{a.core.how}</div>}
      {a.core.turned_off && <div className="small mute">That part is turned off for your company. An owner can turn it on from Add, on the menu.</div>}
      <div><Link to={a.core.route} className="btn sm ghost">Open {a.core.name}</Link></div>
    </div>}
    {a.tier === 'build' && a.build?.kind === 'category' && <div className="stack" style={{ gap: 8 }}>
      <div className="small"><b>{a.build.name}</b>{a.build.description ? `: ${a.build.description}` : ''}</div>
      <div className="yo-fields small">{a.build.fields.map((f: Field) => <span key={f.key} className="chip">{f.label} <span className="tiny mute">{typeName(f.type)}{f.formula ? `: ${sayFormula(f.formula, a.build.fields)}` : ''}</span></span>)}</div>
      {a.canBuild ? <div><button className="btn sm" onClick={() => setForm(true)}>Check the fields and make it</button></div> : <div className="small mute">Ask your owner, schedulers, office, sales or a manager to make it.</div>}
      {form && <CategoryForm start={{ name: a.build.name, description: a.build.description, fields: a.build.fields, personal: a.build.personal, made_from: a.asked }} shareable={d.shareable} onClose={() => setForm(false)} onSaved={slug => { setForm(false); onMade(); navChanged(); go(`/custom/${slug}`); }} />}
    </div>}
    {a.tier === 'build' && a.build?.kind === 'view' && (
      !a.experimental ? <div className="small mute">{a.isOwner ? 'Turn on experimental views first: press Turn them on lower on this page, then ask again.' : 'Experimental views are off for your company. Only an owner can turn them on.'}</div>
        : !a.canBuild ? <div className="small mute">Ask your owner, schedulers, office, sales or a manager to draw it.</div>
          : <ViewDraft ask={a.asked} now shareable={d.shareable} onSaved={id => { onMade(); go(`/custom/view/${id}`); }} />)}
    {a.tier === 'custom' && a.custom && <Closest c={a.custom} closest={a.closest} asked={a.asked} canSend={a.canBuild} />}
    <div className="tiny mute">AI answer. Check it before you act on it.</div>
  </div>;
}
const typeName = (t: string) => ({ text: 'short text', longtext: 'long text', number: 'number', money: 'money', date: 'date', yesno: 'yes or no', choice: 'pick list', calc: 'worked out', email: 'email', phone: 'phone', link: 'web link' } as Record<string, string>)[t] ?? t;

/** Nothing stops at "can't": what Ops can set up now comes first. Telling Service Road is only a note. */
function Closest({ c, closest, asked, canSend }: { c: any; closest?: { headline: string; ask: string; send?: string }; asked: string; canSend: boolean }) {
  const [sent, setSent] = useState(false); const [busy, setBusy] = useState(false);
  async function send() { setBusy(true); try { await api('/api/ops/custom/requests', { method: 'POST', json: { title: c.title, problem: c.problem, needs: c.needs, data_used: c.data_used, asked } }); setSent(true); toast('Noted. Nothing you do here waits on it.'); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  return <div className="stack" style={{ gap: 8 }}>
    {closest?.headline && closest.headline !== c.headline && <div className="small">{closest.headline}</div>}
    {closest?.send && <div className="small"><b>Have ready:</b> {closest.send}</div>}
    {canSend ? <>
      <div><button className="btn" onClick={() => openAsk(closest?.ask ?? asked)}>Set this up now</button></div>
      {sent ? <div className="tiny mute">Noted for Service Road. Nothing here waits on it.</div>
        : <div className="tiny mute">Want the full thing one day? <button className="linkbtn tiny" disabled={busy} onClick={send}>Tell Service Road</button> Only your request goes, not your records, and nothing here waits on it.</div>}
    </> : <div className="small mute">Ask your owner, schedulers, office, sales or a manager to set it up.</div>}
  </div>;
}

// ---------------- making and changing a category ----------------
/** "Money ($)" with the company's own sign. */
const inOurs = (l: string) => l.replace('($)', () => `(${sym().trim()})`);
const TYPES: [FieldType, string][] = [['text', 'Short text'], ['longtext', 'Long text'], ['number', 'Number'], ['money', 'Money ($)'], ['date', 'Date'], ['yesno', 'Yes or no'], ['choice', 'Pick from a list'], ['email', 'Email'], ['phone', 'Phone'], ['link', 'Web link'], ['calc', 'Worked out']];

function Visibility({ v, set, shareable, locked }: { v: { visibility: string; shared_roles: string[] }; set: (x: { visibility: string; shared_roles: string[] }) => void; shareable: string[]; locked?: boolean }) {
  const name = useId();
  return <fieldset className="yo-vis" disabled={locked}>
    <legend className="small"><b>Who sees it</b></legend>
    <label className="row small"><input type="radio" name={name} checked={v.visibility !== 'shared'} onChange={() => set({ visibility: 'private_upward', shared_roles: [] })} /><span>Only me and the people above me <span className="tiny mute">(the people I report to, up the chain, and owners)</span></span></label>
    <label className="row small"><input type="radio" name={name} checked={v.visibility === 'shared'} onChange={() => set({ visibility: 'shared', shared_roles: v.shared_roles.length ? v.shared_roles : ['office'] })} /><span>Shared with roles</span></label>
    {v.visibility === 'shared' && <div className="row wrap yo-roles">{shareable.filter(r => r !== 'owner').map(r => <label key={r} className="chip row" style={{ gap: 6 }}><input type="checkbox" checked={v.shared_roles.includes(r)} onChange={e => set({ ...v, shared_roles: e.target.checked ? [...v.shared_roles, r] : v.shared_roles.filter(x => x !== r) })} />{ROLE[r] ?? r}</label>)}</div>}
    <div className="tiny mute">{locked ? 'Only the person who made it or an owner can change who sees it.' : `Owners always see it. Shared people still see only what their own role allows elsewhere in ${PRODUCT}.`}</div>
  </fieldset>;
}

const KEEP: [number | '', string][] = [['', 'Until someone removes them'], [90, '90 days after they are added'], [180, '6 months after they are added'], [365, '1 year after they are added'], [730, '2 years after they are added']];
export const keepText = (d?: number | null) => d ? `Records are deleted for good ${KEEP.find(k => k[0] === d)?.[1] ?? `${d} days after they are added`}.` : '';

export function CategoryForm({ start, shareable, onClose, onSaved, edit, lockVis }: { start: Partial<Cat> & { made_from?: string; personal?: boolean }; shareable: string[]; onClose: () => void; onSaved: (slug: string) => void; edit?: Cat; lockVis?: boolean }) {
  const [name, setName] = useState(start.name ?? ''); const [desc, setDesc] = useState(start.description ?? '');
  const [fields, setFields] = useState<Field[]>(start.fields?.length ? withNames(start.fields) : [{ key: '', label: '', type: 'text' }]);
  const [vis, setVis] = useState({ visibility: start.visibility ?? 'private_upward', shared_roles: start.shared_roles ?? [] });
  const [words, setWords] = useState(''); const [drafting, setDrafting] = useState(false); const [busy, setBusy] = useState(false);
  const [personal, setPersonal] = useState(!!start.personal);
  const [keep, setKeep] = useState<number | null>(start.keep_days ?? (start.personal ? 365 : null));
  // A renamed field is renamed in every formula that uses it.
  const upd = (i: number, f: Partial<Field>) => setFields(fs => { const was = fs[i].label; return fs.map((x, n) => n === i ? { ...x, ...f } : f.label !== undefined && was && x.formula ? { ...x, formula: x.formula.replaceAll(`[${was}]`, `[${f.label}]`) } : x); });
  const move = (i: number, by: number) => setFields(fs => { const a = [...fs]; const j = i + by; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; });
  async function draft() { setDrafting(true); try { const r = await api('/api/ops/custom/draft/category', { method: 'POST', json: { ask: words } }); if (!name) setName(r.name); if (!desc) setDesc(r.description); setFields(withNames(r.fields)); if (r.personal) { setPersonal(true); setKeep(k => k ?? 365); setVis({ visibility: 'private_upward', shared_roles: [] }); } } catch (e) { toastErr(errOf(e)); } finally { setDrafting(false); } }
  async function save() {
    setBusy(true);
    const body = { name, description: desc, fields: fields.filter(f => f.label.trim()).map(f => ({ ...f, options: f.type === 'choice' ? f.options : undefined })), ...vis, keep_days: keep, made_from: start.made_from ?? words };
    try {
      if (edit) { await api(`/api/ops/custom/categories/${edit.id}`, { method: 'PATCH', json: lockVis ? { name, description: desc, fields: body.fields, keep_days: keep } : body }); toast('Saved. The earlier version is kept.'); onSaved(edit.slug); }
      else { const r = await api('/api/ops/custom/categories', { method: 'POST', json: body }); toast(`${name} is made. Add the first record.`); onSaved(r.slug); }
    } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); }
  }
  return <Modal title={edit ? `Change ${edit.name}` : 'Make a category'} onClose={onClose} foot={<div className="row" style={{ gap: 8, justifyContent: 'flex-end', flex: 1 }}><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy || !name.trim() || !fields.some(f => f.label.trim())} onClick={save}>{busy ? 'Saving…' : edit ? 'Save changes' : 'Make it'}</button></div>}>
    {!edit && !start.fields?.length && <div className="yo-draft stack" style={{ gap: 6 }}>
      <label className="small" htmlFor="yo-words">Say what it is for and {PRODUCT} drafts the fields. Or fill them in yourself below.</label>
      <div className="row" style={{ gap: 8 }}><AskBox id="yo-words" rows={1} placeholder="Example: resumes that come in, with the job they want and their work orders" value={words} onText={setWords} /><button className="btn sm ghost" disabled={drafting || words.trim().length < 3 || overLimit(words)} onClick={draft}>{drafting ? 'Drafting…' : 'Draft fields'}</button></div>
    </div>}
    <div className="field"><label htmlFor="yo-name">Name</label><input id="yo-name" className="input" maxLength={300} placeholder="Products to sell" value={name} onChange={e => setName(e.target.value)} /></div>
    <div className="field"><label htmlFor="yo-desc">What it is for <span className="mute">(optional)</span></label><input id="yo-desc" className="input" maxLength={100000} value={desc} onChange={e => setDesc(e.target.value)} /></div>
    <div className="stack" style={{ gap: 6 }}>
      <div className="small"><b>Fields</b> <span className="tiny mute">The first short-text field names each record.{edit ? ' A field you take off keeps its values in the history.' : ''}</span></div>
      {fields.map((f, i) => <div key={i} className="yo-frow">
        <input className="input" aria-label={`Field ${i + 1} name`} placeholder="Field name" maxLength={300} value={f.label} onChange={e => upd(i, { label: e.target.value })} />
        <select className="select" aria-label={`Field ${i + 1} type`} value={f.type} onChange={e => upd(i, { type: e.target.value as FieldType, ...(e.target.value === 'calc' ? { required: undefined, formula: f.formula ?? '', shows: f.shows ?? 'money' } : { formula: undefined, shows: undefined }) })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{inOurs(l)}</option>)}</select>
        <label className="row tiny" style={{ gap: 4, visibility: f.type === 'calc' ? 'hidden' : undefined }}><input type="checkbox" checked={!!f.required} onChange={e => upd(i, { required: e.target.checked || undefined })} />Needed</label>
        <span className="row" style={{ gap: 2 }}><button className="btn sm ghost yo-ib" aria-label={`Move ${f.label || 'field'} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button className="btn sm ghost yo-ib" aria-label={`Move ${f.label || 'field'} down`} disabled={i === fields.length - 1} onClick={() => move(i, 1)}>↓</button><button className="btn sm ghost yo-ib" aria-label={`Take off ${f.label || 'field'}`} disabled={fields.length === 1} onClick={() => setFields(fs => fs.filter((_, n) => n !== i))}>×</button></span>
        {f.type === 'choice' && <input className="input yo-opts" aria-label={`Choices for ${f.label || 'field'}`} placeholder="Choices, with commas: For sale, Sold, On hold" value={(f.options ?? []).join(', ')} onChange={e => upd(i, { options: e.target.value.split(',').map(s => s.trimStart()) })} onBlur={e => upd(i, { options: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} />}
        {f.type === 'calc' && <FormulaRow f={f} fields={fields} upd={x => upd(i, x)} />}
      </div>)}
      {fields.length < 30 && <div><button className="btn sm ghost" onClick={() => setFields(fs => [...fs, { key: '', label: '', type: 'text' }])}>Add a field</button></div>}
    </div>
    {personal && <p className="yo-pipa small" role="note"><b>This list holds people's personal details.</b> Privacy law in most places asks you to collect only what you need, let only the people who need it see it, and not keep it longer than you need it. It starts private to you and the people above you, and records are deleted after a year. Change either below.</p>}
    {edit && <ListButtonsHeld cat={edit} />}
    <Visibility v={vis} set={setVis} shareable={shareable} locked={lockVis} />
    <div className="field"><label htmlFor="yo-keep">Keep records</label>
      <select id="yo-keep" className="select" value={keep ?? ''} onChange={e => setKeep(e.target.value ? Number(e.target.value) : null)}>{KEEP.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select>
      {keep ? <span className="tiny mute">Each record and its earlier versions are deleted for good that long after it was added. Nothing asks first.</span> : null}</div>
  </Modal>;
}

/** A worked-out field's formula: typed, or built by tapping the list's own fields and signs. The server checks it. */
function FormulaRow({ f, fields, upd }: { f: Field; fields: Field[]; upd: (x: Partial<Field>) => void }) {
  const box = useRef<HTMLInputElement>(null), at = useRef<number | null>(null);
  const put = (s: string) => { const v = f.formula ?? '', i = at.current ?? v.length, a = v.slice(0, i), gap = a && s !== ')' && !/[\s([]$/.test(a) ? ' ' : '', next = `${a}${gap}${s}${v.slice(i)}`; at.current = i + gap.length + s.length; upd({ formula: next }); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(at.current!, at.current!); }); };
  const can = fields.filter(x => x !== f && x.label.trim() && usable(x));
  return <div className="yo-formula stack" style={{ gap: 6 }}>
    <div className="row" style={{ gap: 8 }}><input ref={box} className="input" aria-label={`Formula for ${f.label || 'field'}`} placeholder="Example: [Customer rate] - [Bid]" maxLength={MAX_FORMULA} value={f.formula ?? ''} onChange={e => { at.current = e.target.selectionStart; upd({ formula: e.target.value }); }} onSelect={e => { at.current = e.currentTarget.selectionStart; }} />
      <select className="select" aria-label={`${f.label || 'Field'} shows as`} value={f.shows ?? 'number'} onChange={e => upd({ shows: e.target.value as Field['shows'] })}>{SHOWS.map(([k, l]) => <option key={k} value={k}>{inOurs(l)}</option>)}</select></div>
    <div className="row wrap" style={{ gap: 6 }}>{can.map(x => <button key={x.label} type="button" className="chip" onClick={() => put(`[${x.label}]`)}>{x.label}</button>)}</div>
    {can.length > 0 && <div className="row" style={{ gap: 6 }}>{['+', '-', '*', '/', '(', ')'].map(s => <button key={s} type="button" className="chip mono" aria-label={{ '+': 'Plus', '-': 'Minus', '*': 'Times', '/': 'Divided by', '(': 'Open bracket', ')': 'Close bracket' }[s]} onClick={() => put(s)}>{{ '*': '×', '/': '÷', '-': '−' }[s] ?? s}</button>)}</div>}
    <span className="tiny mute">{can.length ? `${PRODUCT} works this out on every record. Nobody types it in.${f.shows === 'percent' ? ' For a percent, divide: ([Rate] - [Bid]) / [Rate].' : ''}` : 'Add a number, money, date or yes/no field to use here.'}</span>
  </div>;
}

// ---------------- records ----------------
/** Formulas are kept by key and edited by name. */
const withNames = (fields: Field[]) => fields.map(f => f.formula ? { ...f, formula: sayFormula(f.formula, fields) } : f);
function input(f: Field, v: any, set: (v: any) => void, id: string) {
  switch (f.type) {
    case 'longtext': return <textarea id={id} className="input" rows={4} value={v ?? ''} onChange={e => set(e.target.value)} />;
    case 'yesno': return <select id={id} className="select" value={v ?? ''} onChange={e => set(e.target.value)}><option value="">Not set</option><option value="yes">Yes</option><option value="no">No</option></select>;
    case 'choice': return <select id={id} className="select" value={v ?? ''} onChange={e => set(e.target.value)}><option value="">Not set</option>{(f.options ?? []).map(o => <option key={o} value={o}>{o}</option>)}</select>;
    case 'date': return <input id={id} type="date" className="input" value={v ?? ''} onChange={e => set(e.target.value)} />;
    case 'number': case 'money': return <input id={id} className="input mono" inputMode="decimal" value={v ?? ''} onChange={e => set(e.target.value.replace(/[^0-9.,\-$]/g, ''))} />;
    case 'email': return <input id={id} type="email" className="input" value={v ?? ''} onChange={e => set(e.target.value)} />;
    case 'phone': return <input id={id} type="tel" className="input" value={v ?? ''} onChange={e => set(e.target.value)} />;
    case 'link': return <input id={id} type="url" className="input" placeholder="https://" value={v ?? ''} onChange={e => set(e.target.value)} />;
    default: return <input id={id} className="input" maxLength={1000} value={v ?? ''} onChange={e => set(e.target.value)} />;
  }
}
const showVal = (f: Field, v: any) => v === undefined || v === null || v === '' ? '' : f.type === 'money' ? signed(Number(v)) : f.type === 'yesno' ? (v === 'yes' ? 'Yes' : 'No') : f.type === 'date' ? day(`${v}T12:00:00`) : String(v);

// ---------------- buttons on a list (worker/src/ops/listbuttons.ts) ----------------
interface BtnStep { title: string; lines: { label: string; from?: string; to: string }[]; state: '' | 'done' | 'had'; why: string; number: string; opens: string }
interface Btn { id: string; label: string; state: 'ready' | 'blocked' | 'part' | 'done'; why?: string; by?: string; at?: string; steps?: BtnStep[] }
const StepList = ({ steps }: { steps: BtnStep[] }) => <ol className="btn-steps">{steps.map((s, i) => <li key={i} className={s.state ? 'did' : ''}>
  <b>{s.title}</b>{s.state === 'done' && <span className="tiny mute"> Saved{s.opens && <>: <Link to={s.opens}>{s.number || 'open it'}</Link></>}</span>}
  {s.state === '' && s.lines.length > 0 && <dl className="chg">{s.lines.map((l, n) => <div key={n}><dt>{l.label}</dt><dd>{l.from !== undefined && <><s>{l.from || 'blank'}</s> </>}<span>{l.to}</span></dd></div>)}</dl>}
  {s.why && !s.state && <div className="prop-block tiny">{s.why}</div>}</li>)}</ol>;
/** The list's buttons on one record. A press shows every step filled in; nothing is saved until Confirm. */
function RecordButtons({ id, dirty, onDone, onLook }: { id: string; dirty: boolean; onDone: () => void; onLook: (on: boolean) => void }) {
  const [btns, setBtns] = useState<Btn[]>([]); const [p, setP] = useState<{ b: Btn; steps: BtnStep[]; check: string; part: boolean } | null>(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const load = () => api(`/api/ops/list-buttons/record/${id}`).then(r => setBtns(r.buttons)).catch(() => setBtns([]));
  useEffect(() => { load(); }, [id]);
  useEffect(() => { onLook(!!p); }, [!!p]);
  if (!btns.length) return null;
  async function look(b: Btn) { setBusy(b.id); setErr(''); try { const r = await api(`/api/ops/list-buttons/record/${id}/${b.id}/plan`, { method: 'POST', json: {} }); setP({ b, ...r }); } catch (e) { setErr(errOf(e)); } finally { setBusy(''); } }
  async function go() {
    if (!p) return; setBusy('go'); setErr('');
    try { await api('/api/ask/button', { method: 'POST', json: { record: id, button: p.b.id, check: p.check } }); toast(`${p.b.label}: done.`); setP(null); onDone(); }
    catch (e) { setErr(errOf(e)); setP(null); onDone(); } finally { setBusy(''); load(); }
  }
  return <section className="rec-btns" aria-label="Buttons">
    {p ? <div className="prop" aria-label={p.b.label}><div className="prop-h"><span className="eyebrow">{p.part ? 'Carry on from where it stopped' : 'Ready to confirm'}</span></div><div className="prop-what"><b>{p.b.label}</b></div><StepList steps={p.steps} />
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={!!busy} onClick={go}>{busy ? 'Saving…' : `Confirm ${p.b.label}`}</button><button className="btn sm ghost" disabled={!!busy} onClick={() => setP(null)}>Not now</button><span className="tiny mute">Nothing{p.part ? ' more' : ''} is saved until you confirm.</span></div></div>
      : btns.map(b => b.state === 'done' ? <div key={b.id} className="prop done"><div className="prop-h"><span className="eyebrow">{b.label}: done</span><span className="tiny mute">{b.by}, {day(b.at ?? '')}</span></div><StepList steps={b.steps ?? []} /></div>
        : <div key={b.id} className="row wrap" style={{ gap: 8 }}><button className={`btn sm ${b.state === 'ready' || b.state === 'part' ? '' : 'ghost'}`} disabled={b.state === 'blocked' || dirty || !!busy} onClick={() => look(b)}>{busy === b.id ? 'Looking…' : b.state === 'part' ? `Finish ${b.label}` : b.label}</button>
          <span className="tiny mute">{b.state === 'blocked' ? b.why : dirty ? 'Save your changes first.' : b.state === 'part' ? `${b.by} pressed it and it stopped part way.` : 'Shows every step before anything is saved.'}</span></div>)}
    {err && <div className="prop-block tiny" role="alert">{err}</div>}
  </section>;
}
/** In the list's settings: what each button does, and taking one off. */
function ListButtonsHeld({ cat }: { cat: Cat }) {
  const [list, setList] = useState<any[] | null>(null); const [sure, setSure] = useState('');
  const load = () => api(`/api/ops/list-buttons/list/${cat.id}`).then(r => setList(r.buttons)).catch(() => setList([]));
  useEffect(() => { load(); }, [cat.id]);
  if (!list) return null;
  return <div className="stack" style={{ gap: 8 }}><div className="small"><b>Buttons</b> <span className="tiny mute">{list.length ? 'On every record. Each one shows its steps and waits for a Confirm.' : `None yet. Tell ${AGENT} what should happen, for example "put an Award button on this list that makes the job and the purchase order".`}</span></div>
    {list.map(b => <div key={b.id} className="prop"><div className="prop-h"><b>{b.label}</b><span className="tiny mute">Made by {b.by}</span></div><dl className="chg">{b.does.map((l: any, i: number) => <div key={i}><dt>{l.label}</dt><dd>{l.to}</dd></div>)}</dl>
      <div className="row wrap" style={{ gap: 8 }}>{sure === b.id ? <><span className="small">Take {b.label} off this list? What it already made stays.</span><button className="btn sm danger" onClick={async () => { try { await api(`/api/ops/list-buttons/list/${cat.id}/${b.id}`, { method: 'DELETE' }); toast(`${b.label} is off this list.`); setSure(''); load(); } catch (e) { toastErr(errOf(e)); } }}>Yes, take it off</button><button className="btn sm ghost" onClick={() => setSure('')}>Keep it</button></> : <button className="linkbtn tiny" onClick={() => setSure(b.id)}>Take it off</button>}</div></div>)}</div>;
}

/** A list cell: what was typed in, or what Ops works out from it. */
/** A date that runs out (next due, expires) carries its standing as a chip: overdue, due within 30 days. */
function Due({ f, v, today, children }: { f: Field; v: unknown; today: string; children: React.ReactNode }) {
  if (!children) return null;
  if (f.formula || !isExpiryField(f)) return <>{children}</>;
  const s = dueOf(v, today), left = s === 'no date' ? 0 : daysUntilDate(today, String(v).slice(0, 10));
  return s === 'expired' ? <span className="due">{children}<span className="pill red">{left === -1 ? '1 day over' : `${-left} days over`}</span></span>
    : s === 'within 30 days' ? <span className="due">{children}<span className="pill amber">{left === 0 ? 'Today' : left === 1 ? 'Tomorrow' : `In ${left} days`}</span></span> : <>{children}</>;
}
const cell = (cat: Cat, f: Field, r: Rec, today: string) => f.formula ? sayShown(f, workOut(f, cat.fields, r.data, today)) : showVal(f, r.data[f.key]);
const isNum = (f: Field) => f.type === 'number' || f.type === 'money' || (!!f.formula && ['money', 'number', 'percent'].includes(f.shows ?? 'number'));

function RecordForm({ cat, rec, onClose, onSaved, onChanged, onTalk, may }: { cat: Cat; rec: Rec | null; onClose: () => void; onSaved: () => void; onChanged?: (id: string) => void; onTalk?: () => void; may: boolean }) {
  // The record in its own words, for its history: each field by its name, and what it is linked to.
  const said = (row: any) => { let d: any = row.data ?? {}; if (typeof d === 'string') try { d = JSON.parse(d); } catch { d = {}; } return Object.fromEntries([...cat.fields.filter(f => !f.formula).map(f => [f.label, String(showVal(f, d[f.key]) ?? '')]), ...(row.linked_job_id !== undefined ? [['Job', row.linked_job_id ? (row.linked_job_id === rec?.linked_job_id ? rec?.job?.number ?? 'A job' : 'Another job') : '']] : [])]); };
  const [vals, setVals] = useState<Record<string, any>>(rec?.data ?? {}); const [busy, setBusy] = useState(false); const [sure, setSure] = useState(false);
  const [job, setJob] = useState(rec?.job?.number ?? '');
  const [looking, setLooking] = useState(false);   // a button's steps are open: they are the one thing to decide
  const readOnly = !!rec && !may, today = useMeta().meta?.today ?? new Date().toISOString().slice(0, 10);
  async function save() {
    setBusy(true);
    try {
      if (rec) await api(`/api/ops/custom/records/${rec.id}`, { method: 'PATCH', json: { data: vals, ...(job.trim() !== (rec.job?.number ?? '') ? { linked_job_id: job.trim() } : {}) } });
      else await api(`/api/ops/custom/categories/${cat.id}/records`, { method: 'POST', json: { data: vals, linked_job_id: job.trim() || undefined } });
      toast(rec ? 'Saved. The earlier version is kept.' : 'Added.'); onSaved();
    } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); }
  }
  async function remove() { setBusy(true); try { await api(`/api/ops/custom/records/${rec!.id}`, { method: 'DELETE' }); toast('Removed. A copy is kept: an owner or office can put it back from Settings, Removed records.'); onSaved(); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  return <Modal title={rec ? rec.title : `Add to ${cat.name}`} onClose={onClose} foot={looking ? null : readOnly ? <div className="tiny mute">Only the person who added it, the people who run this category, or an owner can change it.</div> : <div className="row wrap" style={{ gap: 8, flex: 1 }}>
    {rec && (sure ? <><span className="small">Remove this record?</span><button className="btn sm danger" disabled={busy} onClick={remove}>Yes, remove</button><button className="btn sm ghost" onClick={() => setSure(false)}>Keep it</button></> : <button className="btn sm ghost" onClick={() => setSure(true)}>Remove</button>)}
    <span className="sp" /><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : rec ? 'Save' : 'Add'}</button></div>}>
    {rec && <div className="row wrap tiny mute" style={{ gap: 8 }}>Added by {rec.created_by_name} on {day(rec.created_at)}{rec.updated_at !== rec.created_at ? ` · changed by ${rec.updated_by_name} on ${day(rec.updated_at)}` : ''}<EditedMark tbl="custom_records" id={rec.id} bump={rec.updated_at} read={said} current={said(rec)} onRestore={onSaved} /></div>}
    {rec && <RecordButtons id={rec.id} dirty={JSON.stringify(vals) !== JSON.stringify(rec.data) || job.trim() !== (rec.job?.number ?? '')} onDone={() => onChanged?.(rec.id)} onLook={setLooking} />}
    {!looking && <>{cat.fields.map(f => f.formula ? <div key={f.key} className="field"><span className="flabel">{f.label} <span className="mute">(worked out)</span></span><output className="yo-worked"><b>{sayShown(f, workOut(f, cat.fields, vals, today)) || '—'}</b><span className="tiny mute">{mathOf(f, cat.fields, vals, today)}</span></output></div> : <div key={f.key} className="field"><label htmlFor={`yo-f-${f.key}`}>{f.label}{f.required ? '' : <span className="mute"> (optional)</span>}</label>
      {readOnly ? <div className="small">{showVal(f, vals[f.key]) || <span className="faint">—</span>}</div> : input(f, vals[f.key], v => setVals(x => ({ ...x, [f.key]: v })), `yo-f-${f.key}`)}</div>)}
    <div className="field"><label htmlFor="yo-job">Job <span className="mute">(optional)</span></label>
      {readOnly ? <div className="small">{rec?.job ? <Link to={`/jobs/${rec.job.id}`}>{rec.job.number}</Link> : <span className="faint">—</span>}</div>
        : <div className="row" style={{ gap: 8 }}><input id="yo-job" className="input mono" style={{ maxWidth: 180 }} placeholder="J-24191" maxLength={40} value={job} onChange={e => setJob(e.target.value)} />{rec?.job && job === rec.job.number && <Link className="small" to={`/jobs/${rec.job.id}`}>Open {rec.job.number}</Link>}</div>}
      {!readOnly && <span className="tiny mute">The job number. The record then shows on that job's page.</span>}</div>
    {rec && <RecordFiles owner="record" id={rec.id} />}
    {rec && <Comments entity="record" id={rec.id} onCount={onTalk} />}</>}
  </Modal>;
}

// ---------------- one category ----------------
/** Rows drawn at first, and how many more each Show more adds. The search and the views read every record. */
const SHOW = 500;
export function CustomCategory({ slug }: { slug: string }) {
  const { go } = useRoute();
  const [d, setD] = useState<any | null>(null); const [err, setErr] = useState('');
  const [tab, setTab] = useState('list'); const [q, setQ] = useState(''), [show, setShow] = useState(SHOW);
  const [rec, setRec] = useState<Rec | null | 'new'>(null); const [edit, setEdit] = useState(false); const [newView, setNewView] = useState(false); const [archiving, setArchiving] = useState(false); const [bring, setBring] = useState(false);
  const [shareable, setShareable] = useState<string[]>([]); const today = useMeta().meta?.today ?? new Date().toISOString().slice(0, 10);
  const load = () => api(`/api/ops/custom/categories/${encodeURIComponent(slug)}`).then(r => { setD(r); setErr(''); return r; }).catch(e => { setErr(errOf(e)); return null; });
  useEffect(() => {
    load().then(r => {
      if (!r) return; const sp = new URLSearchParams(location.search);
      const id = sp.get('record'); if (id) { const x = r.records.find((y: Rec) => y.id === id); if (x) setRec(x); }
      if (sp.get('add') === '1') setRec('new');
      const v = sp.get('view'); if (v && r.views.some((y: View) => y.id === v)) setTab(v);
    });
    api('/api/ops/custom').then(r => setShareable(r.shareable)).catch(() => {});
  }, [slug]);
  if (err) return <div className="sheet empty">{err} <Link to="/custom">Back to your own categories</Link></div>;
  if (!d) return <Skeleton rows={8} />;
  const cat: Cat = d.category, views: View[] = d.views;
  const typed = cat.fields.filter(f => !f.formula).slice(0, 5), worked = cat.fields.filter(f => f.formula).slice(0, 4), cols = cat.fields.filter(f => typed.includes(f) || worked.includes(f)); const hasJob = (d.records as Rec[]).some(r => r.job);
  const needle = q.trim().toLowerCase();
  const recs: Rec[] = needle ? d.records.filter((r: Rec) => r.title.toLowerCase().includes(needle) || Object.values(r.data).some(v => String(v).toLowerCase().includes(needle))) : d.records;
  const shown = views.filter(v => v.status === 'on' || v.runs);
  const cur = shown.find(v => v.id === tab);
  const sources: Sources = d.sources;
  const closeRec = () => { setRec(null); if (location.search) history.replaceState(null, '', location.pathname); };
  return <div className="yo">
    <div className="head"><div style={{ minWidth: 0 }}><div className="eyebrow"><Link to="/custom">Your own</Link> · category</div>
      <h1 style={{ marginTop: 6 }} className="row wrap">{cat.name}<EditedMark tbl="custom_categories" id={cat.id} bump={cat.updated_at} onRestore={load} /></h1>
      {cat.description && <p>{cat.description}</p>}
      <div className="tiny mute" style={{ marginTop: 4 }}>{who(cat)} · made by {cat.created_by_name}{cat.keep_days ? ` · ${keepText(cat.keep_days)}` : ''}</div></div>
      <div className="row wrap" style={{ gap: 8 }}>{d.runs && <button className="btn ghost sm" onClick={() => setEdit(true)}>Change</button>}{d.runs && <button className="btn ghost sm" onClick={() => setBring(true)}>Upload a spreadsheet</button>}<button className="btn" onClick={() => setRec('new')}>Add</button></div>
    </div>

    <div className="yo-tabs" role="tablist" aria-label="List and views">
      <button role="tab" aria-selected={!cur} className={`yo-tab ${!cur ? 'on' : ''}`} onClick={() => setTab('list')}>List</button>
      {shown.map(v => <button key={v.id} role="tab" aria-selected={cur?.id === v.id} className={`yo-tab ${cur?.id === v.id ? 'on' : ''} ${v.status === 'off' ? 'off' : ''}`} onClick={() => setTab(v.id)}>{v.name}<ExpBadge /></button>)}
      {d.canBuild && d.experimental && <button className="yo-tab add" onClick={() => setNewView(true)}>+ New view</button>}
    </div>

    {!cur ? <div className="bare">
      <div className="listbar"><input className="input" placeholder={`Search ${cat.name.toLowerCase()}`} aria-label={`Search ${cat.name}`} value={q} onChange={e => setQ(e.target.value)} /><span className="count">{recs.length === d.records.length ? `${d.records.length.toLocaleString('en-CA')} ${d.records.length === 1 ? 'record' : 'records'}` : `${recs.length} of ${d.records.length}`}</span></div>
      {d.records.length === 0 ? <div className="empty">Nothing here yet. <button className="linkbtn" onClick={() => setRec('new')}>Add the first one</button>{d.runs && <> or <button className="linkbtn" onClick={() => setBring(true)}>upload a spreadsheet</button></>}.</div>
        : recs.length === 0 ? <div className="empty">Nothing matches.</div>
          : <div className="vr-scroll"><table className="log">
            <thead><tr>{cols.map(f => <th key={f.key} className={isNum(f) ? 'n' : ''}>{f.label}</th>)}{hasJob && <th>Job</th>}<th>Added by</th><th>Changed</th></tr></thead>
            <tbody>{recs.slice(0, show).map(r => <tr key={r.id} className="click" onClick={() => setRec(r)}>
              {cols.map((f, i) => <td key={f.key} className={isNum(f) ? 'n mono' : ''} title={f.formula ? mathOf(f, cat.fields, r.data, today) : undefined}>{i === 0 ? <><b>{cell(cat, f, r, today) || r.title}</b>{!!r.comments && <span className="tiny mute yo-said">{r.comments} comment{r.comments > 1 ? 's' : ''}</span>}</> : (cell(cat, f, r, today) ? <Due f={f} v={r.data[f.key]} today={today}>{cell(cat, f, r, today)}</Due> : <span className="faint">—</span>)}</td>)}
              {hasJob && <td className="mono small" onClick={e => e.stopPropagation()}>{r.job ? <Link to={`/jobs/${r.job.id}`}>{r.job.number}</Link> : <span className="faint">—</span>}</td>}
              <td className="small mute">{r.created_by_name}</td><td className="small mute">{day(r.updated_at)}</td></tr>)}</tbody>
          </table>{recs.length > show && <div className="empty small">Showing the newest {show.toLocaleString('en-CA')} of {recs.length.toLocaleString('en-CA')}. <button className="btn ghost sm" onClick={() => setShow(n => n + SHOW)}>Show more</button></div>}</div>}
    </div> : <ViewPanel v={cur} sources={sources} experimental={d.experimental} onChange={async (to) => { await load(); if (to) setTab(to); }} />}

    {rec && <RecordForm key={rec === 'new' ? 'new' : rec.id + rec.updated_at} cat={cat} rec={rec === 'new' ? null : rec} onTalk={() => { load(); }} onChanged={id => load().then(r => { const x = r?.records.find((y: Rec) => y.id === id); if (x) setRec(x); })} may={rec === 'new' || !!rec.mine || d.runs} onClose={closeRec} onSaved={() => { closeRec(); load(); }} />}
    {bring && <ListImport cat={cat} onClose={() => setBring(false)} onDone={() => { setBring(false); setTab('list'); load(); }} />}
    {edit && <CategoryForm start={cat} edit={cat} shareable={shareable.length ? shareable : Object.keys(ROLE)} lockVis={!d.canShare} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); }} />}
    {newView && <Modal title={`New view of ${cat.name}`} onClose={() => setNewView(false)}><ViewDraft category={cat} shareable={shareable} onSaved={id => { setNewView(false); load().then(() => setTab(id)); }} /></Modal>}
    {d.runs && <div className="yo-foot">{archiving ? <span className="row wrap" style={{ gap: 8 }}><span className="small">Archive {cat.name}? It leaves the menu and Ask. The records stay in its history.</span><button className="btn sm danger" onClick={async () => { try { await api(`/api/ops/custom/categories/${cat.id}`, { method: 'DELETE' }); toast(`${cat.name} is archived.`); navChanged(); go('/custom'); } catch (e) { toastErr(errOf(e)); } }}>Yes, archive it</button><button className="btn sm ghost" onClick={() => setArchiving(false)}>Keep it</button></span> : <button className="linkbtn tiny" onClick={() => setArchiving(true)}>Archive this category</button>}</div>}
  </div>;
}

// ---------------- views ----------------
/** One view with its bar: EXPERIMENTAL, where it came from, Revert to default, Request official support. */
function ViewPanel({ v, sources, experimental, onChange }: { v: View; sources: Sources; experimental: boolean; onChange: (tab?: string) => void }) {
  const [busy, setBusy] = useState(false); const [why, setWhy] = useState<string | null>(null); const [removing, setRemoving] = useState(false);
  async function patch(json: any, msg: string, tab?: string) { setBusy(true); try { await api(`/api/ops/custom/views/${v.id}`, { method: 'PATCH', json }); toast(msg); onChange(tab); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  async function support() { setBusy(true); try { await api(`/api/ops/custom/views/${v.id}/support`, { method: 'POST', json: { why: why ?? '' } }); toast('Asked Service Road to support this view properly. Their reply shows on Your own categories.'); setWhy(null); onChange(v.id); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  async function remove() { setBusy(true); try { await api(`/api/ops/custom/views/${v.id}`, { method: 'DELETE' }); toast('View removed. A copy is kept.'); onChange('list'); } catch (e) { toastErr(errOf(e)); } finally { setBusy(false); } }
  return <><div className="sheet yo-view">
    <div className="yo-vbar">
      <div style={{ minWidth: 0, flex: '1 1 260px' }}><div className="row wrap" style={{ gap: 8 }}><ExpBadge /><b>{v.name}</b></div>
        <div className="tiny mute">Drawn by {PRODUCT}{v.asked ? ` from "${v.asked.slice(0, 140)}${v.asked.length > 140 ? '…' : ''}"` : ''} · {who(v)} · made by {v.created_by_name}. It reads with your own sign-in, so it shows only what your role can open.</div></div>
      {v.runs && <div className="row wrap" style={{ gap: 8 }}>
        {v.status === 'on' && <button className="btn sm ghost" disabled={busy} onClick={() => patch({ status: 'off' }, 'Reverted to default. The regular list is back; the view is kept, turned off.', 'list')}>Revert to default</button>}
        {v.status === 'off' && experimental && <button className="btn sm ghost" disabled={busy} onClick={() => patch({ status: 'on' }, 'The view is back on.', v.id)}>Turn back on</button>}
        {v.support_status === 'requested' ? <span className="pill blue">Official support asked for</span> : <button className="btn sm ghost" disabled={busy} onClick={() => setWhy('')}>Request official support</button>}
        {removing ? <><button className="btn sm danger" disabled={busy} onClick={remove}>Yes, remove</button><button className="btn sm ghost" onClick={() => setRemoving(false)}>Keep</button></> : <button className="linkbtn tiny" onClick={() => setRemoving(true)}>Remove</button>}
      </div>}
    </div>
    {why !== null && <div className="yo-why stack" style={{ gap: 8 }}>
      <label className="small" htmlFor="yo-why">Ask Service Road to build this view properly, checked like the rest of {PRODUCT}. What does your team use it for? <span className="mute">(optional)</span></label>
      <AskBox id="yo-why" rows={2} value={why} onText={setWhy} />
      <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={busy} onClick={support}>Send the request</button><button className="btn sm ghost" onClick={() => setWhy(null)}>Cancel</button><span className="tiny mute">The view and what it was asked for go to Service Road, not your records.</span></div>
    </div>}
    <div className="sheet-b">{v.status === 'off' ? <div className="small mute">This view is turned off, so its tab shows only to the people who run it.{!experimental ? ' Experimental views are off for your company.' : ''}</div>
      : !experimental ? <div className="small mute">Experimental views are off for your company, so this view is not drawn. An owner can turn them on in Your own categories.</div>
        : <ViewRender spec={v.spec} sources={sources} />}</div>
  </div>
    <div style={{ marginTop: 14 }}><Comments key={v.id} entity="view" id={v.id} title="Comments on this view" /></div></>;
}

/** Ask Ops to draw a view, look at it drawn with your real records, then save it. */
export function ViewDraft({ ask: start = '', now, category, shareable, onSaved }: { ask?: string; now?: boolean; category?: Cat; shareable: string[]; onSaved: (id: string, name: string) => void }) {
  const [ask, setAsk] = useState(start); const [busy, setBusy] = useState(false); const [dr, setDr] = useState<any | null>(null);
  const [name, setName] = useState(''); const [vis, setVis] = useState({ visibility: 'private_upward', shared_roles: [] as string[] }); const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(''), mp = useModel('build');
  async function draw() { setBusy(true); setDr(null); setFailed(''); try { const r = await api('/api/ops/custom/draft/view', { method: 'POST', json: { ask, category_id: category?.id, ...mp.send } }); setDr(r); setName(r.name); } catch (e) { setFailed(errOf(e)); } finally { setBusy(false); } }
  // Straight from an ask that was just answered "Ops can draw this": draw it, rather than have the person press again.
  useEffect(() => { if (now && start.trim().length > 3) draw(); }, []);
  async function save() { setSaving(true); try { const r = await api('/api/ops/custom/views', { method: 'POST', json: { name, spec: dr.spec, asked: ask, category_id: category?.id, ...vis } }); toast(`${name} is saved.`); onSaved(r.id, name); } catch (e) { toastErr(errOf(e)); } finally { setSaving(false); } }
  const sources: Sources = dr ? Object.fromEntries(Object.entries(dr.sources as Record<string, any>).map(([k, v]) => [k, v])) : {};
  return <div className="stack" style={{ gap: 10 }}>
    <label className="small" htmlFor="yo-vask">What should the view show? <span className="tiny mute">{PRODUCT} draws it from its own blocks: tables, counts, charts, boards and filters.</span></label>
    <AskBox id="yo-vask" rows={2} placeholder={category ? `Example: a board of ${category.name.toLowerCase()} by status, with a count of each at the top` : 'Example: jobs this month by customer, as bars'} value={ask} onText={setAsk} />
    <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy || ask.trim().length < 4 || overLimit(ask)} onClick={draw}>{busy ? 'Drawing…' : dr ? 'Draw it again' : 'Draw it'}</button><ModelPicker m={mp} disabled={busy} />{busy ? <span className="tiny mute" role="status">This can take up to a minute for a big one. Keep this open.</span> : dr && <span className="tiny mute">AI draft</span>}</div>
    {failed && <div className="small" role="alert">{failed}</div>}
    {dr && <div className="yo-preview stack" style={{ gap: 10 }}>
      <div className="row wrap" style={{ gap: 8 }}><ExpBadge /><span className="small">{dr.summary || 'Here it is with your real records.'} Check it against the regular list.</span></div>
      {dr.note && <div className="small" role="status" style={{ marginTop: 6 }}>{dr.note}</div>}
      <div className="yo-preview-body"><ViewRender spec={dr.spec} sources={sources} /></div>
      <div className="field"><label htmlFor="yo-vname">Name</label><input id="yo-vname" className="input" maxLength={300} value={name} onChange={e => setName(e.target.value)} /></div>
      <Visibility v={vis} set={setVis} shareable={shareable} />
      <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={saving || !name.trim()} onClick={save}>{saving ? 'Saving…' : 'Save the view'}</button></div>
    </div>}
  </div>;
}

/** A view that is not tied to one category (jobs by customer, vehicles by status). */
export function CustomViewPage({ id }: { id: string }) {
  const [d, setD] = useState<any | null>(null); const [err, setErr] = useState('');
  const { go } = useRoute();
  const load = () => api(`/api/ops/custom/views/${encodeURIComponent(id)}`).then(setD).catch(e => setErr(errOf(e)));
  useEffect(() => { load(); }, [id]);
  if (err) return <div className="sheet empty">{err} <Link to="/custom">Back to your own categories</Link></div>;
  if (!d) return <Skeleton rows={8} />;
  return <div className="yo">
    <div className="head"><div><div className="eyebrow"><Link to="/custom">Your own</Link> · view</div><h1 style={{ marginTop: 6 }} className="row wrap">{d.view.name}<EditedMark tbl="custom_views" id={d.view.id} bump={d.view.updated_at} onRestore={load} /></h1></div></div>
    <ViewPanel v={d.view} sources={d.sources} experimental={d.experimental} onChange={tab => { if (tab === 'list') go('/custom'); else load(); }} />
  </div>;
}

/** The side menu's "Your own" group: the categories this person can open, and Build with Ops for those who can make one. */
export function CustomNav({ active, canBuild, icon, short }: { active: (to: string) => boolean; canBuild: boolean; icon: React.ReactNode; short?: boolean }) {
  const [cats, setCats] = useState<{ id: string; slug: string; name: string }[] | null>(null);
  useEffect(() => {
    const load = () => api('/api/ops/custom/nav').then(r => setCats(r.categories)).catch(() => setCats([]));
    load(); addEventListener('custom-nav', load); return () => removeEventListener('custom-nav', load);
  }, []);
  if (!cats || (!cats.length && (!canBuild || short))) return null;   // short menu: Build with Ops is on the Add page
  return <><div className="sidebar-h">Your own</div>
    {cats.slice(0, 12).map(c => <Link key={c.id} to={`/custom/${c.slug}`} className={`navlink ${active(`/custom/${c.slug}`) ? 'on' : ''}`}>{icon}<span className="yo-navname">{c.name}</span></Link>)}
    {(!short || cats.length > 12) && <Link to="/custom" className={`navlink ${active('/custom') && !cats.some(c => active(`/custom/${c.slug}`)) ? 'on' : ''}`}>{icon}{canBuild && !short ? `Build with ${PRODUCT}` : cats.length > 12 ? 'All categories' : 'Your own categories'}</Link>}
  </>;
}

/** On a job page: records of the company's own categories linked to this job, from categories this person can see. Nothing when there are none. */
export function JobOwnRecords({ jobId }: { jobId: string }) {
  const [recs, setRecs] = useState<{ id: string; title: string; category: string; link: string; updated_at: string }[]>([]);
  useEffect(() => { api(`/api/ops/custom/for-job/${encodeURIComponent(jobId)}`).then(r => setRecs(r.records ?? [])).catch(() => setRecs([])); }, [jobId]);
  if (!recs.length) return null;
  return <div className="sheet">
    <div className="sheet-h"><b>Your own records on this job</b><span className="tiny mute">{recs.length}</span></div>
    <div className="yo-list">{recs.map(r => <Link key={r.id} to={r.link} className="yo-row"><div style={{ minWidth: 0 }}><b>{r.title}</b><div className="tiny mute">{r.category} · changed {day(r.updated_at)}</div></div></Link>)}</div>
  </div>;
}
