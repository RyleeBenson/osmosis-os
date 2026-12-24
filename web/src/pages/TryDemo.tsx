import { BigMark, Wordmark } from '../mark';
// demo.serviceroad.ca/try: look around the made-up Fairmeasure Instruments with no sign-up (Northbound before 2026-12-18:
// Rylee, nothing oilfield on public surfaces). The company itself is the one marked guestDemo (worker/src/ops/guestco.ts).
// Picks a role, starts a read-only guest session (worker/src/guest.ts), then opens the app.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

const ROLES = [
  { id: 'owner', title: 'Owner', line: `Home, money, profit by job, reports and Ask ${AGENT}.`, start: '/home' },
  { id: 'dispatcher', title: 'Dispatcher', line: 'The board, crews, trucks and today’s jobs.', start: '/board' },
  { id: 'sales', title: 'Sales', line: 'The pipeline, follow-ups and quotes.', start: '/sales/pipeline' },
  { id: 'office', title: 'Office', line: 'Field tickets, invoices, timesheets and the inbox.', start: '/tickets' },
  { id: 'field', title: 'Technician, on a phone', line: 'My day, the clock, hazard assessments and service tickets.', start: '/sheets' },
  { id: 'customer', title: 'Customer', line: 'Their jobs, who’s coming, tickets to approve and invoices.', start: '/portal' },
] as const;

export default function TryDemo() {
  // The client's own domain doesn't host the demo (the server redirects too; this covers in-app navigation).
  if (location.hostname.startsWith('solutions.')) { location.replace('https://demo.serviceroad.ca/try'); return null; }
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const errRef = useRef<HTMLDivElement>(null);
  // The message sits under six role cards, below the fold on a laptop; bring it into view so the click doesn't look dead.
  useEffect(() => { if (error) errRef.current?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [error]);
  const [company, setCompany] = useState('');
  // Try the setup assistant: a practice company of the visitor's own (worker/src/sandbox.ts), opened at /setup.
  async function sandbox(e: FormEvent) {
    e.preventDefault(); setBusy('sandbox'); setError('');
    try {
      localStorage.removeItem('viewAs'); localStorage.setItem('installHint', 'no');
      await api('/api/try/sandbox', { method: 'POST', json: { company } });
      // They came to try the assistant: open the conversation, not the start screen's three choices.
      await api('/api/ops/wizard/choice', { method: 'POST', json: { choice: 'assistant' } });
      location.href = '/setup';
    } catch (err) { setError((err as Error).message); setBusy(''); }
  }
  async function start(role: typeof ROLES[number]) {
    setBusy(role.id); setError('');
    try {
      localStorage.removeItem('viewAs'); localStorage.setItem('installHint', 'no');
      await api('/api/try', { method: 'POST', json: { role: role.id } });
      location.href = role.id === 'customer' ? '/' : role.start;
    } catch (e) { setError((e as Error).message); setBusy(''); }
  }
  return (
    <div className="auth try">
      <section className="auth-art">
        <BigMark />
        <div className="auth-brand"><Wordmark height={26} /></div>
        <div style={{ position: 'relative' }}>
          <div className="eyebrow" style={{ color: '#D3D9FB' }}>Live demo · no sign-up</div>
          <h1 style={{ marginTop: 10 }}>Look around a whole company.</h1>
          <ul>
            <li><span><b>Fairmeasure Instruments is made up.</b> It calibrates, repairs and rents scales and instruments. The app is real.</span></li>
            <li><span><b>Dates move to today</b> every night, so the board, tickets and inbox are always current.</span></li>
            <li><span><b>The demo is read-only.</b> Open anything your role allows. Nothing you click there is saved or sent.</span></li>
          </ul>
        </div>
        <div className="tiny" style={{ color: '#C3CAF7', position: 'relative' }}>Built by Service Road · serviceroad.ca</div>
      </section>
      <section className="auth-form">
        <div className="box stack" style={{ gap: 14 }}>
          <form className="try-sandbox stack" onSubmit={sandbox}>
            <div><h1 style={{ fontSize: 24 }}>Set up your own company</h1>
              <p className="mute" style={{ margin: '6px 0 0' }}>Tell {AGENT} what you do, or upload a list or rate sheet. It drafts your lists, people, customers and rates, and you check each part before it goes in.</p></div>
            <div className="field"><label htmlFor="try-co">Company name (optional)</label>
              <div className="try-sandbox-row"><input id="try-co" className="input" value={company} maxLength={60} autoComplete="organization" placeholder="My company" onChange={e => setCompany(e.target.value)} disabled={!!busy} />
                <button className="btn" type="submit" disabled={!!busy}>{busy === 'sandbox' ? <><span className="spinner" /> Setting up</> : 'Start setup'}</button></div></div>
            <p className="tiny faint" style={{ margin: 0 }}>A practice workspace just for you. Nothing is emailed or texted, and it is wiped after a day.</p>
          </form>
          <div><h2 style={{ fontSize: 18, margin: '4px 0 0' }}>Or look around Fairmeasure as</h2><p className="mute" style={{ margin: '4px 0 0' }}>Each role sees only what it should. Switch any time from here.</p></div>
          <div className="stack try-roles" style={{ gap: 10 }}>
            {ROLES.map(r => (
              <button key={r.id} type="button" className="try-role" disabled={!!busy} onClick={() => start(r)}>
                <b>{r.title}</b><span>{r.line}</span>
                <span className="go" aria-hidden="true">{busy === r.id ? <span className="spinner" /> : '→'}</span>
              </button>
            ))}
          </div>
          {error && <div className="err" role="alert" ref={errRef}>{error}</div>}
          <p className="tiny faint" style={{ margin: 0 }}>Want to see it with your own company? <a href="https://serviceroad.ca/#contact">Book a 20-minute walkthrough</a>. Already have an account? <a href={/^demo\./.test(location.hostname) ? 'https://solutions.serviceroad.ca/' : '/'}>Sign in to your company</a>.</p>
        </div>
      </section>
    </div>
  );
}
