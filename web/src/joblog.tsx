// The job log and the handoff (Mac app review finding 12e). A team taps what just happened and it is saved with the
// time, who logged it and any photos or files. The handoff reads the log back as one page for the next shift and the
// owner. Same API for the phone app: /api/ops/joblog/*.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, newKey } from './api';
import { Link, toast, Skeleton, toastErr } from './ui';
import { oil, ow } from './ops';
import { useAttachments, useDropPaste, AttachButton, AttachChips, AttachmentList, toWire } from './attach';

type Kind = 'arrived' | 'charging' | 'spoke' | 'reading' | 'tally' | 'sent' | 'handoff' | 'note';
const KINDS: [Kind, string, string][] = [
  ['arrived', 'Arrived', 'Anything to add (optional)'],
  ['charging', 'Billable time started', 'Anything to add (optional)'],
  ['spoke', 'Spoke to', 'What was said'],
  ['reading', 'Reading', 'Anything to add (optional)'],
  ['tally', 'Tally', 'Anything to add (optional)'],
  ['sent', 'Files sent', 'What was sent'],
  ['handoff', 'For the next shift', 'What the next shift needs to know'],
];
const SAVED: Record<Kind, string> = { arrived: 'Arrival logged.', charging: 'Start logged.', spoke: 'Logged.', reading: 'Reading logged.', tally: 'Tally logged.', sent: 'Logged.', handoff: 'Note left for the next shift.', note: 'Logged.' };

/** The quick-log bar on a job: pick what happened, fill in the little there is, save. The time is now unless changed. */
export function JobLogBar({ jobId, onLogged }: { jobId: string; onLogged: () => void }) {
  const [info, setInfo] = useState<any>(null); const [kind, setKind] = useState<Kind | ''>(''); const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Record<string, string>>({}); const [help, setHelp] = useState(false);
  const at = useAttachments(); const drop = useDropPaste(at); const first = useRef<HTMLInputElement | null>(null); const box = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { api(`/api/ops/joblog/jobs/${jobId}`).then(setInfo).catch(() => setInfo(null)); }, [jobId]);
  if (!info?.canAdd) return null;
  const set = (k: string) => (e: { target: { value: string } }) => setF(v => ({ ...v, [k]: e.target.value }));
  function open(k: Kind) {
    if (kind === k) { setKind(''); return; }
    setKind(k); setF({ at: '', cid: newKey() }); at.clear(); // one id per entry: a Save retried after a lost reply is saved once
    api(`/api/ops/joblog/jobs/${jobId}`).then(i => setF(v => ({ ...v, at: v.at || i.now }))).catch(() => { /* the server uses its own clock */ });
    setTimeout(() => (first.current ?? box.current)?.focus(), 40);
  }
  async function save() {
    if (!kind) return; setBusy(true);
    try {
      await api(`/api/ops/joblog/jobs/${jobId}`, { method: 'POST', json: { kind, client_id: f.cid, at: f.at || undefined, text: f.text ?? '', who: f.who, label: f.label, value: f.value, unit: f.unit, tally: f.tally, count: f.count, attachments: await toWire(at.list) } });
      toast(SAVED[kind]); setKind(''); setF({}); at.clear(); onLogged();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  const hint = KINDS.find(k => k[0] === kind)?.[2] ?? '';
  const diff = kind === 'tally' && f.tally !== undefined && f.count !== undefined && f.tally !== '' && f.count !== '' ? Number(f.tally) - Number(f.count) : null;
  return (
    <div className="jl">
      <div className="jl-kinds" role="group" aria-label="Log what just happened">
        {KINDS.filter(([k]) => k !== 'tally' || oil()).map(([k, label]) => <button key={k} className={`fchip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => { setHelp(false); open(k); }}>{label}</button>)}
        <button className={`fchip jl-helpchip ${help ? 'on' : ''}`} aria-pressed={help} onClick={() => { setKind(''); setHelp(h => !h); }}>Ask the AI for help</button>
      </div>
      {help && <SiteHelp jobId={jobId} onLogged={onLogged} />}
      {kind && (
        <div className={`jl-form ${drop.over ? 'dropping' : ''}`} {...drop.props}>
          {drop.over && <div className="at-drop">Drop to attach</div>}
          <div className="jl-fields">
            {(kind === 'spoke' || kind === 'sent') && <label className="jl-f grow"><span>{kind === 'spoke' ? 'Who' : 'Sent to'}</span><input ref={first} className="input" value={f.who ?? ''} onChange={set('who')} placeholder={kind === 'spoke' ? 'The site contact, the customer…' : 'The customer, the office…'} /></label>}
            {kind === 'reading' && <>
              <label className="jl-f grow"><span>What</span><input ref={first} className="input" value={f.label ?? ''} onChange={set('label')} placeholder={ow('Casing pressure, torque, tank level…', 'Temperature, pressure, meter…')} /></label>
              <label className="jl-f"><span>Reading</span><input className="input num" inputMode="decimal" value={f.value ?? ''} onChange={set('value')} style={{ width: 110 }} /></label>
              <label className="jl-f"><span>Unit</span><input className="input" value={f.unit ?? ''} onChange={set('unit')} placeholder="kPa" style={{ width: 84 }} /></label>
            </>}
            {kind === 'tally' && <>
              <label className="jl-f"><span>Tally</span><input ref={first} className="input num" inputMode="decimal" value={f.tally ?? ''} onChange={set('tally')} style={{ width: 110 }} /></label>
              <label className="jl-f"><span>Joint count</span><input className="input num" inputMode="decimal" value={f.count ?? ''} onChange={set('count')} style={{ width: 110 }} /></label>
              {diff != null && Number.isFinite(diff) && <div className={`jl-diff ${diff === 0 ? 'ok' : 'off'}`} role="status">{diff === 0 ? 'They match' : `The tally is ${Math.abs(Math.round(diff * 1000) / 1000)} ${diff > 0 ? 'over' : 'short'}`}</div>}
            </>}
            <label className="jl-f"><span>When</span><input className="input" type="datetime-local" value={f.at ?? ''} max={info.now} onChange={set('at')} /></label>
          </div>
          <textarea ref={box} className="input jl-text" rows={kind === 'handoff' ? 3 : 2} placeholder={hint} value={f.text ?? ''} onChange={set('text')} />
          <AttachChips at={at} />
          <div className="jl-actions"><AttachButton at={at} hotkeyRef={box} /><span className="tiny mute">Photos and files stay with the entry.</span><span className="sp" /><button className="btn ghost sm" onClick={() => setKind('')}>Cancel</button><button className="btn sm" disabled={busy} onClick={save}>{busy ? 'Saving' : 'Log it'}</button></div>
        </div>
      )}
    </div>
  );
}

/** What a log entry carries in the story: its photos and files, and Remove for the person who logged it. */
export function LogEntryExtras({ e, canRemove, onChanged }: { e: any; canRemove: boolean; onChanged: () => void }) {
  async function remove() {
    if (!confirm('Remove this entry from the job log?')) return;
    try { await api(`/api/ops/joblog/${String(e.id).slice(1)}`, { method: 'DELETE' }); toast('Entry removed.'); onChanged(); } catch (x: any) { toastErr(x.message); }
  }
  return <>
    <AttachmentList items={e.attachments} />
    {canRemove && <button className="linkbtn tiny noprint" onClick={remove}>Remove</button>}
  </>;
}

const dayName = (d: string) => new Date(d + 'T12:00').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
const photoUrl = (fileId: string) => `/api/ops/field/files/${fileId}`;

function Line({ time, children, by }: { time: string; children: React.ReactNode; by?: string }) {
  return <li><span className="ho-t">{time}</span><div className="ho-x">{children}{by && <span className="ho-by"> {by}</span>}</div></li>;
}

/** The handoff: one page for the next shift and the owner, built from the job's records. Prints on one or two sheets. */
// AI help on site (finding 12d): for when the office does not pick up. The answer comes only from this job and the
// company's records, with the sources named. Nothing is saved or sent until the team taps one of the two buttons.
function SiteHelp({ jobId, onLogged }: { jobId: string; onLogged: () => void }) {
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(''); const [a, setA] = useState<any>(null); const [asked, setAsked] = useState(''); const [sent, setSent] = useState(false); const [saved, setSaved] = useState(false);
  const box = useRef<HTMLTextAreaElement | null>(null); useEffect(() => { box.current?.focus(); }, []);
  async function ask() { if (q.trim().length < 5) { toast('Type what you need help with.'); return; } setBusy('ask'); setA(null); setSent(false); setSaved(false); try { const r = await api(`/api/ops/joblog/jobs/${jobId}/help`, { method: 'POST', json: { q } }); setA(r); setAsked(q.trim()); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function toDispatch() { setBusy('send'); try { await api(`/api/ops/joblog/jobs/${jobId}/help/dispatch`, { method: 'POST', json: { q: asked || q } }); setSent(true); toast('Sent to the office.'); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function save() { setBusy('save'); try { await api(`/api/ops/joblog/jobs/${jobId}`, { method: 'POST', json: { kind: 'note', text: `Asked the AI: ${asked}\nIt answered: ${a.answer}${a.sources.length ? `\nFrom: ${a.sources.join(', ')}` : ''}`.slice(0, 1900) } }); setSaved(true); toast('Saved to the job log.'); onLogged(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  return (
    <div className="jl-form jl-help">
      <div className="small mute">For when the office does not pick up. The AI reads this job and the company’s records. It cannot approve anything. If anyone could get hurt, stop and call.</div>
      <textarea ref={box} className="input" rows={2} value={q} onChange={e => setQ(e.target.value)} placeholder="What do you need help with? The gate code, who to call, what the scope says about…" aria-label="Your question" />
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary sm" onClick={ask} disabled={!!busy}>{busy === 'ask' ? <><span className="spin" /> Reading the job</> : 'Ask'}</button>
        <button className="btn ghost sm" onClick={toDispatch} disabled={!!busy || sent || (asked || q).trim().length < 5}>{sent ? 'Sent to the office' : 'Send the question to the office'}</button>
      </div>
      {a && <div className={`jl-answer ${a.urgent ? 'urgent' : ''}`} role="status">
        <div className="eyebrow">Answer by the AI · check it before you rely on it</div>
        <div className="jl-answer-text">{a.answer}</div>
        {a.sources.length > 0 && <div className="tiny mute">From: {a.sources.join(' · ')}</div>}{!a.found && <div className="tiny mute">The job and the records do not answer that. Send the question to the office.</div>}
        <div className="row" style={{ marginTop: 8 }}><button className="btn ghost sm" onClick={save} disabled={!!busy || saved}>{saved ? 'Saved to the job log' : 'Save to the job log'}</button></div>
      </div>}
    </div>
  );
}

export function Handoff({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const [h, setH] = useState<any>(null); const [err, setErr] = useState('');
  useEffect(() => { api(`/api/ops/joblog/jobs/${jobId}/handoff`).then(setH).catch(e => setErr(e.message)); }, [jobId]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  const empty = h && !h.days.length && !h.next.length;
  return createPortal(
    <div className="modal-back ho-back" onClick={onClose}>
      <div className="modal ho" role="dialog" aria-modal="true" aria-label="Handoff" onClick={e => e.stopPropagation()}>
        <div className="sheet-h noprint"><h2>Handoff</h2><div className="row" style={{ gap: 6 }}>{h && !empty && <button className="btn ghost sm" onClick={() => print()}>Print</button>}<button className="btn ghost sm" onClick={onClose}>Close</button></div></div>
        <div className="ho-body">
          {err ? <div className="empty small">{err}</div> : !h ? <Skeleton rows={8} /> : <>
            <div className="ho-head">
              <div className="ho-num">{h.job.number} <span className="mute">handoff</span></div>
              <div className="ho-title">{h.job.title}</div>
              <div className="small mute">{h.job.customer}{h.job.site ? ` · ${h.job.site}` : ''}{h.job.lsd ? <> · <span className="mono">{h.job.lsd}</span></> : null}</div>
              {(h.job.contact || h.job.access) && <div className="small" style={{ marginTop: 6 }}>{h.job.contact && <div><b>On site contact:</b> {h.job.contact}{h.job.contact_phone ? <> · <a href={`tel:${h.job.contact_phone}`}>{h.job.contact_phone}</a></> : null}</div>}{h.job.access && <div><b>Access:</b> {h.job.access}</div>}</div>}
              {h.crew.length > 0 && <div className="small mute" style={{ marginTop: 6 }}>Staff on this job: {h.crew.map((p: any, i: number) => <span key={p.id}>{i ? ', ' : ''}<Link to={`/people/${p.id}`} onClick={onClose}>{p.name}</Link> ({p.unit_no})</span>)}</div>}
            </div>

            {empty && <div className="empty small">Nothing is logged on this job yet. Entries from the job log, the team’s Arrived taps and their photos show here as they come in.</div>}

            {h.next.length > 0 && <section className="ho-sec ho-next"><h3>For the next shift</h3>
              <ul className="ho-list">{h.next.map((n: any) => <Line key={n.id} time={`${n.date.slice(5)} ${n.time}`} by={n.who}><div className="ho-note">{n.text}</div><AttachmentList items={n.attachments} /></Line>)}</ul></section>}

            {h.check.length > 0 && <section className="ho-sec ho-check"><h3>Check before relying on this</h3><ul>{h.check.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></section>}

            {h.out.length > 0 && <section className="ho-sec"><h3>Still out on this job</h3><ul className="ho-out">{h.out.map((o: any, i: number) => <li key={i}>{o.name}{o.code && <span className="mono tiny mute"> {o.code}</span>} <span className="tiny mute">with {o.truck}</span></li>)}</ul></section>}

            {h.days.map((d: any) => (
              <section key={d.date} className="ho-sec ho-day">
                <h3>{dayName(d.date)}</h3>
                <div className="ho-times">
                  <div><span>Arrived</span><b>{d.arrived[0]?.time ?? 'Not logged'}</b></div>
                  <div><span>Charging from</span><b>{d.charging[0]?.time ?? 'Not logged'}</b></div>
                  <div><span>Left site</span><b>{d.left.at(-1)?.time ?? 'Not logged'}</b></div>
                  {d.tally.length > 0 && <div className={d.tally.at(-1).match ? '' : 'off'}><span>Tally / joint count</span><b>{d.tally.at(-1).tally} / {d.tally.at(-1).count}</b></div>}
                </div>
                {d.spoke.length > 0 && <><h4>Spoke to</h4><ul className="ho-list">{d.spoke.map((s: any) => <Line key={s.id} time={s.time} by={s.who}><b>{s.to}</b>{s.text ? `: ${s.text}` : ''}<AttachmentList items={s.attachments} /></Line>)}</ul></>}
                {d.readings.length > 0 && <><h4>Readings</h4><ul className="ho-list">{d.readings.map((r: any) => <Line key={r.id} time={r.time} by={r.who}>{r.label}: <b>{r.value}</b>{r.unit ? ` ${r.unit}` : ''}{r.text && <div className="ho-note mute">{r.text}</div>}<AttachmentList items={r.attachments} /></Line>)}</ul></>}
                {d.tally.length > 0 && <><h4>Tally</h4><ul className="ho-list">{d.tally.map((x: any) => <Line key={x.id} time={x.time} by={x.who}>Tally <b>{x.tally}</b> against joint count <b>{x.count}</b>: <span className={x.match ? 'ho-ok' : 'ho-off'}>{x.check}</span>{x.text && <div className="ho-note">{x.text}</div>}<AttachmentList items={x.attachments} /></Line>)}</ul></>}
                {d.sent.length > 0 && <><h4>Sent</h4><ul className="ho-list">{d.sent.map((s: any) => <Line key={s.id} time={s.time} by={s.who}>To <b>{s.to}</b>{s.text ? `: ${s.text}` : ''}<AttachmentList items={s.attachments} /></Line>)}</ul></>}
                {(d.arrived.some((a: any) => a.text) || d.charging.some((a: any) => a.text) || d.notes.length > 0) && <><h4>Notes</h4><ul className="ho-list">
                  {[...d.arrived.filter((a: any) => a.text).map((a: any) => ({ ...a, pre: 'On arrival: ' })), ...d.charging.filter((a: any) => a.text).map((a: any) => ({ ...a, pre: 'Charge start: ' })), ...d.notes].sort((a: any, z: any) => a.time.localeCompare(z.time)).map((x: any, i: number) => <Line key={x.id ?? i} time={x.time} by={x.who}>{x.pre}{x.text}<AttachmentList items={x.attachments} /></Line>)}</ul></>}
                {d.photos.length > 0 && <><h4>Photos ({d.photos.length})</h4><div className="ho-photos">{d.photos.slice(0, 12).map((p: any) => <a key={p.id} href={photoUrl(p.file_id)} target="_blank" rel="noreferrer" title={`${p.time}${p.caption ? ` · ${p.caption}` : ''}`}><img src={photoUrl(p.file_id)} alt={p.caption || `Job photo at ${p.time}`} loading="lazy" /></a>)}</div></>}
              </section>
            ))}
            {!empty && <div className="tiny mute ho-foot">Built from the job’s own records at {h.made.replace('T', ' ')}. Nothing here is written by AI. Every line is in the job’s story.</div>}
          </>}
        </div>
      </div>
    </div>, document.body);
}
