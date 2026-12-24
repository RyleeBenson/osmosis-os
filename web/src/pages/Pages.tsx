// Pages for people outside the company (Rylee, 2026-12-16): say what you need, Ops drafts it, an owner publishes it.
// /pages lists them; /pages/<id> is one: how it looks outside, what publishing opens, links, answers, and the numbers.
import { AskBox, overLimit } from '../askbox';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { ModelPicker, useModel } from '../modelpick';
import { useRoute, toast, toastErr, Skeleton, Link } from '../ui';
import { useMeta } from '../ops';
import { EditedMark } from '../history';
import { AttachmentList } from '../attach';
import { Modal } from './Projects';
import { PageBody, Val } from './Outside';
import { PRODUCT } from '../../../worker/src/brand';

const TRY = ['A quote request page anyone can open, with photos of the work', 'A private page for one customer with the status of their job', 'A private page where a hauler bids on open loads, only if their insurance is current', 'A page where customers leave a review'];
const STATUS: Record<string, [string, string]> = { draft: ['Draft, not open', ''], live: ['Open', 'green'], closed: ['Closed', ''] };
const at = (iso: string) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast('Copied.'); } catch { toastErr('Could not copy. Select the address and copy it yourself.'); } };

/** What publishing a page opens, in the server's own words. */
function Opens({ o }: { o: any }) {
  return <div className="pg-opens small stack" style={{ gap: 10 }}>
    <div><b>Who can open it</b><div>{o.who}.</div></div>
    <div><b>What they see</b>{o.sees.length ? <ul>{o.sees.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul> : <div>Only the words on the page. None of your records.</div>}</div>
    {o.sends.length > 0 && <div><b>What they can send</b><ul>{o.sends.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
    {o.checks.length > 0 && <div><b>What {PRODUCT} checks first</b><ul>{o.checks.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
  </div>;
}

/** Ask for a page, or a change to one. The draft is read before anything is saved. */
function Drafter({ page, start = '', onSaved }: { page?: any; start?: string; onSaved: (id: string) => void }) {
  const [ask, setAsk] = useState(start), [busy, setBusy] = useState(''), [d, setD] = useState<any>(null), [err, setErr] = useState(''), mp = useModel('build');
  async function draw(q = ask) { setBusy('draw'); setErr(''); setD(null); try { setD(await api('/api/ops/pages/draft', { method: 'POST', json: { ask: q, page_id: page?.id, ...mp.send } })); } catch (e: any) { setErr(e.message); } finally { setBusy(''); } }
  async function save() {
    setBusy('save'); setErr('');
    try { const body = { name: page ? page.name : d.name, page: d.page, new_lists: d.new_lists, asked: d.asked }; const r = page ? await api(`/api/ops/pages/${page.id}`, { method: 'PATCH', json: body }) : await api('/api/ops/pages', { method: 'POST', json: body });
      toast(page ? 'Draft changed. Nothing outside changes until an owner publishes.' : 'Saved as a draft.'); if (d.new_lists.length) dispatchEvent(new Event('custom-nav')); setD(null); setAsk(''); onSaved(page ? page.id : r.id); }
    catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  }
  return <div className="stack" style={{ gap: 12 }}>
    <div className="field"><label htmlFor="pg-ask">{page ? 'What should change?' : 'What is the page for, and who is it for?'}</label>
      <AskBox id="pg-ask" rows={page ? 2 : 3} value={ask} placeholder={page ? 'Ask for their phone number too, and take up to 3 photos' : 'A page where customers ask for a quote: name, phone, what they need done, where, and photos'} onText={setAsk} /></div>
    {!page && !d && !busy && <div className="al-say"><span className="tiny mute">Try</span>{TRY.map(s => <button key={s} className="chip" onClick={() => setAsk(s)}>{s}</button>)}</div>}
    <div className="row wrap" style={{ gap: 8 }}><button className={`btn ${d ? 'ghost' : 'primary'}`} disabled={!!busy || ask.trim().length < 4 || overLimit(ask)} onClick={() => draw()}>{busy === 'draw' ? 'Drafting…' : d ? 'Draft it again' : 'Draft it'}</button><ModelPicker m={mp} disabled={!!busy} />{busy === 'draw' && <span className="tiny mute" role="status">This takes up to half a minute.</span>}</div>
    {err && <div className="cf warn" role="alert"><i>!</i>{err}</div>}
    {d && <div className="yo-answer stack" style={{ gap: 12 }} aria-live="polite">
      <div><div className="eyebrow">{page ? 'Changed draft' : 'Draft'}, by AI</div><div className="yo-headline" style={{ marginTop: 4 }}>{d.page.heading}</div>{d.page.intro && <div className="small mute">{d.page.intro}</div>}</div>
      <Opens o={d.opens} />
      {d.new_lists.length > 0 && <div className="small"><b>Makes {d.new_lists.length === 1 ? 'a new list' : 'new lists'} in {PRODUCT} to hold the answers</b>{d.new_lists.map((l: any) => <div key={l.ref}>{l.name}: {l.fields.map((f: any) => f.label).join(', ')}</div>)}</div>}
      {d.missing && <div className="cf warn"><i>!</i><span>Left out: {d.missing}</span></div>}
      <div className="row wrap" style={{ gap: 8 }}><button className="btn primary" disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : page ? 'Keep this change' : 'Save and look at it'}</button><button className="btn ghost" disabled={!!busy} onClick={() => setD(null)}>Drop it</button><span className="tiny mute">Nobody outside can see it yet.</span></div>
    </div>}
  </div>;
}

export default function Pages() {
  const { meta } = useMeta(); const { go } = useRoute(); const [d, setD] = useState<any>(null), [err, setErr] = useState(''), [making, setMaking] = useState(false);
  useEffect(() => { api('/api/ops/pages').then(setD).catch(e => setErr(e.message)); }, []);
  if (err) return <div className="sheet empty">{err}</div>;
  if (!meta || !d) return <Skeleton rows={6} />;
  const look = !!meta.viewing;
  return <>
    <div className="head"><div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Pages</h1><p>Pages for customers, haulers and suppliers. They need no sign-in, and what they send lands in your own lists here.</p></div>
      {!look && !making && d.pages.length > 0 && <button className="btn" onClick={() => setMaking(true)}>New page</button>}</div>
    {!look && (making || !d.pages.length) && <div className="sheet"><div className="sheet-h"><h2>New page</h2>{making && <button className="x" aria-label="Close" onClick={() => setMaking(false)}>×</button>}</div><div className="sheet-b"><Drafter onSaved={id => go(`/pages/${id}`)} /></div></div>}
    {d.pages.length > 0 && <div className="sheet"><div className="yo-list">{d.pages.map((p: any) => <Link key={p.id} to={`/pages/${p.id}`} className="yo-row">
      <div style={{ minWidth: 0 }}><b>{p.name}</b><div className="tiny mute">{p.access === 'public' ? 'Anyone with the address' : 'Private links only'} · {p.visits} visit{p.visits === 1 ? '' : 's'} and {p.sent} answer{p.sent === 1 ? '' : 's'} in 30 days</div></div>
      <span className="sp" />{p.waiting > 0 && <span className="pill amber">{p.waiting} to check</span>}<span className={`pill ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span></Link>)}</div></div>}
    {look && !d.pages.length && <div className="sheet empty">No pages yet.</div>}
  </>;
}

export function PageScreen({ id }: { id: string }) {
  const { meta } = useMeta(); const { go } = useRoute(); const [d, setD] = useState<any>(null), [pv, setPv] = useState<any>(null), [err, setErr] = useState('');
  const [box, setBox] = useState<'' | 'ask' | 'words' | 'link' | 'publish' | 'close'>(''), [busy, setBusy] = useState(false), [all, setAll] = useState(false);
  const load = () => api(`/api/ops/pages/${id}`).then(x => { setD(x); setErr(''); if (!x.problem) api(`/api/ops/pages/${id}/preview`).then(setPv).catch(() => setPv(null)); else setPv(null); }).catch(e => setErr(e.message));
  useEffect(() => { setD(null); load(); }, [id]);
  if (err) return <div className="sheet empty">{err} <Link to="/pages">Back to pages</Link></div>;
  if (!meta || !d) return <Skeleton rows={8} />;
  const look = !!meta.viewing, live = d.status === 'live', priv = d.draft.access === 'private';
  async function post(path: string, json: any, said: string) { setBusy(true); try { await api(`/api/ops/pages/${id}${path}`, { method: 'POST', json }); toast(said); setBox(''); await load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  async function cancel(l: any) { if (!confirm(`Cancel the link for ${l.label}? It stops working right away.`)) return; try { await api(`/api/ops/pages/${id}/links/${l.id}`, { method: 'DELETE' }); toast('That link no longer works.'); load(); } catch (e: any) { toastErr(e.message); } }
  async function remove() { if (!confirm(`Remove ${d.name}? Its links stop working. The answers you have stay in your lists.`)) return; try { await api(`/api/ops/pages/${id}`, { method: 'DELETE' }); toast('Removed. A copy is kept: an owner or office can put it back from Settings, Removed records.'); go('/pages'); } catch (e: any) { toastErr(e.message); } }
  const waiting = d.requests.filter((r: any) => r.status === 'waiting'), rest = d.requests.filter((r: any) => r.status !== 'waiting');
  const canOpen = d.canPublish && !d.problem && (!live || d.changed);
  return <>
    <div className="head"><div style={{ minWidth: 0 }}><div className="eyebrow"><Link to="/pages">Pages</Link></div>
      <h1 style={{ marginTop: 6 }} className="row wrap">{d.name}<span className={`pill ${STATUS[d.status][1]}`}>{STATUS[d.status][0]}</span><EditedMark tbl="outside_pages" id={d.id} bump={d.updated_at} onRestore={load} /></h1>
      <p>{priv ? `Private: each person gets their own link${d.aboutName ? ` about one ${d.aboutName === 'Job' ? 'job' : `${d.aboutName} record`}` : ''}.` : 'Public: anyone with the address can open it.'}{d.published ? ` Last published by ${d.published.by}, ${at(d.published.at)}.` : ''}</p></div>
      {!look && <div className="row wrap" style={{ gap: 8 }}><button className="btn ghost" onClick={() => setBox('words')}>Edit the words</button><button className="btn ghost" onClick={() => setBox('ask')}>Change it</button>{canOpen && <button className="btn primary" onClick={() => setBox('publish')}>{live ? 'Publish the changes' : 'Publish'}</button>}</div>}
    </div>
    {d.problem && <div className="cf block" role="alert" style={{ marginBottom: 14 }}><i>!</i><span><b>This draft can't be published.</b> {d.problem} Change it, or put the list back the way it was.</span></div>}
    {live && d.liveProblem && <div className="cf block" role="alert" style={{ marginBottom: 14 }}><i>!</i><span><b>Visitors can't use this page right now.</b> {d.liveProblem} It stays closed until that is fixed and an owner publishes again.</span></div>}
    {live && d.changed && !d.problem && <div className="cf warn" style={{ marginBottom: 14 }}><i>!</i><span>The draft has changed since it was published. Visitors still see the earlier version{d.canPublish ? '.' : ' until an owner publishes it.'}</span></div>}
    {!live && !d.canPublish && !look && <div className="cf warn" style={{ marginBottom: 14 }}><i>!</i><span>An owner has to read this and publish it before anyone outside can open it.</span></div>}

    {waiting.length > 0 && <div className="sheet" style={{ marginBottom: 16 }}><div className="sheet-h"><h2>Waiting for you</h2><span className="tiny mute">{waiting.length}</span></div>{waiting.map((r: any) => <div key={r.id} className="pg-req">
          <div className="small">{r.from && <b>{r.from}</b>} {r.from ? 'asked to change' : 'Asked to change'} {r.record ? <Link to={r.record.link}>{r.record.title}</Link> : 'a record that is gone'} <span className="tiny mute">{at(r.at)}</span></div>
          {r.changes.length > 0 && <dl className="pg-chg">{r.changes.map((x: any) => <div key={x.label} style={{ display: 'contents' }}><dt>{x.label}</dt><dd>{x.from !== '' && <><s className="mute"><Val type={x.type} v={x.from} /></s> to </>}<b><Val type={x.type} v={x.to} /></b></dd></div>)}</dl>}
          <AttachmentList items={r.files} />
          {!look && <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={busy || !r.record} onClick={() => post(`/requests/${r.id}`, { accept: true }, 'Accepted. The earlier version is kept.')}>Accept</button><button className="btn sm ghost" disabled={busy} onClick={() => confirm('Turn this down? What they sent is deleted.') && post(`/requests/${r.id}`, { accept: false }, 'Turned down. The record did not change.')}>Turn it down</button></div>}
        </div>)}</div>}
    <div className="pg-grid">
      <div className="pg-main">

        <div><div className="row" style={{ marginBottom: 8, justifyContent: 'space-between' }}><h2 className="small" style={{ margin: 0 }}>How it looks to them</h2><span className="tiny mute">{live && d.changed ? 'Draft' : ''}{pv?.page.about ? ` Shown for ${pv.page.about}` : ''}</span></div>
          <div className="op-prev">{pv ? <><header className="book-h"><div className="eyebrow">{pv.company}</div><h1>{pv.page.heading}</h1>{pv.page.about && <p className="op-about">{pv.page.about}</p>}{pv.page.intro && <p className="mute">{pv.page.intro}</p>}</header><PageBody key={d.updated_at} page={pv.page} /></> : <div className="empty">{d.problem ? 'Fix the draft to see it.' : 'Loading the preview…'}</div>}</div></div>

        {rest.length > 0 && <div className="sheet"><div className="sheet-h"><h2>Answers</h2><span className="tiny mute">{rest.length}</span></div><div className="yo-list">{(all ? rest : rest.slice(0, 8)).map((r: any) => { const what = <><div style={{ minWidth: 0 }}><b>{r.record?.title ?? 'A record since removed'}</b><div className="tiny mute">{r.from ? `${r.from} · ` : ''}{r.kind === 'new' ? r.record ? `new in ${r.record.list}` : 'new' : `change ${r.status}${r.decided_by ? ` by ${r.decided_by}` : ''}`}</div></div><span className="sp" /><span className="tiny mute" style={{ whiteSpace: 'nowrap' }}>{at(r.at)}</span></>; return r.record ? <Link key={r.id} to={r.record.link} className="yo-row">{what}</Link> : <div key={r.id} className="yo-row">{what}</div>; })}</div>
          {rest.length > 8 && !all && <div className="yo-foot"><button className="linkbtn small" onClick={() => setAll(true)}>Show all {rest.length}</button></div>}</div>}
      </div>

      <div className="pg-side">
        {!priv && live && <div className="sheet"><div className="sheet-h"><h2>Address</h2></div><div className="sheet-b stack" style={{ gap: 8 }}><div className="pg-url"><input className="input mono" readOnly value={d.address} aria-label="Page address" onFocus={e => e.target.select()} /><button className="btn sm" onClick={() => copy(d.address)}>Copy</button></div><a className="small" href={d.address} target="_blank" rel="noopener">Open it</a></div></div>}
        {priv && <div className="sheet"><div className="sheet-h"><h2>Private links</h2>{live && !look && <button className="btn sm" onClick={() => setBox('link')}>New link</button>}</div>
          {!d.links.length ? <div className="sheet-b small mute">{live ? 'None yet. Make one for each person.' : 'You can make links once an owner publishes the page.'}</div> : <div className="yo-list">{d.links.map((l: any) => <div key={l.id} className="yo-row"><div style={{ minWidth: 0 }}><b className="small">{l.label}</b><div className="tiny mute">{l.state === 'open' ? `works until ${day(l.expires_at)}${l.once ? ', one answer' : ''}` : l.state === 'used' ? 'answered' : l.state === 'expired' ? `ran out ${day(l.expires_at)}` : 'cancelled'}</div></div><span className="sp" />{l.state === 'open' && !look && <button className="btn ghost sm" onClick={() => cancel(l)}>Cancel link</button>}</div>)}</div>}</div>}
        {d.opens && <div className="sheet"><div className="sheet-h"><h2>{live && !d.changed ? 'What is open' : 'What publishing opens'}</h2></div><div className="sheet-b"><Opens o={d.opens} /></div></div>}
        {(live || d.counts.visits > 0) && <div className="sheet"><div className="sheet-h"><h2>Last 30 days</h2></div><div className="sheet-b stack" style={{ gap: 10 }}><div className="pg-nums">{[['Visits', d.counts.visits], ['Started', d.counts.started], ['Sent', d.counts.sent], ['Refused', d.counts.refused], ['Errors', d.counts.errors]].map(([k, v]) => <div key={k}><b>{v}</b><span className="tiny mute">{k}</span></div>)}</div>
          <span className="tiny mute">Counted without cookies. {PRODUCT} does not keep who looked.</span></div></div>}
        {live && !look && <button className="btn ghost" onClick={() => setBox('close')}>Close this page</button>}
        {!live && !look && (d.status === 'draft' || d.canPublish) && <button className="btn ghost" disabled={busy} onClick={remove}>Remove this page</button>}
      </div>
    </div>

    {box === 'publish' && <Modal title={live ? 'Publish the changes' : 'Publish this page'} onClose={() => setBox('')} foot={<><button className="btn primary" disabled={busy} onClick={() => post('/publish', { updated_at: d.updated_at }, priv ? 'Open. Make a link for each person.' : 'Open. Copy the address to share it.')}>{busy ? 'Publishing…' : 'Publish'}</button><button className="btn ghost" onClick={() => setBox('')}>Not now</button></>}>
      <p className="small" style={{ margin: 0 }}>Read this before you open it to people outside {meta.company.name}.</p><Opens o={d.opens} /><p className="tiny mute" style={{ margin: 0 }}>You can close the page at any time. It stops working right away.</p></Modal>}
    {box === 'close' && <Modal title="Close this page" onClose={() => setBox('')} foot={<><button className="btn danger" disabled={busy} onClick={() => post('/close', {}, 'Closed. Nobody outside can open it.')}>Close it</button><button className="btn ghost" onClick={() => setBox('')}>Keep it open</button></>}><p className="small" style={{ margin: 0 }}>The page{priv ? ' and every link to it stop' : ' stops'} working right away. The answers you have stay in your lists. An owner can publish it again later.</p></Modal>}
    {box === 'ask' && <Modal title={`Change ${d.name}`} onClose={() => setBox('')}><Drafter page={d} onSaved={() => { setBox(''); load(); }} /></Modal>}
    {box === 'words' && <Words d={d} onClose={() => setBox('')} onSaved={() => { setBox(''); load(); }} />}
    {box === 'link' && <NewLink d={d} onClose={() => { setBox(''); load(); }} />}
  </>;
}

/** Change the wording, take a part or a question off, or say what must be filled in, without asking the AI. */
function Words({ d, onClose, onSaved }: { d: any; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState<any>(() => JSON.parse(JSON.stringify(d.draft))), [name, setName] = useState(d.name), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const part = (i: number, x: any) => setP((o: any) => ({ ...o, blocks: o.blocks.map((b: any, j: number) => j === i ? { ...b, ...x } : b) }));
  const KIND: Record<string, string> = { text: 'Words', facts: 'Facts', list: 'List', form: 'Form' };
  async function save() { setBusy(true); setErr(''); try { await api(`/api/ops/pages/${d.id}`, { method: 'PATCH', json: { name, page: p } }); toast('Draft changed.'); onSaved(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }
  const line = (id: string, label: string, v: string, set: (v: string) => void, long = false, max = 300) => <div className="field"><label htmlFor={id}>{label}</label>{long ? <textarea id={id} className="input" rows={3} maxLength={max} value={v} onChange={e => set(e.target.value)} /> : <input id={id} className="input" maxLength={max} value={v} onChange={e => set(e.target.value)} />}</div>;
  return <Modal title="Edit the words" onClose={onClose} foot={<>{err && <span className="cf warn" role="alert" style={{ flex: '1 1 100%' }}><i>!</i>{err}</span>}<button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save the draft'}</button><button className="btn ghost" onClick={onClose}>Cancel</button></>}>
    {line('pw-name', `Name inside ${PRODUCT}`, name, setName, false, 60)}{line('pw-h', 'Heading', p.heading, v => setP({ ...p, heading: v }), false, 90)}{line('pw-i', 'Intro', p.intro, v => setP({ ...p, intro: v }), true, 400)}
    {p.blocks.map((b: any, i: number) => <div key={b.id} className="pg-part"><div className="row" style={{ justifyContent: 'space-between' }}><b className="small">{KIND[b.type]}</b>{p.blocks.length > 1 && <button className="linkbtn tiny" onClick={() => setP({ ...p, blocks: p.blocks.filter((_: any, j: number) => j !== i) })}>Take it off</button>}</div>
      {line(`pw-${b.id}-h`, 'Heading', b.heading ?? '', v => part(i, { heading: v }), false, 90)}
      {b.type === 'text' && line(`pw-${b.id}-b`, 'Words', b.body, v => part(i, { body: v }), true, 2000)}
      {b.type === 'list' && line(`pw-${b.id}-e`, 'When there is nothing to show', b.empty ?? '', v => part(i, { empty: v }), false, 160)}
      {b.type === 'form' && <>{line(`pw-${b.id}-n`, 'Note above the form', b.note ?? '', v => part(i, { note: v }), true)}{line(`pw-${b.id}-s`, 'Button', b.button, v => part(i, { button: v }), false, 40)}{line(`pw-${b.id}-t`, 'What it says after they send', b.thanks, v => part(i, { thanks: v }), true)}</>}
    </div>)}
    <p className="tiny mute" style={{ margin: 0 }}>To add or change questions, use Change it and say what you want.</p>
  </Modal>;
}

function NewLink({ d, onClose }: { d: any; onClose: () => void }) {
  const [label, setLabel] = useState(''), [ref, setRef] = useState(''), [days, setDays] = useState(30), [once, setOnce] = useState(false), [q, setQ] = useState(''), [refs, setRefs] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [url, setUrl] = useState('');
  useEffect(() => { if (!d.aboutName) return; const t = setTimeout(() => api(`/api/ops/pages/${d.id}/refs?q=${encodeURIComponent(q)}`).then(r => setRefs(r.refs)).catch(e => setErr(e.message)), q ? 250 : 0); return () => clearTimeout(t); }, [q]);
  async function make() { setBusy(true); setErr(''); try { setUrl((await api(`/api/ops/pages/${d.id}/links`, { method: 'POST', json: { label, ref, days, once } })).url); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }
  if (url) return <Modal title={`Link for ${label}`} onClose={onClose} foot={<button className="btn ghost" onClick={onClose}>Done</button>}>
    <p className="small" style={{ margin: 0 }}><b>Copy it now.</b> {PRODUCT} shows it this once and does not keep it. If you lose it, cancel it and make another.</p>
    <div className="pg-url"><input className="input mono" readOnly value={url} aria-label="Private link" onFocus={e => e.target.select()} /><button className="btn sm primary" onClick={() => copy(url)}>Copy</button></div>
    {typeof navigator.share === 'function' && <button className="btn" onClick={() => navigator.share({ title: d.draft.heading, url }).catch(() => {})}>Send it from this device</button>}
    <p className="tiny mute" style={{ margin: 0 }}>{PRODUCT} does not send it for you. Anyone holding this link can open the page, so send it only to {label}.</p></Modal>;
  return <Modal title="New private link" onClose={onClose} foot={<button className="btn primary" disabled={busy || !label.trim() || (!!d.aboutName && !ref)} onClick={make}>{busy ? 'Making it…' : 'Make the link'}</button>}>
    <div className="field"><label htmlFor="nl-l">Who is it for?</label><input id="nl-l" className="input" maxLength={300} value={label} placeholder="Dana at Fireweed" onChange={e => setLabel(e.target.value)} /></div>
    {d.aboutName && <div className="field"><label htmlFor="nl-q">{d.aboutName === 'Job' ? 'Which job?' : `Which ${d.aboutName} record?`}</label><input id="nl-q" className="input" value={q} placeholder="Search" onChange={e => { setQ(e.target.value); setRef(''); }} />
      <select className="select" aria-label={d.aboutName === 'Job' ? 'Job' : 'Record'} value={ref} onChange={e => setRef(e.target.value)}><option value="">{refs === null ? 'Loading…' : refs.length ? 'Pick one' : 'Nothing matches'}</option>{(refs ?? []).map(r => <option key={r.id} value={r.id}>{r.title}</option>)}</select></div>}
    <div className="field"><label htmlFor="nl-d">How long should it work?</label><select id="nl-d" className="select" value={days} onChange={e => setDays(Number(e.target.value))}>{[[1, '1 day'], [7, '1 week'], [14, '2 weeks'], [30, '30 days'], [90, '90 days'], [365, '1 year']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
    {d.draft.blocks.some((b: any) => b.type === 'form') && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={once} onChange={e => setOnce(e.target.checked)} />Take one answer, then close</label>}
    {err && <div className="cf warn" role="alert"><i>!</i>{err}</div>}
  </Modal>;
}
