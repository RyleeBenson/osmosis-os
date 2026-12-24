// A spreadsheet into one of the company's own lists: pick the file, check where each column goes, then bring it in.
// Server: worker/src/ops/custom.ts POST /categories/:id/import (worker/src/ops/listimport.ts decides every row).
import { useState } from 'react';
import { api } from './api';
import { toast, toastErr } from './ui';
import { Modal } from './pages/Projects';
import type { Field } from '../../worker/src/ops/viewspec';

type Sheet = { name: string; rows: number; csv: string };
type Plan = { columns: { i: number; name: string; to: string; examples: string[]; blank: number }[]; match: string; matchable: { key: string; label: string }[]; fields: Field[]; newOptions: { label: string; options: string[] }[]; totals: { add: number; update: number; same: number; skip: number }; rows: { line: number; does: string; errors: string[] }[] };
const n = (x: number) => x.toLocaleString('en-CA'), rows = (x: number) => `${n(x)} ${x === 1 ? 'row' : 'rows'}`, recs = (x: number) => `${n(x)} ${x === 1 ? 'record' : 'records'}`;

export function ListImport({ cat, onClose, onDone }: { cat: { id: string; name: string; fields: Field[] }; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState(''), [sheets, setSheets] = useState<Sheet[]>([]), [csv, setCsv] = useState(''), [p, setP] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false), [drag, setDrag] = useState(false);
  const url = `/api/ops/custom/categories/${cat.id}/import`;
  async function look(text: string, extra: { to?: string[]; match?: string } = {}) {
    setBusy(true);
    try { setP(await api(url, { method: 'POST', json: { csv: text, ...extra } })); setCsv(text); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  async function open(f: File) {
    const book = /\.(xlsx|xlsm|xls)$/i.test(f.name);
    if (f.size > (book ? 10_000_000 : 5_000_000)) { toastErr(`That file is over ${book ? 10 : 5} MB. Split it and bring in each part.`); return; }
    setFile(f.name); setSheets([]); setP(null);
    if (!book) return look(await f.text());
    setBusy(true);
    try {
      const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error(`${f.name} could not be opened.`)); r.readAsDataURL(f); });
      const r: { sheets: Sheet[] } = await api('/api/ops/custom/read-file', { method: 'POST', json: { data: data.replace(/^data:[^,]*,/, 'data:application/octet-stream;base64,') } });
      setSheets(r.sheets); await look(r.sheets.reduce((x, y) => y.rows > x.rows ? y : x).csv);
    } catch (e: any) { toastErr(e.message); setFile(''); } finally { setBusy(false); }
  }
  const to = () => p!.columns.map(c => c.to);
  const move = (i: number, v: string) => look(csv, { to: to().map((x, j) => j === i ? v : v && v !== '+new' && x === v ? '' : x), match: p!.match });
  async function save() {
    setBusy(true);
    try { const r = await api(url, { method: 'POST', json: { csv, to: to(), match: p!.match, commit: true } }); toast(`${[r.add && `${recs(r.add)} added`, r.update && `${n(r.update)} updated`].filter(Boolean).join(', ')} in ${cat.name}.`); onDone(); }
    catch (e: any) { toastErr(e.message); setBusy(false); }
  }
  const t = p?.totals, work = (t?.add ?? 0) + (t?.update ?? 0), bad = p?.rows.filter(r => r.errors.length) ?? [], left = p?.columns.filter(c => !c.to) ?? [];
  return <Modal title={`Upload to ${cat.name}`} onClose={onClose} foot={<div className="row" style={{ gap: 8, justifyContent: 'flex-end', flex: 1 }}><button className="btn ghost sm" onClick={onClose}>Cancel</button>{p && <button className="btn sm" disabled={busy || !work} onClick={save}>{busy ? 'Working…' : !work ? 'Nothing new to bring in' : t!.add && t!.update ? `Add ${n(t!.add)}, update ${n(t!.update)}` : t!.add ? `Add ${recs(t!.add)}` : `Update ${recs(t!.update)}`}</button>}</div>}>
    <div className="stack li" style={{ gap: 14 }}>
      <label className={`drop ${drag ? 'on' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) open(f); }}>
        <input type="file" aria-label="Spreadsheet" accept=".xlsx,.xlsm,.csv,text/csv,.tsv,.txt" className="li-file" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) open(f); }} />
        <b style={{ color: 'var(--ink)' }}>{busy && !p ? 'Reading the file…' : file || 'Drop an Excel or CSV file here, or tap to choose'}</b>
        <div className="tiny" style={{ marginTop: 4 }}>{p ? 'Tap to pick a different file.' : 'You check the columns before anything is saved. The file itself is not kept.'}</div>
      </label>
      {sheets.length > 1 && <div className="field"><label htmlFor="li-sheet">Sheet</label><select id="li-sheet" className="select" value={sheets.findIndex(x => x.csv === csv)} onChange={e => look(sheets[Number(e.target.value)].csv)}>{sheets.map((x, i) => <option key={i} value={i}>{x.name} ({rows(x.rows)})</option>)}</select></div>}
      {p && t && <>
        <div className="li-sum" role="status"><span><b>{n(t.add)}</b> new</span><span><b>{n(t.update)}</b> to update</span><span><b>{n(t.same)}</b> already here</span><span className={t.skip ? 'bad' : ''}><b>{n(t.skip)}</b> left out</span></div>
        <div><h3 className="li-h">Where each column goes</h3>
          <div className="li-cols">{p.columns.map(c => <div key={c.i} className="li-col">
            <div style={{ minWidth: 0 }}><b>{c.name}</b><div className="tiny mute li-eg">{c.examples.join(', ') || 'Empty column'}</div></div>
            <select className="select" aria-label={`Where ${c.name} goes`} disabled={busy} value={c.to} onChange={e => move(c.i, e.target.value)}>
              {cat.fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}<option value="+new">Add as a new field</option><option value="">Leave out</option></select></div>)}</div>
          {left.length > 0 && <div className="tiny mute" style={{ marginTop: 6 }}>Not brought in: {left.map(c => c.name).join(', ')}.</div>}
          {p.newOptions.map(o => <div key={o.label} className="tiny mute" style={{ marginTop: 6 }}>New {o.label.toLowerCase()} {o.options.length === 1 ? 'choice' : 'choices'}: {o.options.join(', ')}.</div>)}</div>
        <div className="field"><label htmlFor="li-match">A row is the same record when this matches</label>
          <select id="li-match" className="select" disabled={busy} value={p.match} onChange={e => look(csv, { to: to(), match: e.target.value })}><option value="">Only when every value is the same</option>{p.matchable.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select>
          <div className="tiny mute">{p.match ? 'Upload the same sheet again later and these records are updated, not doubled.' : 'Uploading a changed sheet later would add those rows again.'}</div></div>
        {t.skip > 0 && <div><h3 className="li-h">{rows(t.skip)} left out</h3><ul className="li-bad">{bad.map(r => <li key={r.line}><b>Row {r.line}</b> {r.errors.join('. ')}</li>)}</ul>{t.skip > bad.length && <div className="tiny mute">And {n(t.skip - bad.length)} more.</div>}</div>}
      </>}
    </div>
  </Modal>;
}
