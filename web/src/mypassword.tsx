// Settings > You: a password for signing in, for somebody who has only used the code so far, or a new one in place of the old.
import { useEffect, useState, type FormEvent } from 'react';
import { api } from './api';
import { toast, useSession } from './ui';
import { can, useMeta } from './ops';
import { NewSecret, Secret, pickProblem } from './secret';
import { SIGNIN_MIN, typed } from '../../worker/src/password-rules';
import { PRODUCT } from '../../worker/src/brand';

export function MyPassword() {
  const { user } = useSession(), { meta } = useMeta();
  const [d, setD] = useState<{ can: boolean; set_at: string | null } | null>(null), [open, setOpen] = useState(false), [byCode, setByCode] = useState(false), [sent, setSent] = useState(false);
  const [now, setNow] = useState(''), [next, setNext] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const load = () => api('/api/auth/password').then(setD).catch(() => setD(null));
  useEffect(() => { load(); }, []);
  if (!user || !d?.can) return null;
  const has = !!d.set_at, code6 = !has || byCode;
  const shut = () => { setOpen(false); setByCode(false); setSent(false); setNow(''); setNext(''); setCode(''); setError(''); };
  async function save(e: FormEvent) {
    e.preventDefault(); if (busy) return; const bad = await pickProblem(next, user!.email, user!.name);
    if (bad) { if ([...typed(next)].length < SIGNIN_MIN) setError(bad); document.getElementById('next-password')?.focus(); return; }
    setBusy(true); setError('');
    try {
      if (code6 && !sent) { await api('/api/auth/code', { method: 'POST', json: { email: user!.email } }).catch(e => { if (!/just sent/i.test(e.message)) throw e; }); setSent(true); return; }
      if (code6) await api('/api/auth/verify', { method: 'POST', json: { email: user!.email, code, password: next } });
      else await api('/api/auth/password', { method: 'PUT', json: { now, password: next } });
      toast(has ? 'Password changed. Your other devices are signed out.' : 'Password added. You can sign in with it now.'); shut(); load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="stack" style={{ gap: 6 }} id="my-password">
      <div className="mute">Password</div>
      {!open ? <div className="row wrap" style={{ gap: 8 }}>
        <span style={{ flex: '1 1 200px' }}>{has ? `Added ${new Date(d.set_at!).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}. A code from your email works too.` : 'None. You sign in with a code we email you.'}</span>
        <button className="btn ghost sm" onClick={() => setOpen(true)}>{has ? 'Change it' : 'Add a password'}</button>
      </div> : <form className="note-box stack small" style={{ gap: 10 }} onSubmit={save}>
        <span>{has ? 'Changing it signs out your other devices and any AI app you connected.' : `For signing in to ${PRODUCT} without waiting for a code.`}{can(meta, 'passwords') ? ' It is separate from your vault password, which we can’t reset.' : ''}</span>
        <input type="email" name="email" autoComplete="username" value={user.email} readOnly hidden />
        {!sent && !code6 && <><Secret id="now-password" label="Your password now" value={now} set={setNow} auto="current-password" focus /><button type="button" className="linkish" style={{ alignSelf: 'flex-start' }} onClick={() => { setByCode(true); setError(''); }}>Forgot it? Use a code from your email</button></>}
        {!sent && <NewSecret id="next-password" label="New password" value={next} set={s => { setNext(s); setError(''); }} email={user.email} name={user.name} focus={code6} />}
        {sent && <div className="field"><label htmlFor="password-code">We sent a 6-digit code to {user.email}</label><input id="password-code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus style={{ maxWidth: 160 }} /></div>}
        {error && <div className="err" role="alert">{error}</div>}
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" disabled={busy || !next || (sent && code.length !== 6)}>{busy ? 'One moment…' : code6 && !sent ? 'Email me a code' : 'Save password'}</button>
          <button type="button" className="btn ghost sm" onClick={shut} disabled={busy}>Cancel</button>
        </div>
      </form>}
    </div>
  );
}
