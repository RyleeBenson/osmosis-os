// Settings, Team, AI teams and use (2026-12-15): which teams each person is on and leads, and what they've used this month. Their
// AI tier is picked in the Team card, beside their role. Shown to an owner only when Service Road has turned seats on for the company (worker/src/ops/seats.ts).
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Link } from '../ui';
import { useMeta, can } from '../ops';
import { tierName, teamChanged, useTeamChanged } from '../tiers';

type Person = { id: string; name: string; role: string; seat: string; teams: string[]; leads: string[]; changed: boolean; used: number; cap: number | null; builds: number };
type Data = { on: boolean; month: string; resets: string; caps: Record<string, number | null>; teams: { id: string; label: string; used: number }[]; people: Person[]; counts: Record<string, number> };
const cap1 = (s: string) => s[0].toUpperCase() + s.slice(1);

export function AiSeats() {
  const { meta } = useMeta();
  const [d, setD] = useState<Data | null>(null);
  const [open, setOpen] = useState('');
  const show = !!meta && can(meta, 'admin') && !meta.viewing && !!meta.settings.aiSeats;
  const load = () => api('/api/ops/seats').then(setD).catch((e: any) => toastErr(e.message));
  useEffect(() => { if (show) load(); }, [show]);
  useTeamChanged(() => { if (show) load(); });
  if (!show || !d?.on) return null;
  async function save(p: Person, json: any) { try { await api(`/api/ops/seats/${p.id}`, { method: 'PUT', json }); toast(`${p.name.split(' ')[0]}'s teams are saved.`); await load(); teamChanged(); } catch (e: any) { toastErr(e.message); } }
  const label = (id: string) => d.teams.find(t => t.id === id)?.label ?? id;
  return (
    <div className="sheet" id="ai-seats">
      <div className="sheet-h"><h2>AI teams and use</h2><span className="tiny mute">{d.month}</span></div>
      <div className="seat-list">{d.people.map(p => (
        <div key={p.id} className="seat-row">
          <div className="seat-top">
            <div className="seat-who"><b className="small">{p.name}</b><div className="tiny mute">{cap1(p.role)}, {tierName(p.seat)} AI{p.leads.length === d.teams.length ? ' · leads every team' : p.teams.length ? ` · ${p.teams.map(t => p.leads.includes(t) ? `${label(t)} (leads)` : label(t)).join(', ')}` : ' · no team'}</div></div>
            <div className="seat-use tiny" title={`${p.used} questions asked in ${d.month}${p.cap != null ? `, of ${p.cap}` : ''}`}>{p.cap == null ? <span>{p.used} asked</span> : <><span className={p.used >= p.cap ? 'full' : ''}>{p.used} of {p.cap}</span><i><em style={{ width: `${p.cap ? Math.min(100, p.used / p.cap * 100) : 0}%` }} /></i></>}</div>
            <button className="btn sm ghost" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>Teams</button>
          </div>
          {open === p.id && <TeamPick key={`${p.seat}${p.teams}${p.leads}`} p={p} teams={d.teams} save={j => save(p, j)} />}
        </div>))}</div>
      <div className="sheet-b stack small">
        <div className="eyebrow">Team agents in {d.month}</div>
        <div className="seat-teams">{d.teams.map(t => <span key={t.id}>{t.label} <b>{t.used}</b></span>)}</div>
        <div className="tiny mute">Counts start again {d.resets}. An AI tier decides how strong the AI is, not how much someone can ask or what they can see. Change a tier in the Team card. <Link to="/agents">Open team agents</Link></div>
      </div>
    </div>
  );
}

function TeamPick({ p, teams, save }: { p: Person; teams: Data['teams']; save: (j: any) => void }) {
  const [on, setOn] = useState(p.teams), [leads, setLeads] = useState(p.leads);
  const flip = (l: string[], x: string) => l.includes(x) ? l.filter(y => y !== x) : [...l, x];
  const owner = p.role === 'owner';
  return (
    <div className="seat-pick">
      <table className="log"><thead><tr><th>Team</th><th>On it</th><th>Leads it</th></tr></thead><tbody>{teams.map(t => (
        <tr key={t.id}><td className="small">{t.label}</td>
          <td><input type="checkbox" aria-label={`${p.name} is on ${t.label}`} checked={on.includes(t.id)} onChange={() => { setOn(flip(on, t.id)); setLeads(leads.filter(x => x !== t.id)); }} /></td>
          <td><input type="checkbox" aria-label={`${p.name} leads ${t.label}`} disabled={owner} checked={owner ? on.includes(t.id) : leads.includes(t.id)} onChange={() => { const n = flip(leads, t.id); setLeads(n); if (n.includes(t.id) && !on.includes(t.id)) setOn([...on, t.id]); }} /></td></tr>))}</tbody></table>
      <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
        <button className="btn sm" onClick={() => save({ teams: on, ...(owner ? {} : { leads }) })}>Save teams</button>
        {p.changed && <button className="btn sm ghost" onClick={() => save({ clear: true })}>Back to the usual for their role</button>}
        <span className="tiny mute">{owner ? 'An owner leads every team they are on.' : 'A team lead writes the agent’s instructions and can have it prepare changes, within what their role allows. Any AI tier can lead.'}</span>
      </div>
    </div>
  );
}
