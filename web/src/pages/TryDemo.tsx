import { BigMark, Wordmark } from '../mark';
// /try: look around the made-up Fairmeasure Instruments with no sign-up (Northbound before 2026-12-18:
// Rylee, nothing oilfield on public surfaces). The company itself is the one marked guestDemo (worker/src/ops/guestco.ts).
// Picks a role, starts a read-only guest session (worker/src/guest.ts), then opens the app.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { AGENT } from '../../../worker/src/brand';

const ROLES = [
  { id: 'owner', title: 'Owner', line: `Home, money, profit by job, reports and Ask ${AGENT}.`, start: '/home' },
  { id: 'dispatcher', title: 'Dispatcher', line: 'The board, people, vehicles and today’s jobs.', start: '/board' },
  { id: 'sales', title: 'Sales', line: 'The pipeline, follow-ups and quotes.', start: '/sales/pipeline' },
  { id: 'office', title: 'Office', line: 'Work orders, invoices, timesheets and the inbox.', start: '/tickets' },
  { id: 'field', title: 'Technician, on a phone', line: 'My day, the clock, hazard assessments and service tickets.', start: '/sheets' },
  { id: 'customer', title: 'Customer', line: 'Their jobs, who’s coming, tickets to approve and invoices.', start: '/portal' },
] as const;

export default function TryDemo() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const errRef = useRef<HTMLDivElement>(null);
  // The message sits under six role cards, below the fold on a laptop; bring it into view so the click doesn't look dead.
  useEffect(() => { if (error) errRef.current?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [error]);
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
          <div className="eyebrow" style={{ color: '#D3D9FB' }}>Sample company · no sign-in</div>
          <h1 style={{ marginTop: 10 }}>Look around a whole company.</h1>
          <ul>
            <li><span><b>Fairmeasure Instruments is made up.</b> It calibrates, repairs and rents scales and instruments. The app is real.</span></li>
            <li><span><b>Dates move to today</b> every night, so the board, tickets and inbox are always current.</span></li>
            <li><span><b>This look around is read-only.</b> Open anything your role allows. Nothing you click is saved or sent. Sign in to change things.</span></li>
          </ul>
        </div>
        <div className="tiny" style={{ color: '#C3CAF7', position: 'relative' }}>Runs on your own server · open source, AGPLv3</div>
      </section>
      <section className="auth-form">
        <div className="box stack" style={{ gap: 14 }}>
          <div><h1 style={{ fontSize: 24 }}>Look around as</h1><p className="mute" style={{ margin: '6px 0 0' }}>Each role sees only what it should. Switch any time from here.</p></div>
          <div className="stack try-roles" style={{ gap: 10 }}>
            {ROLES.map(r => (
              <button key={r.id} type="button" className="try-role" disabled={!!busy} onClick={() => start(r)}>
                <b>{r.title}</b><span>{r.line}</span>
                <span className="go" aria-hidden="true">{busy === r.id ? <span className="spinner" /> : '→'}</span>
              </button>
            ))}
          </div>
          {error && <div className="err" role="alert" ref={errRef}>{error}</div>}
          <p className="tiny faint" style={{ margin: 0 }}>Ready to use your own? <a href="/">Sign in</a>. The first person to sign in on this server also owns the sample company.</p>
        </div>
      </section>
    </div>
  );
}
