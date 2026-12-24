// A widget, dashboard or calculator asked for in Ask, built right in the conversation (Rylee, 2026-12-16: an owner asked Ask for
// a dashboard five times and only got talk). Ask hands over the request; this card drafts it with the person's own sign-in, draws
// it with their own records, and keeps it when they press Save. The draft lives outside the card, so closing Ask in the middle
// neither loses it nor builds it twice.
import { useEffect, useState } from 'react';
import { api } from './api';
import { toast } from './ui';
import { ViewRender } from './viewrender';
import { ExpBadge, Terms } from './pages/Custom';
import { CalcDraft, withAnswers, type Answered } from './pages/Calculators';
import { addToDashboard, viewsChanged } from './ownviews';

export interface BuildAsk { id: string; kind: 'view' | 'calculator'; ask: string; context?: string; terms?: boolean; team?: boolean }
type State = { at: 'terms' | 'busy' | 'ready' | 'failed' | 'saving' | 'saved' | 'dropped'; draft?: any; why?: string; name?: string; saved?: string; answers?: Answered[]; dash?: 'busy' | 'done'; team?: boolean };
const STAFF = ['manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'];
const kept = new Map<string, State>(), changed = new EventTarget();
const put = (id: string, p: Partial<State>) => { kept.set(id, { ...(kept.get(id) as State), ...p }); changed.dispatchEvent(new Event(id)); };

async function build(x: BuildAsk, answers: Answered[] = []) {
  put(x.id, { at: 'busy', why: '', answers });
  try {
    const draft = x.kind === 'view' ? await api('/api/ops/custom/draft/view', { method: 'POST', json: { ask: x.ask, context: x.context } })
      : await api('/api/ops/calculators/draft', { method: 'POST', json: { request: x.ask, context: x.context, answers } });
    put(x.id, { at: 'ready', draft, name: draft.name ?? draft.title });
  } catch (e: any) { put(x.id, { at: 'failed', why: e.message }); }
}

export function BuildCard({ x, go, close }: { x: BuildAsk; go: (to: string) => void; close: () => void }) {
  const [, tick] = useState(0), [terms, setTerms] = useState(false);
  useEffect(() => { const f = () => tick(n => n + 1); changed.addEventListener(x.id, f); if (!kept.has(x.id)) { if (x.terms) put(x.id, { at: 'terms' }); else build(x); } return () => changed.removeEventListener(x.id, f); }, [x.id]);
  const s = kept.get(x.id) ?? { at: 'busy' as const }, view = x.kind === 'view', d = s.draft, team = s.team ?? !!x.team;
  async function save() {
    put(x.id, { at: 'saving', why: '' });
    try {
      const r = view ? await api('/api/ops/custom/views', { method: 'POST', json: { name: s.name, spec: d.spec, asked: x.ask, visibility: team ? 'shared' : 'private_upward', shared_roles: team ? STAFF : [] } })
        : await api('/api/ops/calculators', { method: 'POST', json: { title: d.title, description: d.description, request: withAnswers(x.ask, s.answers ?? []), spec: d.spec, replaces: d.changes?.id } });
      put(x.id, { at: 'saved', saved: r.id }); if (view) viewsChanged(r.id); toast(`${s.name} is saved.`);
    } catch (e: any) { put(x.id, { at: 'ready', why: e.message }); }
  }
  async function dash() { put(x.id, { dash: 'busy', why: '' }); try { await addToDashboard(s.saved!, s.name!); put(x.id, { dash: 'done' }); toast('Added to your dashboard.'); } catch (e: any) { put(x.id, { dash: undefined, why: e.message }); } }
  const say = s.at === 'saved' ? (view ? 'Saved' : d?.changes ? 'Changed for everyone on staff' : 'Added for everyone on staff') : s.at === 'dropped' ? 'Not saved' : s.at === 'terms' ? 'One step first' : s.at === 'busy' ? (view ? 'Drawing it' : 'Drafting it') : s.at === 'failed' ? 'Not built' : view ? 'Ready to save' : '';
  return <div className={`prop bld ${s.at === 'saved' ? 'done' : ''}`} aria-label={s.name || (view ? 'New view' : 'New calculator')} aria-busy={s.at === 'busy'}>
    {say && <div className="prop-h"><span className="eyebrow">{say}</span>{view && d && <ExpBadge />}</div>}
    {s.at === 'terms' && <><div className="small">Custom views are off for your company. Read what they are and turn them on once, and this one is drawn right away.</div><div><button className="btn sm" onClick={() => setTerms(true)}>Read it and turn them on</button></div></>}
    {terms && <Terms onClose={() => setTerms(false)} onOn={() => { setTerms(false); build(x); }} />}
    {s.at === 'busy' && <div className="row small mute" role="status" style={{ gap: 8 }}><span className="spinner" />{view ? 'Drawing it from your own records. A big one can take a minute.' : 'Working out the inputs and the formula.'}</div>}
    {s.at === 'failed' && <><div className="prop-block small" role="alert">{s.why}</div><div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={() => build(x, s.answers)}>Try it again</button><button className="btn sm ghost" onClick={() => put(x.id, { at: 'dropped' })}>Not now</button></div></>}
    {!view && d && (s.at === 'ready' || s.at === 'saving') && <CalcDraft draft={d} busy={false} saving={s.at === 'saving'} onAnswer={list => build(x, [...(s.answers ?? []), ...list])} onAdd={save} onDrop={() => put(x.id, { at: 'dropped' })} />}
    {view && d && ['ready', 'saving', 'saved'].includes(s.at) && <>
      {s.at === 'saved' ? <div className="prop-what"><b>{s.name}</b></div> : <div className="field" style={{ margin: 0 }}><label htmlFor={`bn-${x.id}`}>Name</label><input id={`bn-${x.id}`} className="input" maxLength={300} value={s.name ?? ''} onChange={e => put(x.id, { name: e.target.value })} /></div>}
      {d.note && s.at !== 'saved' && <ul className="prop-warn small"><li>{d.note}</li></ul>}
      <div className="bld-view" onClick={e => { if ((e.target as Element).closest('a, tr.click')) close(); }}><ViewRender spec={d.spec} sources={d.sources} /></div>
    </>}
    {s.why && s.at !== 'failed' && <div className="prop-block small" role="alert">{s.why}</div>}
    {view && (s.at === 'ready' || s.at === 'saving') && <><label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={team} disabled={s.at === 'saving'} onChange={e => put(x.id, { team: e.target.checked })} /><span>Share it with everyone on staff</span></label><div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={s.at === 'saving' || !s.name?.trim()} onClick={save}>{s.at === 'saving' ? 'Saving…' : 'Save it'}</button><button className="btn sm ghost" disabled={s.at === 'saving'} onClick={() => put(x.id, { at: 'dropped' })}>Not now</button></div>
      <div className="tiny mute">{team ? 'Each person sees only the records their own role can open.' : 'Only you and the people above you will see it.'} You can change who sees it any time. Want it different? Say what to change below.</div></>}
    {s.at === 'saved' && <div className="row wrap" style={{ gap: 8 }}>{view ? <><button className="btn sm" onClick={() => go('/home')}>See it on Home</button><button className="btn sm ghost" disabled={!!s.dash} onClick={dash}>{s.dash === 'done' ? 'On your dashboard' : s.dash ? 'Adding…' : 'Add to my dashboard'}</button><button className="btn sm ghost" onClick={() => go(`/custom/view/${s.saved}`)}>Open it and share</button></> : <button className="btn sm" onClick={() => go('/calculators')}>Open Calculators</button>}</div>}
  </div>;
}
