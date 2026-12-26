// Signed in, but not part of a company yet: name the company, put a card on Stripe's page, and come back to a
// workspace (worker/src/signup.ts). While paying by card isn't open the request waits for Service Road, and this says so.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { AuthArt } from '../authart';
import { PRODUCT } from '../../../worker/src/brand';

export { INDUSTRIES } from '../../../worker/src/ops/words';
export const TIMEZONES: [string, string][] = [
  ['America/Edmonton', 'Mountain (Alberta)'], ['America/Vancouver', 'Pacific (BC)'], ['America/Regina', 'Saskatchewan'],
  ['America/Winnipeg', 'Central (Manitoba)'], ['America/Toronto', 'Eastern (Ontario, Quebec)'], ['America/Halifax', 'Atlantic'],
  ['America/St_Johns', 'Newfoundland'], ['America/Whitehorse', 'Yukon'], ['America/Yellowknife', 'Northwest Territories'],
];

export interface NoCompany { email: string; name: string; company: string; request: { id: string; company: string; status: 'open' | 'granted' | 'declined'; created_at: string; checkout_id?: string } | null; pay?: boolean; free?: string[]; prices?: { crew: number; staff: number; lead: number }; offer?: { days: number; percent: number; through: string } }

/** The plan a person trials (Rylee, 2026-12-21): any of the three. The website links app.serviceroad.ca/?plan=starter (or pro, max);
 *  it is kept on this device through the email-code sign-in, and can be changed here before the card. */
export type Seat = 'crew' | 'staff' | 'lead';
const PLANS: { seat: Seat; name: string; ai: string }[] = [
  { seat: 'crew', name: 'Starter', ai: 'Fast AI' }, { seat: 'staff', name: 'Pro', ai: 'Stronger AI' }, { seat: 'lead', name: 'Max', ai: 'Strongest AI' },
];
const PLAN_KEY = 'sr-plan';
const planOf = (v: string | null): Seat | null => PLANS.find(p => p.seat === v || p.name.toLowerCase() === String(v ?? '').toLowerCase())?.seat ?? null;
/** Called once at start-up, before sign-in: a ?plan= from the website is remembered. */
export function rememberPlan() {
  try { const q = new URLSearchParams(location.search).get('plan'), k = q === 'free' ? 'free' : planOf(q); if (k) localStorage.setItem(PLAN_KEY, k); } catch { /* private mode */ }
}
/** They came from a "free account" link (?plan=free on serviceroad.ca). Whether there is one to give is still the server's to say (info.free). */
export const savedFree = () => { try { return localStorage.getItem(PLAN_KEY) === 'free'; } catch { return false; } };
const savedPlan = (): Seat | null => { try { return planOf(localStorage.getItem(PLAN_KEY)); } catch { return null; } };

/** The time zone this device is in. */
const here = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
/** Every time zone, this device's first. */
const ZONES = (() => { let all: string[] = []; try { all = Intl.supportedValuesOf('timeZone'); } catch { all = TIMEZONES.map(([z]) => z); } return [...new Set([here(), 'UTC', ...all])]; })();

export default function SetUpCompany({ info }: { info: NoCompany }) {
  const [req, setReq] = useState(info.request);
  const [f, setF] = useState({ name: info.name || '', company: info.request?.company || info.company || '', timezone: here(), phone: '', message: '' });
  const [plan, setPlan] = useState<Seat | null>(savedPlan), [free, setFree] = useState(() => !!info.free && (!info.pay || savedFree()));
  const [editing, setEditing] = useState(!info.request || info.request.status !== 'open' || !!info.pay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Back from Stripe, or opening Ops again after closing that tab: ask until the workspace is there.
  const [back] = useState(() => new URLSearchParams(location.search).get('signup') ?? '');
  const [making, setMaking] = useState(back === 'paid');
  useEffect(() => {
    if (back) history.replaceState(null, '', '/');
    if (back !== 'paid' && !info.request?.checkout_id) return;
    let on = true;
    (async () => {
      for (let i = 0; on && i < (back === 'paid' ? 15 : 1); i++) {
        const r = await api('/api/signup/finish', { method: 'POST' }).catch(() => null);
        if (r?.company) { location.href = '/setup'; return; }
        await new Promise(ok => setTimeout(ok, 2000));
      }
      if (on && back === 'paid') { setMaking(false); setError('Stripe hasn’t confirmed your card yet. Wait a minute and refresh this page. You won’t be charged twice. Questions: ask at serviceroad.ca/#contact.'); }
    })();
    return () => { on = false; };
  }, []);
  const p = info.prices, o = info.offer, chosen = PLANS.find(x => x.seat === plan), full = plan && p ? p[plan] : 0, half = Math.round(full * (100 - (o?.percent ?? 0))) / 100;
  const first = new Date(Date.now() + (o?.days ?? 0) * 86400_000).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' });
  const line = (label: string, amount: number, now = false) => <div className={`rc-line ${now ? 'now' : ''}`}><span>{label}</span><b>${amount % 1 ? amount.toFixed(2) : amount}</b></div>;
  const signOut = async () => { await api('/api/auth/signout', { method: 'POST' }); location.href = '/'; };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (info.pay && !plan && !free) { setError('Pick the plan you want to try: Starter, Pro or Max.'); document.getElementById('plan-crew')?.focus(); return; }
    setBusy(true); setError('');
    try { const r = await api('/api/signup/request', { method: 'POST', json: { ...f, ...(free ? { free: true } : plan ? { seat: plan } : {}), agree: true } }); if (r.company) { location.href = '/setup'; return; } if (r.pay) { location.href = r.pay; return; } setReq(r.request); setEditing(false); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <AuthArt step={2} {...(free ? { last: 'Start using it' } : {})} />
    <div className="auth-form">
      <div className="box stack" style={{ gap: 14 }}>
        {making ? (
          <div role="status" className="auth-h"><h1>Making your workspace</h1><p><span className="spinner" style={{ marginRight: 8 }} />Checking your card with Stripe. This takes a few seconds.</p></div>
        ) : req?.status === 'open' && !editing && !info.pay ? (
          <>
            <div className="auth-h"><h1>We have your details for {req.company}.</h1>
              <p>Service Road opens this one by hand and will email <b>{info.email}</b>. Nothing has been charged. Questions: <a href="https://serviceroad.ca/#contact" target="_blank" rel="noreferrer">ask at serviceroad.ca</a>.</p></div>
            <button className="btn ghost block" onClick={() => setEditing(true)}>Change the details</button>
          </>
        ) : (
          <form className="stack" onSubmit={submit} style={{ gap: 14 }}>
            <div className="auth-h"><h1>Name your workspace</h1>
              <p>{free ? 'Your workspace opens right away.' : info.pay ? `Add your card on the next page and your workspace opens. ${o?.days ? `The first ${o.days} days are free.` : ''}` : 'Paying by card opens soon. Leave your details and we’ll email you.'} Signed in as <b>{info.email}</b>.</p></div>
            {req?.status === 'declined' && <div className="err">Your last request wasn't approved. Questions: <a href="https://serviceroad.ca/#contact" target="_blank" rel="noreferrer">ask at serviceroad.ca</a>.</div>}
            <div className="field"><label htmlFor="co">Company name</label><input id="co" className="input" required minLength={2} maxLength={80} autoComplete="organization" autoFocus value={f.company} onChange={e => setF({ ...f, company: e.target.value })} /></div>
            <div className="field"><label htmlFor="nm">Your name</label><input id="nm" className="input" required maxLength={80} autoComplete="name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="tz">Time zone</label><select id="tz" className="select" value={f.timezone} onChange={e => setF({ ...f, timezone: e.target.value })}>{ZONES.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></div>
            {(p && info.pay || info.free) && <fieldset className="plan-pick">
              <legend>{info.free ? 'How to start' : `Plan to try${o?.days ? `, free for ${o.days} days` : ''}`}</legend>
              {p && info.pay && <div className="plan-opts" role="radiogroup" aria-label="Plan to try">
                {PLANS.map(x => <label key={x.seat} className={`plan-opt ${!free && plan === x.seat ? 'on' : ''}`}>
                  <input type="radio" id={`plan-${x.seat}`} name="plan" value={x.seat} checked={!free && plan === x.seat} onChange={() => { setPlan(x.seat); setFree(false); setError(''); try { localStorage.setItem(PLAN_KEY, x.seat); } catch { /* private mode */ } }} />
                  <b>{x.name}</b><span className="plan-n">${p[x.seat]}<small> a month</small></span><span className="plan-ai">{x.ai}</span>
                </label>)}
              </div>}
              {info.free && <label className={`plan-opt free ${free ? 'on' : ''}`}><input type="radio" id="plan-free" name="plan" value="free" checked={free} onChange={() => { setFree(true); setError(''); try { localStorage.setItem(PLAN_KEY, 'free'); } catch { /* private mode */ } }} /><b>Your own server</b><span className="plan-ai">{info.free.join('. ')}.</span></label>}
              {!free && <span className="tiny mute">Every plan gets the whole workspace, and setup and building use our strongest AI on all three. The plan decides which AI answers your everyday questions. Change it any time.</span>}
            </fieldset>}
            {!free && p && (!info.pay || chosen) && <div className="receipt">
              {info.pay && line(`Today, for ${o?.days} days`, 0, true)}
              {info.pay && half < full && line(`${first}, first month at half price`, half)}
              {line(info.pay ? half < full ? 'Each month after that' : `From ${first}, each month` : 'Each month', info.pay ? full : p.crew)}
              <span className="rc-note">{chosen ? `You're on ${chosen.name}, $${p[chosen.seat]} a month, and pay only for the people on your team.` : `From $${p.crew} a person a month.`} Anyone you add can be on any plan, whatever their role: Starter ${p.crew}, Pro ${p.staff}, Max ${p.lead} each a month{info.pay && half < full ? ', half price in your first month too' : ''}. Canadian dollars.{info.pay && half < full && o?.through ? ` The half-price month is for sign-ups through ${o.through}.` : ''}</span>
            </div>}
            {error && <div className="err">{error}</div>}
            {back === 'back' && !error && <div className="small mute">Nothing was charged. Your workspace opens once your card is added.</div>}
            {!free && <p className="small" style={{ margin: 0 }}><b>Heads up:</b> you can cancel any time in Settings, under Plan and workspace.{info.pay ? ` Cancel before ${first} and you pay nothing.` : ''}</p>}
            <button className="btn block" disabled={busy}>{busy ? <><span className="spinner light" style={{ marginRight: 6 }} />{free ? 'Making your workspace' : info.pay ? 'Opening Stripe' : 'Sending'}</> : free ? 'Create my workspace' : info.pay ? chosen ? 'Start my free trial' : 'Continue to your card' : 'Send my details'}</button>
            {!free && <p className="tiny mute" style={{ margin: 0 }}>By continuing you agree to the <a href="https://serviceroad.ca/terms" target="_blank" rel="noreferrer">terms</a> and <a href="https://serviceroad.ca/privacy" target="_blank" rel="noreferrer">privacy policy</a>.</p>}
            <p className="tiny mute" style={{ margin: 0 }}>Does your company already use {PRODUCT}? Ask the owner to add {info.email} to the team instead, then sign in again.</p>
            {req?.status === 'open' && !info.pay && <button type="button" className="btn ghost block" onClick={() => setEditing(false)}>Cancel</button>}
          </form>
        )}
        <button className="btn ghost block" onClick={signOut}>Sign out</button>
      </div>
    </div>
    </div>
  );
}
