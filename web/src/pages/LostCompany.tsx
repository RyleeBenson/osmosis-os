// Signed in, but the company this tab was in is not theirs any more: an owner took them off it, or it was closed. Every
// request that names it is refused (worker/src/ops/tenant.ts), so this stands in for the whole screen until they pick
// another company. Nothing is opened for them: what they were typing was for the one they lost.
import { useEffect, useState } from 'react';
import { api, setCompany } from '../api';

interface Co { id: string; name: string }
export default function LostCompany({ name }: { name?: string }) {
  const [list, setList] = useState<Co[] | null>(null);
  const load = () => { setList(null); api<{ companies: Co[] }>('/api/me/companies').then(d => setList(d.companies)).catch(() => setList([])); };
  useEffect(() => { document.title = 'No access to this company'; try { localStorage.removeItem('viewAs'); } catch { /* storage blocked */ } load(); }, []);
  return (
    <div className="auth-form" style={{ minHeight: '100dvh' }}><div className="box stack" role="alert">
      <img src="/logo.svg" alt="" style={{ width: 48, height: 48, borderRadius: 10 }} />
      <h1 style={{ fontSize: 24, margin: 0, overflowWrap: 'anywhere' }}>You no longer have access to {name || 'this company'}</h1>
      <p className="mute" style={{ margin: 0 }}>Anything you had not saved was not kept. If this is a mistake, ask an owner there to add you again.</p>
      {list === null ? <p className="mute small" style={{ margin: 0 }}>Looking for your other companies…</p> : <>
        {list.map(c => <button key={c.id} className="btn" style={{ width: '100%', height: 'auto', minHeight: 44, padding: '10px 16px', whiteSpace: 'normal', overflowWrap: 'anywhere' }} onClick={() => setCompany(c.id)}>Open {c.name}</button>)}
        {!list.length && <button className="btn" style={{ width: '100%', minHeight: 44 }} onClick={() => setCompany('')}>Continue</button>}
      </>}
      <button className="btn ghost" style={{ width: '100%', minHeight: 44 }} onClick={async () => { await api('/api/auth/signout', { method: 'POST' }).catch(() => {}); location.href = '/'; }}>Sign out</button>
    </div></div>
  );
}
