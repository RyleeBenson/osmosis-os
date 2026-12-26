// Shared pieces of every entity page: the timeline, key/value facts, status pills.
import { sym } from '../../worker/src/ops/currency';
import { useRef, useState, type ReactNode } from 'react';
import { useAttachments, useDropPaste, AttachButton, AttachChips, AttachmentList, toWire } from './attach';
import { api } from './api';
import { Link, toastErr } from './ui';
import { useMeta } from './ops';

export interface TEvent { id: number | string; at: string; kind: string; title: string; body: string; actor: string; sample?: number; links: { entity: string; id: string }[] }

export const CATEGORY: Record<string, string> = {
  booked: 'Work', unbooked: 'Work', created: 'Work', request: 'Work', status: 'Status',
  maintenance: 'Maintenance & inspections', cert: 'Certificates & training', 'time-off': 'Time off',
  spend: 'Card spend', email: 'Email', sales: 'Sales', note: 'Notes', sheet: 'Day sheets', ticket: 'Work orders', import: 'Records', edit: 'Records',
};
const cat = (k: string) => CATEGORY[k] ?? 'Other';
const ICON: Record<string, string> = { booked: '▸', unbooked: '×', maintenance: '⚙', status: '●', created: '+', import: '↓', note: '✎', cert: '✓', 'time-off': '◐', sheet: '☰', ticket: '$', edit: '·' };
const fmt = (iso: string) => {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString('en-CA', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit' });
};

export function Timeline({ events, entity, id, onAdded, title = 'Timeline' }: { events: TEvent[]; entity: string; id: string; onAdded?: () => void; title?: string }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const at = useAttachments(); const drop = useDropPaste(at); const box = useRef<HTMLInputElement>(null);
  const counts = new Map<string, number>(); for (const e of events) counts.set(cat(e.kind), (counts.get(cat(e.kind)) ?? 0) + 1);
  const kinds = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  async function add() {
    if (!text.trim() && !at.list.length) return;
    setBusy(true);
    try { await api('/api/ops/notes', { method: 'POST', json: { entity, id, text, attachments: await toWire(at.list) } }); setText(''); at.clear(); onAdded?.(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  const shown = filter ? events.filter(e => cat(e.kind) === filter) : events;
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>{title}</h2><span className="tiny mute">{events.length} entries</span></div>
      <div className={`tl-compose ${drop.over ? 'dropping' : ''}`} {...drop.props}>
        {drop.over && <div className="at-drop">Drop to attach</div>}
        <AttachChips at={at} />
        <div className="tl-add"><AttachButton at={at} hotkeyRef={box} /><input ref={box} className="input" placeholder="Add a note…" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} /><button className="btn sm" onClick={add} disabled={busy || (!text.trim() && !at.list.length)}>Add</button></div>
      </div>
      {kinds.length > 1 && <div className="filters" style={{ padding: '10px 16px 0', marginBottom: 0 }}><button className={`fchip ${!filter ? 'on' : ''}`} onClick={() => setFilter('')}>All {events.length}</button>{kinds.map(k => <button key={k} className={`fchip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{k} {counts.get(k)}</button>)}</div>}
      {shown.length === 0 ? <div className="empty small">Nothing yet. Bookings, status changes, work orders and notes land here.</div> : (
        <ul className="timeline">
          {shown.map(e => (
            <li key={e.id}>
              <span className={`ic k-${e.kind}`}>{e.kind === 'ticket' ? sym().trim() : ICON[e.kind] ?? '·'}</span>
              <div>
                <div className="tt"><LinkedTitle e={e} self={`${entity}:${id}`} /></div>
                {e.body && <div className="tb">{e.body}</div>}
                <AttachmentList items={(e as any).attachments} />
                <div className="tm">{fmt(e.at)} · {cat(e.kind)}{e.actor ? ` · ${e.actor}` : ''}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Link to the other entities an event touched (e.g. the job from a vehicle's timeline).
function LinkedTitle({ e, self }: { e: TEvent; self: string }) {
  const job = e.links.find(l => l.entity === 'job' && `${l.entity}:${l.id}` !== self);
  return <>{e.title}{job && <> · <Link to={`/jobs/${job.id}`} className="small mute">open job</Link></>}</>;
}

export function KV({ rows }: { rows: [string, ReactNode][] }) {
  return <div className="kv">{rows.filter(r => r[1] !== undefined).map(([k, v]) => [<div key={k + 'k'}>{k}</div>, <div key={k + 'v'}>{v === null || v === '' ? <span className="faint">—</span> : v}</div>])}</div>;
}

export function Expiry({ date, today, warnDays = 30, compact = false }: { date: string | null; today: string; warnDays?: number; compact?: boolean }) {
  if (!date) return <span className="faint">—</span>;
  const days = Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400_000);
  // Compact (wide tables, review finding 12h): "Sep 2028" when it is far off, "Dec 14 · 9 d" when it is close; the full date is on hover.
  const fmt = (o: Intl.DateTimeFormatOptions) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-CA', { ...o, timeZone: 'UTC' });
  const short = compact ? fmt({ month: 'short', day: 'numeric', ...(days < -300 ? { year: 'numeric' } : {}) }) : date;
  if (days < 0) return <span className="pill red" title={date}>Expired {short}</span>;
  if (days <= warnDays) return <span className="pill amber" title={date}>{short} · {days} d</span>;
  return <span title={date}>{compact ? fmt({ month: 'short', year: 'numeric' }) : date}</span>;
}

export function SampleTag({ on }: { on?: number | boolean }) { const { meta } = useMeta(); return on && !meta?.settings.presentation ? <span className="sample-flag" title="Sample record: replace with real data from Import">Sample</span> : null; }
