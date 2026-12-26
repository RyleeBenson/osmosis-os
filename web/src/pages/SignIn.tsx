import { useState } from 'react';
import { api } from '../api';
import { useSession } from '../ui';
import { AuthArt } from '../authart';
import { PRODUCT } from '../../../worker/src/brand';

export default function SignIn() {
  const { setUser } = useSession();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [f, setF] = useState({ email: '', name: '', company: '', phone: '', code: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inLog, setInLog] = useState(false);   // no email service on this server: the code is in its log
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function sendCode(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api('/api/auth/code', { method: 'POST', json: { email: f.email } }); setInLog(!!r.inLog); setStep('code'); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const d = await api('/api/auth/verify', { method: 'POST', json: f }); setUser(d.user); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <AuthArt step={step === 'code' ? 1 : undefined} />
      <section className="auth-form">
        <div className="box">
          {step === 'email' ? (
            <form className="stack" onSubmit={sendCode} style={{ gap: 14 }}>
              <div className="auth-h"><h1>Sign in to {PRODUCT}</h1><p>New here? The same email makes your account.</p></div>
              <div className="field"><label htmlFor="email">Work email</label><input id="email" className="input" type="email" autoComplete="email" inputMode="email" required value={f.email} onChange={set('email')} autoFocus /></div>
              {error && <div className="err">{error}</div>}
              <button className="btn block" disabled={busy}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Sending</> : 'Get a sign-in code'}</button>
              <p className="auth-note">No password. You get a 6-digit code instead.</p>
              <a className="btn ghost block" href="/try">Look around the sample company first</a>
            </form>
          ) : (
            <form className="stack" onSubmit={verify} style={{ gap: 14 }}>
              <div className="auth-h"><h1>{inLog ? 'Your code is in the server log' : 'Check your email'}</h1><p>{inLog ? <>This server has no email set up yet, so the code for <b>{f.email}</b> was printed where the server runs. With Docker, run <code>docker compose logs app</code> to see it. </> : <>We sent a code to <b>{f.email}</b>. </>}It's good for 10 minutes.</p></div>
              <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" required value={f.code} onChange={e => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} autoFocus aria-label="6-digit code" />
              {error && <div className="err">{error}</div>}
              <button className="btn block" disabled={busy || f.code.length !== 6}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Checking</> : 'Sign in'}</button>
              <button type="button" className="btn ghost block" onClick={() => { setStep('email'); setF({ ...f, code: '' }); }}>Use a different email</button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
