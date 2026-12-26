// The owner's home: the whole business on one screen, with what needs a decision today at the top.
import { useEffect, useState, type ReactNode } from 'react';
import { deskWork, isOilfield } from '../../../worker/src/ops/words';
import { api, fmtInt } from '../api';
import { Link, useRoute, useSession, toast, Skeleton, toastErr, Icon } from '../ui';
import { useMeta, dayLabel, plural, can, vw, cap, say as sayLabel } from '../ops';
import { RentalsCard } from './Rentals';
import { useRenewalCount } from './Renewals';
import { md, openAsk, linkify, suggestFor } from '../ask';
import { localAi, noAi, NoAiLine } from '../aikey';
import { SafetyCard } from './Safety';
import { FollowUpsCard } from './Accounts';
import { fmtPhone } from './Calls';
import { filmOn } from '../film';
import { menuHides } from '../menu';
import { screenOf } from '../../../worker/src/ops/screens';
import { AddViewButton, BuildToolButton, HomeViews } from '../ownviews';
import { HomeTools } from './Builder';
import { AGENT, PRODUCT } from '../../../worker/src/brand';

const money = (n: number) => { const s = n < 0 ? '−' : '', a = Math.abs(n); return a >= 10000 ? `${s}$${Math.round(a / 1000)}k` : `${s}$${fmtInt(Math.round(a))}`; };

export default function Home() {
  const { meta } = useMeta();
  const { user } = useSession();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const [fresh, setFresh] = useState('');   // a custom view made from this screen just now
  const rn = useRenewalCount(!!meta && can(meta, 'renewals'));
  const load = () => api('/api/ops/home').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  async function writeBrief(auto = false) {
    setBriefBusy(true);
    try { const b = await api('/api/ops/home/brief', { method: 'POST' }); setD((x: any) => ({ ...x, brief: b, links: [...(b.links ?? []), ...(x?.links ?? [])] })); } catch (e: any) { if (!auto) toastErr(e.message); } finally { setBriefBusy(false); }
  }
  // A brand-new company has nothing to brief on yet: don't spend an AI call to say everything is $0.
  const empty = !!meta && !meta.counts.units && !meta.counts.jobs;
  useEffect(() => { if (d && !noAi(meta) && !localAi(meta) && !d.brief && !briefBusy && !empty) writeBrief(true); }, [d?.today, empty]);
  if (!meta) return null;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const bill = d?.billing;
  const sf = d?.safety;
  // Film mode (demo recordings only) leaves out calls and follow-ups: neither is something an ad can show yet.
  // Pipeline, Safety and Roads show here only when the company has them on its menu.
  const noPipe = menuHides(meta.settings.menu, '/sales/pipeline'), noSafety = menuHides(meta.settings.menu, '/safety');
  const film = filmOn(meta), calls = film ? [] : d?.calls;
  const tm = d?.time;
  /** A company with no vehicles gets no truck tiles. Oilfield companies keep them from the first day. */
  const noFleet = !film && !isOilfield(meta.settings) && (d ? d.trucks.total === 0 : deskWork(meta.settings));
  const issues = d ? (calls?.length ?? 0) + d.atRisk.length + d.trucks.down.length + d.compliance.expired.length + d.compliance.cvip.filter((c: any) => c.expired && !d.trucks.down.some((u: any) => u.id === c.id)).length + (bill?.unbilled.n ? 1 : 0) + (bill?.disputed.length ?? 0) + (sf?.journeys.overdue.length ?? 0) + (sf?.missingFlha.length && !noSafety ? 1 : 0) + (sf?.openReports.filter((r: any) => r.kind === 'incident').length ?? 0) : 0;
  return (
    <>
      <div className="head">
        <div>
          <div className="home-date">{dayLabel(meta.today)}</div>
          <h1 style={{ marginTop: 8 }}>{greet}{user?.name ? `, ${user.name.split(' ')[0]}` : ''}.</h1>
          <p>{!d ? 'Pulling today together…' : issues ? `${plural(issues, 'thing needs', 'things need')} a decision today. Everything else is on track.` : 'Nothing needs you today. Here is how the business is running.'}</p>
        </div>
        <div className="row wrap" style={{ gap: 6 }}><AddViewButton onSaved={id => setFresh(id)} /><BuildToolButton /><Link to="/catch-up" className="btn ghost">Catch me up</Link></div>
      </div>

      {noAi(meta) ? <NoAiLine /> : <HomeAsk first={user?.name?.split(' ')[0]} tries={suggestFor(meta.role, meta.settings).slice(0, 4)} />}

      <MenuNote />
      <SetupChecklist />

      {!noAi(meta) && !(localAi(meta) && !d?.brief) && <div className="sect home-brief">
        <div className="sect-h"><h2>Today's brief</h2><div className="row"><span className="tiny mute">{d?.brief ? `written ${new Date(d.brief.created_at).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })} from today's records` : ''}</span><button className="btn ghost sm" onClick={() => writeBrief()} disabled={briefBusy}>{briefBusy ? 'Writing…' : 'Refresh'}</button>{['owner', 'dispatcher', 'office', 'sales'].includes(meta?.role ?? '') && <Link to="/brief" className="btn ghost sm">Full morning brief</Link>}</div></div>
        <div className="brief-b">{d?.brief ? md(film ? d.brief.text.split('\n').filter((l: string) => !/^\W*Sales\b/i.test(l)).join('\n')   : d.brief.text, undefined, d.links) : empty ? <p className="mute small" style={{ margin: 0 }}>Your brief starts once there is work in {PRODUCT}. <Link to="/jobs">Add a job</Link>{meta.role === 'owner' && <> or <Link to="/setup">let {AGENT} do it</Link></>}.</p> : <Skeleton rows={4} />}</div>
      </div>}

      <div className={`grid ${noFleet ? 'g2' : film || noPipe ? 'g3' : 'g4'} home-kpis`}>
        {!noFleet && <><Kpi label={`${cap(vw().vehicles)} working today`} v={d ? `${d.trucks.busy}/${d.trucks.total}` : '–'} sub={d ? (vw().oil ? `${d.trucks.idle.length} idle · ${d.trucks.down.length} down` : `${d.trucks.idle.length} free · ${d.trucks.down.length} out of service`) : ''} onClick={() => go('/board')} bar={d ? d.trucks.busy / Math.max(1, d.trucks.total) : 0} />
        <Kpi label="Utilization" v={d ? `${d.utilization.next7}%` : '–'} sub={d ? `next 7 days booked · last 7 days ${d.utilization.past7}%` : ''} onClick={() => go('/fleet')} bar={d ? d.utilization.next7 / 100 : 0} /></>}
        <Kpi label="Booked work · next 7 days" v={d ? money(d.revenue.next7) : '–'} sub={d ? `about, at your rates · last 7 days ${money(d.revenue.past7)}` : ''} onClick={() => go('/jobs')} />
        {!film && !noPipe && <Kpi label="Sales pipeline" v={d ? money(d.sales.openValue) : '–'} sub={d ? `${d.sales.open} open · won this month ${money(d.sales.wonMonth)}${d.sales.overdue ? ` · ${d.sales.overdue} follow-ups late` : ''}` : ''} onClick={() => go('/sales/pipeline')} />}
      </div>

      <HomeTools />
      <HomeViews fresh={fresh} />

      {!d ? <Skeleton rows={8} /> : (
        <div className="home-cols">
          <div className="stack" style={{ gap: 14 }}>
            <Card title="Needs a decision today" tone={sf?.journeys.overdue.length || d.trucks.down.some((u: any) => u.needs?.length) ? 'red' : d.atRisk.length || d.trucks.down.length || calls?.length || bill?.unbilled.n || bill?.disputed.length || (sf?.missingFlha.length && !noSafety) ? 'amber' : 'green'} empty={vw().oil ? 'Every job today and tomorrow has its trucks, and every finished job has a ticket.' : `Every job today and tomorrow is covered, and every finished job has a ${vw().workOrder}.`}>
              {sf?.journeys.overdue.map((o: any) => <Row key={o.id} onClick={() => go('/safety/journeys')} left={<><b><L to={`/people/${o.person_id}`}>{o.name}</L> hasn’t checked in</b><div className="tiny mute">{o.status === 'on_site' ? 'Working at' : 'Driving to'} {o.to}{o.escalated ? ' · dispatch alerted' : ''}</div></>} right={<><span className="small">{o.minutes} min late</span><div className="tiny" style={{ color: 'var(--red)', fontWeight: 600 }}>call now</div></>} />)}
              {/* A truck that went down with work booked on it: someone is waiting, so it sits right under the safety calls. */}
              {d.trucks.down.filter((u: any) => u.needs?.length).map((u: any) => <Row key={u.id} onClick={() => go(u.needs?.length ? `/board?d=${u.needs[0].date}` : `/fleet/${u.id}`)} left={<><b><L to={`/fleet/${u.id}`}>{u.unit_no}</L></b> down<div className="tiny mute">{u.why}</div></>} right={u.needs?.length ? <><span className="pill red">{cap(vw().vehicle)}</span><div className="tiny" style={{ color: 'var(--red)', fontWeight: 600 }}>{u.needs.map((n: any) => n.number).join(', ')} {u.needs.length > 1 ? 'need' : 'needs'} a {vw().vehicle}</div></> : <span className="pill amber">Truck</span>} />)}
              {/* Someone called and nobody has called them back: a missed call or a voicemail not yet marked dealt with. */}
              {calls?.slice(0, 3).map((c: any) => <Row key={c.id} onClick={() => go('/calls')} left={<><b>{c.status === 'voicemail' ? 'Voicemail' : 'Missed call'} from {fmtPhone(c.who)}</b><div className="tiny mute">{c.summary || (c.status === 'voicemail' ? 'Transcript on its way' : 'No voicemail left')}</div></>} right={<span className="small mute">{new Date(c.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>} />)}
              {calls?.length > 3 && <Row onClick={() => go('/calls')} left={<span className="small">{plural(calls.length - 3, 'more call')} to return</span>} right={<span className="small mute">Calls</span>} />}
              {/* Booking requests wait for a person: nothing is promised to the customer until someone confirms. */}
              {d.rentals?.waiting > 0 && <Row onClick={() => go('/rentals')} left={<><b>{plural(d.rentals.waiting, 'booking request')} to confirm</b><div className="tiny mute">{d.rentals.requests.slice(0, 3).map((r: any, i: number) => <span key={r.number}>{i ? ' · ' : ''}<L to={rentalTo(r)}>{r.number} {r.item.split(' · ')[0]}</L> for {linkify(r.who, d.links, r.number)}</span>)}</div></>} right={<span className="small mute">Rentals</span>} />}
              {d.rentals?.overdue.length > 0 && <Row onClick={() => go('/rentals')} left={<><b>{plural(d.rentals.overdue.length, 'rental')} overdue</b><div className="tiny mute">{d.rentals.overdue.map((r: any, i: number) => <span key={r.number}>{i ? ' · ' : ''}<L to={rentalTo(r)}>{r.number} {r.item.split(' · ')[0]}</L> with {linkify(r.who, d.links, r.number)}</span>)}</div></>} right={<span className="small" style={{ color: 'var(--red)' }}>Call</span>} />}
              {sf?.missingFlha.length > 0 && !noSafety && <Row onClick={() => go('/safety/flha')} left={<><b>{vw().oil ? `${plural(sf.missingFlha.length, 'crew')} working with no hazard assessment` : `${plural(sf.missingFlha.length, 'job')} under way with no safety check`}</b><div className="tiny mute">{sf.missingFlha.slice(0, 4).map((m: any) => `${m.number} ${m.unit_no}`).join(' · ')}</div></>} right={<span className="pill amber">Safety</span>} />}
              {sf?.openReports.filter((r: any) => r.kind === 'incident' && r.status === 'open').map((r: any) => <Row key={r.id} onClick={() => go(`/safety/${r.id}`)} left={<><b>{r.number}</b> {r.title}<div className="tiny mute">Reported by {r.author}</div></>} right={<span className="pill red">Incident</span>} />)}
              {tm?.lastPeriod.open > 0 && !tm.lastPeriod.exported && <Row onClick={() => go(`/timesheets`)} left={<><b>Last pay period isn’t closed</b><div className="tiny mute">{tm.lastPeriod.open} day{tm.lastPeriod.open > 1 ? 's' : ''} from {tm.lastPeriod.people} {tm.lastPeriod.people > 1 ? 'people' : 'person'} not approved</div></>} right={<span className="pill amber">Payroll</span>} />}
              {bill?.unbilled.n > 0 && <Row onClick={() => go('/tickets')} left={<><b>{vw().oil ? `${plural(bill.unbilled.n, 'truck')} worked with no ticket` : `${plural(bill.unbilled.n, vw().vehicle)} worked with no ${vw().workOrder}`}</b><div className="tiny mute">{bill.unbilled.top.map((r: any, i: number) => <span key={r.booking_id}>{i ? ' · ' : ''}<L to={`/jobs/${r.job_id}`}>{r.number}</L> {r.unit_id ? <L to={`/fleet/${r.unit_id}`}>{r.unit_no}</L> : r.unit_no}</span>)}{bill.unbilled.n > bill.unbilled.top.length ? ' · …' : ''}</div></>} right={<><span className="small">about {money(bill.unbilled.value)}</span><div className="tiny" style={{ color: 'var(--red)', fontWeight: 600 }}>not billed</div></>} />}
              {bill?.disputed.map((x: any) => <Row key={x.id} onClick={() => go(`/tickets/${x.id}`)} left={<><b>{x.number}</b> <L to={`/customers/${x.customer_id}`}>{x.customer}</L><div className="tiny mute">{x.dispute_reason || 'Disputed'}</div></>} right={<span className="pill red">Disputed</span>} />)}
              {bill?.overdueInvoices.map((x: any) => <Row key={x.id} onClick={() => go(`/invoices/${x.id}`)} left={<><b>{x.number}</b> <L to={`/customers/${x.customer_id}`}>{x.customer}</L><div className="tiny mute">Due {x.due_date}</div></>} right={<><span className="small">{money(x.total)}</span><div className="tiny" style={{ color: 'var(--red)', fontWeight: 600 }}>overdue</div></>} />)}
              {d.atRisk.map((j: any) => <Row key={j.id} onClick={() => go(`/board?d=${j.req_date}`)} left={<><b><L to={`/jobs/${j.id}`}>{j.number}</L></b> <L to={`/customers/${j.customer_id}`}>{j.customer}</L>{j.priority === 'urgent' && <span className="pill red" style={{ marginLeft: 6 }}>Urgent</span>}{j.requested_by_customer_online && <span className="pill blue" style={{ marginLeft: 6 }}>Customer request</span>}<div className="tiny mute">{j.title}</div></>} right={<><span className="small">{j.req_date === d.today ? 'Today' : 'Tomorrow'} {j.req_start}</span><div className="tiny" style={{ color: 'var(--amber)', fontWeight: 600 }}>needs {plural(j.open, 'unit')}</div></>} />)}
              {d.quotes?.acceptedNotBooked.map((q: any) => <Row key={q.id} onClick={() => go(`/quotes/${q.id}`)} left={<><b>Quote {q.number} accepted</b> {q.customer}<div className="tiny mute">{q.title} · make the job</div></>} right={<span className="small">{money(q.total)}</span>} />)}
              {d.reportsAwaiting?.map((r: any) => <Row key={r.id} onClick={() => go(`/scheduled?run=${r.id}`)} left={<><b>Customer report for {r.customer}</b><div className="tiny mute">Written by AI; review it before it goes out</div></>} right={<span className="pill amber">Review</span>} />)}
              {d.trucks.down.filter((u: any) => !u.needs?.length).map((u: any) => <Row key={u.id} onClick={() => go(u.needs?.length ? `/board?d=${u.needs[0].date}` : `/fleet/${u.id}`)} left={<><b><L to={`/fleet/${u.id}`}>{u.unit_no}</L></b> down<div className="tiny mute">{u.why}</div></>} right={u.needs?.length ? <><span className="pill red">{cap(vw().vehicle)}</span><div className="tiny" style={{ color: 'var(--red)', fontWeight: 600 }}>{u.needs.map((n: any) => n.number).join(', ')} {u.needs.length > 1 ? 'need' : 'needs'} a {vw().vehicle}</div></> : <span className="pill amber">Truck</span>} />)}
            </Card>
            {tm && tm.waiting > 0 && <Card title="Timesheets" empty=""><Row onClick={() => go('/timesheets')} left={<span className="small">{plural(tm.waiting, 'day')} submitted by {vw().oil ? 'crews' : 'the team'}, waiting for approval</span>} right={<span className="small mute">Pay period ends in {plural(tm.daysLeft, 'day')}</span>} /></Card>}
            {meta && (can(meta, 'time.approve') || can(meta, 'billing')) && <BackOfficeCard canTime={can(meta, 'time.approve')} canBill={can(meta, 'billing')} />}
            {bill && (bill.toReview.n + bill.readyToInvoice.n + bill.waitingOnCustomer.n > 0) && <Card title="Billing" empty="">
              {bill.toReview.n > 0 && <Row onClick={() => go('/tickets?status=signed')} left={<span className="small">{plural(bill.toReview.n, vw().oil ? 'ticket' : vw().workOrder)} approved by the customer, waiting on the office</span>} right={<span className="small">{money(bill.toReview.value)}</span>} />}
              {bill.readyToInvoice.n > 0 && <Row onClick={() => go('/invoices')} left={<span className="small">{plural(bill.readyToInvoice.n, vw().oil ? 'ticket' : vw().workOrder)} ready to invoice</span>} right={<span className="small">{money(bill.readyToInvoice.value)}</span>} />}
              {bill.waitingOnCustomer.n > 0 && <Row onClick={() => go('/tickets?status=submitted')} left={<span className="small">{plural(bill.waitingOnCustomer.n, vw().oil ? 'ticket' : vw().workOrder)} waiting on the customer{bill.waitingOnCustomer.stale ? `, ${bill.waitingOnCustomer.stale} for over 3 days` : ''}</span>} right={<span className="small mute">{vw().oil ? 'Tickets' : cap(vw().workOrders)}</span>} />}
            </Card>}
            <Card title="Compliance" tone={d.compliance.expired.length ? 'red' : d.compliance.expiring.length || d.compliance.cvip.length || d.compliance.documents?.length ? 'amber' : 'green'} empty="All tickets, CVIPs and services are current.">
              {rn && rn.to_check > 0 && <Row onClick={() => go('/renewals?tab=check')} left={<><b>{plural(rn.to_check, 'renewed card')} to check</b><div className="tiny mute">The photo is in. Confirm the new date.</div></>} right={<span className="pill amber">Check</span>} />}
              {rn && rn.to_send > 0 && <Row onClick={() => go('/renewals?tab=send')} left={<><b>{plural(rn.to_send, 'reminder')} ready to send</b><div className="tiny mute">Each with a private link to send back the new card</div></>} right={<span className="small mute">Renewals</span>} />}
              {d.compliance.expired.map((c: any, i: number) => <Row key={'e' + i} onClick={() => go(`/people/${c.person_id}`)} left={<><b><L to={`/people/${c.person_id}`}>{c.person}</L></b><div className="tiny mute">{c.name}</div></>} right={<span className="pill red">Expired {c.date}</span>} />)}
              {d.compliance.cvip.map((c: any) => <Row key={'c' + c.id} onClick={() => go(`/fleet/${c.id}`)} left={<><b><L to={`/fleet/${c.id}`}>{c.unit_no}</L></b><div className="tiny mute">{vw().oil ? 'CVIP inspection' : 'Inspection'}</div></>} right={<span className={`pill ${c.expired ? 'red' : 'amber'}`}>{c.date}</span>} />)}
              {(d.compliance.documents ?? []).map((c: any) => <Row key={'d' + c.id} onClick={() => go(c.link)} left={<><b><L to={c.link}>{c.who}</L></b><div className="tiny mute">{c.label}</div></>} right={<span className={`pill ${c.expired ? 'red' : 'amber'}`}>{c.date}</span>} />)}
              {d.compliance.service.map((s: any) => <Row key={'s' + s.id} onClick={() => go(`/fleet/${s.id}`)} left={<><b><L to={`/fleet/${s.id}`}>{s.unit_no}</L></b><div className="tiny mute">Service: {s.why}</div></>} right={<span className={`pill ${s.now ? 'red' : 'amber'}`}>{s.now ? 'Overdue' : 'This week'}</span>} />)}
              {d.compliance.expiring.map((c: any, i: number) => <Row key={'x' + i} onClick={() => go(`/people/${c.person_id}`)} left={<><b><L to={`/people/${c.person_id}`}>{c.person}</L></b><div className="tiny mute">{c.name}</div></>} right={<span className="pill amber">{c.date}</span>} />)}
            </Card>
          </div>
          <div className="stack" style={{ gap: 14 }}>
            {(d.inbox.open > 0 || d.spend.flagged.length > 0) && <Card title="Inbox and spend" tone={d.inbox.urgent.length || d.spend.flagged.length ? 'amber' : 'green'} empty="">
              {d.inbox.urgent.map((m: any) => <Row key={m.id} onClick={() => go('/inbox')} left={<><b>{m.subject}</b><div className="tiny mute">{m.from} · {m.action}</div></>} right={<span className="pill red">Urgent email</span>} />)}
              {d.inbox.open > 0 && <Row onClick={() => go('/inbox')} left={<span className="small">{plural(d.inbox.needsReply, 'email needs', 'emails need')} a reply · {plural(d.inbox.requests, 'request or quote', 'requests and quotes')}</span>} right={<span className="small mute">Inbox</span>} />}
              {d.spend.flagged.map((x: any, i: number) => <Row key={'f' + i} onClick={() => go('/spend')} left={<><b>${x.amount.toFixed(2)}</b> {x.merchant}<div className="tiny mute">{x.person ?? 'Unknown card'} · {x.why}</div></>} right={<span className="pill amber">Card</span>} />)}
            </Card>}
            {!film && can(meta, 'tasks') && <FollowUpsCard />}
            <RentalsCard r={d.rentals} links={d.links} />
            {d.finance && <Card title="Money · last 30 days" tone={d.finance.profit30?.losing.length || d.finance.over60 ? 'amber' : 'green'} empty="">
              <Row onClick={() => go('/finance')} left={<span className="small">Revenue before GST</span>} right={<><b>{money(d.finance.revenue30)}</b><div className="tiny mute">period before {money(d.finance.revenuePrev30)}</div></>} />
              {d.finance.profit30 && <Row onClick={() => go('/finance/profit')} left={<span className="small">Profit after labour, fuel, parts and {vw().vehicles}</span>} right={<><b style={{ color: d.finance.profit30.profit < 0 ? 'var(--red)' : undefined }}>{money(d.finance.profit30.profit)}</b><div className="tiny mute">{d.finance.profit30.margin ?? '–'}% margin</div></>} />}
              {d.finance.profit30?.losing.map((u: any) => <Row key={u.id} onClick={() => go(`/finance/profit?by=unit&open=${encodeURIComponent(u.id)}`)} left={<><b>{u.unit_no}</b> lost money<div className="tiny mute">{u.why.join(' · ') || 'costs above revenue'}</div></>} right={<span className="small" style={{ color: 'var(--red)' }}>{money(u.profit)}</span>} />)}
              <Row onClick={() => go('/finance?tab=ar')} left={<span className="small">Owed to us{d.finance.dso != null ? ` · ${d.finance.dso} days of revenue` : ''}</span>} right={<><b>{money(d.finance.ar)}</b>{d.finance.over60 > 0 && <div className="tiny" style={{ color: 'var(--amber)' }}>{money(d.finance.over60)} over 60 days late</div>}</>} />
              {d.finance.next30 && <Row onClick={() => go('/finance?tab=forecast')} left={<span className="small">Next 30 days</span>} right={<><b>about {money(d.finance.next30.expected)}</b><div className="tiny mute">likely {money(d.finance.next30.low)}–{money(d.finance.next30.high)}</div></>} />}
            </Card>}
            {!noSafety && <SafetyCard s={sf} />}
            {!menuHides(meta.settings.menu, '/roads') && <RoadsCard />}
            <Card title="Top customers · next 7 days" empty="No booked work in the next 7 days.">
              {d.revenue.topCustomers.map((c: any) => <Row key={c.id} onClick={() => go(`/customers/${c.id}`)} left={<b><L to={`/customers/${c.id}`}>{c.name}</L></b>} right={<span className="small">about {money(c.value)}</span>} />)}
            </Card>
            {!noFleet && <Card title={cap(vw().vehicles)} empty="">
              <Row left={<span className="small">Busiest last 7 days</span>} right={<span className="small">{d.utilization.busiest.map((u: any, i: number) => <span key={u.id}>{i ? ' · ' : ''}<L to={`/fleet/${u.id}`}>{u.unit_no}</L> {u.hours}h</span>)}</span>} />
              <Row left={<span className="small">{vw().oil ? 'Sitting idle last 7 days' : 'Least used last 7 days'}</span>} right={<span className="small">{d.utilization.quietest.map((u: any, i: number) => <span key={u.id}>{i ? ' · ' : ''}<L to={`/fleet/${u.id}`}>{u.unit_no}</L> {u.hours}h</span>)}</span>} />
              <Row left={<span className="small">Free right now</span>} right={<span className="small">{d.trucks.idle.length ? d.trucks.idle.slice(0, 8).map((u: any, i: number) => <span key={u.id}>{i ? ', ' : ''}<L to={`/fleet/${u.id}`}>{u.unit_no}</L></span>) : 'none'}</span>} />
            </Card>}
            <Card title="The week" empty="">
              <Row left={<span className="small">Jobs today / this week</span>} right={<b>{d.jobs.today} / {d.jobs.thisWeek}</b>} />
              <Row left={<span className="small">Done in the last 7 days</span>} right={<b>{d.jobs.done7}</b>} />
              <Row onClick={() => go('/jobs')} left={<span className="small">{vw().oil ? 'Complete but not ticketed' : `Done, no ${vw().workOrder} yet`}</span>} right={<b style={{ color: d.jobs.notTicketed ? 'var(--amber)' : undefined }}>{d.jobs.notTicketed}</b>} />
              <Row left={<span className="small">People off today</span>} right={<span className="small">{d.people.off.length ? d.people.off.map((p: any, i: number) => <span key={p.id ?? i}>{i ? ', ' : ''}<L to={`/people/${p.id}`}>{p.name}</L></span>) : 'nobody'}</span>} />
              {d.revenue.fieldcapTickets > 0 && <Row left={<span className="small">FieldCap tickets · 30 days</span>} right={<span className="small">{d.revenue.fieldcapTickets ? `${d.revenue.fieldcapTickets} · ${money(d.revenue.fieldcap30)}` : <Link to="/finance/fieldcap">Import an export</Link>}</span>} />}
            </Card>
            <Card title="Just happened" empty="Nothing yet today.">
              {onceEach(d.recent).slice(0, 7).map((e: any) => <Row key={e.id} onClick={e.to ? () => go(e.to) : undefined} left={<span className="small">{linkify(e.title, d.links, e.id)}{e.times > 1 && <span className="mute"> · {e.times} times</span>}</span>} right={<span className="tiny mute">{new Date(e.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>} />)}
            </Card>
          </div>
        </div>
      )}
      <p className="tiny faint" style={{ marginTop: 10 }}>Dollar figures are estimates: {vw().oil ? "hours booked × each unit's day rate" : 'hours booked × your rates'}.{d?.revenue?.fieldcapTickets > 0 ? ' They become exact once FieldCap tickets or invoices are connected.' : ''}</p>
    </>
  );
}

/** The same line more than once (a report sent to several people, an import re-run) shows once, newest first, with a count. */
function onceEach(events: any[]) {
  const seen = new Map<string, any>();
  for (const e of events) { const k = `${e.kind}|${e.title}`; const had = seen.get(k); if (had) had.times++; else seen.set(k, { ...e, times: 1 }); }
  return [...seen.values()];
}

/** The front of Home: ask or build anything, in one line. Sends straight to Ask; nothing is saved until a person confirms. */
function HomeAsk({ first, tries }: { first?: string; tries: string[] }) {
  const [q, setQ] = useState('');
  const send = (text: string) => { const t = text.trim(); if (!t) return; setQ(''); openAsk(t); };
  return <>
    <form className="home-ask" onSubmit={e => { e.preventDefault(); send(q); }}>
      {Icon.spark}
      <input value={q} onChange={e => setQ(e.target.value)} aria-label="Ask or build anything" placeholder={`Ask ${AGENT}${first ? `, ${first}` : ''}, or say what to build`} />
      <button className="btn send" type="submit" disabled={!q.trim()} aria-label="Ask"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg></button>
    </form>
    {tries.length > 0 && <div className="home-try">{tries.map(t => <button key={t} type="button" onClick={() => send(t)}>{t}</button>)}</div>}
  </>;
}
function Kpi({ label, v, sub, onClick, bar }: { label: string; v: string; sub: string; onClick?: () => void; bar?: number }) {
  return (
    <button className="sheet stat kpi-card" onClick={onClick}>
      <div className="eyebrow">{label}</div><div className="v">{v}</div>
      {bar != null && <div className="meter" style={{ marginTop: 6 }}><i style={{ width: `${Math.min(100, Math.round(bar * 100))}%` }} /></div>}
      <div className="d">{sub}</div>
    </button>
  );
}
function Card({ title, tone, empty, children }: { title: string; tone?: string; empty: string; children: ReactNode }) {
  const kids = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean);
  return (
    <section className="sect">
      <div className="sect-h"><h2>{tone && <span className="dot" style={{ background: tone === 'red' ? 'var(--red)' : tone === 'amber' ? 'var(--amber)' : 'var(--green)' }} />}{title}</h2>{kids.length > 0 && tone && <span className="n">{kids.length}</span>}</div>
      {kids.length ? <div>{kids.slice(0, 9)}</div> : empty ? <div className="sect-empty">{empty}</div> : null}
    </section>
  );
}
/** Today's routes from Alberta 511, loaded on its own so a slow feed never holds up the page. */
function RoadsCard() {
  const { go } = useRoute();
  const [r, setR] = useState<any>(null);
  useEffect(() => { api('/api/ops/roads/report').then(setR).catch(() => setR({ routes: [] })); }, []);
  if (!r || !r.routes.length) return null;
  const bad = r.routes.filter((x: any) => x.alerts > 0);
  return (
    <Card title="Roads today" tone={bad.length ? 'amber' : 'green'} empty="">
      {bad.slice(0, 4).map((x: any) => { const c = x.conditions.find((k: any) => k.bad); const e = x.events.find((k: any) => /closure|closed|incident|collision/i.test(`${k.type} ${k.what}`)); return <Row key={x.job_id} onClick={() => go(`/jobs/${x.job_id}`)} left={<><b>{x.number}</b> {x.customer}<div className="tiny mute">{c ? `${c.road}: ${c.condition}${c.also ? `, ${c.also}` : ''}` : e ? `${e.road}: ${e.what.slice(0, 90)}` : `${x.alerts} alert${x.alerts > 1 ? 's' : ''}`}</div></>} right={<span className="pill amber">Road</span>} />; })}
      <Row onClick={() => go('/roads')} left={<span className="small">{bad.length ? `${bad.length} of ${r.routes.length} routes have alerts` : `All ${r.routes.length} routes today: ${r.routes[0]?.worst ?? 'no reports'}`}</span>} right={<span className="small mute">Alberta 511</span>} />
    </Card>
  );
}

const rentalTo = (r: any) => `/rentals?open=${encodeURIComponent(r.number)}`;
// A name inside a clickable row opens its own page, not the row's (review finding 2).
const L = ({ to, children }: { to: string; children: ReactNode }) => <span className="hlink" onClick={e => e.stopPropagation()}><Link to={to}>{children}</Link></span>;

/** Before payroll and the accounting export: what the checks found and what blocks the Sage Intacct files.
 *  Loaded on its own, and only shown when there is something to do. */
function BackOfficeCard({ canTime, canBill }: { canTime: boolean; canBill: boolean }) {
  const { go } = useRoute();
  const [pc, setPc] = useState<any>(null); const [ax, setAx] = useState<any>(null);
  useEffect(() => {
    if (canTime) api('/api/ops/paychecks').then(setPc).catch(() => 0);
    if (canBill) api('/api/ops/accounting').then(setAx).catch(() => 0);
  }, []);
  const n = pc?.counts ?? {};
  const rows: ReactNode[] = [];
  if (n.missing) rows.push(<Row key="m" onClick={() => go('/timesheets?checks=missing')} left={<><b>{plural(n.missing, 'missing timesheet')}</b><div className="tiny mute">Rostered or on a {vw().oil ? 'ticket' : vw().workOrder}, no time in</div></>} right={<span className="small mute">Payroll checks</span>} />);
  if (n.duplicate || n.overlap) rows.push(<Row key="d" onClick={() => go('/timesheets?checks=duplicate')} left={<><b>{plural((n.duplicate ?? 0) + (n.overlap ?? 0), 'duplicate or overlapping day')}</b><div className="tiny mute">Two timesheets for one day, or shifts that cross</div></>} right={<span className="small mute">Payroll checks</span>} />);
  if (n.paid_billed) rows.push(<Row key="p" onClick={() => go('/timesheets?checks=paid_billed')} left={<><b>{plural(n.paid_billed, 'day')} paid differs from billed</b><div className="tiny mute">More than {pc.tolerance} h between the timesheet and the {vw().workOrders}</div></>} right={<span className="small mute">Payroll checks</span>} />);
  if (n.overtime) rows.push(<Row key="o" onClick={() => go('/timesheets?checks=overtime')} left={<><b>{plural(n.overtime, 'person', 'people')} near or past overtime</b><div className="tiny mute">This week, hourly</div></>} right={<span className="small mute">Payroll checks</span>} />);
  // Only a company that has started on the Sage Intacct export hears about it here: an account is filled in, or a file was made.
  const s = ax?.settings, uses = !!ax && (ax.batches.length > 0 || !!s?.labourCost || !!s?.wagesAccrual || Object.values(s?.revenue ?? {}).some(Boolean));
  if (uses) {
    const exc = ax.ar.exceptions.length + ax.gl.exceptions.length;
    if (exc) rows.push(<Row key="x" onClick={() => go('/accounting')} left={<><b>{plural(exc, 'thing')} blocking the Sage Intacct export</b><div className="tiny mute">{[...ax.ar.exceptions, ...ax.gl.exceptions].slice(0, 2).map((e: any) => e.what).join(' · ')}</div></>} right={<span className="small mute">Sage Intacct</span>} />);
    else if (ax.ar.ready.length || ax.gl.entries) rows.push(<Row key="r" onClick={() => go('/accounting')} left={<><b>Sage Intacct files ready</b><div className="tiny mute">{[ax.ar.ready.length ? plural(ax.ar.ready.length, 'invoice') : '', ax.gl.entries ? plural(ax.gl.entries, 'labour journal entry', 'labour journal entries') : ''].filter(Boolean).join(' · ')}</div></>} right={<span className="small mute">Sage Intacct</span>} />);
  }
  if (!rows.length) return null;
  return <Card title="Payroll and accounting" tone="amber" empty="">{rows}</Card>;
}
function Row({ left, right, onClick }: { left: ReactNode; right: ReactNode; onClick?: () => void }) {
  return <div className={`hrow ${onClick ? 'click' : ''}`} onClick={onClick}><div style={{ minWidth: 0 }}>{left}</div><div style={{ textAlign: 'right', flex: '0 1 auto', minWidth: 0, maxWidth: '68%', overflowWrap: 'anywhere' }}>{right}</div></div>;
}

/** Owner, once, after an existing company moved to the short menu: what left the side menu, and a way to put it all back. */
function MenuNote() {
  const { meta, reload } = useMeta(); const [busy, setBusy] = useState(false);
  const moved = ((meta?.settings.menu?.moved ?? []) as string[]).map(to => screenOf(to)?.label && sayLabel(screenOf(to)!.label)).filter(Boolean);
  if (!moved.length || meta?.role !== 'owner' || meta.viewing) return null;
  async function say(menuNote: 'ok' | 'back') { setBusy(true); try { await api('/api/ops/settings', { method: 'PATCH', json: { menuNote } }); await reload(); if (menuNote === 'back') toast('Every screen is back on the menu'); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  return <div className="sheet menu-note" role="status"><div className="sheet-b">
    <p className="small" style={{ margin: 0 }}><b>Your menu is shorter.</b> It keeps the basics and everything you use. These had nothing in them, so they moved to <Link to="/add">Add</Link>: {moved.join(', ')}.</p>
    <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy} onClick={() => say('ok')}>Keep it short</button><button className="btn ghost sm" disabled={busy} onClick={() => say('back')}>Put them all back</button></div>
  </div></div>;
}

/** Owner, new company: what is left to set up, worked out from the company's own records. Closes itself when done. */
function SetupChecklist() {
  const { meta, reload } = useMeta();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (meta?.role === 'owner' && !meta.viewing && !meta.settings.presentation) api('/api/ops/setup/checklist').then(setD).catch(() => {}); }, [meta?.company.id]);
  if (!d || d.hidden || d.done === d.total) return null;
  async function hide() { await api('/api/ops/settings', { method: 'PATCH', json: { setupHidden: true } }).catch(() => {}); setD({ ...d, hidden: true }); reload(); }
  // New workspaces start empty and Home no longer pushes sample data (Rylee, 2026-12-19); it can still be loaded in Settings.
  async function unsample() {
    setBusy(true);
    try { await api('/api/ops/admin/sample', { method: 'DELETE' }); toast('Sample data removed. Everything you added yourself is still here.'); reload(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  const next = d.steps.find((s: any) => !s.done);
  return (
    <div className="sheet setup" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>Set up {meta!.company.name}</h2><span className="tiny mute">{d.done} of {d.total} done</span><span className="sp" /><button className="btn ghost sm" onClick={hide}>Hide</button></div>
      {meta!.sample && <div className="sheet-b small" style={{ paddingBottom: 0 }}><span className="row wrap" style={{ gap: 10, alignItems: 'center' }}><span style={{ flex: 1, minWidth: 220 }}><span className="sample-flag">Sample data</span> <span className="mute">Made-up records are mixed in with yours. Take them out in one step; anything you added stays.</span></span><button className="btn sm" disabled={busy} onClick={unsample}>{busy ? 'Removing…' : 'Remove sample data'}</button></span></div>}
      <div className="sheet-b small mute" style={{ paddingBottom: 0 }}>Work down the list. Each step opens the screen where you do it. Have spreadsheets of customers, people or vehicles? <Link to="/import">Import them</Link> instead of typing.</div>
      {!localAi(meta) && <div className="sheet-b small" style={{ paddingBottom: 0 }}><span className="row wrap" style={{ gap: 10, alignItems: 'center' }}><span style={{ flex: 1, minWidth: 220 }}><b>{(meta!.settings as any).wizard === 'started' ? `Pick up where you left off with ${AGENT}.` : `Faster: describe the company to ${AGENT}.`}</b> <span className="mute">It asks questions, reads your lists and drafts each part for you to check before anything is added.</span></span><a className="btn sm ghost" href="/setup">{(meta!.settings as any).wizard === 'started' ? 'Continue setup' : `Open ${AGENT}`}</a></span></div>}
      <ol className="setup-steps">{d.steps.map((s: any) => (
        <li key={s.key} className={s.done ? 'done' : s === next ? 'next' : ''}>
          <button className="setup-step" onClick={() => go(s.to)} aria-label={`${s.label}${s.done ? ', done' : ''}`}>
            <span className={`dot ${s.done ? 'green' : ''}`} aria-hidden="true">{s.done ? '' : ''}</span>
            <span className="setup-txt"><b>{s.label}</b><span className="tiny mute">{s.done ? 'Done' : s.hint}</span></span>
          </button>
        </li>))}</ol>
    </div>
  );
}
