// Team agents (2026-12-15): one AI agent per team. The team's lead names it, writes how the team works and picks what it
// may look at; anyone on the team asks it. Changes it prepares wait for the lead's Confirm (worker/src/ops/agents.ts).
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link } from '../ui';
import { openAsk } from '../ask';
import { useMeta, can } from '../ops';

type Agent = { name: string; instructions: string; areas: string[]; enabled: boolean; updated_by: string; updated_at: string };
type Team = { team: string; label: string; lead: boolean; agent: Agent | null; used: number; choices: { id: string; label: string }[] };
type Data = { on: boolean; cap: number; resets: string; max: number; teams: Team[] };
const when = (s: string) => new Date(s).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const HINT: Record<string, string> = {
  dispatch: 'e.g. Fill urgent jobs first. Keep one vehicle free for call-outs on weekends. New hires never go out alone.',
  sales: 'e.g. Call quoted deals back within two days. Our best months are November to March. Keep call notes short.',
  hr: 'e.g. Certificates have to be renewed 30 days before they expire. Orientation is on Mondays.',
  operations: 'e.g. A unit is serviced every 400 hours. Flag any job running past 14 hours.',
  marketing: 'e.g. Plain words, no slogans. We want more maintenance contracts this year.',
};

export function Agents() {
  const { meta } = useMeta();
  const [d, setD] = useState<Data | null>(null);
  const load = () => api('/api/ops/agents').then(setD).catch((e: any) => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!d) return <div className="agents"><Skeleton rows={6} /></div>;
  return (
    <div className="agents">
      <div className="head"><div><h1>Team agents</h1><p>One AI agent for each team, set up the way that team works. Anyone on the team can ask it. Its lead can also have it prepare changes, and nothing is saved until the lead presses Confirm.</p></div></div>
      {!d.on ? <div className="sheet"><div className="sheet-b small">Team agents aren't turned on for this sign-in. Ask an owner, or Service Road if you are one.</div></div>
        : !d.teams.length ? <div className="sheet"><div className="sheet-b small">You're not on a team yet. {can(meta, 'admin') && !meta?.viewing ? <>Set teams in <Link to="/settings">Settings, Team</Link>.</> : 'An owner sets teams in Settings, Team.'}</div></div>
        : <div className="agent-list">{d.teams.map(t => <TeamAgent key={t.team} t={t} d={d} reload={load} />)}</div>}
    </div>
  );
}

function TeamAgent({ t, d, reload }: { t: Team; d: Data; reload: () => Promise<any> }) {
  const a = t.agent;
  const blank = () => ({ name: a?.name ?? `${t.label} agent`, instructions: a?.instructions ?? '', areas: a?.areas ?? t.choices.map(c => c.id) });
  const [f, setF] = useState<ReturnType<typeof blank> | null>(null);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<any>(null);
  async function save(v: any, msg: string) {
    setBusy(true);
    try { await api(`/api/ops/agents/${t.team}`, { method: 'PUT', json: v }); toast(msg); setF(null); setHist(null); await reload(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  async function remove() {
    if (!confirm(`Remove the ${t.label} agent? Its instructions stay in its history.`)) return;
    setBusy(true);
    try { await api(`/api/ops/agents/${t.team}`, { method: 'DELETE' }); toast(`${t.label} agent removed.`); setHist(null); await reload(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  async function history() { if (hist) return setHist(null); try { setHist(await api(`/api/ops/agents/${t.team}/history`)); } catch (e: any) { toastErr(e.message); } }
  const left = d.max - (f?.instructions.length ?? 0);
  return (
    <article className="sheet agent" aria-label={`${t.label} agent`}>
      <div className="sheet-h agent-h"><div><h2>{a ? a.name : `${t.label} agent`}</h2><div className="tiny mute">{t.label} team{t.lead ? ' · you lead it' : ''}{a ? ` · ${t.used}${d.cap != null ? ` of ${d.cap}` : ''} answer${t.used === 1 && d.cap == null ? '' : 's'} this month` : ''}</div></div>
        <span className={`pill ${a?.enabled ? 'green' : ''}`}>{!a ? 'Not set up' : a.enabled ? 'On' : 'Off'}</span></div>
      <div className="sheet-b stack" style={{ gap: 12 }}>
        {f ? <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); save({ ...f, enabled: a?.enabled ?? true }, a ? 'Saved. The earlier version is kept.' : `${f.name} is ready to ask.`); }}>
          <label className="stack" style={{ gap: 4 }}><span className="small">Name</span><input className="input" maxLength={40} required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
          <label className="stack" style={{ gap: 4 }}><span className="small">How this team works</span>
            <textarea className="input" rows={8} maxLength={d.max} value={f.instructions} onChange={e => setF({ ...f, instructions: e.target.value })} placeholder={HINT[t.team]} />
            <span className="tiny mute">What comes first, rules of thumb, how to word things. It can't give the agent more access. Don't put passwords here: everyone on the team gets answers based on it. {left < 1000 ? `${left} characters left.` : ''}</span></label>
          <fieldset className="agent-areas"><legend className="small">What it may look at</legend>{t.choices.map(c => <label key={c.id} className="small"><input type="checkbox" checked={f.areas.includes(c.id)} onChange={() => setF({ ...f, areas: f.areas.includes(c.id) ? f.areas.filter(x => x !== c.id) : [...f.areas, c.id] })} /> {c.label}</label>)}
            <div className="tiny mute">Each person still sees only what their own role allows.</div></fieldset>
          <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={busy || !f.areas.length || f.name.trim().length < 2}>{busy ? 'Saving…' : a ? 'Save' : 'Set it up'}</button><button type="button" className="btn sm ghost" onClick={() => setF(null)}>Cancel</button></div>
        </form> : a ? <>
          {a.instructions ? <details className="agent-words"><summary className="small">How this team works</summary><p className="small">{a.instructions}</p></details> : <div className="small mute">No instructions yet{t.lead ? '. Add how your team works and its answers fit better.' : '.'}</div>}
          <div className="tiny mute">Looks at: {t.choices.filter(c => a.areas.includes(c.id)).map(c => c.label).join(', ')}. Last changed {when(a.updated_at)} by {a.updated_by}.</div>
          <div className="row wrap" style={{ gap: 8 }}>
            {a.enabled && <button className="btn sm" onClick={() => openAsk(undefined, t.team)}>Ask {a.name}</button>}
            {t.lead && <><button className="btn sm ghost" onClick={() => setF(blank())}>Edit</button>
              <button className="btn sm ghost" disabled={busy} onClick={() => save({ ...blank(), enabled: !a.enabled }, a.enabled ? `${a.name} is off.` : `${a.name} is on.`)}>{a.enabled ? 'Turn off' : 'Turn on'}</button>
              <button className="btn sm ghost" aria-expanded={!!hist} onClick={history}>History</button>
              <button className="btn sm ghost" disabled={busy} onClick={remove}>Remove</button></>}
          </div>
        </> : t.lead ? <div className="stack" style={{ gap: 10 }}><div className="small">Give it a name and tell it how your {t.label === 'HR' ? 'HR' : t.label.toLowerCase()} team works. It takes a minute.</div><div className="row wrap" style={{ gap: 8 }}><button className="btn sm" onClick={() => setF(blank())}>Set it up</button><button className="btn sm ghost" aria-expanded={!!hist} onClick={history}>History</button></div></div>
          : <div className="small mute">Your team's lead hasn't set this up yet, or it's turned off.</div>}
        {hist && !f && <div className="agent-hist">
          <section><div className="eyebrow">Changes it prepared</div>{hist.changes.length ? <ul className="small">{hist.changes.map((c: any) => <li key={c.id}>{c.title} <span className="tiny mute">{({ waiting: 'waiting', saving: 'being saved', done: 'saved', refused: `not saved${c.result ? `: ${c.result}` : ''}`, dropped: 'not wanted' } as any)[c.status]} · {c.actor}, {when(c.created_at)}</span></li>)}</ul> : <div className="tiny mute">None yet.</div>}</section>
          <section><div className="eyebrow">Earlier instructions</div>{hist.versions.length ? hist.versions.map((v: any) => <details key={v.id} className="small"><summary>{v.name} <span className="tiny mute">until {when(v.at)}, then {v.action === 'remove' ? 'removed' : 'changed'} by {v.by}</span></summary><p>{v.instructions || 'No instructions.'}</p><button className="btn sm ghost" onClick={() => setF({ name: v.name, instructions: v.instructions, areas: v.areas })}>Use these again</button></details>) : <div className="tiny mute">None yet.</div>}</section>
        </div>}
      </div>
    </article>
  );
}
