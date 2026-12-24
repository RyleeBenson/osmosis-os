// Import a fleet, crew or customer list from an Excel or CSV file, pasted cells, or a Google Sheets link.
// Columns are matched automatically and can be re-mapped; nothing is saved until the preview looks right.
// <Importer> is the page's body, and also opens in a side panel (ImportPanel) from the setup assistant and Connections.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Link, toast, toastErr } from '../ui';
import { useMeta, can, typeLabel, ow } from '../ops';
import { PRODUCT } from '../../../worker/src/brand';

export type Kind = 'units' | 'people' | 'customers';
const NAME: Record<Kind, { tab: string; file: string; many: string; to: string; open: string }> = {
  customers: { tab: 'Customer list', file: 'customer', many: 'customers', to: '/customers', open: 'customers' },
  units: { tab: 'Fleet list', file: 'fleet', many: 'units', to: '/fleet', open: 'the fleet' },
  people: { tab: 'Crew list', file: 'crew', many: 'people', to: '/people', open: 'people' },
};
const KINDS: Kind[] = ['customers', 'units', 'people'];
interface SheetIn { name: string; rows: number; csv: string }
interface Preview { headers: string[]; map: Record<string, number>; tickets: Record<string, number>; fields: { key: string; label: string; required?: boolean }[]; rows: { line: number; rec: any; errors: string[]; warns: string[]; exists: boolean }[]; newTypes: { code: string; label: string }[]; newYards: { id: string; name: string }[]; totals?: { ready: number; errors: number; exists: number; contacts: number; sites: number; shown: number } }

export default function Import() {
  const q = new URLSearchParams(location.search).get('kind') as Kind;
  return <><div className="head"><div><h1>Import</h1><p>Bring a list over from a spreadsheet or the software you use now.</p></div></div><Importer start={KINDS.includes(q) ? q : 'units'} /></>;
}

/** The same import in a side panel: from the setup assistant, or from a tool on Connections (tool = its id, to note it was done). */
export function ImportPanel({ title, kinds, tool, onClose, onDone }: { title: string; kinds?: Kind[]; tool?: string; onClose: () => void; onDone?: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel import-panel" role="dialog" aria-label={title}>
        <div className="panel-h"><div><div className="eyebrow">Bring it over once</div><h2>{title}</h2></div><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="panel-b"><Importer panel kinds={kinds} start={(kinds ?? KINDS)[0]} tool={tool} onDone={onDone} /></div>
      </div>
    </>
  );
}

function Importer({ kinds = KINDS, start, tool, panel, onDone }: { kinds?: Kind[]; start: Kind; tool?: string; panel?: boolean; onDone?: () => void }) {
  const { meta, reload } = useMeta();
  const [kind, setKind] = useState<Kind>(start);
  const [sheets, setSheets] = useState<SheetIn[]>([]);
  const [src, setSrc] = useState<'file' | 'sheet' | 'paste'>('file');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [url, setUrl] = useState('');
  const [p, setP] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const [drag, setDrag] = useState(false);
  if (!meta) return null;
  const body = (extra: any = {}) => ({ kind, ...(src === 'sheet' ? { url } : { csv }), ...extra });
  const pick = (k: Kind) => { setKind(k); setP(null); setDone(null); if (src === 'file' && csv) read(csv, k); };
  async function read(text: string, k: Kind = kind) {
    setCsv(text); setDone(null); setBusy(true);
    try { setP(await api('/api/ops/import/preview', { method: 'POST', json: { kind: k, csv: text } })); } catch (e: any) { toastErr(e.message); setP(null); } finally { setBusy(false); }
  }

  async function preview(extra: any = {}) {
    setBusy(true); setDone(null);
    try { setP(await api('/api/ops/import/preview', { method: 'POST', json: body(extra) })); } catch (e: any) { toastErr(e.message); setP(null); } finally { setBusy(false); }
  }
  async function commit() {
    setBusy(true);
    try { const r = await api('/api/ops/import/commit', { method: 'POST', json: body({ map: p!.map, tickets: p!.tickets, tool }) }); setDone(r); setP(null); reload(); onDone?.(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  async function readFile(f: File) {
    const book = /\.(xlsx|xlsm|xls)$/i.test(f.name);
    if (f.size > (book ? 10_000_000 : 5_000_000)) { toastErr(`That file is over ${book ? 10 : 5} MB. Split it and import each part.`); return; }
    setFileName(f.name); setSheets([]); setP(null);
    if (!book) return read(await f.text());
    setBusy(true);
    try {
      const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error(`${f.name} could not be opened.`)); r.readAsDataURL(f); });
      // Windows without Excel gives an .xlsx no type at all, and then the data link has none either.
      const r: { sheets: SheetIn[] } = await api('/api/ops/import/read', { method: 'POST', json: { data: data.replace(/^data:[^,]*,/, 'data:application/octet-stream;base64,') } });
      const best = r.sheets.reduce((x, y) => y.rows > x.rows ? y : x);
      setSheets(r.sheets); await read(best.csv);
    } catch (e: any) { toastErr(e.message); setFileName(''); } finally { setBusy(false); }
  }
  const remap = (field: string, col: number) => { const map = { ...p!.map }; if (col < 0) delete map[field]; else map[field] = col; preview({ map, tickets: p!.tickets }); };
  const retix = (t: string, col: number) => { const tickets = { ...p!.tickets }; if (col < 0) delete tickets[t]; else tickets[t] = col; preview({ map: p!.map, tickets }); };
  const yardName = (id: string | null) => !id ? '—' : (meta.yards.find(y => y.id === id)?.name ?? p?.newYards.find(y => y.id === id)?.name ?? id).replace(/ yard$/, '');
  const good = p?.totals?.ready ?? p?.rows.filter(r => !r.errors.length).length ?? 0;
  const bad = p?.totals?.errors ?? p?.rows.filter(r => r.errors.length).length ?? 0;
  const known = p?.totals?.exists ?? p?.rows.filter(r => r.exists).length ?? 0;
  const n = (x: number) => x.toLocaleString('en-CA');

  if (!can(meta, 'import')) return <div className="empty">Your role can't import. Ask an owner or dispatcher.</div>;
  return (
    <>
      <div className={`grid ${panel ? '' : 'g2'}`} style={{ alignItems: 'start' }}>
        <div className="sheet">
          <div className="sheet-h"><h2>1 · What and from where</h2></div>
          <div className="sheet-b stack" style={{ gap: 12 }}>
            {kinds.length > 1 && <div className="seg" role="group" aria-label="What kind of list" style={{ alignSelf: 'flex-start' }}>{kinds.map(k => <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => pick(k)}>{NAME[k].tab}</button>)}</div>}
            <div className="seg" role="group" aria-label="Where it comes from" style={{ alignSelf: 'flex-start' }}>{([['file', 'Excel or CSV'], ['sheet', 'Google Sheets link'], ['paste', 'Paste cells']] as const).map(([k, l]) => <button key={k} className={src === k ? 'on' : ''} aria-pressed={src === k} onClick={() => { setSrc(k); setP(null); }}>{l}</button>)}</div>
            {src === 'file' && (
              <label className={`drop ${drag ? 'on' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) readFile(f); }}>
                <input type="file" accept=".xlsx,.xlsm,.csv,text/csv,.tsv,.txt" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readFile(f); }} />
                <b style={{ color: 'var(--ink)' }}>{busy && !p ? 'Reading the file…' : fileName || 'Drop an Excel or CSV file here, or tap to choose'}</b>
                <div className="tiny" style={{ marginTop: 4 }}>The first row with column names is found for you. The file is read and not kept.</div>
              </label>
            )}
            {src === 'file' && sheets.length > 1 && <div className="field"><label htmlFor="imp-sheet">Sheet</label><select id="imp-sheet" className="select" value={sheets.findIndex(x => x.csv === csv)} onChange={e => read(sheets[Number(e.target.value)].csv)}>{sheets.map((x, i) => <option key={i} value={i}>{x.name} ({n(x.rows)} rows)</option>)}</select></div>}
            {src === 'sheet' && <>
              <input className="input" placeholder="https://docs.google.com/spreadsheets/d/…" value={url} onChange={e => setUrl(e.target.value)} />
              <div className="tiny mute">The sheet must be viewable by link (Share → Anyone with the link → Viewer). The tab in the link is the one imported. Anyone who gets that link can open the sheet, so turn sharing off again after. To keep it private, download it as Excel and pick the file instead.</div>
              <button className="btn" style={{ alignSelf: 'flex-start' }} disabled={!url || busy} onClick={() => preview()}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Reading</> : 'Read the sheet'}</button>
            </>}
            {src === 'paste' && <>
              <textarea className="input mono" style={{ minHeight: 150, fontSize: 12 }} placeholder={'Copy the cells from Excel or Sheets (including the header row) and paste here'} value={csv} onChange={e => setCsv(e.target.value)} />
              <button className="btn" style={{ alignSelf: 'flex-start' }} disabled={csv.trim().length < 5 || busy} onClick={() => preview()}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Reading</> : 'Preview'}</button>
            </>}
            <div className="tiny mute">No list handy? Start from a template: <a href={`/api/ops/import/template/${kind}`}><b>{NAME[kind].file}-template.csv</b></a></div>
          </div>
        </div>
        {/* In the side panel the help makes way for the columns once a file is in. */}
        {!(panel && (p || done)) && <div className="sheet">
          <div className="sheet-h"><h2>What gets read</h2></div>
          <div className="sheet-b small stack" style={{ gap: 6 }}>
            {kind === 'customers' ? <>
              <div><b>Needed:</b> a customer or company name (or a person's name).</div>
              <div><b>Also read:</b> contact, job title, phone, email, billing email, job or service address, notes. Several people at the same company become one customer with those contacts.</div>
              <div><b>From other software:</b> export the customer or contact list as Excel or CSV and pick it here. Past jobs and invoices stay where they are.</div>
              <div className="mute">A customer already in {PRODUCT} keeps what it has. Only blanks, new contacts and new sites are filled in.</div>
            </> : kind === 'units' ? <>
              <div><b>Needed:</b> unit number and type (e.g. "Pickup", "Service van", "Skid steer"). Types are matched to {meta.types.map(t => t.label).slice(0, 5).join(', ')}…; unknown types are created for you to set up.</div>
              <div><b>Also read:</b> make, model, year, VIN, plate, yard, status, registration and {ow('CVIP', 'inspection')} expiry, odometer, engine hours, next service, capacity, notes.</div>
              <div className="mute">Dates can be 2027-03-31, 03/31/2027 or Excel date numbers. A unit marked "shop" or "down" comes in as in the shop.</div>
            </> : <>
              <div><b>Needed:</b> name (or first + last).</div>
              <div><b>Also read:</b> position, yard, phone, email, licence class ("3", "Class 1", "3Q"), air brake, licence expiry.</div>
              <div><b>Tickets:</b> any column named after a ticket or certificate ({ow('First Aid, WHMIS, TDG, Fall Protection, Confined Space, H2S…', 'First Aid, WHMIS, TDG, Fall Protection, Confined Space, Forklift…')}) is read as that ticket's expiry date, or "Y" if it has none. A single "Tickets" column with a list works too.</div>
            </>}
          </div>
        </div>}
      </div>

      {done && <div className="ok" style={{ marginTop: 14 }}>
        Imported: <b>{n(done.created)}</b> new, <b>{n(done.updated)}</b> {kind === 'customers' ? 'filled in' : 'updated'}{done.unchanged ? `, ${n(done.unchanged)} already complete` : ''}{done.contacts ? `, ${n(done.contacts)} contacts` : ''}{done.sites ? `, ${n(done.sites)} sites` : ''}{done.skipped ? `, ${done.skipped} rows skipped for errors` : ''}.
        {done.newTypes?.length > 0 && <> New unit types: {done.newTypes.map((t: any) => t.label).join(', ')}. Set their licence class and tickets in Settings.</>}
        {done.newYards?.length > 0 && <> New yards: {done.newYards.map((y: any) => y.name).join(', ')}.</>}
        {' '}{panel ? null : <Link to={NAME[kind].to}><b>Open {NAME[kind].open}</b></Link>}
        {kind === 'customers' && done.sites > 0 && <div className="tiny" style={{ marginTop: 6 }}>Street addresses come in as written. Set the pin on a site to see it on the map.</div>}
        {meta.sample && <div className="tiny" style={{ marginTop: 6 }}>Sample data is still loaded alongside. An owner can remove it in Settings.</div>}
      </div>}

      {p && <>
        <div className="sheet" style={{ marginTop: 14 }}>
          <div className="sheet-h"><h2>2 · Check the columns</h2><span className="tiny mute">{p.headers.length} columns found</span></div>
          <div className="sheet-b" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}>
            {p.fields.map(f => (
              <div key={f.key} className="field"><label>{f.label}{f.required ? ' *' : ''}</label>
                <select className="select"  value={p.map[f.key] ?? -1} onChange={e => remap(f.key, Number(e.target.value))}>
                  <option value={-1}>— not in this file —</option>{p.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select></div>
            ))}
            {kind === 'people' && Object.entries(p.tickets).map(([t, col]) => (
              <div key={t} className="field"><label>Ticket: {t}</label>
                <select className="select"  value={col} onChange={e => retix(t, Number(e.target.value))}><option value={-1}>— ignore —</option>{p.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}</select></div>
            ))}
          </div>
        </div>
        <div className="sheet" style={{ marginTop: 14 }}>
          <div className="sheet-h"><h2>3 · Preview</h2><span className="small"><b>{n(good)}</b> ready{bad ? <> · <span style={{ color: 'var(--red)' }}>{n(bad)} with errors (skipped)</span></> : ''}{known ? ` · ${n(known)} already in ${PRODUCT} (${kind === 'customers' ? 'only blanks filled in' : 'will update'})` : ''}{p.totals ? ` · ${n(p.totals.contacts)} contacts · ${n(p.totals.sites)} sites` : ''}</span></div>
          {(p.newTypes.length > 0 || p.newYards.length > 0) && <div className="sheet-b"><div className="note">{p.newTypes.length > 0 && <>New unit types will be created: <b>{p.newTypes.map(t => t.label).join(', ')}</b>. </>}{p.newYards.length > 0 && <>New yards: <b>{p.newYards.map(y => y.name).join(', ')}</b>.</>}</div></div>}
          <div className="scroll-x" style={{ maxHeight: 460, overflowY: 'auto' }}>
            <table className="log">
              <thead><tr><th>Row</th>{kind === 'customers' ? <><th>Customer</th><th>Contacts</th><th>Sites</th><th>Billing email</th></> : kind === 'units' ? <><th>Unit</th><th>Type</th><th>Make / model</th><th>Yard</th><th>Status</th><th>CVIP</th></> : <><th>Name</th><th>Position</th><th>Yard</th><th>Licence</th><th>Tickets</th></>}<th>Notes</th></tr></thead>
              <tbody>{p.rows.map(r => (
                <tr key={r.line}>
                  <td className={`small mute ${r.errors.length ? 'err-row' : ''}`}>{r.line}</td>
                  {kind === 'customers' ? <>
                    <td><b>{r.rec.name || '—'}</b>{r.exists && <span className="pill blue" style={{ marginLeft: 6 }}>in {PRODUCT}</span>}</td><td className="small">{r.rec.contacts.slice(0, 3).map((x: any, i: number) => <div key={i}>{[x.name, x.phone, x.email].filter(Boolean).join(' · ')}</div>)}{r.rec.contacts.length > 3 && <div className="mute">and {r.rec.contacts.length - 3} more</div>}</td>
                    <td className="small">{r.rec.sites.slice(0, 2).map((x: any, i: number) => <div key={i}>{x.lsd && x.lsd !== x.name ? (x.lsd.startsWith(x.name) ? x.lsd : `${x.name}: ${x.lsd}`) : x.name}{x.access && <div className="tiny mute">Access: {x.access}</div>}</div>)}{r.rec.sites.length > 2 && <div className="mute">and {r.rec.sites.length - 2} more</div>}</td><td className="small">{r.rec.billing_email || '—'}</td>
                  </> : kind === 'units' ? <>
                    <td className="mono"><b>{r.rec.unit_no || '—'}</b>{r.exists && <span className="pill blue" style={{ marginLeft: 6 }}>update</span>}</td><td className="small">{r.rec.type ? typeLabel(meta.types, r.rec.type) : '—'}</td>
                    <td className="small">{[r.rec.make, r.rec.model, r.rec.year].filter(Boolean).join(' ')}</td><td className="small">{yardName(r.rec.yard_id)}</td><td className="small">{r.rec.status.replace(/_/g, ' ')}</td><td className="small">{r.rec.cvip_expiry ?? '—'}</td>
                  </> : <>
                    <td><b>{r.rec.name || '—'}</b>{r.exists && <span className="pill blue" style={{ marginLeft: 6 }}>update</span>}</td><td className="small">{r.rec.position}</td><td className="small">{yardName(r.rec.yard_id)}</td>
                    <td className="small">{r.rec.licence_class ? `Class ${r.rec.licence_class}${r.rec.air_brake ? 'Q' : ''}` : '—'}</td><td className="small">{r.rec.certs.map((c: any) => `${c.name}${c.expires ? ` (${c.expires})` : ''}`).join(', ') || '—'}</td>
                  </>}
                  <td className="small">{r.errors.map((e, i) => <div key={i} style={{ color: 'var(--red)' }}>{e}</div>)}{r.warns.map((w, i) => <div key={i} style={{ color: 'var(--amber)' }}>{w}</div>)}</td>
                </tr>))}</tbody>
            </table>
          </div>
          {p.totals && p.totals.ready > p.totals.shown && <div className="sheet-b tiny mute">Showing the first {n(p.totals.shown)}. All {n(p.totals.ready)} are imported.</div>}
          <div className="sheet-b row" style={{ borderTop: '1px solid var(--rule)' }}><span className="sp" /><button className="btn ghost" onClick={() => { setP(null); setCsv(''); setFileName(''); setSheets([]); }}>Start over</button><button className="btn" onClick={commit} disabled={busy || !good}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Importing</> : `Import ${n(good)} ${good === 1 ? { customers: 'customer', units: 'unit', people: 'person' }[kind] : NAME[kind].many}`}</button></div>
        </div>
      </>}
    </>
  );
}
