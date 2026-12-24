import { startGlass } from '../glass';
import { AiSeats } from './Seats';
import { useEffect, useRef, useState } from 'react';
import { api, urlB64ToUint8, when, setCompany } from '../api';
import { ModelStarts } from '../modelpick';
import { OwnAiSheet } from './OwnAi';
import { AiKeyCard } from '../aikey';
import { useSession, toast, Link, toastErr } from '../ui';
import { TypeRules, SampleData, CompanyRules, CompanyProfileCard, BrandCard, TestAccounts, AiAccess, AuditLog, RemovedRecords, MenuCard, CompanyDetailsCard, YardsCard, AreasCard, LiveCard, ExportCard, DeleteWorkspace } from './OpsSettings';
import { useMeta, can, oil } from '../ops';
import { PaymentsCard } from '../payments';
import { TeamCard } from '../teamcard';
import { PlanCard } from '../billing';
import { Computers } from '../computers';
import { PRODUCT } from '../../../worker/src/brand';

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;

export default function Settings() {
  const { user, vapid, setUser } = useSession();
  const { meta } = useMeta();
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [busy, setBusy] = useState('');
  const [conn, setConn] = useState<any>(null);
  const [sms, setSms] = useState<any>(null);
  useEffect(() => { if (meta?.permissions.includes('sms')) api('/api/ops/sms').then(r => setSms({ configured: r.configured })).catch(() => {}); }, [meta?.role]);
  const [csvMsg, setCsvMsg] = useState('');

  // One section at a time. A link to a card (/settings#yards, #team, #billing) opens the section the card is in. Cards that
  // load their own data may arrive a moment later, so it looks a few times.
  const guest = !!user?.id.startsWith('guest-'), office = can(meta, 'people.write'), box = useRef<HTMLDivElement>(null);
  // Plan, sample data, export and delete sit together under Plan and workspace (Rylee, 2026-12-19: none of them could be found).
  const tabs = ([['you', 'You', true], ['team', 'Team', office && !guest], ['plan', 'Plan and workspace', can(meta, 'admin') && !guest], ['company', 'Company', office], ['menu', 'Menu and areas', can(meta, 'admin')], ['connect', 'Connections', can(meta, 'connect') || can(meta, 'billing')], ['computers', 'Computers', !guest && !!meta && meta.role !== 'customer' && !meta.viewing], ['data', 'Privacy and data', can(meta, 'admin')]] as [string, string, boolean][]).filter(t => t[2]);
  const [tab, setTab] = useState('you');
  useEffect(() => {
    if (!meta) return; let timer = 0, n = 0;
    const back = new URLSearchParams(location.search);
    const id = () => location.hash.slice(1) || (back.has('payments') ? 'payments' : back.has('billing') ? 'billing' : '');
    const find = () => { clearTimeout(timer); if (!id()) return; if (id() === 'computers') { setTab('computers'); return; } const el = document.getElementById(id()), g = el?.closest<HTMLElement>('[data-g]')?.dataset.g; if (!el || !g) { if (n++ < 12) timer = window.setTimeout(find, 200); return; } setTab(g); timer = window.setTimeout(() => el.scrollIntoView({ block: 'start' }), 60); };
    const again = () => { n = 0; find(); };
    find(); addEventListener('hashchange', again); return () => { clearTimeout(timer); removeEventListener('hashchange', again); };
  }, [meta?.company.id]);
  // Data-source status is for the office; other roles would only get a refusal.
  useEffect(() => { if (meta?.permissions.includes('connect')) api('/api/connectors').then(setConn).catch(() => {}); }, [meta?.role]);

  async function enablePush() {
    setBusy('push');
    try {
      const p = await Notification.requestPermission(); setPerm(p);
      if (p !== 'granted') throw new Error('Notifications were blocked. Allow them in your browser or phone settings.');
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(vapid) });
      const r = await api('/api/push/subscribe', { method: 'POST', json: sub.toJSON() });
      toast(r.sent ? 'Notifications on. Check your phone.' : 'Saved. A test notification is on its way.');
    } catch (e) { toast((e as Error).message); } finally { setBusy(''); }
  }
  async function test() {
    setBusy('test');
    try { const r = await api('/api/notify/test', { method: 'POST' }); toast(`Email sent${r.pushed ? ` · ${r.pushed} device${r.pushed > 1 ? 's' : ''} notified` : ' · no phone connected yet'}`); }
    catch (e) { toast((e as Error).message); } finally { setBusy(''); }
  }
  async function ingest() {
    setBusy('ingest');
    try { const r = await api('/api/admin/ingest', { method: 'POST' }); toast(`AER refreshed: ${r.log.length} files`); api('/api/connectors').then(setConn); }
    catch (e) { toast((e as Error).message); } finally { setBusy(''); }
  }
  async function upload(file: File) {
    setCsvMsg('Importing…');
    try { const r = await api('/api/fieldcap/import', { method: 'POST', body: await file.text(), headers: { 'content-type': 'text/csv' } }); setCsvMsg(`Imported ${r.imported} tickets.`); api('/api/connectors').then(setConn); }
    catch (e) { setCsvMsg((e as Error).message); }
  }
  async function signOut() { await api('/api/auth/signout', { method: 'POST' }); setUser(null); location.href = '/'; }

  const okRuns = (conn?.runs ?? []).filter((r: any) => r.ok);
  const lastAer = okRuns[0];

  return (
    <>
      <div className="head"><div><h1>Settings</h1></div></div>
      <div className="seg set-tabs" role="tablist" aria-label="Settings sections">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); history.replaceState(null, '', '/settings'); scrollTo(0, 0); }}>{l}</button>)}</div>
      <div ref={box}>
        <section className="set-g" data-g="you" hidden={tab !== 'you'}>
          <div className="stack">
          <Workspaces current={meta?.company.id ?? ''} />
          <div className="sheet">
            <div className="sheet-h"><h2>You</h2><span className="pill">{meta?.role ?? user?.role}</span></div>
            <div className="sheet-b stack small">
              <div><span className="mute">Name</span> · {user?.name || '—'}</div>
              <div><span className="mute">Email</span> · {user?.email}</div>
              <div><span className="mute">Company</span> · {meta?.company.name ?? user?.company ?? '—'}</div>
              {user && !user.id.startsWith('guest-') && <MyMobile user={user} setUser={setUser} />}
              {user && !user.id.startsWith('guest-') && !meta?.viewing ? <SignOutButtons signOut={signOut} /> : <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={signOut}>Sign out</button>}
            </div>
          </div>
          {user && !user.id.startsWith('guest-') && <ModelStarts />}
          {user && !user.id.startsWith('guest-') && !meta?.viewing && <OwnAiSheet settings />}
          <Appearance />
          </div>
          <div className="stack">
          <div className="sheet">
            <div className="sheet-h"><h2>Phone notifications</h2>{perm === 'granted' ? <span className="pill green">On</span> : <span className="pill">Off</span>}</div>
            <div className="sheet-b stack">
              {isIOS && !standalone ? (
                <div className="note">On iPhone: tap <b>Share</b> → <b>Add to Home Screen</b>, open {PRODUCT} from the new icon, then come back here and turn notifications on.</div>
              ) : perm === 'unsupported' ? (
                <div className="note">This browser can't receive notifications. Try Chrome or Safari on your phone.</div>
              ) : (
                <button className="btn" onClick={enablePush} disabled={busy === 'push'}>{perm === 'granted' ? 'Reconnect this device' : 'Turn on notifications'}</button>
              )}
              <button className="btn ghost" onClick={test} disabled={busy === 'test'}>Send me a test (email + phone)</button>
              <p className="tiny mute" style={{ margin: 0 }}>Dispatch reports and the 6:15 AM brief go to {user?.email}.</p>
            </div>
          </div>
          </div>
        </section>
        {/* Demo guests can't read members, test accounts or the audit log; don't ask. */}
        <section className="set-g wide" data-g="team" hidden={tab !== 'team'}>
          <div className="stack">{!guest && <TeamCard />}</div>
          <div className="stack"><AiSeats />{!guest && <TestAccounts />}</div>
        </section>
        <section className="set-g" data-g="plan" hidden={tab !== 'plan'}>
          <div className="stack">{!guest && <PlanCard />}{!guest && <AiKeyCard />}<SampleData /></div>
          <div className="stack">{!guest && <ExportCard />}{!guest && <DeleteWorkspace />}</div>
        </section>
        <section className="set-g" data-g="company" hidden={tab !== 'company'}>
          <div className="stack"><CompanyDetailsCard /><YardsCard /><TypeRules /></div>
          <div className="stack"><CompanyProfileCard /><BrandCard /></div>
        </section>
        <section className="set-g" data-g="menu" hidden={tab !== 'menu'}>
          <div className="stack"><MenuCard /></div>
          <div className="stack"><AreasCard /><CompanyRules /><LiveCard /></div>
        </section>
        <section className="set-g" data-g="connect" hidden={tab !== 'connect'}>
          <div className="stack">
        <div className="sheet">
          <div className="sheet-h"><h2>Connections</h2></div>
          <table className="log"><tbody>
            <tr><td><b>Your email, files, accounting and other tools</b><div className="tiny mute">Connect them, or bring a spreadsheet in</div></td><td className="n"><Link to="/connections" className="pill">Open</Link></td></tr>
            {can(meta, 'admin') && <tr><td><b>Phone line</b><div className="tiny mute">How the line answers: the assistant with your name, without it, or voicemail · ring-first number · <Link to="/settings/phone">Phone settings</Link></div></td><td className="n"><Link to="/settings/phone" className="pill">Set up</Link></td></tr>}
            <tr><td><b>Text messages</b><div className="tiny mute">{sms?.configured ? 'Texts to crews and customers go out from the company number; replies come back to the job' : 'Not connected yet: texts are logged, not sent'} · <Link to="/settings/sms">Texts and test</Link></div></td><td className="n">{sms?.configured ? <span className="pill green">Live</span> : <Link to="/settings/sms" className="pill amber">Set up</Link>}</td></tr>
            {(oil() || conn?.tickets?.n > 0) && <tr><td><b>FieldCap</b><div className="tiny mute">No public API. Import a ticket export (CSV) now; live sync once FieldCap grants API access.{conn?.tickets?.n ? ` · ${conn.tickets.n} tickets imported` : ''}{meta?.permissions.includes('finance') && <> · <Link to="/finance/fieldcap">FieldCap import in Finance</Link></>}</div>
              <label className="btn ghost sm" style={{ marginTop: 8 }}>Import CSV<input type="file" accept=".csv,text/csv" hidden onChange={e => e.target.files?.[0] && upload(e.target.files[0])} /></label>
              {csvMsg && <div className="tiny" style={{ marginTop: 6 }}>{csvMsg}</div>}
            </td><td className="n"><span className="pill amber">CSV</span></td></tr>}
          </tbody></table>
          {user?.role === 'owner' && <table className="log"><tbody>
            {oil() && <tr><td><b>AER ST1 well licences</b><div className="tiny mute">Daily public file · new licences by licensee, field, depth</div></td><td className="n"><span className="pill green">Live</span></td></tr>}
            {oil() && <tr><td><b>AER ST49 drilling activity</b><div className="tiny mute">Daily public file · spuds, contractors, rig numbers</div>{lastAer && <div className="tiny faint">Last run {when(lastAer.ran_at)}</div>}</td><td className="n"><span className="pill green">Live</span></td></tr>}
            {oil() && <tr><td><b>Petrinex facilities</b><div className="tiny mute">125,113 facilities, owners, legal land locations · snapshot Oct 8</div></td><td className="n"><span className="pill green">Loaded</span></td></tr>}
            {oil() && <tr><td><b>Facility Explorer team notes</b><div className="tiny mute">Contacts, stars, turnarounds from explorer-stage{conn?.explorer ? ` · ${conn.explorer.contacts} contacts, ${conn.explorer.marks} marks` : ''}</div></td><td className="n"><span className="pill green">Linked</span></td></tr>}
            <tr><td><b>Azure AI Foundry</b><div className="tiny mute">GPT-6 Luna retrieves · GPT-6.3 Astra writes · GPT-6.1 Terra briefs · Claude behind each</div></td><td className="n"><span className="pill green">Live</span></td></tr>
            <tr><td><b>Azure Maps</b><div className="tiny mute">Satellite and road tiles, routing, best stop order</div></td><td className="n"><span className="pill green">Live</span></td></tr>
            <tr><td><b>Email</b><div className="tiny mute">Azure Communication Services · mail.serviceroad.ca (SPF + DKIM verified)</div></td><td className="n"><span className="pill green">Live</span></td></tr>
          </tbody></table>}
          {user?.role === 'owner' && oil() && <div className="sheet-b"><button className="btn ghost sm" onClick={ingest} disabled={busy === 'ingest'}>{busy === 'ingest' ? 'Refreshing…' : 'Refresh AER data now'}</button></div>}
        </div>
          </div>
          <div className="stack"><PaymentsCard /></div>
        </section>
        <section className="set-g" data-g="computers" hidden={tab !== 'computers'}>{tab === 'computers' && <Computers />}</section>
        <section className="set-g" data-g="data" hidden={tab !== 'data'}>
          <div className="stack"><AiAccess /></div>
          <div className="stack">{!guest && <AuditLog />}{!guest && <RemovedRecords />}</div>
        </section>
      </div>
    </>
  );
}

/** Sign out here, or end every session on every device (a lost phone, a shared truck tablet). Asked in place, not in a
 *  browser dialog, so it works in the Mac app too. */
function SignOutButtons({ signOut }: { signOut: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  async function everywhere() {
    setBusy(true);
    try { await api('/api/auth/signout-everywhere', { method: 'POST' }); location.href = '/'; }
    catch (e) { toastErr((e as Error).message); setBusy(false); }
  }
  if (sure) return (
    <div className="note-box stack small" style={{ gap: 8 }} role="group" aria-label="Sign out everywhere">
      <span>Sign out on every phone, computer and the Mac app, this one included? Anyone using your sign-in has to enter a new code.</span>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn sm" onClick={everywhere} disabled={busy}>{busy ? 'Signing out…' : 'Sign out everywhere'}</button>
        <button className="btn ghost sm" onClick={() => setSure(false)} disabled={busy}>Keep me signed in</button>
      </div>
    </div>
  );
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <button className="btn ghost sm" onClick={signOut}>Sign out</button>
      <button className="btn ghost sm" onClick={() => setSure(true)}>Sign out everywhere…</button>
    </div>
  );
}

/** Paper (light, for glare and daylight) is the default; Night is the dark option. Kept per person on this device. */
/** The companies this person belongs to, when there is more than one: pick which one this device opens. */
function Workspaces({ current }: { current: string }) {
  // The list comes with meta, so the card is there on first paint instead of pushing the page down a moment later.
  const { meta } = useMeta();
  const list = meta?.workspaces ?? [];
  if (list.length < 2) return null;
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Workspaces</h2></div>
      <div className="sheet-b stack small">
        {list.map(c => <div key={c.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <span><b>{c.name}</b> <span className="mute">· {c.role}</span></span>
          {c.id === current ? <span className="pill green">Open</span> : <button className="btn ghost sm" onClick={() => setCompany(c.id)}>Open</button>}
        </div>)}
        <p className="tiny mute" style={{ margin: 0 }}>Saved on this device.</p>
      </div>
    </div>
  );
}

function Appearance() {
  const [t, setT] = useState(() => { try { return localStorage.getItem('theme') === 'night' ? 'night' : 'paper'; } catch { return 'paper'; } });
  const pick = (v: string) => {
    setT(v); try { localStorage.setItem('theme', v); } catch {}
    if (v === 'night') document.documentElement.dataset.theme = 'night'; else delete document.documentElement.dataset.theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', v === 'night' ? '#090B1A' : '#F1F3F8');
  };
  // WebKit doesn't tell a page about "Reduce transparency", so the Mac app and iPhone need a switch of their own.
  const [g, setG] = useState(() => { try { return localStorage.getItem('glass') !== 'off'; } catch { return true; } });
  const pickGlass = (on: boolean) => {
    setG(on); try { if (on) localStorage.removeItem('glass'); else localStorage.setItem('glass', 'off'); } catch {}
    if (on) { delete document.documentElement.dataset.glass; startGlass(); } else document.documentElement.dataset.glass = 'off';
  };
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>Appearance</h2></div>
      <div className="sheet-b stack small">
        <div className="fu-chips" role="radiogroup" aria-label="Theme">
          {[['paper', 'Paper'], ['night', 'Night']].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={t === v} className={`fu-chip ${t === v ? 'on' : ''}`} onClick={() => pick(v)}>{l}</button>)}
        </div>
        <p className="tiny mute" style={{ margin: 0 }}>Paper is easiest to read in daylight and glare. Night is dark, for the shop and the cab after dark. Saved on this device.</p>
        <div className="fu-chips" role="radiogroup" aria-label="Surfaces">
          {([[true, 'Glass'], [false, 'Solid']] as [boolean, string][]).map(([v, l]) => <button key={l} type="button" role="radio" aria-checked={g === v} className={`fu-chip ${g === v ? 'on' : ''}`} onClick={() => pickGlass(v)}>{l}</button>)}
        </div>
        <p className="tiny mute" style={{ margin: 0 }}>Solid has plain backgrounds and no blur. Pick it if glass is hard to read or this device feels slow.</p>
      </div>
    </div>
  );
}

/** Your own mobile: the company line recognises texts from it and answers from Ops at your role (Ask by text). */
function MyMobile({ user, setUser }: { user: any; setUser: (u: any) => void }) {
  const [v, setV] = useState(user.phone ?? '');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api('/api/me', { method: 'POST', json: { phone: v.trim() } }); setUser({ ...user, phone: v.trim() }); toast(v.trim() ? 'Saved. Texts from this number are recognised.' : 'Mobile removed.'); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="mute" htmlFor="my-mobile">Your mobile</label>
      <div className="row" style={{ gap: 8 }}>
        <input id="my-mobile" className="input sm" type="tel" inputMode="tel" autoComplete="tel" placeholder="780 555 0142" value={v} onChange={e => setV(e.target.value)} style={{ maxWidth: 200 }} />
        <button className="btn ghost sm" onClick={save} disabled={busy || v.trim() === (user.phone ?? '')}>Save</button>
      </div>
      <div className="tiny mute">Text your company line from this number and it answers from {PRODUCT} with what you can see in the app.</div>
    </div>
  );
}
