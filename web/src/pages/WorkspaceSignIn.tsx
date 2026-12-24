// A company's own sign-in page, /w/<slug> (private workspaces such as the large-project demo, 2026-12-07). It shows
// only the company's name: no sign-up fields, no demo, no links out. The server answers only for companies whose
// settings turn the page on (settings.landing). Signing in here opens that company, not whichever one comes first.
import { useEffect, useState } from 'react';
import { api, rememberCompany } from '../api';
import { useSession } from '../ui';

export default function WorkspaceSignIn({ slug }: { slug: string }) {
  const { user, setUser } = useSession();
  const [co, setCo] = useState<{ id: string; name: string } | null | false>(null);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(''); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    api(`/api/workspace/${encodeURIComponent(slug)}`).then(d => {
      setCo(d); rememberCompany(d.id);
      document.title = `${d.name} · Sign in`;
      if (user) location.replace('/');
    }).catch(() => setCo(false));
  }, [slug]);
  async function sendCode(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/api/auth/code', { method: 'POST', json: { email } }); setStep('code'); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const d = await api('/api/auth/verify', { method: 'POST', json: { email, code } }); setUser(d.user); location.replace('/'); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  if (co === null) return null;
  if (co === false) return <div className="auth"><section className="auth-form" style={{ flex: 1 }}><div className="box"><h1 style={{ fontSize: 24 }}>This sign-in page isn't available</h1><p className="mute">Check the address with whoever sent it to you.</p></div></section></div>;
  const initials = co.name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  return (
    <div className="auth ws-auth">
      <section className="auth-art">
        <div className="row" style={{ gap: 10, position: 'relative' }}><span className="ws-mark" aria-hidden="true">{initials}</span><b>{co.name}</b></div>
        <div style={{ position: 'relative' }}>
          <div className="eyebrow" style={{ color: '#D3D9FB' }}>Operations</div>
          <h1 style={{ marginTop: 10 }}>{co.name}</h1>
          <ul>
            <li><span><b>Projects.</b> What each shift needs against who is on it, and the budget against what is spent.</span></li>
            <li><span><b>Master tickets.</b> Every shift's people, units, rentals and extras, checked against the plan.</span></li>
            <li><span><b>One approval path.</b> The supervisor checks, dispatch reviews, the office approves the rates.</span></li>
          </ul>
        </div>
        <div className="tiny" style={{ color: '#8f8775', position: 'relative' }}>Private workspace · stored in Canada</div>
      </section>
      <section className="auth-form">
        <div className="box">
          {step === 'email' ? (
            <form className="stack" onSubmit={sendCode} style={{ gap: 14 }}>
              <div><h1 style={{ fontSize: 26 }}>Sign in</h1><p className="mute" style={{ margin: '6px 0 0' }}>No password. We email you a 6-digit code.</p></div>
              <div className="field"><label htmlFor="ws-email">Work email</label><input id="ws-email" className="input" type="email" autoComplete="email" inputMode="email" required value={email} onChange={e => setEmail(e.target.value)} autoFocus /></div>
              {error && <div className="err">{error}</div>}
              <button className="btn block" disabled={busy}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Sending</> : 'Email me a code'}</button>
              <p className="tiny faint" style={{ margin: 0 }}>Only people {co.name} has added can open this workspace.</p>
            </form>
          ) : (
            <form className="stack" onSubmit={verify} style={{ gap: 14 }}>
              <div><h1 style={{ fontSize: 26 }}>Check your email</h1><p className="mute" style={{ margin: '6px 0 0' }}>We sent a code to <b>{email}</b>. It's good for 10 minutes.</p></div>
              <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" required value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus aria-label="6-digit code" />
              {error && <div className="err">{error}</div>}
              <button className="btn block" disabled={busy || code.length !== 6}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Checking</> : 'Sign in'}</button>
              <button type="button" className="btn ghost block" onClick={() => { setStep('email'); setCode(''); }}>Use a different email</button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
