// One conversation with a number (or all of a customer's contacts): texts, the photos and PDFs they brought in,
// what the AI read from them, and calls with their message, transcript and recording. Oldest first, like a phone.
import { useEffect, useState } from 'react';
import { api } from './api';
import { Link } from './ui';

const when = (s: string) => new Date(s).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const FIELD: [string, string][] = [['caller_name', 'Name'], ['caller_company', 'Company'], ['need', 'Needs'], ['site', 'Site'], ['lsd', 'Address'], ['when', 'When'], ['callback', 'Call back']];

export function Conversation({ phones, title = 'Texts and calls', empty = 'No texts or calls with this number yet.' }: { phones: string[]; title?: string; empty?: string }) {
  const [items, setItems] = useState<any[] | null>(null); const [err, setErr] = useState('');
  const key = phones.filter(Boolean).join(',');
  useEffect(() => {
    if (!key) { setItems([]); return; }
    setItems(null); setErr('');
    api(`/api/ops/sms/conversation?${key.split(',').map(p => `phone=${encodeURIComponent(p)}`).join('&')}`).then(r => setItems(r.items)).catch(e => setErr(e.message));
  }, [key]);
  return (
    <div className="sheet convo">
      <div className="sheet-h"><h2>{title}</h2>{items && <span className="tiny mute">{items.length}</span>}</div>
      <div className="sheet-b">
        {err ? <div className="small" style={{ color: 'var(--red)' }}>{err}</div>
          : !items ? <div className="tiny mute">Loading…</div>
          : items.length === 0 ? <div className="empty small">{empty}</div>
          : <ol className="convo-list">{items.map(m => m.type === 'text' ? <Text key={'t' + m.id} m={m} /> : <Call key={'c' + m.id} m={m} />)}</ol>}
      </div>
    </div>
  );
}

function Text({ m }: { m: any }) {
  const files: { id: string; mime: string }[] = m.context?.files ?? [];
  return (
    <li className={`convo-msg ${m.direction === 'in' ? 'in' : 'out'}`}>
      <div className="convo-bubble">
        {m.body && <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>}
        {files.length > 0 && <div className="convo-files">{files.map(f => f.mime === 'application/pdf'
          ? <a key={f.id} className="btn ghost sm" href={`/api/ops/field/files/${f.id}`} target="_blank" rel="noreferrer">Open the PDF</a>
          : <a key={f.id} href={`/api/ops/field/files/${f.id}`} target="_blank" rel="noreferrer"><img src={`/api/ops/field/files/${f.id}`} alt="Photo sent by text" /></a>)}</div>}
        {!files.length && m.context?.media > 0 && <div className="tiny mute">{m.context.media === 1 ? '1 file' : `${m.context.media} files`} attached</div>}
        {m.context?.capture_id && <div className="tiny convo-ai"><span className="mute">Read by AI · </span>{m.context.capture_summary} <Link to="/capture">Check the draft in Capture</Link></div>}
        {m.context?.capture_error && <div className="tiny" style={{ color: 'var(--red)' }}>Couldn’t read it: {m.context.capture_error}</div>}
        {m.context?.media_skipped?.length > 0 && <div className="tiny mute">Not read: {m.context.media_skipped.join(', ')}</div>}
      </div>
      <div className="tiny mute">{m.direction === 'in' ? `Text from ${m.phone}` : `Text to ${m.phone}${m.actor ? ` · ${m.actor}` : ''}`} · {when(m.at)}</div>
    </li>
  );
}

function Call({ m }: { m: any }) {
  const msg = m.message ?? {}; const rows = FIELD.filter(([k]) => msg[k]);
  const label = m.direction === 'out' ? 'Call out' : m.status === 'voicemail' ? (m.ai ? 'Message taken by the automated assistant' : 'Voicemail') : m.status === 'missed' ? 'Missed call' : 'Call';
  return (
    <li className="convo-msg call">
      <div className="convo-bubble">
        <div><b className="small">{label}</b>{m.urgent && <span className="pill red" style={{ marginLeft: 6 }}>Urgent</span>}{m.duration ? <span className="tiny mute"> · {Math.round(m.duration / 60) || 1} min</span> : null}</div>
        {m.summary && <div className="small">{m.summary}</div>}
        {rows.length > 0 && <dl className="convo-fields">{rows.map(([k, l]) => <div key={k}><dt className="tiny mute">{l}</dt><dd className="small">{String(msg[k])}</dd></div>)}</dl>}
        {m.transcript && <details><summary className="tiny">Transcript</summary><div className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{m.transcript}</div></details>}
        {m.recording && <a className="tiny" href={m.recording} target="_blank" rel="noreferrer">Play the recording</a>}
      </div>
      <div className="tiny mute">{m.direction === 'in' ? `Call from ${m.phone}` : `Call to ${m.phone}`} · {when(m.at)}</div>
    </li>
  );
}
