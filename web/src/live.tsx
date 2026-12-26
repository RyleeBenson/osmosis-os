// Live location, the phone side (worker/src/ops/live.ts). The person turns sharing on for their shift on My day;
// LiveBeacon (mounted once in the app shell) then sends a point about once a minute while Ops is open on screen.
// The server refuses points outside a shift or with sharing off, and tells the phone to stop.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { toast, toastErr } from './ui';
import { PRODUCT } from '../../worker/src/brand';

const EVT = 'live-changed';
export const liveChanged = () => dispatchEvent(new Event(EVT));

/** Sends positions while sharing is on. Renders nothing; the state shows on My day and in the top bar dot. */
export function LiveBeacon() {
  const [on, setOn] = useState(false);
  const every = useRef(60);
  const lastSent = useRef(0);
  useEffect(() => {
    let alive = true;
    const check = () => api('/api/ops/live/me').then(r => { if (alive) { every.current = r.sendEvery || 60; setOn(!!r.on); } }).catch(() => { if (alive) setOn(false); });
    check();
    addEventListener(EVT, check);
    const iv = setInterval(check, 5 * 60_000); // picks up End day tapped on another device
    return () => { alive = false; removeEventListener(EVT, check); clearInterval(iv); };
  }, []);
  useEffect(() => {
    if (!on || !navigator.geolocation) return;
    let stopped = false;
    const send = (p: GeolocationPosition) => {
      if (stopped || Date.now() - lastSent.current < every.current * 1000 - 2000) return;
      lastSent.current = Date.now();
      api('/api/ops/live/point', { method: 'POST', json: { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, speed: p.coords.speed, heading: p.coords.heading } })
        .then(r => { if (r.stop) { stopped = true; setOn(false); if (r.reason) toast(r.reason); liveChanged(); } else dispatchEvent(new CustomEvent('live-sent')); })
        .catch(() => { /* offline on the road: the next fix tries again */ });
    };
    const id = navigator.geolocation.watchPosition(send, () => {}, { enableHighAccuracy: true, maximumAge: 30_000, timeout: 30_000 });
    // watchPosition only fires on movement; a vehicle parked on site still checks in once a minute.
    const iv = setInterval(() => navigator.geolocation.getCurrentPosition(send, () => {}, { maximumAge: 30_000, timeout: 20_000 }), every.current * 1000);
    return () => { stopped = true; navigator.geolocation.clearWatch(id); clearInterval(iv); };
  }, [on]);
  return null;
}

function Pop({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  return createPortal(<div className="modal-back" onClick={onClose}><div className="modal" onClick={e => e.stopPropagation()}>{children}</div></div>, document.body);
}

/** The switch on My day's clock card. `shift` changes when the person taps Start day or End day. */
export function LiveShare({ shift }: { shift: string }) {
  const [d, setD] = useState<any>(null);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => api('/api/ops/live/me').then(setD).catch(() => setD(null));
  useEffect(() => { load(); }, [shift]);
  useEffect(() => { const f = () => load(); addEventListener(EVT, f); addEventListener('live-sent', f); return () => { removeEventListener(EVT, f); removeEventListener('live-sent', f); }; }, []);
  if (!d || !d.linked) return null;
  async function set(on: boolean) {
    setBusy(true);
    try {
      if (on && navigator.geolocation) {
        // Ask the phone for permission now, so a "no" shows here instead of failing quietly later.
        const ok = await new Promise<boolean>(res => navigator.geolocation.getCurrentPosition(() => res(true), e => res(e.code !== e.PERMISSION_DENIED), { timeout: 15_000, maximumAge: 60_000 }));
        if (!ok) { toast(`Your phone blocked location for ${PRODUCT}. Allow it in the phone’s settings for this site, then try again.`); return; }
      }
      await api('/api/ops/live/me', { method: 'POST', json: { on } });
      toast(on ? 'Sharing your location until End day.' : 'Location sharing is off.');
      setAsk(false); liveChanged(); load();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  const box = { marginTop: 12, padding: '10px 12px', borderRadius: 10, border: '1px solid var(--rule-2)' } as const;
  if (d.demo) return <div className="small mute" style={box}>Live location: {d.demo}</div>;
  if (!d.onShift) return <div className="small mute" style={box}>Live location sharing can be turned on after you tap Start day. It is off unless you turn it on.</div>;
  return (
    <div style={box} className="live-share">
      {d.on ? (
        <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
          <div className="small"><span className="live-dot" aria-hidden="true" /> <b>Sharing your location</b> with the owner and schedulers until End day.{d.last ? ` Last sent ${d.last.local}.` : ' Waiting for the first fix.'}
            <div className="tiny mute">Only while {PRODUCT} is open on your screen.</div></div>
          <button className="btn ghost sm" disabled={busy} onClick={() => set(false)}>Turn off</button>
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
          <div className="small">Live location is <b>off</b>.<div className="tiny mute">Turn it on so the office can see where you are during this shift.</div></div>
          <button className="btn sm" disabled={busy} onClick={() => setAsk(true)}>Share my location</button>
        </div>
      )}
      {ask && <Pop onClose={() => setAsk(false)}>
        <div className="panel-h" style={{ padding: '14px 18px', borderBottom: '1px solid var(--rule-2)' }}><b>Share your location during this shift?</b></div>
        <div className="panel-b" style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.5, overflow: 'auto' }}>{d.notice}</div>
        <div className="row" style={{ padding: '12px 18px', gap: 8, justifyContent: 'flex-end', borderTop: '1px solid var(--rule-2)' }}>
          <button className="btn ghost" onClick={() => setAsk(false)}>Not now</button>
          <button className="btn" disabled={busy} onClick={() => set(true)}>{busy ? 'Turning on…' : 'Share until End day'}</button>
        </div>
      </Pop>}
    </div>
  );
}
