// The morning brief, in full: the same personal report the 06:15 email carries (worker/src/brief.ts), with every
// section opened out. Built from the company's own records and the AER files; no AI writes the facts here.
// Anchors (#decide, #horizon, #drilling, #due, #email) are what the email's "See all" links open.
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { toast, Skeleton, Link, toastErr } from '../ui';
import { useMeta, isCrew } from '../ops';
import { placeTo } from '../place';
import { PRODUCT } from '../../../worker/src/brand';

type Tone = 'urgent' | 'warn' | 'good' | 'info';
interface Item { title: string; detail?: string; meta?: string; href?: string; ext?: string; tone?: Tone; tag?: string }
interface Section { id: string; title: string; lead: string; items: Item[]; total: number; more?: { label: string; href: string } }
interface Stat { label: string; value: string; sub?: string; href: string; tone?: Tone }
interface Area { name: string; licences: number; spuds: number; operators: string[]; lat: number | null; lon: number | null; km: number | null; yard: string | null; customers: string[] }

const PILL: Record<Tone, string> = { urgent: 'red', warn: 'amber', good: 'green', info: 'blue' };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
// Satellite view at the spot (desktop-app maps this link to Apple Maps satellite on Mac).

/** Links in the brief are full addresses (the email needs them). Inside the app, open our own pages in place. */
function Go({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  let path = href;
  try { const u = new URL(href, location.origin); if (/serviceroad\.ca$|^localhost$/.test(u.hostname)) path = u.pathname + u.search + u.hash; else path = ''; } catch { path = ''; }
  if (path) return <Link to={path} className={className}>{children}</Link>;
  return <a href={href} target="_blank" rel="noreferrer" className={className}>{children}</a>;
}

function ItemRow({ it }: { it: Item }) {
  return (
    <li className={`brief-item t-${it.tone ?? 'info'}`}>
      {it.tag && <span className={`pill ${PILL[it.tone ?? 'info']}`}>{it.tag}</span>}
      <div className="brief-item-t">{it.href ? <Go href={it.href}>{it.title}</Go> : it.title}</div>
      {it.detail && <div className="small mute">{it.detail}</div>}
      {(it.meta || it.ext) && <div className="tiny mute">{it.meta}{it.meta && it.ext ? ' · ' : ''}{it.ext && <a href={it.ext} target="_blank" rel="noreferrer">Map</a>}</div>}
    </li>
  );
}

export default function Brief() {
  const [b, setB] = useState<any>(null);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState('');
  const { meta } = useMeta();
  const forRole = !meta || ['owner', 'dispatcher', 'office', 'sales'].includes(meta.role);
  // Crew and customers are turned away by the server; don't ask, point them to their own page instead.
  useEffect(() => { if (!meta) return; if (!forRole) { setB({ forRole: false, role: meta.role }); return; } api('/api/brief').then(setB).catch(e => { toastErr(e.message); setB({ error: e.message }); }); }, [meta?.role]);
  // Jump to the section the email linked to, once the brief has drawn.
  useEffect(() => { if (b?.sections && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'start' }); }, [b]);

  if (!b) return <Skeleton rows={10} />;
  if (b.error) return <div className="empty">The brief couldn't load. {b.error}</div>;
  if (b.forRole === false) {
    return (
      <div className="empty">
        The morning brief is for owners, dispatch, office and sales.{' '}
        {isCrew(b.role) ? <>Your day is on <Link to="/sheets">My day</Link>.</> : b.role === 'customer' ? <>Your work is on <Link to="/portal">Your work</Link>.</> : null}
      </div>
    );
  }

  async function email() {
    setBusy('email');
    try { const r = await api('/api/brief/email', { method: 'POST', json: b.guest ? { to } : {} }); toast(`Sent to ${r.sentTo}`); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  async function setting(off: boolean) {
    setBusy('setting');
    try { const r = await api('/api/brief/email-setting', { method: 'POST', json: { off } }); setB((x: any) => ({ ...x, emailOff: r.emailOff })); toast(off ? 'Morning email off' : 'Morning email on'); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }

  const sections: Section[] = b.sections.filter((s: Section) => s.items.length || s.id === 'decide');
  const areas: Area[] = b.areas ?? [];
  return (
    <div className="brief-page">
      <header className="brief-hero">
        <div className="tiny brief-kicker">{b.company} · {b.roleLabel} brief · {b.dayLabel}</div>
        <h1>{b.greeting}</h1>
        <p>{b.summary}</p>
        {sections.length > 1 && (
          <nav className="brief-jump">{sections.map(s => <a key={s.id} href={`#${s.id}`} onClick={e => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); history.replaceState(null, '', `#${s.id}`); }}>{s.title}</a>)}</nav>
        )}
      </header>

      {b.stats.length > 0 && (
        <div className="brief-stats">
          {b.stats.map((s: Stat) => (
            <Go key={s.label} href={s.href} className={`brief-stat${s.tone ? ` t-${s.tone}` : ''}`}>
              <span className="tiny">{s.label}</span><b>{s.value}</b>{s.sub && <span className="small mute">{s.sub}</span>}
            </Go>
          ))}
        </div>
      )}

      {sections.map(s => (
        <section key={s.id} id={s.id} className="sheet brief-sec">
          <div className="sheet-h"><h2>{s.title}</h2>{s.items.length > 0 && <span className="tiny mute">{s.items.length}</span>}</div>
          <div className="sheet-b">
            <p className="brief-lead">{s.lead}</p>
            {s.id === 'drilling' && areas.length > 0 && (
              <div className="brief-areas">
                <div className="tiny mute brief-sub">Busiest areas</div>
                <ul>
                  {areas.map(a => (
                    <li key={a.name}>
                      <div><b>{a.name}</b> <span className="mute">· {[a.licences && plural(a.licences, 'licence'), a.spuds && plural(a.spuds, 'spud')].filter(Boolean).join(', ')}</span></div>
                      <div className="small mute">
                        {[a.km != null ? `${a.km} km from ${a.yard}` : '', a.operators.slice(0, 3).join(', ')].filter(Boolean).join(' · ')}
                        {a.customers.length > 0 && <> · <span className="brief-cust">{a.customers.join(', ')}</span></>}
                      </div>
                      {a.lat != null && a.lon != null && <Link className="small" to={placeTo('pt', `${a.lat.toFixed(5)},${a.lon.toFixed(5)}`, a.name)}>Site map</Link>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {s.items.length > 0 && <ul className="brief-items">{s.items.map((it, i) => <ItemRow key={i} it={it} />)}</ul>}
            {s.more && <Go href={s.more.href} className="btn ghost sm">{s.more.label}</Go>}
          </div>
        </section>
      ))}

      {b.empty && <div className="empty">Nothing to report yet. The brief fills in once the company has trucks, jobs and customers in {PRODUCT}. <Link to="/home">Back to Home</Link></div>}

      <section id="email" className="sheet brief-sec">
        <div className="sheet-h"><h2>The morning email</h2></div>
        <div className="sheet-b">
          {b.guest ? (
            <>
              <p className="brief-lead">This is a shared demo. Type an address to get a sample of this brief by email.</p>
              <div className="row brief-email-row">
                <input type="email" placeholder="you@company.ca" value={to} onChange={e => setTo(e.target.value)} aria-label="Email address" />
                <button className="btn" onClick={email} disabled={busy === 'email' || !to}>{busy === 'email' ? 'Sending…' : 'Email me this brief'}</button>
              </div>
            </>
          ) : (
            <>
              <p className="brief-lead">{b.emailOff ? 'Your morning email is off for ' + b.company + '.' : `This brief goes to ${b.email} at 6:15 each morning.`}</p>
              <div className="row brief-email-row">
                <button className="btn" onClick={email} disabled={busy === 'email'}>{busy === 'email' ? 'Sending…' : 'Email me this brief now'}</button>
                <label className="brief-toggle">
                  <input type="checkbox" checked={!b.emailOff} disabled={busy === 'setting'} onChange={e => setting(!e.target.checked)} /> Send it every morning
                </label>
              </div>
            </>
          )}
          <p className="tiny mute brief-foot">
            Built at {new Date(b.generatedAt).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })} from {b.company}'s records in {PRODUCT}
            {b.market ? ` and the AER licence and spud files (${b.market.from} to ${b.market.to})` : ''}. A person decides what to do with every item.
          </p>
        </div>
      </section>
    </div>
  );
}
