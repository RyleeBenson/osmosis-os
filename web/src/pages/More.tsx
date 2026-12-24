import { Link, Icon } from '../ui';
import { useMeta, ow, say, vw } from '../ops';
import { useAccess, MARKET_PATHS } from '../mode';
import { filmHides, filmOn } from '../film';
import { menuHides, menuRank, shortMenu } from '../menu';
import { CustomNav } from './Custom';
import { ToolsNav } from './Builder';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

// Phone: everything that doesn't fit in the five tabs.
export default function More() {
  const { meta } = useMeta();
  const acc = useAccess();
  const short = shortMenu(meta?.settings.menu);
  // With the short menu, Import and Catch me up are reached from Home and Fleet, and the company's own lists are named one by one below.
  const elsewhere = (to: string) => short && (['/import', '/catch-up', '/custom'].includes(to) || (to === '/prices' && menuHides(meta?.settings.menu, '/invoices')));
  // Same order as the side menu (2026-12-07): daily screens, field and yard, office, sales, then the rest.
  const items = [
    { to: '/home', label: 'Home', d: 'The business on one page, with your brief', icon: Icon.today, perm: 'home' },
    // Large-project companies (settings.projects): the plan, the roster and the master tickets.
    ...((meta?.settings as any)?.projects ? [
      { to: '/projects', label: 'Projects', d: 'Turnarounds and programs: staffing, budget, jobs', icon: Icon.reports, perm: 'projects' },
      { to: '/roster', label: 'Roster', d: 'Who works where for the weeks ahead, with fatigue and double-booking flags', icon: Icon.people, perm: 'roster' },
      { to: '/master-tickets', label: 'Master tickets', d: 'Each shift checked against the plan, reviewed and approved', icon: Icon.ticket, perm: 'master' },
    ] : []),
    { to: '/calendar', label: 'Calendar', d: 'Jobs, shop days, time off and expiries; add to your phone', icon: Icon.today },
    { to: '/team', label: 'Team', d: 'Channels and threads for dispatch, shop, safety, office', icon: Icon.chat },
    { to: '/files', label: 'Files', d: 'Every file in the company in one place: chats, jobs, records, papers and your own folders', icon: Icon.folder, perm: 'files' },
    { to: '/alerts', label: 'Alerts', d: 'Get told when something happens, or at a time you pick', icon: Icon.bell, perm: 'alerts' },
    { to: '/pages', label: 'Pages', d: 'Pages and private links for customers, haulers and suppliers', icon: Icon.reports, perm: 'pages' },
    { to: '/sitemap', label: 'Site map', d: ow('Find any LSD, well, pad or facility on satellite; gate codes and notes', `Your sites, ${vw().yards} and ${vw().vehicles} on satellite; gate codes and notes`), icon: Icon.map, perm: 'sitemap' },
    { to: '/people', label: 'People', d: ow('Crew, licences, tickets, time off', 'Your team, licences, certificates, time off'), icon: Icon.people },
    { to: '/customers', label: 'Customers', d: ow('Operators, sites, contacts and their timelines', 'Customers, sites, contacts and their timelines'), icon: Icon.building },
    { to: '/capture', label: 'Capture', d: `Photograph ${vw().oil ? 'tickets' : vw().workOrders}, invoices, the whiteboard, or paste a customer text`, icon: Icon.camera },
    { to: '/records', label: 'Records', d: 'Documents, notes and photos of paperwork, searchable', icon: Icon.reports },
    { to: '/safety', label: 'Safety', d: ow('Hazard assessments, journeys and check-ins, near misses and incidents', 'Safety checks, check-ins, near misses and incidents'), icon: Icon.shield, perm: 'safety.write' },
    { to: '/roads', label: 'Roads and LSDs', d: 'LSD finder and road reports on today’s routes', icon: Icon.road },
    { to: '/custom', label: 'Your own categories', d: `Lists your company keeps, like products to sell or incoming resumes; ask ${AGENT} to build one`, icon: Icon.reports, perm: 'custom' },
    { to: '/calculators', label: 'Calculators', d: ow('Tank volumes, pipe tallies and the ones your owner adds', `Describe the math you do by hand and ${PRODUCT} drafts a calculator for it`), icon: Icon.reports },
    ...(meta?.settings.aiSeats ? [{ to: '/agents', label: 'Team agents', d: 'An AI agent for each team, set up the way the team works', icon: Icon.spark }] : []),
    { to: '/rentals', label: 'Rentals', d: 'Booking requests to confirm, what is out and due back, prices', icon: Icon.jobs, perm: 'rentals' },
    { to: '/tickets', label: say('Field tickets'), d: vw().oil ? 'Review, approve and fix tickets from the field' : `Review, approve and fix ${vw().workOrders} from the field`, icon: Icon.ticket, perm: 'tickets.approve' },
    { to: '/sheets', label: say('Crew sheets'), d: ow("Each person's day: jobs, sites, crew, directions", "Each person's day: jobs, sites, who's with them, directions"), icon: Icon.reports },
    // Approvers get Timesheets; anyone else only sees My time when their sign-in is linked to an employee record.
    ...(meta?.permissions.includes('time.approve') ? [{ to: '/timesheets', label: 'Timesheets', d: 'Approve hours, overtime and LOA; export to payroll', icon: Icon.clock }]
      : meta?.personId ? [{ to: '/time', label: 'My time', d: 'Your hours this pay period', icon: Icon.clock }] : []),
    { to: '/renewals', label: 'Renewals', d: ow('Tickets, licences and CVIPs running out: send the reminder, check the new card', 'Certificates, licences and inspections running out: send the reminder, check the new card'), icon: Icon.shield, perm: 'renewals' },
    { to: '/live', label: 'Live location', d: 'Where people on shift are, if they turned sharing on', icon: Icon.map, perm: 'live.view' },
    { to: '/calls', label: 'Calls and voicemail', d: 'Missed calls and voicemails, written out, to call back', icon: Icon.chat, perm: 'sms' },
    { to: '/inbox', label: 'Inbox', d: 'Company email sorted by the AI', icon: Icon.send, perm: 'inbox' },
    { to: '/invoices', label: 'Invoices', d: `Approved ${vw().oil ? 'tickets' : vw().workOrders} into invoices, export to accounting`, icon: Icon.invoice, perm: 'billing' },
    { to: '/prices', label: 'Price book', d: 'Standard and customer rates', icon: Icon.jobs, perm: 'billing' },
    { to: '/finance', label: 'Finance', d: `Revenue, profit by ${vw().vehicle} and job, who owes us, the next 90 days`, icon: Icon.reports, perm: 'finance' },
    { to: '/spend', label: 'Spend', d: 'Fuel and card charges, and supplier invoices and receipts', icon: Icon.ops, perm: 'spend' },
    { to: '/scheduled', label: 'Scheduled reports', d: 'Daily, weekly and customer reports written by AI, sent on schedule', icon: Icon.send, perm: 'reports' },
    { to: '/tasks', label: 'Follow-ups', d: 'Calls and emails to return, quotes to send; reminders on your phone', icon: Icon.clock, perm: 'tasks' },
    { to: '/quotes', label: 'Quotes', d: 'Price work from the price book; customer accepts from a link; one click to the job', icon: Icon.invoice, perm: 'quotes' },
    { to: '/sales/pipeline', label: 'Sales pipeline', d: 'Who to call, deals, weekly report', icon: Icon.jobs, perm: 'crm' },
    { to: '/sales', label: 'Market', d: 'New licences and spuds, operators, AI plans and the reports it wrote', icon: Icon.today },
    { to: '/catch-up', label: 'Catch me up', d: 'What you or the company did over the last week, from the records', icon: Icon.reports },
    { to: '/import', label: 'Import', d: 'Fleet and crew lists from CSV or Google Sheets', icon: Icon.upload, perm: 'import' },
    { to: '/dash', label: 'Dashboard', d: `Your ${vw().vehicles}, people and work, the way you set it up`, icon: Icon.board },
    { to: '/connections', label: 'Connections', d: ow('Email, fuel cards, accounting, GPS, FieldCap', 'Email, files, accounting, cards, GPS'), icon: Icon.plug, perm: 'connect' },
    { to: '/settings', label: 'Settings', d: 'Notifications, team and roles, connections', icon: Icon.settings },
    ...(short ? [{ to: '/add', label: 'Add', d: 'More screens for your menu, or create your own', icon: Icon.plus }] : []),
    { to: '/help', label: 'Help', d: `Setting up and using ${PRODUCT}, step by step`, icon: Icon.settings },
  ];
  return (
    <>
      <div className="head"><div><h1>More</h1></div></div>
      <div className="sheet">{items.filter((i: any) => (!i.perm || meta?.permissions.includes(i.perm)) && !(acc?.mode === 'team' && MARKET_PATHS.test(i.to)) && !filmHides(meta, i.to) && !menuHides((meta?.settings as any)?.menu, i.to) && !elsewhere(i.to)).sort((x: any, y: any) => (meta?.settings as any)?.menu?.order?.length ? menuRank((meta?.settings as any).menu, x.to) - menuRank((meta?.settings as any).menu, y.to) : 0).map(i => <Link key={i.to} to={i.to} className="navlink more-link">{i.icon}<div><div style={{ fontWeight: 600, color: 'var(--ink)' }}>{i.label}</div><div className="tiny mute">{i.d}</div></div></Link>)}</div>
      {short && <div className="more-own"><ToolsNav active={() => false} owner={false} icon={Icon.reports} short /><CustomNav active={() => false} canBuild={false} icon={Icon.reports} short /></div>}
    </>
  );
}
