// Saved prompts in the typing box (Rylee, 2026-12-26): pick one, fill in its blanks, read it, send it. Picking never sends anything.
// The page with all of them is pages/Prompts.tsx; who may see and change which is decided on the server (worker/src/ops/saved-prompts.ts).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from './api';
import { Link, toast } from './ui';
import { roleGroup } from './ops';
import { AGENT } from '../../worker/src/brand';
import { blanksIn, fillBlanks } from '../../worker/src/ops/promptblanks';

export interface SavedPrompt { id: string; title: string; category: string; template: string; blanks: string[]; visibility: 'private' | 'roles' | 'everyone'; roles: string[]; source_slug: string; by: string; mine: boolean; can_change: boolean; can_remove: boolean; can_take_back: boolean; sample: boolean; edited: boolean; updated_at: string }
export interface PromptList { prompts: SavedPrompt[]; removed: { id: string; title: string; at: string; by: string }[]; may_save: boolean; may_share: boolean; roles: string[]; sharers?: string[] }
export const getPrompts = () => api<PromptList>('/api/ops/prompts');
/** Something was saved, changed or removed: whatever shows the list reads it again. */
export const PROMPTS_CHANGED = 'sr-prompts';
export const promptsChanged = () => { dispatchEvent(new Event(PROMPTS_CHANGED)); };
export const matches = (p: SavedPrompt, q: string) => { const t = `${p.title} ${p.category} ${p.template} ${p.by}`.toLowerCase(); return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => t.includes(w)); };
export const whoWords = (p: Pick<SavedPrompt, 'visibility' | 'roles'>) => p.visibility === 'private' ? 'Only you' : p.visibility === 'everyone' ? 'Everyone in the company' : ['Owners', ...p.roles.map(roleGroup)].join(', ');
/** Escape closes what is on top, not the Ask panel under it. */
const onlyHere = (e: KeyboardEvent, close: () => void) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); close(); } };

export function PromptPicker({ take, disabled }: { take: (p: SavedPrompt) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false), [all, setAll] = useState<SavedPrompt[] | null>(null), [bad, setBad] = useState(false), [q, setQ] = useState(''), [at, setAt] = useState(0);
  const id = useId(), box = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null), find = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return; let off = false; setQ(''); setAt(0); setBad(false);
    getPrompts().then(r => { if (!off) setAll(r.prompts); }).catch(() => { if (!off) { setAll(l => l ?? []); setBad(true); } });
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('mousedown', out); return () => { off = true; removeEventListener('mousedown', out); };
  }, [open]);
  useLayoutEffect(() => {
    const el = menu.current; if (!open || !el) return; el.style.left = '0';
    const over = el.getBoundingClientRect().right - (document.documentElement.clientWidth - 12); if (over > 0) el.style.left = `${-over}px`;
    find.current?.focus({ preventScroll: true });
  }, [open]);
  const fit = (all ?? []).filter(p => matches(p, q)), groups = [{ k: 'Yours', rows: fit.filter(p => p.mine) }, { k: 'Shared with you', rows: fit.filter(p => !p.mine) }].filter(g => g.rows.length), flat = groups.flatMap(g => g.rows), on = Math.min(at, Math.max(0, flat.length - 1));
  useEffect(() => { menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [on, q]);
  const pick = (p?: SavedPrompt) => { if (!p) return; setOpen(false); take(p); };
  const close = () => { setOpen(false); button.current?.focus(); };
  return <div className="mode" ref={box}>
    <button type="button" ref={button} className="mode-b" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} title="Use a prompt you or your team saved" onClick={() => setOpen(!open)}>Saved</button>
    {open && <div className="mode-m pt-m" ref={menu} role="dialog" aria-label="Pick a saved prompt" onKeyDown={e => onlyHere(e, close)}>
      <input ref={find} className="input sm" type="text" role="combobox" aria-expanded="true" aria-controls={`${id}l`} aria-activedescendant={flat[on] ? `${id}${on}` : undefined} aria-label="Find a saved prompt" placeholder="Find a saved prompt" autoComplete="off" value={q} onChange={e => { setQ(e.target.value); setAt(0); }}
        onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (flat.length) setAt((on + (e.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length); } else if (e.key === 'Enter') { e.preventDefault(); pick(flat[on]); } }} />
      <div className="pt-l" role="listbox" id={`${id}l`} aria-label="Saved prompts">
        {groups.map(g => <div key={g.k} role="group" aria-label={g.k}><div className="pt-g" aria-hidden="true">{g.k}</div>
          {g.rows.map(p => { const i = flat.indexOf(p); return <button key={p.id} id={`${id}${i}`} type="button" tabIndex={-1} role="option" aria-selected={i === on} className={`mode-o pt-o ${i === on ? 'on' : ''}`} onMouseMove={() => { if (i !== on) setAt(i); }} onClick={() => pick(p)}><b>{p.title}</b><span>{p.mine ? '' : `${p.by} · `}{p.template}</span></button>; })}</div>)}
        {!all && <div className="pt-more"><span className="spinner" /></div>}
        {all && !flat.length && <div className="pt-more" role="status">{bad ? 'That list could not be loaded. Close it and try again.' : q.trim() ? `Nothing saved matches “${q.trim()}”.` : 'Nothing saved yet. Ask something, then press Save prompt under your question.'}</div>}
      </div>
      <div className="mode-f tiny mute">It goes in the box for you to read first. <Link to="/prompts" className="linkish">See all saved prompts</Link></div>
    </div>}
  </div>;
}

/** The blanks of the one they picked, before it goes in the box. */
export function FillIn({ p, done, close }: { p: SavedPrompt; done: (text: string) => void; close: () => void }) {
  const [v, setV] = useState<Record<string, string>>({}), first = useRef<HTMLInputElement>(null);
  useEffect(() => { setV({}); first.current?.focus({ preventScroll: true }); }, [p.id]);
  return <form className="ask-fill" aria-label={`Fill in ${p.title}`} onKeyDown={e => onlyHere(e, close)} onSubmit={e => { e.preventDefault(); done(fillBlanks(p.template, v)); }}>
    <div className="ask-fill-h"><b>{p.title}</b><button type="button" className="x" aria-label="Close without using it" onClick={close}>×</button></div>
    <div className="ask-fill-l">{p.blanks.map((b, i) => <label key={b} className="field"><span className="small">{b[0].toUpperCase() + b.slice(1)}</span><input ref={i ? undefined : first} className="input" value={v[b] ?? ''} onChange={e => setV({ ...v, [b]: e.target.value })} /></label>)}</div>
    <div className="row" style={{ gap: 10 }}><button className="btn primary sm">Put it in the box</button><span className="tiny mute">Nothing is sent yet. What you leave empty stays in [brackets].</span></div>
  </form>;
}

type Start = { title?: string; category?: string; template: string; source_slug?: string };
/** Save a new one, or change one. The words as typed, what to call them, and who can use them. */
export function PromptForm({ start, edit, onClose, onDone }: { start?: Start; edit?: SavedPrompt; onClose: () => void; onDone?: () => void }) {
  const from = edit ?? start, [list, setList] = useState<PromptList | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [title, setTitle] = useState(from?.title ?? ''), [category, setCategory] = useState(from?.category ?? ''), [template, setTemplate] = useState(from?.template ?? '');
  const [see, setSee] = useState<SavedPrompt['visibility']>(edit?.visibility ?? 'private'), [roles, setRoles] = useState<string[]>(edit?.roles ?? []), id = useId(), name = useRef<HTMLInputElement>(null);
  const [old, setOld] = useState<{ id: string; at: string; actor: string; title: string; template: string }[] | null>(null);
  useEffect(() => { getPrompts().then(setList).catch(e => setErr(e.message)); name.current?.focus({ preventScroll: true }); if (edit?.edited) api(`/api/ops/prompts/${edit.id}/versions`).then((r: any) => setOld(r.versions)).catch(() => {}); }, []);
  const blanks = useMemo(() => blanksIn(template), [template]), cats = [...new Set((list?.prompts ?? []).map(p => p.category).filter(Boolean))].sort();
  async function save() {
    setBusy(true); setErr('');
    const json = { title, category, template, visibility: see, roles: see === 'roles' ? roles : [], ...(edit ? { updated_at: edit.updated_at } : { source_slug: start?.source_slug || undefined }) };
    try { await api(edit ? `/api/ops/prompts/${edit.id}` : '/api/ops/prompts', { method: edit ? 'PATCH' : 'POST', json }); toast(edit ? 'Saved. The earlier words are kept.' : see === 'private' ? 'Saved for you. Find it under Saved, beside the typing box.' : 'Saved and shared.'); promptsChanged(); onDone?.(); onClose(); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  }
  async function putBack(v: string) { setBusy(true); setErr(''); try { await api(`/api/ops/prompts/${edit!.id}/versions/${v}`, { method: 'POST' }); toast('The earlier words are back.'); promptsChanged(); onDone?.(); onClose(); } catch (e: any) { setErr(e.message); setBusy(false); } }
  const opt = (k: SavedPrompt['visibility'], label: string, off = false) => <label className="fl-check"><input type="radio" name={`${id}see`} checked={see === k} disabled={off} onChange={() => setSee(k)} /> {label}</label>;
  return <div className="modal-back" onClick={onClose} onKeyDown={e => onlyHere(e, onClose)}><form className="modal wp-form" role="dialog" aria-modal="true" aria-label={edit ? 'Change this prompt' : 'Save a prompt'} onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save(); }}>
    <div className="panel-h"><h2>{edit ? 'Change this prompt' : 'Save a prompt'}</h2><button type="button" className="x" aria-label="Close" onClick={onClose}>×</button></div>
    <div className="panel-b stack" style={{ gap: 14 }}>
      <label className="field"><span className="small">Name</span><input ref={name} className="input" value={title} placeholder="Quote follow-up" onChange={e => setTitle(e.target.value)} /></label>
      <label className="field"><span className="small">What to ask</span><textarea className="input" rows={7} required value={template} onChange={e => setTemplate(e.target.value)} /></label>
      <p className="tiny mute wp-hint">{blanks.length ? <>You’ll be asked for: <b>{blanks.join(', ')}</b>.</> : <>Put what changes each time in [brackets], like [customer name], and you’ll be asked for it.</>}</p>
      <label className="field"><span className="small">Category (optional)</span><input className="input" list={`${id}c`} value={category} placeholder="Sales" onChange={e => setCategory(e.target.value)} /><datalist id={`${id}c`}>{cats.map(c => <option key={c} value={c} />)}</datalist></label>
      {!list ? <span className="spinner" /> : list.may_share ? <fieldset className="wp-who"><legend className="small">Who can use it</legend>
        {opt('private', 'Only me', !!edit && !edit.mine)}{opt('everyone', 'Everyone in the company')}{opt('roles', 'Some roles')}
        {see === 'roles' && <div className="wp-roles">{list.roles.map(r => <label key={r} className="fl-check"><input type="checkbox" checked={roles.includes(r)} onChange={() => setRoles(l => l.includes(r) ? l.filter(x => x !== r) : [...l, r])} /> {roleGroup(r)}</label>)}</div>}
        <p className="tiny mute">{see === 'private' ? `Nobody else sees it saved, owners included. What you ask ${AGENT} is still in your company’s audit log.` : `This shares the words, nothing more. ${AGENT} still answers each person with only what their role can see and change.`}</p>
      </fieldset> : <p className="tiny mute">Only you will see it saved. An owner can share prompts with the team.</p>}
      {!!old?.length && <details className="wp-old"><summary className="small">Earlier words ({old.length})</summary>{old.map(v => <div key={v.id} className="wp-v"><div className="tiny mute">{new Date(v.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · changed by {v.actor}</div><b className="small">{v.title}</b><p className="small">{v.template}</p><button type="button" className="btn ghost sm" disabled={busy} onClick={() => putBack(v.id)}>Put these words back</button></div>)}</details>}
      {err && <div className="cf block" role="alert"><i>!</i>{err}</div>}
    </div>
    <div className="panel-f"><button className="btn primary" disabled={busy || !list || !template.trim() || (see === 'roles' && !roles.length)}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
  </form></div>;
}
