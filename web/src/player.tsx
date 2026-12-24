// A call recording or voicemail: play, pause, move along it, and the time. The sound is fetched on the first press, so a
// long list of calls loads nothing, and moving along works (the server sends the recording whole).
import { useEffect, useRef, useState } from 'react';
import { toastErr } from './ui';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export function Player({ src, seconds, label }: { src: string; seconds: number; label: string }) {
  const el = useRef<HTMLAudioElement | null>(null), url = useRef('');
  const [on, setOn] = useState(false), [busy, setBusy] = useState(false), [at, setAt] = useState(0), [len, setLen] = useState(seconds || 0);
  useEffect(() => () => { el.current?.pause(); if (url.current) URL.revokeObjectURL(url.current); }, []);
  async function press() {
    if (on) { el.current?.pause(); return; }
    if (!el.current) {
      setBusy(true);
      try {
        const r = await fetch(src, { headers: {} }); if (!r.ok) throw new Error(r.status === 404 ? 'This recording is no longer kept.' : 'The recording could not be opened. Try again.');
        url.current = URL.createObjectURL(await r.blob());
        const a = new Audio(url.current); el.current = a;
        a.onplay = () => setOn(true); a.onpause = () => setOn(false); a.ontimeupdate = () => setAt(a.currentTime); a.onended = () => { setOn(false); setAt(0); a.currentTime = 0; };
        a.onloadedmetadata = () => { if (Number.isFinite(a.duration)) setLen(a.duration); };
      } catch (e: any) { toastErr(e.message); setBusy(false); return; }
      setBusy(false);
    }
    el.current.play().catch(() => toastErr('This device could not play the recording.'));
  }
  return <div className="player" role="group" aria-label={label}>
    <button type="button" onClick={press} disabled={busy} aria-label={on ? 'Pause' : 'Play'}>{busy ? <span className="spinner light" /> : on ? <svg viewBox="0 0 12 12" fill="currentColor"><rect x="1.5" y="1" width="3" height="10" rx=".6" /><rect x="7.5" y="1" width="3" height="10" rx=".6" /></svg> : <svg viewBox="0 0 12 12" fill="currentColor"><path d="M2.5 1v10l8-5z" /></svg>}</button>
    <input type="range" min={0} max={Math.max(len, 1)} step={0.1} value={at} aria-label="Position" aria-valuetext={clock(at)} onChange={e => { const v = Number(e.target.value); setAt(v); if (el.current) el.current.currentTime = v; }} />
    <span>{clock(at)} / {clock(len)}</span>
  </div>;
}
