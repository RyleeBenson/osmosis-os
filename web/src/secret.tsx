// A password being typed: shown or hidden, open to a password manager and to pasting. For signing in; the vault has its own (pwme.tsx).
import { useEffect, useState, type ReactNode } from 'react';
import { SIGNIN_MIN, leaked, typed, weakSignIn } from '../../worker/src/password-rules';

const passwordHint = `Use ${SIGNIN_MIN} characters or more. Three or four words works well.`;
/** What Safari's own suggestion is asked to be; it is what it makes anyway, long enough for us. Others go by autocomplete alone. */
const SAFARI = { passwordrules: `minlength: ${SIGNIN_MIN}; required: lower; required: upper; required: digit; required: [-];` };
export function Secret({ id, label, value, set, auto, hint, focus }: { id: string; label: string; value: string; set: (s: string) => void; auto: 'current-password' | 'new-password'; hint?: ReactNode; focus?: boolean }) {
  const [show, setShow] = useState(false);
  return <div className="field"><label htmlFor={id}>{label}</label>
    <span className="pw-in"><input id={id} name={id} className="input" type={show ? 'text' : 'password'} value={value} onChange={e => set(e.target.value)} autoComplete={auto} {...(auto === 'new-password' ? SAFARI : {})} autoCapitalize="off" autoCorrect="off" spellCheck={false} required autoFocus={focus} aria-describedby={hint ? `${id}-hint` : undefined} />
      <button type="button" className="btn ghost sm" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span>
    {hint && <span className="tiny mute" id={`${id}-hint`}>{hint}</span>}</div>;
}
/** Why a new password won't do, or ''. The list of leaked ones is fetched only now, and the check never leaves this device. Without the list
 *  (no signal) the server still checks. */
export async function pickProblem(p: string, email: string, name = '') {
  const bad = weakSignIn(p, email, name); if (bad) return bad;
  const { LEAKED } = await import('../../worker/src/leaked').catch(() => ({ LEAKED: '' })); return leaked(p, LEAKED);
}
/** Choosing one: what is needed is said before they type, the count goes up as they do, and nothing is called wrong until it is long enough to judge. */
export function NewSecret({ id, label, value, set, email, name, focus }: { id: string; label: string; value: string; set: (s: string) => void; email: string; name?: string; focus?: boolean }) {
  const [said, setSaid] = useState<{ p: string; bad: string } | null>(null), n = [...typed(value)].length, long = n >= SIGNIN_MIN, now = long && said?.p === value ? said : null;
  useEffect(() => { if (!long) return; let off = false; const t = setTimeout(() => { pickProblem(value, email, name).then(bad => { if (!off) setSaid({ p: value, bad }); }); }, 350); return () => { off = true; clearTimeout(t); }; }, [value, email, name]);
  return <><Secret id={id} label={label} value={value} set={set} auto="new-password" focus={focus} hint={<span className="pw-need">
    <span role="status">{now ? now.bad ? <span className="pw-bad">{now.bad}</span> : 'That works.' : passwordHint}</span>{n > 0 && <span className="pw-count" aria-hidden="true">{long ? `${n}` : `${n} of ${SIGNIN_MIN}`}</span>}</span>} /><SomeWords use={set} /></>;
}
/** Six words picked at random on this device, for whoever would rather not think one up. Shown in full, because they have to keep it. */
function SomeWords({ use }: { use: (s: string) => void }) {
  const [made, setMade] = useState('');
  async function make() { const { phrase } = await import('./pwlock'), p = await phrase(); setMade(p); use(p); }
  return <div className="stack" style={{ gap: 4 }}>{made && <><b className="pw-made">{made}</b><span className="tiny mute">This is your password now. Write it down or save it in your browser before you go on.</span></>}
    <button type="button" className="linkish small" style={{ alignSelf: 'flex-start' }} onClick={() => { make().catch(() => {}); }}>{made ? 'Make another' : 'Make one for me'}</button></div>;
}
