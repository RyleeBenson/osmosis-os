// The pre-trip panel, opened from My day, from a check-in or from Ask. Who, which vehicle, the job and the last reading are
// already filled in from the records; the checks are the person's own (worker/src/ops/pretrip.ts).
import { useEffect, useState } from 'react';
import { api } from './api';
import { toast, toastErr } from './ui';
import { dayLabel, hm } from './ops';
import { PRODUCT } from '../../worker/src/brand';

export function shrink(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 1280 / Math.max(img.width, img.height)); const cv = document.createElement('canvas'); cv.width = img.width * k; cv.height = img.height * k; cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); res(cv.toDataURL('image/jpeg', 0.62)); };
    img.onerror = rej; img.src = url;
  });
}

export function Pretrip({ unit, onClose, onDone }: { unit: { id: string; unit_no: string }; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<{ item: string; ok: boolean | null; note: string }[]>([]);
  const [km, setKm] = useState('');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [fill, setFill] = useState<any>(null);
  const [need4, setNeed4] = useState(false); const [sides, setSides] = useState<Record<string, string>>({});
  useEffect(() => { api(`/api/ops/pretrip-items?unit=${encodeURIComponent(unit.id)}`).then(r => { setItems(r.items.map((item: string) => ({ item, ok: null, note: '' }))); setNeed4(!!r.photos?.required); setFill(r.prefill ?? null); }).catch((e: any) => { toastErr(e.message); onClose(); }); }, [unit.id]);
  const SIDES = ['front', 'back', 'left', 'right']; const missing = need4 ? SIDES.filter(sd => !sides[sd]) : [];
  const bad = items.filter(i => i.ok === false);
  const all = items.length > 0 && items.every(i => i.ok !== null);
  async function submit() {
    if (bad.length && !confirm(`${unit.unit_no} will be taken out of service and the office told. Continue?`)) return;
    setBusy(true);
    try { const r = await api(`/api/ops/units/${unit.id}/inspection`, { method: 'POST', json: { kind: 'pretrip', items: items.map(i => ({ item: i.item, ok: !!i.ok, note: i.note })), odometer_km: km ? Number(km.replace(/\D/g, '')) : undefined, photo: photo || undefined, sides: Object.keys(sides).length ? sides : undefined } }); toast(r.passed ? `${unit.unit_no} passed. Safe trip.` : r.needs ? `${unit.unit_no} is out of service. The office has been told: ${r.needs}.` : `${unit.unit_no} is out of service. The office has been told.`); onDone(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel" role="dialog" aria-label="Pre-trip inspection">
        <div className="panel-h"><div><div className="eyebrow">Pre-trip inspection</div><h2>{unit.unit_no}</h2><div className="tiny mute">{PRODUCT} filled in what it knows. Look at each item and mark it yourself. A defect takes the vehicle out of service and tells the office.</div></div><button className="x" onClick={onClose}>×</button></div>
        <div className="panel-b">
          {fill && <dl className="facts pt-fill">
            <dt>Driver</dt><dd>{fill.driver}</dd>
            <dt>Vehicle</dt><dd>{fill.unit_no} <span className="mute small">{[fill.type, fill.plate].filter(Boolean).join(' · ')}</span></dd>
            <dt>When</dt><dd>{dayLabel(fill.when.slice(0, 10))}, {hm(fill.when)}</dd>
            {fill.job && <><dt>Job</dt><dd>{fill.job}</dd></>}
            <dt>Last check</dt><dd>{!fill.last_check ? 'None on record' : fill.last_check.passed ? `Passed ${dayLabel(fill.last_check.date)}, ${fill.last_check.by}` : <><b>Failed {dayLabel(fill.last_check.date)}</b>{fill.last_check.failed.length ? `: ${fill.last_check.failed.join('; ')}` : ''}</>}</dd>
          </dl>}
          <div className="row"><button className="btn ghost sm" onClick={() => setItems(items.map(i => i.ok === null ? { ...i, ok: true } : i))}>Mark the rest OK</button></div>
          {items.map((it, k) => (
            <div key={it.item} className={`pt-item ${it.ok === false ? 'bad' : it.ok ? 'good' : ''}`}>
              <span style={{ flex: 1 }}>{it.item}</span>
              <button className={`pt-btn ${it.ok === true ? 'on ok' : ''}`} onClick={() => setItems(items.map((x, j) => j === k ? { ...x, ok: true } : x))}>OK</button>
              <button className={`pt-btn ${it.ok === false ? 'on bad' : ''}`} onClick={() => setItems(items.map((x, j) => j === k ? { ...x, ok: false } : x))}>Defect</button>
              {it.ok === false && <input className="input" style={{ width: '100%', marginTop: 6 }} placeholder="What's wrong?" value={it.note} onChange={e => setItems(items.map((x, j) => j === k ? { ...x, note: e.target.value } : x))} />}
            </div>
          ))}
          <div className="field"><label>Odometer (km)</label><input className="input" inputMode="numeric" value={km} onChange={e => setKm(e.target.value)} placeholder={fill?.last_km ? `Last ${Number(fill.last_km).toLocaleString('en-CA')}` : 'e.g. 214350'} /></div>
          <div className="field"><label>{need4 ? 'Four photos of the vehicle (required)' : 'Photos of the vehicle (optional)'}</label>
            <div className="pt-sides">{SIDES.map(sd => (
              <label key={sd} className={`pt-side ${sides[sd] ? 'has' : ''}`}>{sides[sd] ? <img src={sides[sd]} alt={`${sd} of ${unit.unit_no}`} /> : <span aria-hidden="true">+</span>}<b>{sd[0].toUpperCase() + sd.slice(1)}</b>
                <input type="file" accept="image/*" capture="environment" hidden aria-label={`Photo of the ${sd}`} onChange={async e => { const f = e.target.files?.[0]; if (f) { const d = await shrink(f); setSides(cur => ({ ...cur, [sd]: d })); } e.target.value = ''; }} /></label>))}</div></div>
          {bad.length > 0 && <div className="field"><label>Photo of the defect</label>
            <label className="btn ghost" style={{ alignSelf: 'flex-start' }}>{photo ? 'Retake photo' : 'Take photo'}<input type="file" accept="image/*" capture="environment" hidden onChange={async e => { const f = e.target.files?.[0]; if (f) setPhoto(await shrink(f)); }} /></label>
            {photo && <img src={photo} alt="" style={{ width: '100%', borderRadius: 8, marginTop: 6 }} />}</div>}
        </div>
        <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className={`btn ${bad.length ? 'danger' : ''}`} onClick={submit} disabled={busy || !all || missing.length > 0}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Sending</> : bad.length ? `Report ${bad.length} defect${bad.length > 1 ? 's' : ''}` : missing.length ? `${missing.length} photo${missing.length > 1 ? 's' : ''} left` : all ? 'Passed: submit' : `${items.filter(i => i.ok === null).length} left`}</button></div>
      </div>
    </>
  );
}
