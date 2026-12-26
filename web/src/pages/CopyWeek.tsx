// Copy a week of jobs (with their vehicles and staff) to a later week. Preview first: anything the booking rules
// block on the new dates is left off and listed, so the office sees it before saying yes.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr } from '../ui';
import { addDays, dayLabel } from '../ops';
import { Modal } from './Projects';

type Row = { id: string; number: string; title: string; customer: string; from: string; to: string; trucks: number; blocked: string[]; warns: string[] };

export function CopyWeek({ from, onClose, onDone }: { from: string; onClose: () => void; onDone: () => void }) {
  const [weeks, setWeeks] = useState(1);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const to = addDays(from, 7 * weeks);
  const label = (d: string) => dayLabel(d, { month: 'short', day: 'numeric' });
  useEffect(() => {
    setRows(null); setSkip(new Set());
    api<{ jobs: Row[] }>('/api/ops/dispatch/copy-week', { method: 'POST', json: { from, to } }).then(d => setRows(d.jobs)).catch(e => { toastErr(e.message); setRows([]); });
  }, [weeks]);
  const picked = (rows ?? []).filter(r => !skip.has(r.id));
  const blocked = picked.reduce((n, r) => n + r.blocked.length, 0);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ jobs: string[]; trucks: number; left_off: number }>('/api/ops/dispatch/copy-week', { method: 'POST', json: { from, to, job_ids: picked.map(x => x.id), confirm: true } });
      toast(`${r.jobs.length} job${r.jobs.length === 1 ? '' : 's'} copied to the week of ${label(to)}, ${r.trucks} truck${r.trucks === 1 ? '' : 's'} booked${r.left_off ? `, ${r.left_off} left off for clashes` : ''}.`);
      onDone();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Copy the week of ${label(from)}`} onClose={onClose}
      foot={<><span className="small mute" style={{ flex: 1 }}>{rows ? `${picked.length} job${picked.length === 1 ? '' : 's'}${blocked ? `, ${blocked} truck${blocked === 1 ? '' : 's'} left off` : ''}` : ''}</span><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !picked.length} onClick={save}>Copy {picked.length || ''} job{picked.length === 1 ? '' : 's'}</button></>}>
      <div className="field"><label htmlFor="cw-to">Copy to</label>
        <select id="cw-to" className="select" value={weeks} onChange={e => setWeeks(Number(e.target.value))}>
          {Array.from({ length: 8 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n === 1 ? 'Next week' : `${n} weeks later`} ({label(addDays(from, 7 * n))} to {label(addDays(from, 7 * n + 6))})</option>)}
        </select></div>
      <div className="tiny mute">New jobs start as requested and go to scheduled once a vehicle is booked. Vehicles and staff are checked like any booking: a clash is left off and listed here. Project work repeats from its roster, so it is not copied.</div>
      {!rows ? <div className="small mute">Checking the new dates…</div> : rows.length === 0 ? <div className="empty">No jobs in this week to copy.</div> : (
        <div className="cw-list">
          {rows.map(r => (
            <label key={r.id} className="cw-row">
              <input type="checkbox" checked={!skip.has(r.id)} onChange={e => { const s = new Set(skip); e.target.checked ? s.delete(r.id) : s.add(r.id); setSkip(s); }} />
              <div><b className="mono">{r.number}</b> {r.title} <span className="mute">· {r.customer}</span>
                {r.blocked.map((b, i) => <div key={i} className="warn">Left off: {b}</div>)}
                {!r.blocked.length && r.warns.map((w, i) => <div key={i} className="tiny mute">{w}</div>)}</div>
              <span className="small mute" style={{ whiteSpace: 'nowrap' }}>{label(r.from)} to {label(r.to)} · {r.trucks} vehicle{r.trucks === 1 ? '' : 's'}</span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}
