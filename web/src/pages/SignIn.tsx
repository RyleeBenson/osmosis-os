import { useState } from 'react';
import { api } from '../api';
import { useSession } from '../ui';
import { AuthArt } from '../authart';
import { savedFree } from './SetUpCompany';
import { PRODUCT } from '../../../worker/src/brand';

const DEMO_HOST = location.hostname.startsWith('demo.') || location.hostname === 'localhost';

export default function SignIn() {
  const { setUser } = useSession();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [f, setF] = useState({ email: '', name: '', company: '', phone: '', code: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function sendCode(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/api/auth/code', { method: 'POST', json: { email: f.email } }); setStep('code'); }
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
              <div className="auth-h"><h1>Try {PRODUCT} free</h1><p>{savedFree() ? '' : 'The first 3 days are free. '}Already on {PRODUCT}? The same email signs you in.</p></div>
              <div className="field"><label htmlFor="email">Work email</label><input id="email" className="input" type="email" autoComplete="email" inputMode="email" required value={f.email} onChange={set('email')} autoFocus /></div>
              {error && <div className="err">{error}</div>}
              <button className="btn block" disabled={busy}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />Sending</> : 'Email me a code'}</button>
              <p className="auth-note">No password. We email you a 6-digit code.{savedFree() ? '' : ' Each person is $29, $129 or $399 a month, by their AI tier.'}</p>
              {DEMO_HOST && <a className="btn ghost block" href="/try">Just looking? Try the demo, no sign-up</a>}
            </form>
          ) : (
            <form className="stack" onSubmit={verify} style={{ gap: 14 }}>
              <div className="auth-h"><h1>Check your email</h1><p>We sent a code to <b>{f.email}</b>. It's good for 10 minutes.</p></div>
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
