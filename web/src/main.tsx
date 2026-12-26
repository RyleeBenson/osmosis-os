import './move';
import { CatchUp } from './pages/CatchUp';
import { Calculators } from './pages/Calculators';
import { Ads } from './pages/Ads';
import { Agents } from './pages/Agents';
import Builder, { ToolPage, ToolsNav } from './pages/Builder';
import { Custom, CustomCategory, CustomViewPage, CustomNav } from './pages/Custom';
import { StrictMode, Fragment, cloneElement, useEffect, useRef, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { signInReturn, SignInWindow } from './linkin';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import './calm.css';
import './glass.css';
import { startGlass } from './glass';
import { api, getViewAs, setViewAs, pinCompany, rememberCompany, type User } from './api';
import LostCompany from './pages/LostCompany';
import { Router, SessionCtx, useRoute, useSession, Link, Icon, Toaster } from './ui';
import { AllowAi, ConfirmAi } from './pages/OwnAi';
import { MetaCtx, type Meta, isCrew, setKind, setPlace, say, oil } from './ops';
import SignIn from './pages/SignIn';
import TryDemo from './pages/TryDemo';
import WorkspaceSignIn from './pages/WorkspaceSignIn';
import Today from './pages/Today';
import Operators, { OperatorDetail } from './pages/Operators';
import Dispatch from './pages/Dispatch';
import ReportPage, { Reports } from './pages/Report';
import Settings from './pages/Settings';
import Texts from './pages/Texts';
import Phone from './pages/Phone';
import Calls from './pages/Calls';
import Rentals from './pages/Rentals';
import Projects, { ProjectPage } from './pages/Projects';
import Estimates, { EstimatePage, ProposalPage } from './pages/Estimates';
import Scan from './pages/Scan';
import Purchasing, { PoPage } from './pages/Purchasing';
import Controls from './pages/Controls';
import Accounting from './pages/Accounting';
import MasterTickets, { MasterTicketPage } from './pages/MasterTickets';
import Book from './pages/Book';
import Board from './pages/Board';
import Fleet, { UnitPage } from './pages/Fleet';
import Jobs, { JobPage } from './pages/Jobs';
import People, { PersonPage } from './pages/People';
import Customers, { CustomerPage } from './pages/Customers';
import Import from './pages/Import';
import Sheets from './pages/Sheets';
import More from './pages/More';
import Help from './pages/Help';
import Brief from './pages/Brief';
import Live from './pages/Live';
import { LiveBeacon } from './live';
import { filmOn, filmHides } from './film';
import Add from './pages/Add';
import { arrange, menuHides, shortMenu } from './menu';
import Portal from './pages/Portal';
import Crm from './pages/Crm';
import Home from './pages/Home';
import { Connections, Inbox, Spend } from './pages/Connect';
import { AskPanel, openAsk } from './ask';
import { noAi } from './aikey';
import { PeekLayer } from './peek';
import { ViewAsPicker } from './pages/OpsSettings';
import Capture from './pages/Capture';
import Records from './pages/Records';
import Files from './pages/Files';
import SiteMap from './pages/SiteMap';
import Calendar from './pages/Calendar';
import Team from './pages/Team';
import Roads from './pages/Roads';
import Safety, { NewFlha, NewReport, SafetyPage } from './pages/Safety';
import Timesheets, { MyTime, DayEditor } from './pages/Timesheets';
import Finance from './pages/Finance';
import ScheduledReports from './pages/Reports';
import Alerts from './pages/Alerts';
import Pages, { PageScreen } from './pages/Pages';
import Outside from './pages/Outside';
import Renewals, { RenewalSend, AuditorPage } from './pages/Renewals';
import Tasks from './pages/Accounts';
import Quotes, { QuotePage } from './pages/Quotes';
import { QuoteAccept } from './pages/QuoteSign';
import Stock, { TagPage } from './pages/Field';
import Explore from './pages/Explore';
import { useAccess, TeamModeNotice, MARKET_PATHS } from './mode';
import Dashboards from './pages/Dashboards';
import Roster from './pages/Roster';
import Tickets, { TicketPage, Invoices, InvoicePage, PriceBook, ApprovePage } from './pages/Tickets';
import { PayPage } from './payments';
import SetUpCompany, { rememberPlan, type NoCompany } from './pages/SetUpCompany';
rememberPlan();
import { TopNotes } from './billing';
import SetupWizard from './pages/SetupWizard';
import { AGENT, PRODUCT } from '../../worker/src/brand';

const OPS = [
  { to: '/home', label: 'Home', icon: Icon.today },
  { to: '/board', label: 'Board', icon: Icon.board },
  { to: '/jobs', label: 'Jobs', icon: Icon.jobs },
  { to: '/fleet', label: 'Fleet', icon: Icon.truck },
  { to: '/people', label: 'People', icon: Icon.people },
  { to: '/customers', label: 'Customers', icon: Icon.building },
];
/** Lifecycle menu groups: [group, [path, label, permission, icon][]]. */
const LIFECYCLE: [string, [string, string, string, ReactElement][]][] = [
  ['Win', [['/sales/pipeline', 'Pipeline', 'crm', Icon.jobs], ['/estimates', 'Estimates', 'estimates', Icon.invoice], ['/quotes', 'Quotes', 'quotes', Icon.invoice], ['/customers', 'Customers', 'customers.write', Icon.building]]],
  ['Plan', [['/projects', 'Projects', 'projects', Icon.reports], ['/roster', 'Roster', 'roster', Icon.people], ['/calendar', 'Calendar', '', Icon.today], ['/people', 'People', 'people.write', Icon.people], ['/fleet', 'Fleet', 'ops.read', Icon.truck], ['/purchasing', 'Purchasing', 'purchasing', Icon.invoice]]],
  ['Execute', [['/board', 'Board', 'ops.read', Icon.board], ['/jobs', 'Jobs', 'jobs.write', Icon.jobs], ['/sitemap', 'Site map', 'sitemap', Icon.map], ['/safety', 'Safety', 'safety.write', Icon.shield], ['/team', 'Team', '', Icon.chat], ['/files', 'Files', 'files', Icon.folder], ['/alerts', 'Alerts', 'alerts', Icon.bell], ['/pages', 'Pages', 'pages', Icon.reports]]],
  ['Verify', [['/tickets', 'Work orders', 'tickets.approve', Icon.ticket], ['/master-tickets', 'Master work orders', 'master', Icon.ticket], ['/timesheets', 'Timesheets', 'time.approve', Icon.clock], ['/sheets', 'Day sheets', 'book', Icon.reports]]],
  ['Account', [['/controls', 'Project controls', 'controls', Icon.reports], ['/invoices', 'Invoices', 'billing', Icon.invoice], ['/accounting', 'Sage Intacct', 'billing', Icon.reports], ['/finance', 'Finance', 'finance', Icon.reports]]],
  ['Learn', [['/home', 'Home', 'home', Icon.today], ['/dash', 'Dashboard', 'reports', Icon.board], ['/custom', 'Your own categories', 'custom', Icon.reports]]],
];
const CREW_BLOCKED = /^\/(customers|people$|jobs$|home|finance|quotes|sales)/;
const MARKET = [
  { to: '/sales/pipeline', label: 'Pipeline', icon: Icon.jobs },
  { to: '/sales', label: 'Market activity', icon: Icon.today },
  { to: '/operators', label: 'Operators', icon: Icon.ops },
  { to: '/dispatch', label: `Ask ${AGENT}`, icon: Icon.ask },
  { to: '/reports', label: 'AI reports', icon: Icon.reports },
];

// Screens that need a permission the server also checks. A role without it gets a plain notice, not a page that
// loads forever (fine-tooth comb, 2026-12-06). Same names as worker/src/ops/tenant.ts CAN.
const GATES: [RegExp, string][] = [[/^\/setup$/, 'admin'], [/^\/custom/, 'custom'], [/^\/home$/, 'home'], [/^\/brief$/, 'home'], [/^\/live$/, 'live.view'], [/^\/invoices/, 'billing'], [/^\/finance/, 'finance'], [/^\/spend$/, 'spend'], [/^\/inbox$/, 'inbox'],
  [/^\/connections$/, 'connect'], [/^\/scheduled$/, 'reports'], [/^\/alerts$/, 'alerts'], [/^\/pages/, 'pages'], [/^\/renewals$/, 'renewals'], [/^\/files$/, 'files'], [/^\/tasks$/, 'tasks'], [/^\/quotes/, 'quotes'], [/^\/sales\/pipeline$/, 'crm'], [/^\/import$/, 'import'], [/^\/costs$/, 'spend'], [/^\/projects\/[^/]+\/master\//, 'master'], [/^\/master-tickets/, 'master'], [/^\/projects/, 'projects'], [/^\/roster/, 'roster'], [/^\/estimates/, 'estimates'], [/^\/purchasing/, 'purchasing'], [/^\/controls/, 'controls'], [/^\/accounting/, 'billing']];

// The old Map page folded into the site map (R2, Rylee 2026-12-05): old links land there.
// Facilities was folded into the Site map (2026-12-07): old links open its Find tab.
function FacilitiesMoved() { const { go } = useRoute(); useEffect(() => { go('/sitemap?panel=find'); }, []); return null; }
function ToSiteMap() { const { go } = useRoute(); useEffect(() => { go('/sitemap'); }, []); return null; }

function Shell() {
  const { path } = useRoute();
  const { user } = useSession();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaErr, setMetaErr] = useState('');
  const [noCompany, setNoCompany] = useState<NoCompany | null>(null);
  // Taken off this company, or it was closed: one plain page, whatever was on the screen, with the name it had.
  const [lost, setLost] = useState(false);
  useEffect(() => { const f = () => setLost(true); addEventListener('sr:lost-company', f); return () => removeEventListener('sr:lost-company', f); }, []);
  const loadMeta = () => api<Meta>('/api/ops/meta').then(m => { pinCompany(m.company.id); setKind(m.settings, m.counts.units); setPlace(m.company); setMeta(m); setMetaErr(''); }).catch(e => { if (e.data?.public) { location.href = '/explore'; return; } if (e.data?.noCompany) { rememberCompany(''); setNoCompany(e.data); } setMetaErr(e.message); });
  // Market screens show by role (no Market/Team switch since 2026-12-05); an owner can turn them off for the company.
  const acc = useAccess();
  useEffect(() => { loadMeta(); }, []);
  const teamMode = acc?.mode === 'team';
  // Collapsible sidebar, remembered per person on this device (review finding 3). Cmd/Ctrl + \ toggles it too.
  const sideKey = `side-min:${user?.id ?? ''}`;
  const [sideMin, setSideMin] = useState(false);
  useEffect(() => { try { setSideMin(localStorage.getItem(sideKey) === '1'); } catch {} }, [sideKey]);
  const toggleSide = () => setSideMin(v => { try { localStorage.setItem(sideKey, v ? '0' : '1'); } catch {} return !v; });
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); toggleSide(); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [sideKey]);
  // The desktop app's View > Hide/Show Sidebar (Ctrl+Cmd+S) sends this event; the page owns the state. The page never
  // acts on Ctrl+Cmd+S itself, so the menu's own keydown can't toggle it twice.
  useEffect(() => { const t = () => toggleSide(); addEventListener('sr:toggle-sidebar', t); return () => removeEventListener('sr:toggle-sidebar', t); }, [sideKey]);
  const foldKey = `side-fold:${user?.id ?? ''}`;
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  useEffect(() => { try { setFolds(JSON.parse(localStorage.getItem(foldKey) || '{}')); } catch {} }, [foldKey]);
  const setFold = (name: string, open: boolean) => setFolds(f => { const n = { ...f, [name]: open }; try { localStorage.setItem(foldKey, JSON.stringify(n)); } catch {} return n; });
  const sideRef = useRef<HTMLElement>(null);
  // A collapsed rail shows icons only, so each link names itself on hover and to screen readers.
  useEffect(() => { sideRef.current?.querySelectorAll<HTMLAnchorElement>('a.navlink').forEach(a => { const t = a.textContent?.trim() ?? ''; if (sideMin) { a.title = t; a.setAttribute('aria-label', t); } else { a.removeAttribute('title'); a.removeAttribute('aria-label'); } }); });
  const TITLES: [RegExp, string][] = [[/^\/home/, 'Home'], [/^\/add/, 'Add'], [/^\/catch-up/, 'Catch me up'], [/^\/calculators/, 'Calculators'], [/^\/(build|tools\/)/, 'Tools'], [/^\/scan/, 'Scan parts'], [/^\/ads/, 'Ad drafts'], [/^\/alerts/, 'Alerts'], [/^\/pages/, 'Pages'], [/^\/renewals/, 'Renewals'], [/^\/agents/, 'Team agents'], [/^\/custom/, 'Your own categories'], [/^\/brief/, 'Morning brief'], [/^\/live/, 'Live location'], [/^\/calls/, 'Calls and voicemail'], [/^\/rentals/, 'Rentals'], [/^\/projects\/[^/]+\/master/, 'Master work order'], [/^\/projects/, 'Projects'], [/^\/roster/, 'Roster'], [/^\/master-tickets/, 'Master work orders'], [/^\/estimates\/[^/]+\/proposal/, 'Proposal'], [/^\/estimates/, 'Estimates'], [/^\/purchasing/, 'Purchasing'], [/^\/controls/, 'Project controls'], [/^\/accounting/, 'Sage Intacct export'], [/^\/dash/, 'Dashboard'], [/^\/finance/, 'Finance'], [/^\/scheduled/, 'Scheduled reports'], [/^\/tasks/, 'Follow-ups'], [/^\/quotes/, 'Quotes'], [/^\/board/, 'Board'], [/^\/jobs/, 'Jobs'], [/^\/fleet/, 'Fleet'], [/^\/people/, 'People'], [/^\/customers/, 'Customers'], [/^\/sheets/, isCrew(meta?.role) ? 'My day' : say('Day sheets')], [/^\/capture/, 'Capture'], [/^\/records/, 'Records'], [/^\/files/, 'Files'], [/^\/sitemap/, 'Site map'], [/^\/facilities/, 'Facilities'], [/^\/costs/, 'Supplier costs'], [/^\/calendar/, 'Calendar'], [/^\/team/, 'Team'], [/^\/roads/, 'Roads and addresses'], [/^\/stock|^\/t\//, 'Equipment and stock'], [/^\/safety/, 'Safety'], [/^\/timesheets/, 'Timesheets'], [/^\/time/, 'My time'], [/^\/tickets/, isCrew(meta?.role) ? 'My work orders' : say('Work orders')], [/^\/invoices/, 'Invoices'], [/^\/prices/, 'Price book'], [/^\/inbox/, 'Inbox'], [/^\/spend/, 'Spend'], [/^\/connections/, 'Connections'], [/^\/sales\/pipeline/, 'Pipeline'], [/^\/sales/, 'Market activity'], [/^\/map/, 'Map'], [/^\/operators/, 'Operators'], [/^\/dispatch|^\/ask/, `Ask ${AGENT}`], [/^\/reports|^\/r\//, 'AI reports'], [/^\/import/, 'Import'], [/^\/settings/, 'Settings'], [/^\/portal/, 'Your work'], [/^\/more/, 'More'], [/^\/help/, 'Help']];
  const pageTitle = TITLES.find(([re]) => re.test(path === '/' ? (meta?.role === 'customer' ? '/portal' : isCrew(meta?.role) ? '/sheets' : meta?.role === 'sales' ? '/sales/pipeline' : meta?.role === 'dispatcher' ? '/board' : meta?.role === 'manager' ? '/controls' : '/home') : path))?.[1];
  useEffect(() => { document.title = noCompany && !meta ? `Set up your company · ${PRODUCT}` : pageTitle ? `${pageTitle} · ${PRODUCT}` : PRODUCT; }, [pageTitle, noCompany, meta]);
  const role = meta?.role ?? '';
  const home = role === 'customer' ? '/portal' : role === 'sales' ? '/sales/pipeline' : isCrew(role) ? '/sheets' : role === 'dispatcher' ? '/board' : role === 'manager' ? '/controls' : '/home';
  const viewing = getViewAs();
  // The assistant stays up by its address, not by the 'new' flag: the flag changes once setup starts, so anything that
  // refreshed the company (bringing in a customer list) used to drop the owner on Home part way through.
  const setupFirst = !!meta && role === 'owner' && !meta.viewing && !meta.settings.presentation && !user?.id.startsWith('guest-') && (meta.settings as any).wizard === 'new' && path !== '/settings';   // Settings stays open: cancelling the plan never waits on setup
  useEffect(() => { if (setupFirst && path !== '/setup') { history.replaceState(null, '', '/setup'); dispatchEvent(new PopStateEvent('popstate')); } }, [setupFirst, path]);
  // Wait for the role before drawing the menu, so a customer's portal never starts the staff screens' requests.
  if (lost) return <LostCompany name={meta?.company.name} />;
  if (!meta && !metaErr) return null;
  if (noCompany && !meta && !viewing) return <SetUpCompany info={noCompany} />;
  if (metaErr && !meta) return (
    <div className="auth-form" style={{ minHeight: '100%' }}><div className="box stack" style={{ textAlign: 'center' }}>
      <img src="/logo.svg" alt="" style={{ width: 48, height: 48, borderRadius: 10, margin: '0 auto' }} />
      <h1 style={{ fontSize: 24 }}>{viewing ? 'Pick who to view as' : 'Almost there'}</h1><p className="mute">{metaErr}</p>
      {viewing ? <button className="btn" onClick={() => setViewAs(null)}>Back to my own view</button> : <button className="btn ghost" onClick={async () => { await api('/api/auth/signout', { method: 'POST' }); location.href = '/'; }}>Sign out</button>}
    </div></div>
  );
  // The setup assistant: a new company's owner sees it first (settings.wizard 'new'); /setup opens it any time after.
  // Full screen, outside the menu, so the first minutes in Ops are about the company and nothing else.
  if (meta && role === 'owner' && !meta.viewing && !meta.settings.presentation && !user?.id.startsWith('guest-') && (path === '/setup' || setupFirst))
    return <MetaCtx.Provider value={{ meta, reload: loadMeta }}><div className="wz-frame"><SandboxBar meta={meta} /><SetupWizard /></div><Toaster /></MetaCtx.Provider>;
  if (role === 'customer') return (
    <MetaCtx.Provider value={{ meta, reload: loadMeta }}>
      {meta?.viewing && <ViewingBar meta={meta} />}
      {!meta?.viewing && user?.is_test && !meta?.settings.presentation ? <div className="viewbar test">Test account · customer: real access rules.</div> : null}
      {user?.id.startsWith('guest-') ? <div className="viewbar guest">A made-up company, read-only. <a href="/try">Switch role</a> <a href="/" onClick={async e => { e.preventDefault(); await api('/api/auth/signout', { method: 'POST' }).catch(() => {}); location.href = '/'; }}>Sign in</a></div> : null}
      <div className="app" style={{ gridTemplateColumns: '1fr' }}>
        <main className="main" style={{ margin: '0 auto', paddingBottom: 40 }}>
          <div className="row" style={{ marginBottom: 18 }}><img src="/logo.svg" alt="" style={{ width: 28, height: 28, borderRadius: 6 }} /><b>{meta?.company.name}</b><span className="sp" />{!meta?.viewing && <button className="btn ghost sm" onClick={async () => { await api('/api/auth/signout', { method: 'POST' }); location.href = '/'; }}>Sign out</button>}</div>
          <Portal />
        </main>
        <AskPanel />
        <PeekLayer />
        <Toaster />
      </div>
    </MetaCtx.Provider>
  );
  const p = path === '/' ? home : path;
  const active = (to: string) => p === to || (to !== '/sales' && p.startsWith(to + '/'));
  let page;
  if (!meta) page = null;
  else if (teamMode && MARKET_PATHS.test(p)) page = <TeamModeNotice locked={!!acc?.locked} />;
  else if (GATES.some(([re, perm]) => re.test(p) && !meta.permissions.includes(perm))) page = <div className="sheet"><div className="empty"><h2 style={{ marginBottom: 6 }}>This screen is not part of your role</h2><p>Your sign-in is set up as {role}. If you need this screen, ask an owner to change your role under Settings, Team and roles.</p><p><Link to="/">Back to your start screen</Link></p></div></div>;
  else if (p === '/dash') page = <Dashboards />;
  else if (p === '/ask') page = <AskPage />;
  else if (p === '/home') page = <Home />;
  else if (p === '/finance' || p === '/finance/profit' || p === '/finance/fieldcap') page = <Finance key={p} tab={p === '/finance' ? undefined : p.slice(9)} />;
  else if (p === '/scheduled') page = <ScheduledReports />;
  else if (p === '/alerts') page = <Alerts />;
  else if (p === '/pages') page = <Pages />;
  else if (p === '/renewals') page = <Renewals />;
  else if (p.startsWith('/pages/')) page = <PageScreen id={decodeURIComponent(p.slice(7))} />;
  else if (p === '/tasks') page = <Tasks />;
  else if (p === '/quotes') page = <Quotes />;
  else if (p.startsWith('/quotes/')) page = <QuotePage key={p} id={decodeURIComponent(p.slice(8))} />;
  else if (p === '/connections') page = <Connections />;
  else if (p === '/inbox') page = <Inbox />;
  else if (p === '/spend') page = <Spend />;
  else if (p === '/board') page = <Board />;
  else if (p === '/fleet') page = <Fleet />;
  else if (p.startsWith('/fleet/')) page = <UnitPage id={decodeURIComponent(p.slice(7))} />;
  else if (p === '/jobs') page = <Jobs />;
  else if (p === '/brief') page = <Brief />;
  else if (p === '/live') page = <Live />;
  else if (p === '/help' || p.startsWith('/help/')) page = <Help slug={p.startsWith('/help/') ? decodeURIComponent(p.slice(6)) : undefined} />;
  else if (p.startsWith('/jobs/')) page = <JobPage id={decodeURIComponent(p.slice(6))} />;
  else if (p === '/people') page = <People />;
  else if (p.startsWith('/people/')) page = <PersonPage id={decodeURIComponent(p.slice(8))} />;
  else if (p === '/customers') page = <Customers />;
  else if (p.startsWith('/customers/')) page = <CustomerPage id={decodeURIComponent(p.slice(11))} />;
  else if (p === '/import') page = <Import />;
  else if (p === '/sheets' || p.startsWith('/sheets/')) page = <Sheets date={p.slice(8) || undefined} />;
  else if (p === '/capture') page = <Capture />;
  else if (p === '/records') page = <Records />;
  else if (p === '/files') page = <Files />;
  else if (p === '/facilities') page = <FacilitiesMoved />;
  else if (p === '/sitemap') page = <SiteMap />;
  else if (p === '/costs') page = <Redirect to="/spend?tab=costs" />;
  else if (p === '/calendar') page = <Calendar />;
  else if (p === '/team' || p.startsWith('/team/')) page = <Team channel={p.slice(6) || undefined} />;
  else if (p === '/roads') page = <Roads />;
  else if (p === '/stock') page = <Stock />;
  else if (p === '/scan') page = <Scan />;
  else if (p.startsWith('/t/')) page = <TagPage key={p} code={decodeURIComponent(p.slice(3))} />;
  else if (p === '/timesheets') page = meta.permissions.includes('time.approve') ? <Timesheets /> : <MyTime />;
  else if (p === '/time') page = <MyTime />;
  else if (/^\/time\/\d{4}-\d{2}-\d{2}$/.test(p)) page = <DayEditor key={p} date={p.slice(6)} />;
  else if (p === '/safety') page = <Safety />;
  else if (/^\/safety\/(journeys|flha|tailgate|reports|actions)$/.test(p)) page = <Safety key={p} tab={p.slice(8)} />;
  else if (p.startsWith('/safety/new/flha/')) page = <NewFlha key={p} bookingId={decodeURIComponent(p.slice(17))} />;
  else if (/^\/safety\/new\/(near_miss|incident|tailgate)$/.test(p)) page = <NewReport key={p} kind={p.slice(12)} />;
  else if (p.startsWith('/safety/')) page = <SafetyPage key={p} id={decodeURIComponent(p.slice(8))} />;
  else if (p === '/tickets') page = <Tickets />;
  else if (p.startsWith('/tickets/new/')) page = <TicketPage key={p} offlineBooking={decodeURIComponent(p.slice(13))} />;
  else if (p.startsWith('/tickets/')) page = <TicketPage key={p} id={decodeURIComponent(p.slice(9))} />;
  else if (p === '/invoices') page = <Invoices />;
  else if (p.startsWith('/invoices/')) page = <InvoicePage id={decodeURIComponent(p.slice(10))} />;
  else if (p === '/prices') page = <PriceBook />;
  else if (p === '/more') page = <More />;
  else if (p === '/add') page = <Add />;
  else if (p === '/sales/pipeline') page = <Crm />;
  else if (p === '/sales') page = <Today />;
  else if (p === '/map') page = <ToSiteMap />;
  else if (p === '/operators') page = <Operators />;
  else if (p.startsWith('/operators/')) page = <OperatorDetail name={decodeURIComponent(p.slice(11))} />;
  else if (p === '/dispatch') page = <Dispatch />;
  else if (p === '/catch-up') page = <CatchUp />;
  else if (p === '/calculators') page = <Calculators />;
  else if (p === '/ads') page = <Ads />;
  else if (p === '/agents') page = <Agents />;
  else if (p === '/build') page = <Builder key={location.search} />;
  else if (p.startsWith('/tools/')) page = <ToolPage key={p} id={decodeURIComponent(p.slice(7))} />;
  else if (p === '/custom') page = <Custom />;
  else if (p.startsWith('/custom/view/')) page = <CustomViewPage key={p} id={decodeURIComponent(p.slice(13))} />;
  else if (p.startsWith('/custom/')) page = <CustomCategory key={p} slug={decodeURIComponent(p.slice(8))} />;
  else if (p === '/reports') page = <Reports />;
  else if (p.startsWith('/r/')) page = <ReportPage id={p.slice(3)} />;
  else if (p === '/settings') page = <Settings />;
  else if (p === '/settings/sms') page = <Texts />;
  else if (p === '/settings/phone') page = <Phone />;
  else if (p === '/calls') page = <Calls />;
  else if (p === '/rentals') page = <Rentals />;
  else if (p === '/estimates') page = <Estimates />;
  else if (/^\/estimates\/[^/]+\/proposal$/.test(p)) page = <ProposalPage key={p} id={decodeURIComponent(p.split('/')[2])} />;
  else if (p.startsWith('/estimates/')) page = <EstimatePage key={p} id={decodeURIComponent(p.slice(11))} />;
  else if (p === '/purchasing') page = <Purchasing />;
  else if (p.startsWith('/purchasing/')) page = <PoPage key={p} id={decodeURIComponent(p.slice(12))} />;
  else if (p === '/controls') page = <Controls />;
  else if (p === '/accounting') page = <Accounting />;
  else if (p === '/projects') page = <Projects />;
  else if (p === '/roster') page = <Roster />;
  else if (p === '/master-tickets') page = <MasterTickets />;
  else if (/^\/projects\/[^/]+\/master\/\d{4}-\d{2}-\d{2}\/(day|night)$/.test(p)) { const [, , num, , day, shift] = p.split('/'); page = <MasterTicketPage key={p} project={decodeURIComponent(num)} day={day} shift={shift} />; }
  else if (p.startsWith('/projects/')) page = <ProjectPage key={p} id={decodeURIComponent(p.slice(10))} />;
  else page = <div className="empty"><h1>Not found</h1><p><Link to="/">Back to the start</Link></p></div>;
  const wide = p === '/dash' || p.startsWith('/finance') || p === '/board' || p === '/fleet' || p === '/home' || p === '/calendar' || p.startsWith('/team');
  const tabs = isCrew(role)
    ? [{ to: '/sheets', label: 'My day', icon: Icon.today }, { to: '/tickets', label: 'Work', icon: Icon.ticket }, { to: '/time', label: 'Time', icon: Icon.clock }, role === 'supervisor' && (meta?.settings as any)?.projects ? { to: '/master-tickets', label: 'Master', icon: Icon.reports } : { to: '/team', label: 'Team', icon: Icon.chat }, { to: '/settings', label: 'Me', icon: Icon.settings }]
    : role === 'sales' ? [{ to: '/sales/pipeline', label: 'Pipeline', icon: Icon.jobs }, OPS[5], { to: '/tasks', label: 'Follow-ups', icon: Icon.clock }, teamMode ? { to: '/dash', label: 'Dashboard', icon: Icon.board } : { to: '/sales', label: 'Market', icon: Icon.today }, { to: '/more', label: 'More', icon: Icon.more }]
    : role === 'dispatcher' ? [OPS[1], OPS[2], OPS[3], OPS[4], { to: '/more', label: 'More', icon: Icon.more }]
    : [OPS[0], OPS[1], OPS[2], OPS[3], { to: '/more', label: 'More', icon: Icon.more }];
  const film = filmOn(meta), fh = (to: string) => filmHides(meta, to);
  // Projects show in the menu only for companies that run large projects (settings.projects), so other workspaces keep their menu.
  const usesProjects = !!(meta?.settings as any)?.projects;
  // The lifecycle menu (settings.shell = 'lifecycle', large-project companies): the screens grouped by the life of the
  // work, from winning it to learning from it. Each screen still needs its permission; the server checks it again.
  const lifecycle = (meta?.settings as any)?.shell === 'lifecycle';
  // A company with its own sign-in page (settings.landing) shows its own name and mark, not Service Road's.
  const own = (meta?.settings as any)?.landing ? (meta?.company.name ?? '').split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') : '';
  // The owner's menu: hidden screens drop out and each group follows the owner's order (web/src/menu.ts).
  const arr = (nodes: any[]) => arrange((meta?.settings as any)?.menu, nodes.filter(Boolean) as any[], (n: any) => n.props.to).map((n: any) => n.key ? n : cloneElement(n, { key: n.props.to }));
  // A group's heading shows only when something under it does.
  // A group folds under its heading (studio, 2026-12-18: the full menu showed about 40 lines at once). The group with the
  // open screen always shows; each heading remembers its own state on this device.
  const group = (name: string, nodes: any[]) => {
    const x = arr(nodes); if (!x.length) return null;
    const here = x.some((n: any) => active(n.props.to)), open = here || (folds[name] ?? short);
    return <><button type="button" className="sidebar-h" aria-expanded={open} onClick={() => setFold(name, !open)}>{name}<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M3 4.5l3 3 3-3" /></svg></button>{open && x}</>;
  };
  // The short menu (worker/src/ops/screens.ts): what isn't on it waits on /add. Teams get the menu their owner set, with no Add.
  const menu = (meta?.settings as any)?.menu, short = shortMenu(menu) && !lifecycle, mayAdd = short && !isCrew(role);
  // The phone's tabs follow the menu. A team's own day, work orders and time are theirs whatever the office menu shows.
  const shown = tabs.filter(n => !fh(n.to) && !(short && (!isCrew(role) || n.to === '/team') && menuHides(menu, n.to)));
  const moreActive = !shown.slice(0, -1).some(t => active(t.to));
  return (
    <MetaCtx.Provider value={{ meta, reload: loadMeta }}>
      <div className={`app ${sideMin ? 'side-min' : ''}`}>
        {meta?.viewing && <ViewingBar meta={meta} />}
        {!meta?.viewing && user?.is_test && !meta?.settings.presentation ? <div className="viewbar test">Test account · {meta?.role}: real access rules. <button onClick={async () => { await api('/api/auth/signout', { method: 'POST' }); location.href = '/'; }}>Sign out</button></div> : null}
        {user?.id.startsWith('guest-') ? <div className="viewbar guest">A made-up company, read-only. <a href="/try">Switch role</a> <a href="/" onClick={async e => { e.preventDefault(); await api('/api/auth/signout', { method: 'POST' }).catch(() => {}); location.href = '/'; }}>Sign in</a></div> : null}
        {!meta?.viewing && <SandboxBar meta={meta} />}
        <aside className="side" ref={sideRef}>
          <div className="brand">{own ? <span className="ws-mark" aria-hidden="true">{own}</span> : <img src="/logo.svg" alt="" />}<div><b>{own ? meta?.company.name : PRODUCT}</b><span>{own ? role : `${meta?.company.name ?? ''}${role ? ` · ${role}` : ''}`}</span></div>
            <button className="side-toggle" onClick={toggleSide} aria-expanded={!sideMin} aria-label={sideMin ? 'Show the menu' : 'Hide the menu'} title={`${sideMin ? 'Show' : 'Hide'} the menu (${/Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl'} + \\)`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" /></svg></button></div>
          {role !== 'customer' && !noAi(meta) && <button type="button" className="side-ask" onClick={() => openAsk()} aria-label={`Ask ${AGENT} or search`} title={`Ask ${AGENT} or search (${/Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl'} + K)`}>{Icon.spark}<span>Ask {AGENT}</span><kbd>{/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></button>}
          {isCrew(role) && <Link to="/sheets" className={`navlink ${active('/sheets') ? 'on' : ''}`}>{Icon.today}My day</Link>}
          {isCrew(role) && <Link to="/tickets" className={`navlink ${active('/tickets') ? 'on' : ''}`}>{Icon.ticket}My work orders</Link>}
          {isCrew(role) && <Link to="/time" className={`navlink ${active('/time') ? 'on' : ''}`}>{Icon.clock}My time</Link>}
          {lifecycle ? LIFECYCLE.map(([group, items]) => {
            const links = items.filter(([to, , perm]) => (!perm || meta?.permissions.includes(perm)) && !(isCrew(role) && CREW_BLOCKED.test(to)) && !fh(to)).map(([to, label, , icon]) => <Link key={to} to={to} className={`navlink ${(to === '/projects' ? active('/projects') && !p.includes('/master/') : to === '/master-tickets' ? active(to) || p.includes('/master/') : active(to)) ? 'on' : ''}`}>{icon}{say(label)}</Link>);
            return links.length ? <Fragment key={group}><div className="sidebar-h">{group}</div>{links}</Fragment> : null;
          }) : <>
          {arr([
            ...OPS.filter(n => !isCrew(role) ? (n.to !== '/home' || ['owner', 'office', 'dispatcher'].includes(role)) : ['/board', '/fleet'].includes(n.to)).map(n => <Link key={n.to} to={n.to} className={`navlink ${active(n.to) ? 'on' : ''}`}>{n.icon}{n.label}</Link>),
            usesProjects && meta?.permissions.includes('projects') && <Link to="/projects" className={`navlink ${active('/projects') && !p.includes('/master/') ? 'on' : ''}`}>{Icon.reports}Projects</Link>,
            usesProjects && meta?.permissions.includes('roster') && <Link to="/roster" className={`navlink ${active('/roster') ? 'on' : ''}`}>{Icon.people}Roster</Link>,
            usesProjects && meta?.permissions.includes('master') && <Link to="/master-tickets" className={`navlink ${active('/master-tickets') || p.includes('/master/') ? 'on' : ''}`}>{Icon.ticket}Master work orders</Link>,
            <Link to="/calendar" className={`navlink ${active('/calendar') ? 'on' : ''}`}>{Icon.today}Calendar</Link>,
            <Link to="/team" className={`navlink ${active('/team') ? 'on' : ''}`}>{Icon.chat}Team<Unread /></Link>,
            meta?.permissions.includes('files') && <Link to="/files" className={`navlink ${active('/files') ? 'on' : ''}`}>{Icon.folder}Files</Link>,
            meta?.permissions.includes('alerts') && <Link to="/alerts" className={`navlink ${active('/alerts') ? 'on' : ''}`}>{Icon.bell}Alerts<AlertCount /></Link>,
            meta?.permissions.includes('pages') && <Link to="/pages" className={`navlink ${active('/pages') ? 'on' : ''}`}>{Icon.reports}Pages</Link>,
            meta?.permissions.includes('sitemap') && !fh('/sitemap') && <Link to="/sitemap" className={`navlink ${active('/sitemap') ? 'on' : ''}`}>{Icon.map}Site map</Link>,
          ])}
          {group('On the job', [
            role !== 'sales' && <Link to="/capture" className={`navlink ${active('/capture') ? 'on' : ''}`}>{Icon.camera}Capture</Link>,
            <Link to="/records" className={`navlink ${active('/records') ? 'on' : ''}`}>{Icon.reports}Records</Link>,
            meta?.permissions.includes('safety.write') && <Link to="/safety" className={`navlink ${active('/safety') ? 'on' : ''}`}>{Icon.shield}Safety</Link>,
            oil() && !fh('/roads') && <Link to="/roads" className={`navlink ${active('/roads') ? 'on' : ''}`}>{Icon.road}Roads and addresses</Link>,
            meta?.permissions.includes('tickets.write') && <Link to="/scan" className={`navlink ${active('/scan') ? 'on' : ''}`}>{Icon.camera}Scan parts</Link>,
            role !== 'sales' && <Link to="/stock" className={`navlink ${active('/stock') || p.startsWith('/t/') ? 'on' : ''}`}>{Icon.truck}Equipment and stock</Link>,
            role !== 'customer' && !fh('/calculators') && <Link to="/calculators" className={`navlink ${active('/calculators') ? 'on' : ''}`}>{Icon.reports}Calculators</Link>,
            !!meta?.settings.aiSeats && !fh('/agents') && <Link to="/agents" className={`navlink ${active('/agents') ? 'on' : ''}`}>{Icon.spark}Team agents</Link>,
            meta?.permissions.includes('rentals') && <Link to="/rentals" className={`navlink ${active('/rentals') ? 'on' : ''}`}>{Icon.jobs}Rentals</Link>,
          ])}
          {!isCrew(role) && <>{group('Office', [
            meta?.permissions.includes('tickets.approve') && <Link to="/tickets" className={`navlink ${active('/tickets') ? 'on' : ''}`}>{Icon.ticket}{say('Work orders')}</Link>,
            <Link to="/sheets" className={`navlink ${active('/sheets') ? 'on' : ''}`}>{Icon.reports}{say('Day sheets')}</Link>,
            meta?.permissions.includes('time.approve') && <Link to="/timesheets" className={`navlink ${active('/timesheets') ? 'on' : ''}`}>{Icon.clock}Timesheets</Link>,
            meta?.permissions.includes('renewals') && <Link to="/renewals" className={`navlink ${active('/renewals') ? 'on' : ''}`}>{Icon.shield}Renewals</Link>,
            meta?.permissions.includes('live.view') && !fh('/live') && <Link to="/live" className={`navlink ${active('/live') ? 'on' : ''}`}>{Icon.map}Live location</Link>,
            meta?.permissions.includes('sms') && !fh('/calls') && <Link to="/calls" className={`navlink ${active('/calls') ? 'on' : ''}`}>{Icon.chat}Calls and voicemail</Link>,
            meta?.permissions.includes('inbox') && !fh('/inbox') && <Link to="/inbox" className={`navlink ${active('/inbox') ? 'on' : ''}`}>{Icon.send}Inbox</Link>,
            meta?.permissions.includes('billing') && <Link to="/invoices" className={`navlink ${active('/invoices') || active('/prices') ? 'on' : ''}`}>{Icon.invoice}Invoices</Link>,
            meta?.permissions.includes('finance') && <Link to="/finance" className={`navlink ${active('/finance') ? 'on' : ''}`}>{Icon.reports}Finance</Link>,
            meta?.permissions.includes('spend') && <Link to="/spend" className={`navlink ${active('/spend') ? 'on' : ''}`}>{Icon.ops}Spend</Link>,
            meta?.permissions.includes('reports') && <Link to="/scheduled" className={`navlink ${active('/scheduled') ? 'on' : ''}`}>{Icon.send}Scheduled reports</Link>,
          ])}</>}
          {['owner', 'dispatcher', 'sales', 'office'].includes(role) && <>{(film ? (_: string, x: any[]) => arr(x) : group)('Sales', [
            meta?.permissions.includes('tasks') && !fh('/tasks') && <Link to="/tasks" className={`navlink ${active('/tasks') ? 'on' : ''}`}>{Icon.clock}Follow-ups</Link>,
            meta?.permissions.includes('quotes') && <Link to="/quotes" className={`navlink ${active('/quotes') ? 'on' : ''}`}>{Icon.invoice}Quotes</Link>,
            meta?.permissions.includes('ads') && !fh('/ads') && <Link to="/ads" className={`navlink ${active('/ads') ? 'on' : ''}`}>{Icon.send}Ad drafts</Link>,
            meta?.permissions.includes('crm') && !fh('/sales/pipeline') && <Link to="/sales/pipeline" className={`navlink ${active('/sales/pipeline') ? 'on' : ''}`}>{Icon.jobs}Pipeline</Link>,
            !teamMode && !fh('/sales') && <Link to="/sales" className={`navlink ${active('/sales') || active('/operators') ? 'on' : ''}`}>{Icon.today}Market</Link>,
          ])}</>}
          {role !== 'customer' && <ToolsNav active={active} owner={meta?.role === 'owner' && !meta.viewing} icon={Icon.reports} short={short} />}
          {meta?.permissions.includes('custom') && <CustomNav active={active} canBuild={meta.permissions.includes('custom.build')} icon={Icon.reports} short={short} />}
          {mayAdd && <Link to="/add" className={`navlink side-add ${active('/add') ? 'on' : ''}`}>{Icon.plus}Add</Link>}
          </>}
          
          <div className="grow" />
          {role === 'owner' && <ViewAsPicker />}
          {!lifecycle && arr([<Link to="/dash" className={`navlink ${active('/dash') ? 'on' : ''}`}>{Icon.board}Dashboard</Link>])}
          {arr([meta?.permissions.includes('connect') && !fh('/connections') && <Link to="/connections" className={`navlink ${active('/connections') || active('/import') ? 'on' : ''}`}>{Icon.plug}Connections</Link>,])}
          {!own && <Link to="/help" className={`navlink ${active('/help') ? 'on' : ''}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.9" /><path d="M12 17.2v.1" /></svg>Help</Link>}
          <Link to="/settings" className={`navlink ${active('/settings') ? 'on' : ''}`}>{Icon.settings}Settings</Link>
          {meta?.sample && !meta.settings.presentation && <div className="side-sample"><span className="sample-flag">Sample data</span><Link to="/settings#sample">Remove</Link></div>}
        </aside>
        <main className={`main ${wide ? 'wide' : ''}`}><TopNotes meta={meta} />{page}</main>
        {meta?.permissions.includes('live.share') && !meta.viewing && <LiveBeacon />}
        <nav className="tabbar">
          {shown.map((n, i) => <Link key={n.to} to={n.to} className={(i === shown.length - 1 ? moreActive : active(n.to)) ? 'on' : ''}>{n.icon}{n.label}{n.to === '/team' && <Unread />}{n.to === '/more' && meta?.permissions.includes('alerts') && <AlertCount />}</Link>)}
        </nav>
        <AskPanel />
        <PeekLayer />
        <Toaster />
      </div>
    </MetaCtx.Provider>
  );
}

// The Ask page was cut (Rylee, 2026-12-06): the Ask panel opens on every screen. Old links land on the start page with the panel open.
function AskPage() { const { go } = useRoute(); useEffect(() => { go('/'); setTimeout(() => openAsk(), 400); }, []); return null; }
function Redirect({ to }: { to: string }) { const { go } = useRoute(); useEffect(() => { go(to); }, []); return null; }

function Unread() {
  const [n, setN] = useState(0);
  useEffect(() => { const f = () => api('/api/ops/space/unread').then(x => setN(x.unread)).catch(() => {}); f(); const iv = setInterval(f, 30000); return () => clearInterval(iv); }, []);
  return n ? <span className="nav-badge">{n > 99 ? '99+' : n}</span> : null;
}

/** Alerts this person hasn't opened yet. */
function AlertCount() {
  const [n, setN] = useState(0);
  useEffect(() => { const f = () => api('/api/ops/alerts/unread').then(x => setN(x.unread)).catch(() => {}); f(); const iv = setInterval(f, 60000); addEventListener('sr-alerts', f); return () => { clearInterval(iv); removeEventListener('sr-alerts', f); }; }, []);
  return n ? <span className="nav-badge" aria-label={`${n} new`}>{n > 99 ? '99+' : n}</span> : null;
}

/** A practice workspace from the demo's Try the setup assistant (worker/src/sandbox.ts): say what it is and when it goes. */
function SandboxBar({ meta }: { meta: Meta | null }) {
  const until = (meta?.settings as any)?.sandboxUntil as string | undefined;
  if (!(meta?.settings as any)?.sandbox) return null;
  const when = until ? new Date(until).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'after a day';
  return <div className="viewbar guest sandbox">Practice workspace<span className="vb-long">: nothing is emailed or texted, and it is wiped {when}.</span><span className="vb-short">, wiped {when}.</span> <a className="vb-long" href="https://serviceroad.ca/#contact">Book a walkthrough</a> <a href="/try" onClick={async e => { e.preventDefault(); await api('/api/auth/signout', { method: 'POST' }).catch(() => {}); location.href = '/try'; }}>Leave</a></div>;
}

function ViewingBar({ meta }: { meta: Meta }) {
  const v = getViewAs();
  return <div className="viewbar">Viewing as <b>{v?.label ?? meta.viewing}</b>: exactly what they can see and do. <button onClick={() => setViewAs(null)}>Back to owner view</button></div>;
}

/** A company's booking page: <slug>.book.serviceroad.ca, or /book/<slug> on the app's own address. */
const bookSlug = () => location.hostname.match(/^([a-z0-9-]+)\.book\.serviceroad\.ca$/)?.[1] ?? (location.pathname.startsWith('/book/') ? decodeURIComponent(location.pathname.slice(6).split('/')[0]) : '');
/** A page a company made for people outside it: /p/<company>/<page>, or one person's private link /l/<key>. The page's API address, or ''. */
const outsideBase = () => { const pub = location.pathname.match(/^\/p\/([^/]+)\/([^/]+)\/?$/), link = location.pathname.match(/^\/l\/([^/]+)\/?$/); return pub ? `/api/page/pub/${pub[1]}/${pub[2]}` : link ? `/api/page/link/${link[1]}` : ''; };
const isExplore = () => location.pathname === '/explore' || location.pathname.startsWith('/explore/') || location.pathname === '/pricing';

function Root() {
  const [state, setState] = useState<{ user: User | null; vapid: string; ready: boolean }>({ user: null, vapid: '', ready: false });
  useEffect(() => {
    if (bookSlug() || outsideBase() || /^\/(renew|auditor)\//.test(location.pathname) || location.pathname.startsWith('/approve/') || location.pathname.startsWith('/pay/') || location.pathname.startsWith('/q/') || location.pathname === '/try' || isExplore()) { setState(s => ({ ...s, ready: true })); return; }
    api<{ user: User; vapidPublicKey: string }>('/api/me').then(d => {
      // Free and Individual accounts have no company workspace: they live in the facility explorer.
      if (d.user?.kind === 'public') { location.replace('/explore'); return; }
      setState({ user: d.user, vapid: d.vapidPublicKey, ready: true });
    }).catch(() => setState(s => ({ ...s, ready: true })));
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then(reg => {
      // The page is up, so a new version may take over (sw.js). A few seconds' grace for whatever is still on its way through the old one.
      const over = (w: ServiceWorker | null) => { if (w) setTimeout(() => w.postMessage('take-over'), 5000); };
      over(reg.waiting);
      const watch = (w: ServiceWorker | null) => w?.addEventListener('statechange', () => { if (w.state === 'installed' && reg.active) over(w); });
      watch(reg.installing); reg.addEventListener('updatefound', () => watch(reg.installing));
    }).catch(() => {});
  }, []);
  const setUser = (u: User | null) => { setState(s => ({ ...s, user: u })); if (u) api('/api/me').then(d => setState(s => ({ ...s, vapid: d.vapidPublicKey }))); };
  if (bookSlug()) return <Router><Book slug={bookSlug()} /><Toaster /></Router>;
  if (outsideBase()) return <Router><Outside base={outsideBase()} /><Toaster /></Router>;
  if (location.pathname.startsWith('/renew/')) return <Router><RenewalSend token={decodeURIComponent(location.pathname.slice(7))} /><Toaster /></Router>;
  if (location.pathname.startsWith('/auditor/')) return <Router><AuditorPage token={decodeURIComponent(location.pathname.slice(9))} /><Toaster /></Router>;
  if (location.pathname.startsWith('/q/')) return <Router><QuoteAccept token={decodeURIComponent(location.pathname.slice(3))} /><Toaster /></Router>;
  if (location.pathname.startsWith('/approve/')) return <Router><ApprovePage token={decodeURIComponent(location.pathname.slice(9))} /><Toaster /></Router>;
  if (location.pathname.startsWith('/pay/')) return <Router><PayPage token={decodeURIComponent(location.pathname.slice(5))} /><Toaster /></Router>;
  if (location.pathname === '/try') return <Router><TryDemo /></Router>;
  if (isExplore()) return <Router><Explore /></Router>;
  if (!state.ready) return null;
  return (
    <SessionCtx.Provider value={{ user: state.user, vapid: state.vapid, setUser }}>
      <Router>{location.pathname.startsWith('/w/') ? <WorkspaceSignIn slug={decodeURIComponent(location.pathname.slice(3).split('/')[0])} /> : !state.user ? <SignIn /> : location.pathname === '/allow-ai' ? <AllowAi /> : location.pathname.startsWith('/confirm/') ? <ConfirmAi /> : <Shell />}</Router>
    </SessionCtx.Provider>
  );
}

// A sign-in window (linkin.tsx) shows only its own small page, never the whole app.
const signInBack = signInReturn();
startGlass();
createRoot(document.getElementById('root')!).render(signInBack || location.pathname === '/link-wait' ? <SignInWindow done={signInBack} /> : <StrictMode><Root /></StrictMode>);
