// The steps of signing in, on the app's own front page (SignIn.tsx) and on a company's (WorkspaceSignIn.tsx): a code by email, or a password.
// Everything happens at the address they came to, so somebody sent here by another app (/allow-ai) carries on from there.
// A password is held by this page only until the code from the email is typed: nothing is kept for an email nobody has proven.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { cameFrom, putFrom } from './camefrom';
import { api, type User } from './api';
import { NewSecret, Secret, pickProblem } from './secret';
import { SIGNIN_MIN, typed } from '../../worker/src/password-rules';

/** email: the front page. password: they have one. create, forgot: they are choosing one, and prove the email with a code next. */
type Step = 'email' | 'password' | 'create' | 'forgot' | 'code';
type Way = 'create' | 'forgot';
/** The email a code went to, kept on this device while the code is good. Reading it means leaving for the mail app, and a phone may close
 *  this page meanwhile: they come back to the code, not to the start (2026-12-27). Never the password: they are asked for it again. */
interface Sent { email: string; at: number; from?: string; way?: Way }
const SENT = 'sr-code-sent', WAY = 'sr-signin-way', GOOD_MS = 10 * 60_000, AGAIN_MS = 60_000;
const sentTo = (): Sent | null => { try { const x = JSON.parse(localStorage.getItem(SENT) || 'null'); return x?.email && Date.now() - x.at < GOOD_MS ? x : null; } catch { return null; } };
const keepSent = (x: Sent | null) => { try { x ? localStorage.setItem(SENT, JSON.stringify(x)) : localStorage.removeItem(SENT); } catch { /* private mode */ } };
/** How they last signed in here, so somebody with a password starts at the password. */
const lastWay = () => { try { return localStorage.getItem(WAY) === 'password'; } catch { return false; } };
const keepWay = (pw: boolean) => { try { pw ? localStorage.setItem(WAY, 'password') : localStorage.removeItem(WAY); } catch { /* private mode */ } };

export function SignInSteps({ title, lead, note, foot, onStep, onIn }: { title: string; lead: ReactNode; note: ReactNode; foot?: ReactNode; onStep?: (s: Step) => void; onIn: (u: User) => void }) {
  const [was] = useState(() => { const x = sentTo(); if (x) putFrom(x.from); return x; }), [step, setStep] = useState<Step>(was ? 'code' : lastWay() ? 'password' : 'email');
  const [way, setWay] = useState<Way | undefined>(was?.way), [email, setEmail] = useState(was?.email ?? ''), [pw, setPw] = useState(''), [code, setCode] = useState('');
  const [at, setAt] = useState(was?.at ?? 0), [now, setNow] = useState(Date.now()), [again, setAgain] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [lost, setLost] = useState(!!was?.way), [inLog, setInLog] = useState(false);   // no email service on this server: the code is printed in the server log
  useEffect(() => { if (step !== 'code') return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [step, at]);
  useEffect(() => { onStep?.(step); }, [step]);
  const left = Math.ceil((at + AGAIN_MS - now) / 1000);
  const go = (s: Step) => { setStep(s); setError(''); setCode(''); setAgain(false); if (s !== 'code') { setPw(''); setLost(false); setWay(s === 'create' || s === 'forgot' ? s : undefined); } };

  /** One that won't do. Once it is long enough the box itself says why, so it isn't said twice. */
  async function unfit() { const bad = way ? await pickProblem(pw, email) : ''; if (bad) { if ([...typed(pw)].length < SIGNIN_MIN) setError(bad); document.getElementById('new-password')?.focus(); } return !!bad; }
  async function sendCode(e?: FormEvent) {
    e?.preventDefault(); if (busy) return;
    if (step !== 'code' && await unfit()) return;
    setBusy(true); setError(''); setAgain(false);
    const sent = () => { const t = Date.now(); keepSent({ email, at: t, from: cameFrom(), ...(way ? { way } : {}) }); setAt(t); setStep('code'); };
    try { const r = await api('/api/auth/code', { method: 'POST', json: { email, from: cameFrom() } }); setInLog(!!r?.inLog); if (step === 'code') { setAgain(true); setCode(''); } sent(); }
    // One went to this address a moment ago: it still works, so ask for it instead of making them wait.
    catch (err) { if (/just sent/i.test((err as Error).message) && step !== 'code') sent(); else setError((err as Error).message); } finally { setBusy(false); }
  }
  async function verify(code: string) {
    if (busy) return; if (way && lost && await unfit()) return;
    setBusy(true); setError('');
    try { const d = await api('/api/auth/verify', { method: 'POST', json: { email, code, from: cameFrom(), ...(way ? { password: pw } : {}) } }); keepSent(null); keepWay(!!way); onIn(d.user); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function enter(e: FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { const d = await api('/api/auth/password', { method: 'POST', json: { email, password: pw } }); keepSent(null); keepWay(true); onIn(d.user); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  const head = (h: string, p?: ReactNode) => <div className="auth-h"><h1>{h}</h1>{p && <p>{p}</p>}</div>;
  const mail = <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" className="input" type="email" autoComplete={step === 'email' ? 'email' : 'username'} inputMode="email" required value={email} onChange={e => setEmail(e.target.value)} autoFocus={!email} /></div>;
  const wrong = error && <div className="err" role="alert">{error}</div>;
  const press = (what: string, doing: string, off = false) => <button className="btn block" disabled={busy || off}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />{doing}</> : what}</button>;
  const link = (what: string, s: Step) => <button type="button" className="linkish" onClick={() => go(s)}>{what}</button>;
  const typing = (s: string) => { setPw(s); setError(''); };
  const choose = <NewSecret id="new-password" label={way === 'forgot' ? 'New password' : 'Password'} value={pw} set={typing} email={email} focus={!!email && !lost} />;

  if (step === 'email') return (
    <form className="stack" onSubmit={sendCode} style={{ gap: 14 }}>
      {head(title, lead)}{mail}{wrong}
      {press('Email me a code', 'Sending')}
      <button type="button" className="btn ghost block" onClick={() => go('create')}>Create an account with a password</button>
      <div className="auth-again"><span className="auth-has">Have a password? {link('Sign in with it', 'password')}</span></div>
      <p className="auth-note">{note}</p>
      {foot}
    </form>);
  if (step === 'password') return (
    <form className="stack" onSubmit={enter} style={{ gap: 14 }}>
      {head('Sign in')}{mail}
      <Secret id="password" label="Password" value={pw} set={setPw} auto="current-password" focus={!!email} />
      {wrong}{press('Sign in', 'Signing in')}
      <div className="auth-again">{link('Forgot it?', 'forgot')}{link('Email me a code instead', 'email')}</div>
      <p className="auth-note">New here? {link('Create an account', 'create')}</p>
    </form>);
  if (step === 'create' || step === 'forgot') return (
    <form className="stack" onSubmit={sendCode} style={{ gap: 14 }}>
      {step === 'create' ? head('Create an account', 'We email you a 6-digit code once, to check the address is yours. After that, your email and password sign you in.') : head('Set a new password', 'We email you a 6-digit code to check it’s you. Changing it signs out your other devices.')}
      {mail}{choose}{wrong}{press('Email me a code', 'Sending')}
      <div className="auth-again">{link(step === 'create' ? 'I have a password' : 'Back to sign in', 'password')}{link('Use a code instead', 'email')}</div>
    </form>);
  return (
    <form className="stack" onSubmit={e => { e.preventDefault(); verify(code); }} style={{ gap: 14 }}>
      {head(inLog ? 'Your code is in the server log' : 'Check your email', inLog ? <>This server has no email set up yet, so the code for <b>{email}</b> was printed where the server runs. With Docker, run <code>docker compose logs app</code> to see it. It's good for 10 minutes.</> : <>{again ? 'A new code is on its way to' : 'We sent a 6-digit code to'} <b>{email}</b>. It's good for 10 minutes. Not there? Look in junk mail.</>)}
      <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" required value={code} onChange={e => { const c = e.target.value.replace(/\D/g, ''); setCode(c); if (c.length === 6 && c !== code && !lost) verify(c); }} autoFocus aria-label="6-digit code" />
      {way && lost && <><p className="auth-note">Choose your password again. We don’t keep it until your email is checked.</p><input type="email" name="email" autoComplete="username" value={email} readOnly hidden />{choose}</>}
      {wrong}
      {press(way === 'create' ? 'Create my account' : way === 'forgot' ? 'Save and sign in' : 'Sign in', 'Checking', code.length !== 6 || (!!way && !pw))}
      <div className="auth-again"><button type="button" className="linkish" disabled={busy || left > 0} onClick={() => sendCode()}>{left > 0 ? `Send it again in ${left} s` : 'Send it again'}</button><button type="button" className="linkish" onClick={() => { keepSent(null); go(way ?? 'email'); }}>Use a different email</button></div>
    </form>);
}
