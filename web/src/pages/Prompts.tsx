// Saved prompts (Rylee, 2026-12-26): everything this person saved and everything shared with their role, to search, use, change and share.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, toastUndo, Skeleton } from '../ui';
import { useMeta, roleGroup } from '../ops';
import { useSaved } from '../ask';
import { getPrompts, matches, PromptForm, promptsChanged, PROMPTS_CHANGED, whoWords, type PromptList, type SavedPrompt } from '../prompts';
import { AGENT } from '../../../worker/src/brand';

export default function Prompts() {
  const { meta } = useMeta(), [d, setD] = useState<PromptList | null>(null), [err, setErr] = useState(''), [q, setQ] = useState(''), [cat, setCat] = useState(''), [form, setForm] = useState<{ edit?: SavedPrompt } | null>(null);
  const load = () => getPrompts().then(r => { setD(r); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); addEventListener(PROMPTS_CHANGED, load); return () => removeEventListener(PROMPTS_CHANGED, load); }, [meta?.viewing]);
  if (err && !d) return <div className="sheet"><div className="empty">{err} <button className="btn ghost sm" onClick={load}>Try again</button></div></div>;
  if (!meta || !d) return <Skeleton rows={8} />;
  const cats = [...new Set(d.prompts.map(p => p.category).filter(Boolean))].sort(), pickCat = cats.includes(cat) ? cat : '', fit = d.prompts.filter(p => matches(p, q) && (!pickCat || p.category === pickCat)), mine = fit.filter(p => p.mine), rest = fit.filter(p => !p.mine);
  const call = async (path: string, method: string, said: string, json?: any) => { try { await api(`/api/ops/prompts/${path}`, { method, ...(json ? { json } : {}) }); if (said) toast(said); promptsChanged(); return true; } catch (e: any) { toastErr(e.message); return false; } };
  const row = (p: SavedPrompt) => <li key={p.id} className="wp-row">
    <div className="wp-t"><b>{p.title}</b><div className="tiny mute">{[p.category, p.mine ? whoWords(p) : `Shared by ${p.by} with ${whoWords(p).toLowerCase()}`].filter(Boolean).join(' · ')}</div><p className="small wp-words">{p.template}</p></div>
    <div className="wp-b"><button className="btn sm" aria-label={`Use ${p.title}`} onClick={() => useSaved(p)}>Use</button>
      {p.can_change ? <button className="btn ghost sm" aria-label={`Change ${p.title}`} onClick={() => setForm({ edit: p })}>Change</button> : p.can_take_back && <button className="btn ghost sm" onClick={() => call(p.id, 'PATCH', 'Only you can use it now.', { visibility: 'private' })}>Stop sharing</button>}
      {p.can_remove && <button className="btn ghost sm" aria-label={`Remove ${p.title}`} onClick={async () => { if (await call(p.id, 'DELETE', '')) toastUndo(`Removed ${p.title}.`, () => { call(`${p.id}/back`, 'POST', 'It is back.'); }); }}>Remove</button>}</div>
  </li>;
  const list = (title: string, rows: SavedPrompt[]) => rows.length > 0 && <section className="sheet" style={{ marginTop: 14 }}><div className="sheet-h"><h2>{title}</h2><span className="tiny mute">{rows.length}</span></div><ul className="wp-list">{rows.map(row)}</ul></section>;
  return <>
    <div className="head"><div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Saved prompts</h1><p>Questions and requests worth using again. Use puts one in the box for you to read before you send it.</p></div>{d.may_save && <button className="btn" onClick={() => setForm({})}>New prompt</button>}</div>
    {d.prompts.length > 0 && <div className="wp-find"><input className="input" type="search" aria-label="Search saved prompts" placeholder="Search saved prompts" value={q} onChange={e => setQ(e.target.value)} />{cats.length > 1 && <div className="wp-cats" role="group" aria-label="Category">{['', ...cats].map(c => <button key={c} className={`chip ${pickCat === c ? 'on' : ''}`} aria-pressed={pickCat === c} onClick={() => setCat(c)}>{c || 'All'}</button>)}</div>}</div>}
    {!d.prompts.length ? <div className="sheet"><div className="empty">{d.may_save ? <>Nothing saved yet. Ask {AGENT} something, then press Save prompt under your question. Or write one here.</> : 'Nothing has been shared with this role yet.'}</div></div>
      : !fit.length ? <div className="sheet"><div className="empty" role="status">Nothing saved matches that.</div></div> : <>{list('Yours', mine)}{list('Shared with you', rest)}</>}
    {d.sharers && <Sharers d={d} />}
    {d.removed.length > 0 && <details className="sheet wp-gone" style={{ marginTop: 14 }}><summary className="sheet-h">Removed ({d.removed.length})</summary><ul className="wp-list">{d.removed.map(r => <li key={r.id} className="wp-row"><div className="wp-t"><b className="small">{r.title}</b><div className="tiny mute">Removed {new Date(r.at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })} by {r.by}</div></div><div className="wp-b"><button className="btn ghost sm" aria-label={`Put back ${r.title}`} onClick={() => call(`${r.id}/back`, 'POST', 'It is back.')}>Put back</button></div></li>)}</ul></details>}
    {form && <PromptForm edit={form.edit} onClose={() => setForm(null)} />}
  </>;
}

/** An owner's choice of which roles may share. */
function Sharers({ d }: { d: PromptList }) {
  const [on, setOn] = useState(d.sharers ?? []), [busy, setBusy] = useState(false);
  useEffect(() => { setOn(d.sharers ?? []); }, [d]);
  const flip = async (r: string) => { const was = on, next = on.includes(r) ? on.filter(x => x !== r) : [...on, r]; setOn(next); setBusy(true); try { await api('/api/ops/prompts/sharers', { method: 'PUT', json: { roles: next } }); toast('Saved.'); promptsChanged(); } catch (e: any) { setOn(was); toastErr(e.message); } finally { setBusy(false); } };
  return <section className="sheet" style={{ marginTop: 14 }}><div className="sheet-h"><h2>Who can share prompts</h2></div><div className="sheet-b stack" style={{ gap: 10 }}><p className="small mute" style={{ margin: 0 }}>Owners always can. A role you tick can also change and remove the shared prompts it sees. Anyone can save prompts for themselves.</p><div className="wp-roles">{d.roles.map(r => <label key={r} className="fl-check"><input type="checkbox" checked={on.includes(r)} disabled={busy} onChange={() => flip(r)} /> {roleGroup(r)}</label>)}</div></div></section>;
}
