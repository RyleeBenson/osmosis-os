// On call: who takes the after-hours calls on a day. Shown on the Board and on Calendar days; the office sets it.
import { useEffect, useState } from 'react';
import { api } from './api';
import { toast, toastErr } from './ui';
import { Modal } from './pages/Projects';

export type OnCall = { id: string; person_id: string; name: string; phone: string | null; position: string | null; start_date: string; end_date: string; note: string };

export function useOnCall(from: string, to: string) {
  const [rows, setRows] = useState<OnCall[] | null>(null);
  const load = () => api<{ on_call: OnCall[] }>(`/api/ops/dispatch/oncall?from=${from}&to=${to}`).then(d => setRows(d.on_call)).catch(() => setRows([]));
  useEffect(() => { setRows(null); load(); }, [from, to]);
  return { rows, load, on: (day: string) => (rows ?? []).filter(r => r.start_date <= day && r.end_date >= day) };
}

/** One line: "On call: Name (phone) · Name". The office can add someone or take them off. */
export function OnCallStrip({ day, canBook }: { day: string; canBook: boolean }) {
  const oc = useOnCall(day, day);
  const [adding, setAdding] = useState(false);
  const today = oc.on(day);
  const remove = async (r: OnCall) => {
    try { await api(`/api/ops/dispatch/oncall/${r.id}`, { method: 'DELETE' }); toast(`${r.name} is off the on-call list. The entry is kept in Removed records.`); oc.load(); } catch (e: any) { toastErr(e.message); }
  };
  if (!oc.rows) return null;
  if (!today.length && !canBook) return null;
  return (
    <div className="oncall" aria-label="On call">
      <b>On call</b>
      {today.length === 0 ? <span className="mute">Nobody set for this day</span> : today.map(r => (
        <span key={r.id} className="oc-chip" title={`${r.start_date === r.end_date ? r.start_date : `${r.start_date} to ${r.end_date}`}${r.note ? ` · ${r.note}` : ''}`}>
          <a href={`/people/${r.person_id}`} data-peek={`person:${r.person_id}`}>{r.name}</a>
          {r.phone && <a className="mute" href={`tel:${r.phone}`}>{r.phone}</a>}
          {canBook && <button className="x" aria-label={`Take ${r.name} off call`} onClick={() => remove(r)}>×</button>}
        </span>
      ))}
      {canBook && <button className="btn ghost sm" onClick={() => setAdding(true)}>+ On call</button>}
      {adding && <OnCallForm day={day} onClose={() => setAdding(false)} onDone={() => { setAdding(false); oc.load(); }} />}
    </div>
  );
}

export function OnCallForm({ day, onClose, onDone }: { day: string; onClose: () => void; onDone: () => void }) {
  const [people, setPeople] = useState<{ id: string; name: string; position: string; status: string }[] | null>(null);
  const [f, setF] = useState({ person_id: '', start_date: day, end_date: day, note: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ people: any[] }>('/api/ops/people').then(d => setPeople(d.people.filter(p => p.status !== 'inactive'))).catch(() => setPeople([])); }, []);
  const save = async () => {
    setBusy(true);
    try { await api('/api/ops/dispatch/oncall', { method: 'POST', json: f }); toast('On call set.'); onDone(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Put someone on call" onClose={onClose} foot={<><span style={{ flex: 1 }} /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !f.person_id} onClick={save}>Save</button></>}>
      <label className="field"><span>Person</span>
        <select className="select" value={f.person_id} onChange={e => setF({ ...f, person_id: e.target.value })}>
          <option value="">{people ? 'Pick a person' : 'Loading…'}</option>
          {(people ?? []).map(p => <option key={p.id} value={p.id}>{p.name}{p.position ? ` · ${p.position}` : ''}</option>)}
        </select></label>
      <div className="row" style={{ gap: 10 }}>
        <label className="field" style={{ flex: 1 }}><span>From</span><input className="input" type="date" value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value, end_date: f.end_date < e.target.value ? e.target.value : f.end_date })} /></label>
        <label className="field" style={{ flex: 1 }}><span>To</span><input className="input" type="date" value={f.end_date} min={f.start_date} onChange={e => setF({ ...f, end_date: e.target.value })} /></label>
      </div>
      <label className="field"><span>Note (optional)</span><input className="input" maxLength={1000} placeholder="Covers the north location" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
    </Modal>
  );
}
