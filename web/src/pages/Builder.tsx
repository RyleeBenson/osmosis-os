// Tools a company has the builder agent make (server: worker/src/ops/builder/). Two screens:
//   /build         an owner says what they need, reads the plan, watches it being built
//   /tools/<id>    the tool itself, in a walled-off frame; owners also preview, publish and go back here
import { ringOf } from '../room';
import { KeepFilm, filmFile, type FilmAsk } from '../keepfilm';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, apiFile } from '../api';
import { ModelPicker, useModel } from '../modelpick';
import { useRoute, toast, toastErr, toastUndo, Skeleton, Link } from '../ui';
import { useMeta, roleGroup } from '../ops';
import { mayShareAll, Share } from '../access';
import { opened } from '../grow';
import { openAsk } from '../ask';
import { ChangeCard, OutCard, type Change, type Out } from '../propose';
import { GiveFile, smallCopy, type GiveAsk, type Picked } from '../givefile';
import { buildingNotice, cadShort, cash, dayOf, Terms, type Pay } from '../buildterms';
import { SitePage, SitePhotos, Strangers } from '../sitepreview';
import { shrinkPhoto } from './Field';
import { LinkInline, Q } from './LinkTools';
import { Clock, MakingFrame, Now, Pics } from './Making';
import type { Making as M } from '../../../worker/src/ops/builder/stages';
import { Screen } from '../screen';
import { AGENT, PRODUCT } from '../../../worker/src/brand';
import { useChatMode, ModePicker } from '../chatmode';
import { kitCount, LookKit, useLookKit } from '../lookkit';
/** Plain names for the services a plan can ask to link (worker KNOWN_OUTSIDE and SIGNIN). The card loads the real one. */
const NAMES: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', stripe: 'Stripe', calendly: 'Calendly', paypal: 'PayPal', airtable: 'Airtable', clickup: 'ClickUp', canva: 'Canva', dropbox: 'Dropbox', notion: 'Notion', hubspot: 'HubSpot', asana: 'Asana', linear: 'Linear', square: 'Square', shopify: 'Shopify', quickbooks: 'QuickBooks', xero: 'Xero', monday: 'monday.com', box: 'Box', zapier: 'Zapier', intercom: 'Intercom', atlassian: 'Jira and Confluence', webflow: 'Webflow', slack: 'Slack', jobber: 'Jobber' };

const SHARE = ['manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'];
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export { buildingSays, cadShort, Terms, type Pay } from '../buildterms';
/** The free building is used: what they have made, what the month costs today, and one press to start it on the card on file. */
function TrialEnd({ p, onStarted }: { p: Pay; onStarted: () => void }) {
  const { go } = useRoute(), t = p.trial!, [s, setS] = useState<any>(null), [err, setErr] = useState(''), [card, setCard] = useState(false), [busy, setBusy] = useState(false);
  const load = () => { setErr(''); return api('/api/ops/billing/start').then(setS).catch((e: any) => setErr(e.message)); };
  useEffect(() => { if (t.card) load(); }, [t.card]);
  const start = async () => {
    setBusy(true); setErr(''); setCard(false);
    try { await api('/api/ops/billing/start', { method: 'POST', json: { today: s.today } }); toast('Your paid month has started.'); onStarted(); }
    catch (e: any) { setErr(e.message); setCard(!!e.data?.card); if (e.data?.today !== undefined) setS({ ...s, today: e.data.today, month: e.data.month, included: e.data.included }); }
    finally { setBusy(false); }
  };
  return <section className="sheet sheet-b bd-end" aria-label="Start your paid month">
    <h2>You’ve used the {cadShort(t.limit)} CAD of building in your free days</h2>
    {t.made.length > 0 && <div><h3>What you’ve made</h3><div className="bd-list">{t.made.map(x => <button key={x.id} className="bd-row" onClick={() => go(`/tools/${x.id}`)}><span><b>{x.name}</b></span><span className={`pill ${x.live ? 'green' : ''}`}>{x.live ? 'Published' : 'Only you'}</span></button>)}</div>
      {t.first && !t.firstOut && <p className="small mute">You can still change and publish {t.made[0].name}.</p>}</div>}
    {t.card ? <>
      {s ? <table className="log bill"><tbody>
        <tr><td>Today{s.half && <span className="mute"> for your first month, at half price</span>}</td><td className="n"><b>{cash(s.today)}</b></td></tr>
        <tr><td>Building it includes</td><td className="n"><b>{cash(s.included)}</b></td></tr>
        {s.half && <tr><td>Each month after<span className="mute">, with {cadShort(s.month)} of building</span></td><td className="n">{cash(s.month)}</td></tr>}
      </tbody></table> : !err && <Skeleton rows={3} />}
      {err && <p className="err" role="alert">{err} {card ? <Link to="/settings#billing">Change the card</Link> : !s && <button className="linkish" onClick={load}>Try again</button>}</p>}
      <div><button className="btn primary" disabled={busy || !s} onClick={start}>{busy ? 'Starting…' : s ? `Start my paid month for ${cash(s.today)}` : 'Start my paid month'}</button></div>
      <p className="small mute">{s?.cancelled ? 'You cancelled this plan. Starting the month turns it back on. ' : ''}Your card on file is charged when you press it. If you don’t, everything you made keeps working, and {s?.cancelled ? `your free days end on ${dayOf(p.free_until)}, as you asked` : `your paid month starts by itself on ${dayOf(p.free_until)}`}.</p>
    </> : <><p>Your plan includes building worth what it costs, every month. Everything you made keeps working.</p><div><Link to="/settings#billing" className="btn primary">Add a card</Link></div></>}
  </section>;
}
const Lines = ({ h, xs }: { h: string; xs?: ReactNode[] }) => xs?.length ? <div className="bd-lines"><h3>{h}</h3><ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null;

export default function Builder() {
  const { meta } = useMeta(), { go } = useRoute(), start = new URLSearchParams(location.search);
  const [d, setD] = useState<any>(null), [err, setErr] = useState(''), [ask, setAsk] = useState(start.get('ask') ?? ''), [busy, setBusy] = useState(false), [on, setOn] = useState(start.get('b') ?? '');
  const load = () => api('/api/ops/builder').then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  const cm = useChatMode('build');   // Plan or Auto-approve, shared with Ask and setup (chatmode.tsx)
  const kit = useLookKit(!!(d?.owner && d?.on)), [look, setLook] = useState(false);
  const mp = useModel('build', !d?.owner || !d?.on);   // which model plans and builds it (modelpick.tsx)
  const pick = (id: string) => { setOn(id); history.replaceState(null, '', id ? `/build?b=${id}` : '/build'); scrollTo(0, 0); };
  if (err && !d) return <div className="empty"><h2>{err}</h2><button className="btn" onClick={load}>Try again</button></div>;
  if (!d || !meta) return <Skeleton rows={6} />;
  const send = async () => { setBusy(true); try { const r = await api('/api/ops/builder/plan', { method: 'POST', json: { ask, ...mp.send, ...(cm.mode === 'auto' ? { then: 'build' } : {}) } }); setAsk(''); pick(r.id); load(); } catch (e: any) { if (e.status === 402) load(); toastErr(e.message); } finally { setBusy(false); } };
  const open = (d.builds ?? []).filter((b: any) => b.status !== 'ready');
  const hub = !!(meta.settings as any)?.hub, can = d.owner && d.on, spent = can && d.spend?.trial && !d.spend.trial.open && d.spend.pays !== 'card';
  return <div className="cx bdx">
    <div className="cx-head"><h1>{can ? 'Build a tool' : 'Tools'}</h1></div>
    {on && can && <Build id={on} pay={d.spend} onBack={() => { if (hub) return go('/'); pick(''); load(); }} onChanged={load} />}
    {can && (spent ? <TrialEnd p={d.spend} onStarted={load} /> : <div className="bdx-ask">
        <textarea rows={3} value={ask} onChange={e => setAsk(e.target.value)} aria-label="What should it do?" placeholder="What should it do? Say it the way you’d say it to a person." />
        <div className="bdx-go"><button className="btn primary" disabled={busy || ask.trim().length < 12} onClick={send}>{busy ? 'Starting' : cm.mode === 'auto' ? 'Plan and build it' : 'Plan it'}</button>
          <ModePicker where="build" mode={cm.mode} setMode={cm.setMode} mine={[]} owner disabled={busy} /><ModelPicker m={mp} amount disabled={busy} /></div>
        <p className="cx-note">{cm.mode === 'auto' ? 'Building starts once the plan is ready, unless it has a question for you.' : 'You read the plan before anything is built.'} Nobody else sees it until you publish it.</p>{buildingNotice(d.spend) && <p className="cx-note" role="status">{buildingNotice(d.spend)}</p>}</div>)}
    {can && kit.k && <div className="bd-look"><button type="button" aria-expanded={look} onClick={() => setLook(!look)}><b>Make it look like you</b><span>{kitCount(kit.k) ? 'Photos, things you like, how it should feel. Change them any time.' : `Give ${AGENT} photos, things you like and how it should feel. Only if you want to.`}</span></button>{look && <LookKit k={kit.k} load={kit.load} />}</div>}
    {open.length > 0 && <section className="hub-cat"><h2>Being made</h2><div className="hub-grid">{open.map((b: any) => <button key={b.id} className={`hub-card build ${b.status === 'planned' ? 'waiting' : ''}`} onClick={() => pick(b.id)}><Being b={b} /><span className="hub-name"><b>{b.plan?.name || b.ask.slice(0, 48)}</b><i>{SAYS[b.status]}</i></span></button>)}</div></section>}
    {d.tools.length > 0 ? <section className="hub-cat"><h2>{d.owner ? 'Your tools' : 'Yours to use'}</h2><div className="hub-grid">{d.tools.map((t: any) => <button key={t.id} className={`hub-card tool ${t.live ? '' : 'new'}`} onClick={() => go(`/tools/${t.id}`)}><ToolCover at={`/api/ops/builder/tools/${t.id}`} name={t.name} /><span className="hub-name"><b>{t.name}</b><i>{t.live ? '' : t.status === 'off' ? 'Off' : 'Only you'}</i></span></button>)}</div></section>
      : !can && <p className="cx-note">{d.owner ? 'The builder is not on for this company.' : 'No tools yet. An owner can build one and share it with you.'}</p>}
  </div>;
}
/** A tool on its way: what it looks like so far, or what is happening to it. */
export const Being = ({ b }: { b: { id: string; status: string; now?: string; pic?: string } }) => b.pic ? <div className="hc-art making pic" aria-hidden="true"><img src={b.pic} alt="" /><p className="hc-now">{b.now}</p></div> : <div className="hc-art making"><span className={`hc-ring ${b.status === 'running' || b.status === 'planning' ? 'building' : b.status === 'planned' ? 'waiting' : b.status}`} /><p className="hc-now">{b.now}</p></div>;
const SAYS: Record<string, string> = { planning: 'Writing the plan', planned: 'Plan ready to read', running: 'Building now', stopped: 'Stopped', ready: 'Ready to try' };

/** The owner's own pictures, videos and sounds for a film, picked from company folders before it is built. */
function FilmFiles({ b, setB, busy, setBusy }: { b: any; setB: (b: any) => void; busy: boolean; setBusy: (on: boolean) => void }) {
  const [pick, setPick] = useState(false), files: any[] = b.plan.files ?? [], bring: string[] = b.plan.bring ?? [], ids = (xs: any[]) => xs.map(x => `vault:${x.file}`);   // the name Files knows it by
  const save = async (ids: string[]) => { setBusy(true); try { setB((await api(`/api/ops/builder/builds/${b.id}/files`, { method: 'POST', json: { ids } })).build); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  return <div className="bd-asks"><h3>Your pictures, videos and sounds</h3>
    <p className="small">{bring.length ? 'These would make it better. It works without them too.' : 'Put your own in if you want to: a photo, a phone video, a recorded voice, a song you have the right to use.'}</p>
    {bring.length > 0 && <ul className="bd-bring">{bring.map(x => <li key={x}>{x}</li>)}</ul>}
    {files.length > 0 && <ul className="bd-files">{files.map(g => <li key={g.file}><span><b>{g.title}</b> <span className="tiny mute">{KIND[g.kind]}</span></span><button type="button" className="linkish small" disabled={busy} aria-label={`Take off ${g.title}`} onClick={() => save(ids(files.filter(x => x !== g)))}>Take off</button></li>)}</ul>}
    <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button type="button" className="btn" disabled={busy || files.length >= 12} onClick={() => setPick(true)}>{files.length ? 'Add another' : 'Add from Files'}</button><span className="tiny mute">{files.length >= 12 ? 'Twelve is the most for one video.' : 'The AI sees what you add. Only people who can open these in Files can play the video here.'}</span></div>
    {pick && <GiveFile what="It goes into this video. Only files in a company folder can be used." folders done={x => { setPick(false); if (x) save([...ids(files).filter(i => i !== x.id), x.id]); }} />}
  </div>;
}
/** A date that moves along, the way a person says it. */
const dayWords = (s: string) => s.replace(/\{today(?:\s*([+-])\s*(\d+))?\}/g, (_m, s, n) => !Number(n) ? 'today' : `${n} day${n === '1' ? '' : 's'} ${s === '-' ? 'ago' : 'from now'}`);
/** What a tool uses from linked services, in words. only: just these names (what a change adds). */
const linkedLines = (x: any, only?: string[]) => { const of = (k: string) => ((x?.[k] ?? []) as any[]).filter(f => !only || only.includes(f.name)); return x && [...of('feeds').map((f: any) => <><b>{f.title}, from {f.from}.</b> {PRODUCT} gets it again every {f.every}{Object.keys(f.send ?? {}).length > 0 && <>, asking for: {Object.entries(f.send).map(([k, v]) => `${k} ${dayWords(typeof v === 'object' ? JSON.stringify(v) : String(v))}`).join(', ')}</>}. Everyone who can open the tool sees it.</>), ...of('looks').map((f: any) => <><b>{f.title}, in {f.from}.</b> Looked up when someone asks.</>), ...of('sends').map((f: any) => <><b>{f.title}, in {f.from}.</b> Waits for Allow every time.</>)]; };
const KIND: Record<string, string> = { picture: 'Picture', video: 'Video', sound: 'Sound' };

function Build({ id, pay, onBack, onChanged }: { id: string; pay?: Pay; onBack: () => void; onChanged: () => void }) {
  const { go } = useRoute(), [stop, setStop] = useState(false), [linked, setLinked] = useState(0), [b, setB] = useState<any>(null), [err, setErr] = useState(''), [ans, setAns] = useState(''), [busy, setBusy] = useState(false), was = useRef('');
  const load = () => api(`/api/ops/builder/builds/${id}`).then(r => { setB(r.build); setErr(''); if (was.current && was.current !== r.build.status) onChanged(); was.current = r.build.status; }).catch(e => setErr(e.message));
  useEffect(() => { was.current = ''; load(); }, [id]);
  const mp = useModel(b?.plan?.film ? 'film' : 'build', !b, b?.plan?.model);   // can be changed right up to Build it or Carry on
  const moving = b?.status === 'planning' || b?.status === 'running'; useEffect(() => { if (!moving) return; const i = setInterval(load, 3000); return () => clearInterval(i); }, [moving, id]);
  const post = async (what: string, json: any = {}) => { setBusy(true); try { await api(`/api/ops/builder/builds/${id}/${what}`, { method: 'POST', json: { ...json, ...(what === 'go' || what === 'answer' ? mp.send : {}), ...(what === 'go' && pay && !pay.agreed ? { agree: pay.terms } : {}) } }); if (what === 'go') onChanged(); if (what === 'drop') return onBack(); setAns(''); setStop(false); await load(); } catch (e: any) { if (e.data?.building && pay?.trial) { setStop(true); onChanged(); scrollTo(0, 0); } else toastErr(e.message); } finally { setBusy(false); } };
  if (!b) return err ? <div className="sheet sheet-b">{err} <button className="linkish" onClick={onBack}>Back to tools</button></div> : <Skeleton rows={5} />;
  const yes = pay && !pay.agreed, p = b.plan ?? {}, m: M = b.making, asks = p.questions?.length > 0 && b.status === 'planned', change = !!p.wants, name = p.name || 'Your tool';
  const again = b.status === 'stopped' && b.can_continue, site = !!p.site;
  const near = buildingNotice(pay), uses = near && <p className="small bd-price" role="status">{near}</p>;
  const pickOne = <ModelPicker m={mp} amount site={site && !b.photos && !change} disabled={busy} />;
  const build = <>{uses}<div className="lk-go"><button className="btn primary" disabled={busy} onClick={() => post('go')}>{yes ? (change ? 'Agree and make the change' : 'Agree and build it') : change ? 'Make the change' : 'Build it'}</button>{pickOne}<button className="linkish" disabled={busy} onClick={() => post('drop')}>Not now</button></div>{site && <p className="tiny mute">It isn’t put online. You look at it first.</p>}</>;
  return <Screen wide label={name} close={onBack}><MakingFrame name={name} making={m} status={b.status}>
    {stop && pay?.trial && <TrialEnd p={pay} onStarted={() => { setStop(false); onChanged(); }} />}
    {b.status === 'planning' && <><Now says={change ? 'Checking what the change needs' : 'Writing the plan'} /><div className="mg-line" aria-hidden="true" /><p>{change ? 'About half a minute. If it needs something new from a service you linked, you see it here before anything is made.' : p.go_on ? 'Building starts by itself as soon as the plan is ready, in about half a minute.' : 'About half a minute, then you read it before anything is built.'}</p><p className="mg-said">“{p.wants || b.ask}”</p></>}
    {b.status === 'running' && <><Now says={m.now} /><Clock began={m.began} film={p.film} site={b.photos ? 'photos' : site ? 'site' : undefined} /><Pics id={id} m={m} first={p.screens} site={site} />
      <div className="lk-go"><button className="btn" disabled={busy} onClick={() => confirm('Stop building? What it has so far is kept, and you can carry on.') && post('stop')}>Stop</button></div>
      <Steps m={m} /></>}
    {b.status === 'ready' && <><Q>{site ? 'It’s ready. Look at it.' : 'It’s ready. Try it.'}</Q><p>{site ? 'It isn’t online. Only owners can see it until you put it there.' : 'Only you can see it until you publish it.'}</p><div className="lk-go"><button className="btn primary" onClick={() => go(`/tools/${b.tool_id}?v=${b.version_id}`)}>Open it</button></div><Pics id={id} m={m} site={site} /><Steps m={m} /></>}
    {b.status === 'stopped' && <><Q>It stopped</Q><p role="status">{b.why}</p>{yes && b.can_continue && <Terms p={pay} />}
      <div className="lk-go">{b.can_continue && <button className="btn primary" disabled={busy} onClick={() => post('go')}>{yes ? 'Agree and carry on' : 'Carry on'}</button>}{b.can_continue && pickOne}{b.has_film && <button className="btn" disabled={busy} onClick={() => post('go', { as_is: true })}>Show me what it has</button>}<button className="linkish" disabled={busy} onClick={() => confirm('Drop this build? What it has written so far is put away.') && post('drop')}>Drop it</button></div>
      {b.can_continue && <p className="tiny mute">Carry on picks up where it stopped. If it needs much more than usual, it stops and checks with you again.{b.has_film && ' Show me what it has runs the checks on the film as it is and uses no AI.'}</p>}
      <Pics id={id} m={m} site={site} /><Steps m={m} /></>}
    {b.status === 'planned' && <><Q>{asks ? p.questions.length > 1 ? 'A few questions first' : 'One question first' : change ? 'The change' : 'Here’s the plan'}</Q>{p.about && <p className="mg-about">{p.about}</p>}
      {change && p.adds?.length > 0 && <div className="bd-asks"><Lines h="New in this change" xs={linkedLines(p.linked, p.adds)} /></div>}
      {p.go_on && <p role="status">Auto-approve was on, but this waits for you: {asks ? 'the plan has a question.' : p.link_first?.length ? 'a service has to be connected first.' : p.bring?.length ? 'pick files for it if you want to, then build it.' : yes ? 'agree to how building works first.' : 'another tool was being built.'}</p>}
      {asks && <><ol className="lk-steps">{p.questions.map((q: string) => <li key={q}>{q}</li>)}</ol><textarea className="input mg-ans" rows={3} value={ans} onChange={e => setAns(e.target.value)} aria-label="Your answer" placeholder="Answer in your own words" /></>}
      {yes && <Terms p={pay} />}
      {asks ? <>{uses}<div className="lk-go"><button className="btn primary" disabled={busy || !ans.trim()} onClick={() => post('answer', { answers: ans })}>Answer</button><button className="btn" disabled={busy} onClick={() => post('go')}>{yes ? 'Agree and build it as planned' : 'Build it as planned'}</button>{pickOne}</div></> : build}</>}
    {p.film && (b.status === 'planned' || again) && <FilmFiles b={b} setB={setB} busy={busy} setBusy={setBusy} />}
    {site && !b.photos && (b.status === 'planned' || again) && <><Strangers b={b} setB={setB} busy={busy} setBusy={setBusy} /><SitePhotos b={b} setB={setB} busy={busy} setBusy={setBusy} /></>}
    {b.status === 'planned' && p.link_first?.length > 0 && <div className="bd-asks"><h3>Connect first</h3><p className="small">{p.link_first.length > 1 ? 'These need' : 'This needs'} a sign-in so the tool can read live information. Sign in here, then have it planned again.</p>
      {p.link_first.map((k: string) => <LinkInline key={k} known={k} name={NAMES[k] ?? k} onChange={() => setLinked(n => n + 1)} />)}
      {linked > 0 && <div><button className="btn primary" disabled={busy} onClick={() => post('answer', { answers: `Linked now: ${p.link_first.map((k: string) => NAMES[k] ?? k).join(', ')}. Plan it again using it.` })}>Plan it again</button></div>}</div>}
    {b.status === 'planned' && p.screens && <div className="mg-plan">{p.look && <div className="bd-lines"><h3>How it looks</h3><p className="small" style={{ margin: 0, maxWidth: '80ch' }}>{p.look}</p></div>}<ol className="mg-screens" aria-label={p.film ? 'What happens in it' : p.site ? 'Pages' : 'Screens'}>{p.screens.map((s: any, i: number) => <li key={i}><h3>{s.name}</h3><p>{s.what}</p></li>)}</ol><div className="mg-cols"><Lines h="Who does what" xs={p.roles?.map((r: any) => <><b>{roleGroup(r.role)}.</b> {r.can}</>)} /><Lines h="What it keeps" xs={p.keeps} /><Lines h="Outside your records" xs={p.uses?.map((u: string) => ({ web: 'Looks things up on the web', prices: 'Gets share prices from the web, with their time', scan: 'Reads photos and screenshots you pick', write: 'Has the AI write text for you to check, when you press for it', files: 'Saves videos and pictures from your linked tools to Files, when you press Save', film: 'Saves the finished video to your device or to Files, when you press Save' } as Record<string, string>)[u] ?? u)} /><Lines h="From your linked tools" xs={linkedLines(p.linked)} /><Lines h={`Left out, and what ${PRODUCT} assumed`} xs={p.left_out} /></div></div>}
    {b.status !== 'planning' && <p className="mg-said">You asked: “{p.wants || b.ask}”</p>}
    {(b.status === 'ready' || b.status === 'stopped') && uses}
  </MakingFrame></Screen>;
}
const Steps = ({ m }: { m: M }) => m.steps.length > 2 ? <details className="lk-more"><summary>Every step so far</summary><ol className="mg-steps">{m.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></details> : null;

// ---------------- the tool ----------------
let font: Promise<ArrayBuffer | null> | null = null;
const inter = () => font ??= (async () => { try { const src = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules]; } catch { return []; } }).filter((r): r is CSSFontFaceRule => r instanceof CSSFontFaceRule && /Inter/.test(r.style.getPropertyValue('font-family')) && !/italic/.test(r.style.getPropertyValue('font-style')) && /U\+0000-00FF|U\+0-FF/i.test(r.style.getPropertyValue('unicode-range')))[0]; const u = /url\("?([^")]+)/.exec(src?.style.getPropertyValue('src') ?? '')?.[1]; return u ? await (await fetch(new URL(u, src!.parentStyleSheet?.href ?? location.href))).arrayBuffer() : null; } catch { return null; } })();
const night = () => document.documentElement.dataset.theme === 'night' ? 'night' : 'paper';

/** The frame, and the only door between the tool and Ops. The tool can ask for the things below and nothing else; each is
 *  checked again on the server against the version's own list and this person's role. */
function Frame({ d, v, cover }: { d: any; v: string; cover?: boolean }) {
  const { go } = useRoute(), ref = useRef<HTMLIFrameElement>(null), [h, setH] = useState(480), [bad, setBad] = useState(''), [ask, setAsk] = useState<{ c: Change & { preview?: boolean }; done: (saved: boolean, opens?: string) => void } | null>(null), asking = useRef(false), [out, setOut] = useState<{ o: Out & { preview?: boolean }; done: SentTo } | null>(null), [keep, setKeep] = useState<KeepAsk | null>(null), [give, setGive] = useState<GiveAsk | null>(null), [film, setFilm] = useState<FilmAsk | null>(null), [pick, setPick] = useState<{ what: string; read: (photos: string[]) => Promise<any>; done: (v: any) => void } | null>(null);
  const base = `/api/ops/builder/tools/${d.tool.id}`, q = (x: Record<string, string>) => `?${new URLSearchParams({ ...x, ...(v ? { v } : {}) })}`;
  useEffect(() => {
    const cache = new Map<string, Promise<any>>(); let calls = 0, since = Date.now(); const passes = new Map<string, string>(), learn = (name: unknown, x?: Record<string, string>) => { for (const [u, p] of Object.entries(x ?? {})) passes.set(`${name}\n${u}`, p); };   // addresses in answers, with the server's pass for each: the tool never sees the pass
    const pages = new Set<string>();   // the only outside addresses it may open: web pages a lookup gave back, and what the link fields of a list it reads hold, exactly as saved
    const use = async (json: any) => (await api(base + '/use', { method: 'POST', json: { ...json, v } })).value;
    let press = { at: 0, left: 0 };   // the AI writes only after a real press in the tool, a few times for each: a tool can't keep it going by itself (the server has its own limit)
    const mayWrite = () => {
      const now = Date.now(), ua = navigator.userActivation; if ((!ua || ua.isActive) && now - press.at > 5000) press = { at: now, left: 6 };
      if (now - press.at > 180_000 || press.left < 1) throw new Error('Press the button again to have it written.'); press.left--;
    };
    const doIt = async (what: string, a: any): Promise<any> => {
      if (Date.now() - since > 10_000) { calls = 0; since = Date.now(); } if (++calls > 300) throw new Error('This tool is asking for too much at once.');
      if (what === 'me') return d.me;
      if (cover) {   // a small picture of the tool on a card: it shows, and nothing in it can be pressed or saved
        if (d.sample) { if (what === 'read') return d.sample.read[String(a?.source ?? '')] ?? []; if (what === 'list') return (d.sample.drawers[String(a?.drawer ?? '')] ?? []).map((x: any, i: number) => ({ id: `s${i}`, data: x, by: '', at: new Date().toISOString(), mine: true })); }
        if (d.sample || !['read', 'list', 'feed', 'picture', 'brand', 'file'].includes(what)) throw new Error('Open the tool for that.');
      }
      if (what === 'read') { const s = String(a?.source ?? ''); if (!cache.has(s)) { const p = api(base + '/read' + q({ source: s })).then(r => { if (r.closed) throw new Error(r.closed); for (const k of r.links ?? []) for (const x of r.rows) if (/^https:\/\/\S+$/i.test(x[k] ?? '')) pages.add(x[k]); return r.rows; }); cache.set(s, p); p.catch(() => cache.delete(s)); } return cache.get(s); }
      if (what === 'list') return (await api(base + '/records' + q({ drawer: String(a?.drawer ?? '') }))).rows;
      if (what === 'save') return (await api(base + '/records', { method: 'POST', json: { drawer: a?.drawer, data: a?.data, id: a?.id, v } })).row;
      if (what === 'remove') { await api(base + '/records/remove', { method: 'POST', json: { drawer: a?.drawer, id: a?.id, v } }); return true; }
      if (what === 'propose') {
        if (asking.current) throw new Error('Another change is waiting for an answer.'); asking.current = true;
        try { const c = await api(base + '/propose', { method: 'POST', json: { ...a, v } }); return await new Promise(done => setAsk({ c, done: (saved, opens) => { setAsk(null); if (saved) cache.clear(); done({ saved, opens }); } })); } finally { asking.current = false; }
      }
      if (what === 'find') { const r = await use({ what: 'web', question: a?.question }); for (const x of [...r.sources, ...r.facts]) pages.add(x.url); return r; }
      if (what === 'prices') { const r = await use({ what: 'prices', symbols: a?.symbols }); for (const x of r) if (x.url) pages.add(x.url); return r; }
      if (what === 'write') { mayWrite(); return use({ what: 'write', ask: a?.ask, from: a?.from, pieces: a?.pieces }); }
      if (what === 'feed') return api(base + '/feed' + q({ name: String(a?.name ?? ''), ...(a?.again ? { again: '1' } : {}) }));
      if (what === 'picture') return (await api(base + '/picture', { method: 'POST', json: { name: a?.name, url: String(a?.url ?? ''), v } })).src;
      if (what === 'look') { const r = await api(base + '/look', { method: 'POST', json: { name: a?.name, send: a?.send, v } }); learn(a?.name, r.passes); return r.value; }
      if (what === 'video') { const url = String(a?.url ?? ''); return apiFile(base + '/video', { name: a?.name, url, pass: passes.get(`${a?.name}\n${url}`), v }); }
      if (what === 'keep') {
        if (asking.current) throw new Error('Another box is open already.'); asking.current = true;
        const url = String(a?.url ?? '');
        try { return await new Promise(done => setKeep({ title: String(a?.title ?? '').slice(0, 150), preview: !!d.preview, save: x => api(base + '/keep', { method: 'POST', json: { ...x, name: a?.name, url, pass: passes.get(`${a?.name}\n${url}`), v } }), done: x => { setKeep(null); done(x); } })); } finally { asking.current = false; }
      }
      if (what === 'brand') return api(base + '/brand' + q({}));
      if (what === 'file') return apiFile(base + '/file', { name: String(a?.name ?? ''), v });
      if (what === 'keepFilm') {
        if (!(d.uses ?? []).includes('film')) throw new Error('This tool was not given that.'); if (asking.current) throw new Error('Another box is open already.'); asking.current = true;
        try { const file = await filmFile(a?.video, a?.title); return await new Promise(done => setFilm({ file, preview: !!d.preview, wider: async folder => (await api(base + '/wider' + q({ folder }))).wider, done: x => { setFilm(null); done(x); } })); } finally { asking.current = false; }
      }
      if (what === 'send') {
        if (asking.current) throw new Error('Another change is waiting for an answer.'); asking.current = true;
        try { const o = await api(base + '/send', { method: 'POST', json: { name: a?.name, send: a?.send, v } }); return await new Promise(done => setOut({ o, done: (sent, said, x) => { setOut(null); learn(a?.name, x?.passes); done({ sent, said, data: x?.data ?? null }); } })); } finally { asking.current = false; }
      }
      if (what === 'give') {
        if (asking.current) throw new Error('Another box is open already.'); asking.current = true;
        try {
          const file = await new Promise<Picked | null>(done => setGive({ what: String(a?.what ?? '').slice(0, 200), kind: ['image', 'video', 'audio'].includes(a?.kind) ? a.kind : undefined, done: x => { setGive(null); done(x); } }));
          if (!file) return { sent: false, said: '', data: null, file: null };
          const o = await api(base + '/send', { method: 'POST', json: { name: a?.name, send: { ...(a?.send ?? {}), file: file.id }, v } }), picture = await smallCopy(file);
          return await new Promise(done => setOut({ o, done: (sent, said, x) => { setOut(null); learn(a?.name, x?.passes); done({ sent, said, data: x?.data ?? null, file: { name: file.name, picture } }); } }));
        } finally { asking.current = false; }
      }
      if (what === 'scan') {
        if (asking.current) throw new Error('Another box is open already.'); asking.current = true;
        try { return await new Promise(done => setPick({ what: String(a?.what ?? '').slice(0, 200), read: photos => use({ what: 'scan', photos, about: a?.what, fields: a?.fields }), done: x => { setPick(null); done(x); } })); } finally { asking.current = false; }
      }
      if (what === 'open' && pages.has(String(a?.path))) { window.open(String(a.path), '_blank', 'noopener,noreferrer'); return true; }
      if (what === 'open') { const p = String(a?.path ?? ''); if (!/^\/(?![\/\\])[\w\-.~/?=&%#:+,]*$/.test(p) || p.startsWith('/api')) throw new Error(`That is not an ${PRODUCT} page.`); go(p); return true; }
      throw new Error('A tool can’t do that.');
    };
    const hear = async (e: MessageEvent) => {
      const w = ref.current?.contentWindow, m = e.data; if (!w || e.source !== w || !m || m.ops !== 1) return;
      if (m.what === 'hello') { const [f] = await Promise.all([inter(), opened()]); return w.postMessage({ ops: 0, theme: night(), code: d.code, css: d.css, font: f, full: !!d.full }, '*'); }
      if (m.what === 'size') return setH(Math.min(20_000, Math.max(320, Number(m.args?.height) + 24 || 0)));
      if (m.what === 'error') return !cover && setBad(String(m.args?.message ?? 'It ran into a problem.').slice(0, 200));
      let out: any; try { out = { ops: 2, id: m.id, value: await doIt(String(m.what), m.args) }; } catch (x: any) { out = { ops: 2, id: m.id, error: x.message }; }
      ref.current?.contentWindow?.postMessage(out, '*');
    };
    addEventListener('message', hear);
    const look = new MutationObserver(() => ref.current?.contentWindow?.postMessage({ ops: 0, theme: night() }, '*')); look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { removeEventListener('message', hear); look.disconnect(); };
  }, [d, v, cover]);
  return <>
    {bad && <div className="sheet sheet-b bd-bad" role="alert"><b>This tool ran into a problem.</b> <span className="small mute">{bad}</span></div>}
    <iframe ref={ref} className={`bd-frame${d.full ? ' whole' : ''}`} title={d.tool.name} src="/api/tool-frame" sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={cover ? -1 : undefined} style={d.full ? undefined : { height: h }} />
    {ask && <Confirm c={ask.c} done={ask.done} />}
    {out && <ConfirmOut {...out} />}
    {keep && <KeepFile {...keep} />}
    {film && <KeepFilm {...film} />}
    {give && <GiveFile {...give} />}
    {pick && <PickPics {...pick} />}
  </>;
}
/** Ops' own box for photos and screenshots a tool asked to read. The tool never sees the pictures, only the rows. */
function PickPics({ what, read, done }: { what: string; read: (photos: string[]) => Promise<any>; done: (v: any) => void }) {
  const box = useRef<HTMLDialogElement>(null), file = useRef<HTMLInputElement>(null), [pics, setPics] = useState<string[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { box.current?.showModal(); }, []);
  const add = async (files: File[]) => { setErr(''); for (const f of files.filter(f => /^image\//.test(f.type) || /\.hei[cf]$/i.test(f.name)).slice(0, 20)) { try { const p = await shrinkPhoto(f, 2000, 0.85); setPics(x => x.length < 20 ? [...x, p] : x); } catch (e: any) { setErr(e.message); } } };
  const close = () => { if (!busy) done({ rows: [], unread: [], cancelled: true }); };
  const go = async () => { setBusy(true); setErr(''); try { const r = await read(pics); if (!r.rows.length) { setErr('Nothing like that showed in those pictures. Try a sharper one, or another screen.'); return; } done({ ...r, cancelled: false }); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <dialog ref={box} className="bd-dialog" aria-label="Add photos or screenshots" onCancel={e => { e.preventDefault(); close(); }} onPaste={e => { const l = [...e.clipboardData.files]; if (l.length) { e.preventDefault(); add(l); } }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add([...e.dataTransfer.files]); }}>
    <div className="bd-pick stack" style={{ gap: 12, maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto' }}><h2 style={{ margin: 0 }}>Add photos or screenshots</h2>
      <p className="small mute" style={{ margin: 0 }}>{what ? `Reading: ${what}. ` : ''}Up to 20. {PRODUCT} reads them and gives you the rows to check. The pictures are not kept.</p>
      {pics.length > 0 && <div className="row wrap" style={{ gap: 12 }}>{pics.map((p, i) => <span key={i} className="ask-pic1"><img className="bd-pic" src={p} alt={`Picture ${i + 1}`} /><button type="button" className="x" aria-label={`Remove picture ${i + 1}`} disabled={busy} onClick={() => setPics(x => x.filter((_, k) => k !== i))}>×</button></span>)}</div>}
      <input ref={file} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; add(l); }} />
      {err && <p className="small" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="row wrap" style={{ gap: 8 }}>{pics.length > 0 && <button type="button" className="btn primary" disabled={busy} onClick={go}>{busy ? 'Reading…' : 'Read them'}</button>}<button type="button" className={`btn ${pics.length ? 'ghost' : 'primary'}`} disabled={busy || pics.length >= 6} onClick={() => file.current?.click()}>{pics.length ? 'Add another' : 'Choose pictures'}</button><button type="button" className="btn ghost" disabled={busy} onClick={close}>Cancel</button></div></div>
  </dialog>;
}
function Confirm({ c, done }: { c: Change & { preview?: boolean }; done: (saved: boolean, opens?: string) => void }) {
  const box = useRef<HTMLDialogElement>(null); useEffect(() => { box.current?.showModal(); }, []);
  return <dialog ref={box} className="bd-dialog" onCancel={e => { e.preventDefault(); if (c.preview) done(false); }}>
    {c.preview ? <div className="prop"><div className="prop-h"><span className="eyebrow">Preview</span></div><div className="prop-what"><b>{c.title}</b></div>
        {c.lines.length > 0 && <dl className="chg">{c.lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd>{l.from !== undefined && <><s>{l.from || 'blank'}</s> </>}<span>{l.to}</span></dd></div>)}</dl>}
        <p className="tiny mute">This is a preview, so your real records stay as they are either way.</p><div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={() => done(true)}>Act as if confirmed</button><button className="btn sm ghost" onClick={() => done(false)}>Not now</button></div></div>
      : <ChangeCard c={c} onDone={(saved, opens) => done(saved, opens)} />}
  </dialog>;
}

/** A change in a linked tool. From a preview nothing goes out, because that other service is the real one. */
function ConfirmOut({ o, done }: { o: Out & { preview?: boolean }; done: SentTo }) {
  const box = useRef<HTMLDialogElement>(null); useEffect(() => { box.current?.showModal(); }, []);
  return <dialog ref={box} className="bd-dialog" aria-label={`${o.title} in ${o.tool}`} onCancel={e => { e.preventDefault(); if (o.preview) done(false, ''); }}>
    {o.preview ? <div className="prop"><div className="prop-h"><span className="eyebrow">Preview</span></div><div className="prop-what"><b>{o.title}</b></div>
        {o.lines.length > 0 && <dl className="chg out">{o.lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd><span>{l.to || 'blank'}</span></dd></div>)}</dl>}
        <p className="tiny mute">This is a preview, so nothing goes to {o.tool} either way.</p><div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={() => done(true, '')}>Act as if sent</button><button className="btn sm ghost" onClick={() => done(false, '')}>Not now</button></div></div>
      : <OutCard o={o} whole onDone={done} />}
  </dialog>;
}
type SentTo = (sent: boolean, said: string, answer?: { data: unknown; passes: Record<string, string> }) => void;
interface KeepAsk { title: string; preview: boolean; save: (x: { title: string; folder: string }) => Promise<any>; done: (v: any) => void }
/** Ops' own box to save a video or picture a linked tool made. The person names it and picks the folder; the tool only asked. */
function KeepFile({ title, preview, save, done }: KeepAsk) {
  const box = useRef<HTMLDialogElement>(null), [name, setName] = useState(title), [f, setF] = useState<{ folders: any[]; can_make_folder: boolean } | null>(null), [to, setTo] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { box.current?.showModal(); api('/api/ops/files/folders/mine').then(r => { let last = ''; try { last = localStorage.getItem('keep-folder') ?? ''; } catch { /* storage blocked */ } setF(r); setTo(r.folders.some((x: any) => x.id === last) ? last : r.folders[0]?.id ?? (r.can_make_folder ? 'new' : '')); }).catch(e => { setF({ folders: [], can_make_folder: false }); setErr(e.message); }); }, []);
  const close = () => { if (!busy) done({ saved: false }); };
  const go = async () => {
    setBusy(true); setErr('');
    try {
      let folder = to; if (folder === 'new') { folder = (await api('/api/ops/files/folders', { method: 'POST', json: { name: 'Videos' } })).id; setF(x => x && { ...x, can_make_folder: false, folders: [...x.folders, { id: folder, path: 'Videos' }] }); setTo(folder); }
      const r = await save({ title: name, folder }); try { localStorage.setItem('keep-folder', folder); } catch { /* storage blocked */ }
      toast(`Saved to ${r.folder}.`); done({ saved: true, name: r.name, folder: r.folder, opens: r.opens });
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  const hasVideos = f?.folders.some(x => String(x.path).toLowerCase() === 'videos'), none = f && !f.folders.length && !f.can_make_folder;
  return <dialog ref={box} className="bd-dialog" aria-label="Save to Files" onCancel={e => { e.preventDefault(); close(); }}>
    <div className="bd-pick stack" style={{ gap: 12 }}><h2 style={{ margin: 0 }}>Save to Files</h2>
      {preview ? <p className="small mute" style={{ margin: 0 }}>This is a preview, so nothing is saved. Publish the tool to save for real.</p> : <>
        <label className="field"><span>Name</span><input className="input" value={name} maxLength={150} disabled={busy} onChange={e => setName(e.target.value)} /></label>
        {none ? <p className="small" style={{ margin: 0 }}>There is no folder you can add to yet. Ask an owner for one under Files.</p> : <label className="field"><span>Folder</span><select className="input" value={to} disabled={busy || !f} onChange={e => setTo(e.target.value)}>{!f && <option value="">Loading…</option>}{f?.folders.map(x => <option key={x.id} value={x.id}>{x.path}</option>)}{f?.can_make_folder && !hasVideos && <option value="new">New folder: Videos</option>}</select></label>}
        {to && f && <p className="tiny mute" style={{ margin: 0 }}>{to === 'new' ? 'Everyone in the company can see a new folder. An owner can change that under Files.' : 'Everyone who can see that folder can open it.'}</p>}</>}
      {err && <p className="small" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="row wrap" style={{ gap: 8 }}>{preview ? <button type="button" className="btn primary" onClick={() => done({ saved: true, name: `${name || 'Video'}.mp4`, folder: 'Preview', opens: '/files' })}>Act as if saved</button> : !none && <button type="button" className="btn primary" disabled={busy || !to} onClick={go}>{busy ? 'Saving…' : 'Save'}</button>}<button type="button" className="btn ghost" disabled={busy} onClick={close}>Not now</button></div></div>
  </dialog>;
}
/** Published tools an owner put on Home, for the people who may open them. */
export function HomeTools() {
  const [xs, setXs] = useState<any[]>([]);
  useEffect(() => { const load = () => api('/api/ops/builder').then(r => setXs(r.tools.filter((t: any) => t.live && t.home))).catch(() => setXs([])); load(); addEventListener('tools-nav', load); return () => removeEventListener('tools-nav', load); }, []);
  return <>{xs.map(t => <HomeTool key={t.id} id={t.id} name={t.name} />)}</>;
}
function HomeTool({ id, name }: { id: string; name: string }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState('');
  useEffect(() => { api(`/api/ops/builder/tools/${id}`).then(setD).catch(e => setErr(e.message)); }, [id]);
  return <section className="sheet" style={{ marginTop: 14 }} aria-label={name}><div className="sheet-h"><h2>{name}</h2><Link to={`/tools/${id}`} className="small">Open</Link></div><div className="sheet-b bd-home">{err ? <p className="small mute" style={{ margin: 0 }}>{err}</p> : d ? <Frame d={d} v="" /> : <Skeleton rows={4} />}</div></section>;
}

/** "+3" in a ready-made tool's sample is three days from today, so its picture never shows old dates. */
const fresh = (x: any): any => typeof x === 'string' ? (/^[+-]\d{1,3}$/.test(x) ? new Date(Date.now() + Number(x) * 86400_000).toLocaleDateString('en-CA') : x) : Array.isArray(x) ? x.map(fresh) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fresh(v)])) : x;
/** The tool itself, small, on a card: what the card opens is what the card shows. It starts when the card is nearly on
 *  screen. at: '/api/ops/builder/tools/<id>' with the company's own records, or a ready-made one with its sample. */
export function ToolCover({ at, name }: { at: string; name: string }) {
  const box = useRef<HTMLDivElement>(null), [near, setNear] = useState(false), [d, setD] = useState<any>(null), [w, setW] = useState(0), [ready, setReady] = useState(false);
  useEffect(() => {
    const el = box.current!; const seen = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { setNear(true); seen.disconnect(); } }, { rootMargin: '300px' }), size = new ResizeObserver(() => setW(el.clientWidth));
    seen.observe(el); size.observe(el); return () => { seen.disconnect(); size.disconnect(); };
  }, []);
  useEffect(() => { if (near) api(at).then(x => { setD({ ...x, tool: { ...x.tool, name }, sample: x.sample && fresh(x.sample) }); setReady(true); }).catch(() => { setD(null); setReady(true); }); }, [near, at]);
  const wide = Math.max(640, w > 560 ? Math.round(w * 1.25) : 0), k = wide > 0 ? w / wide : 1;
  const about = String(d?.tool?.about ?? '').trim();
  const hasPreview = !!(d?.site ? d.pic : d?.code || d?.html || d?.files?.length);
  return <div ref={box} className={`tcover hc-art ${hasPreview ? 'has-live' : 'clean-tool'}`} aria-hidden="true" inert>
    {!ready ? <div className="tc-skel"><span className="tc-badge">Tool</span><b>{name}</b></div>
      : d?.site && d.pic ? <img className="tc-pic" src={d.pic} alt="" />
      : d && w > 0 && hasPreview ? <div className="tc-scale" style={{ width: wide, height: Math.max(120, (box.current?.clientHeight || 220) / k), transform: `scale(${k})` }}><Frame d={d} v="" cover /></div>
      : <div className="tc-skel"><span className="tc-badge">{d?.site ? 'Website' : 'Tool'}</span><b>{name}</b>{about && <p>{about}</p>}</div>}
  </div>;
}

const Back = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>;
/** A tool on its own screen. It has the whole window: no side menu, no page heading. All that is ours is one small button in the
 *  corner, to get home, change it, or go to another tool. Until it is published, a strip above it holds Publish and covers nothing. */
export function ToolPage({ id }: { id: string }) {
  const { go } = useRoute(), { meta } = useMeta(), want = new URLSearchParams(location.search).get('v') ?? '', [v, setV] = useState(want), [d, setD] = useState<any>(null), [err, setErr] = useState(''), [roles, setRoles] = useState<string[]>([]), [home, setHome] = useState(false), [wants, setWants] = useState(''), [busy, setBusy] = useState(false), [panel, setPanel] = useState(() => new URLSearchParams(location.search).has('change')), [more, setMore] = useState(false), [sharing, setSharing] = useState(false), [others, setOthers] = useState<any[]>([]), [picked, setPicked] = useState<Record<string, boolean>>({});
  const bar = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), hub = !!(meta?.settings as any)?.hub;
  const load = () => { setErr(''); return api(`/api/ops/builder/tools/${id}${v ? `?v=${encodeURIComponent(v)}` : ''}`).then(x => { setD(x); setRoles(x.tool.roles); setHome(x.tool.home); }).catch(e => setErr(e.message)); };
  useEffect(() => { setD(null); load(); }, [id, v]);
  useEffect(() => { if (more && meta?.role !== 'customer') api('/api/ops/builder').then(r => setOthers(r.tools.filter((t: any) => t.live && t.id !== id))).catch(() => {}); }, [more]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMore(false); setPanel(false); } }, out = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setMore(false); };
    addEventListener('keydown', key); addEventListener('pointerdown', out); return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', out); };
  }, []);
  useEffect(() => { if (panel) side.current?.focus(); }, [panel]);
  if (err) return <main className="tw plain"><div className="empty"><h2>{err}</h2><Link to="/" className="btn">Home</Link></div></main>;
  if (!d) return <main className="tw plain" aria-busy="true"><span className="spinner" /></main>;
  const a = d.about, live = d.tool.live_version === d.version.id && d.tool.status === 'on', see = (x: string) => { history.replaceState(null, '', `/tools/${id}${x ? `?v=${x}` : ''}`); setV(x); };
  const shut = (a?.touches.given?.shut ?? []).filter((r: string) => roles.includes(r));
  // Lists of theirs this tool reads that somebody picked below can't see. Ticked to share, except one that holds personal details.
  const gaps = (a?.touches.lists ?? []).map((l: any) => ({ ...l, who: roles.filter(r => !l.roles.includes(r)) })).filter((l: any) => l.who.length), shares = gaps.filter((l: any) => picked[l.id] ?? !l.personal).map((l: any) => l.id);
  const publish = async () => { setBusy(true); try { await api(`/api/ops/builder/tools/${id}/publish`, { method: 'POST', json: { v: d.version.id, roles, home, share: shares } }); toast(roles.length ? `Published to ${roles.map(r => roleGroup(r)).join(', ')}` : 'Published to owners'); dispatchEvent(new Event('tools-nav')); setPanel(false); if (v) see(''); else await load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  const off = async () => { if (!confirm('Turn this tool off for everyone? Its records are kept, and you can publish it again.')) return; try { await api(`/api/ops/builder/tools/${id}/off`, { method: 'POST' }); toast('Turned off'); dispatchEvent(new Event('tools-nav')); go(hub ? '/' : '/build'); } catch (e: any) { toastErr(e.message); } };
  const del = async () => {
    const n = d.deletes.typed, vs = d.versions.length;
    if (!confirm(`Delete ${d.tool.name}?\n\n${n ? `${n === 1 ? 'The one record' : `The ${n} records`} typed into it ${n === 1 ? 'goes' : 'go'} with it` : 'Nothing was typed into it'}${vs > 1 ? `${n ? ', and so do' : ', but'} its ${vs} versions${n ? '' : ' go with it'}` : ''}. Your own lists stay as they are.\n\nYou can put it back from Settings, Privacy and data, under Removed records.`)) return;
    setBusy(true);
    try {
      const r = await api(`/api/ops/builder/tools/${id}`, { method: 'DELETE' }); go(hub ? '/' : '/build');
      toastUndo(`${d.tool.name} is deleted.`, async () => { try { await api(`/api/ops/history/restore/${r.undo}`, { method: 'POST' }); toast(`${d.tool.name} is back.`); go(`/tools/${id}`); } catch (e: any) { toastErr(e.message); } });
    } catch (e: any) { toastErr(e.message); setBusy(false); }
  };
  const change = async () => { setBusy(true); try { const r = await api(`/api/ops/builder/tools/${id}/change`, { method: 'POST', json: { wants } }); go(`/build?b=${r.id}`); } catch (e: any) { toastErr(e.message); if (e.status === 402) go('/build'); } finally { setBusy(false); } };
  const versions = d.versions?.length > 1 && <div className="bd-vers"><h3>Versions</h3>{d.versions.map((x: any) => <button key={x.id} className={`bd-ver ${x.id === d.version.id ? 'on' : ''}`} aria-pressed={x.id === d.version.id} onClick={() => see(x.id === d.tool.live_version && d.tool.status === 'on' ? '' : x.id)}>Version {x.n} <span className="tiny mute">{x.id === d.tool.live_version && d.tool.status === 'on' ? 'in use' : when(x.created_at)}</span></button>)}</div>;
  // A website: the same bar home as a tool on trial, then the site at the size of a desk or a phone.
  if (d.site) return <main className="tw plain trying"><header className="tw-try"><button className="tw-home" onClick={() => go('/')} aria-label="Home" title="Home"><Back /></button><b>{d.tool.name}</b><span>Website</span></header><div className="tw-page tw-site"><SitePage id={id} d={d} wants={wants} setWants={setWants} busy={busy} change={change} versions={versions} /></div></main>;
  return <main className={`tw ${d.full ? '' : 'plain'} ${d.preview ? 'trying' : ''}`}>
    {d.preview && <header className="tw-try"><button className="tw-home" onClick={() => go('/')} aria-label="Home" title="Home"><Back /></button><b>{d.tool.name}</b><span>Only you see it</span>{d.owner && <><button className="tw-change" onClick={() => setPanel(true)}>Change it</button><button className="tw-go" onClick={() => setPanel(true)}>Publish</button></>}</header>}
    {d.full ? <Frame key={d.version.id} d={d} v={d.preview ? d.version.id : ''} /> : <div className="tw-page"><h1>{d.tool.name}</h1><Frame key={d.version.id} d={d} v={d.preview ? d.version.id : ''} /></div>}
    {!d.preview && <div className="tw-bar" ref={bar}>
      {more && <div className="tw-menu" role="menu" aria-label={d.tool.name}>
        <b className="tw-title">{d.tool.name}</b>
        {others.length > 0 && <div className="tw-others">{others.slice(0, 8).map(t => <button key={t.id} role="menuitem" onClick={() => { setMore(false); go(`/tools/${t.id}`); }}>{t.name}</button>)}</div>}
        {meta?.role !== 'customer' && <button role="menuitem" onClick={() => { setMore(false); openAsk(); }}>Ask {AGENT}</button>}
        {d.looks && <p className="tw-looks">You can look at this one, not change it.</p>}
        {d.owner && mayShareAll(meta) && live && <button role="menuitem" onClick={() => { setMore(false); setSharing(true); }}>Who can open it</button>}
        {d.owner && <button role="menuitem" onClick={() => { setMore(false); setPanel(true); }}>Change this tool</button>}
      </div>}
      <button className="tw-home" onClick={() => go('/')} aria-label="Home" title="Home"><Back /></button>
      <button className="tw-name" aria-haspopup="menu" aria-expanded={more} aria-label={d.tool.name} title={d.tool.name} onClick={() => setMore(x => !x)}><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M3 7.5l3-3 3 3" /></svg></button>
    </div>}
    {sharing && <Share of={`tool:${id}`} done={x => { setSharing(false); if (x) load(); }} />}
    {d.owner && panel && <aside ref={side} tabIndex={-1} className="tw-side bd-own" aria-label="Change or share this tool">
      <header><h2>{d.tool.name}</h2><button className="btn ghost sm" onClick={() => setPanel(false)}>Close</button></header>
      {d.preview && <p className="small" style={{ margin: 0 }}><b>Preview, version {d.version.n}.</b> Only owners see this. It reads your real lists, and what you type in it now is kept apart from the real tool.</p>}
      {d.preview && a?.try?.length > 0 && <Lines h="Try this" xs={a.try} />}
      <div className="bd-cols"><div>
        <Lines h="What it does" xs={a.does} /><Lines h="Check these" xs={a.assumed} /><Lines h="Left out" xs={a.left_out} /></div>
      <div><Lines h="It can read" xs={a.touches.reads.length ? a.touches.reads : ['None of your lists']} /><Lines h="It keeps its own" xs={a.touches.keeps} /><Lines h="It can also" xs={a.touches.uses} /><Lines h="It can ask to" xs={[...a.touches.changes, ...(a.touches.sends ?? [])].map((x: string) => `${x}, after the person presses Allow`)} /><Lines h="From your Files" xs={a.touches.given?.files.map((f: any) => f.where ? `${f.title}, from ${f.where}` : `${f.title}, changed or taken out of Files since`)} />{shut.length > 0 && <p className="bd-warn small">{shut.map((r: string) => roleGroup(r)).join(', ')} {a.touches.film ? 'can’t open every file in this video, so it won’t play for them. Share those files with them under Files first, or save the finished video where they can open it.' : 'can’t open every photo in this tool, so they see it without those. Share the photos with them under Files if they should.'}</p>}{a.touches.warnings.map((w: string) => <p key={w} className="bd-warn small">{w}</p>)}<Lines h={`${PRODUCT} checked`} xs={a.checks} /></div></div>
      <fieldset className="bd-roles"><legend>Who can open it</legend>{SHARE.map(r => <label key={r}><input type="checkbox" checked={roles.includes(r)} onChange={e => setRoles(e.target.checked ? [...roles, r] : roles.filter(x => x !== r))} /> {roleGroup(r)}</label>)}<p className="tiny mute">Owners always can. Everyone still sees only what their own role allows.</p></fieldset>
      {gaps.length > 0 && <fieldset className="bd-roles bd-share"><legend>Let them see the lists it needs</legend>{gaps.map((l: any) => <label key={l.id}><input type="checkbox" checked={picked[l.id] ?? !l.personal} onChange={e => setPicked({ ...picked, [l.id]: e.target.checked })} /> <span>{l.name} <span className="mute">for {l.who.map((r: string) => roleGroup(r)).join(', ')}</span></span></label>)}<p className="tiny mute">Without {gaps.length > 1 ? 'these' : 'this'}, the tool can’t show them what is in {gaps.length > 1 ? 'those lists' : 'that list'}. They can open and add to a list you share outside this tool too.</p></fieldset>}
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={home} onChange={e => setHome(e.target.checked)} /><span>Show it on Home too. People without a Home screen find it in their menu, under Tools</span></label>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn primary" disabled={busy || (live && !shares.length && home === d.tool.home && JSON.stringify([...roles].sort()) === JSON.stringify([...d.tool.roles].sort()))} onClick={publish}>{live ? 'Save who can open it' : d.tool.live_version && d.version.n < Math.max(...d.versions.map((x: any) => x.n)) ? `Go back to version ${d.version.n}` : 'Publish'}</button>{d.tool.status === 'on' && d.tool.live_version && <button className="btn ghost" onClick={off}>Turn off</button>}</div>
      {versions}
      <label className="field"><span>Change something</span><textarea className="input" rows={2} value={wants} onChange={e => setWants(e.target.value)} placeholder="Add a column for the due date" /></label><div><button className="btn" disabled={busy || wants.trim().length < 6} onClick={change}>Change it</button></div>
      {d.deletes && <div className="bd-del"><button className="btn ghost" disabled={busy} onClick={del}>Delete this tool</button><p className="tiny mute">It was never published, so only owners have seen it.</p></div>}
    </aside>}
  </main>;
}

/** Published tools in the side menu. */
export function ToolsNav({ active, owner, icon, short, scenes }: { active: (to: string) => boolean; owner: boolean; icon: ReactNode; short?: boolean; scenes?: boolean }) {
  const [x, setX] = useState<any>(null);
  useEffect(() => { const load = () => api('/api/ops/builder').then(setX).catch(() => setX(null)); load(); addEventListener('tools-nav', load); return () => removeEventListener('tools-nav', load); }, []);
  const live = (x?.tools ?? []).filter((t: any) => t.live); if (!live.length && (short || !(owner && x?.on))) return null;
  return <><div className="sidebar-h">Tools</div>{live.slice(0, 12).map((t: any) => <Link key={t.id} to={`/tools/${t.id}`} className={`navlink ${active(`/tools/${t.id}`) ? 'on' : ''}`}>{icon}<span className="yo-navname">{t.name}</span></Link>)}
    {owner && x?.on && !short && <Link to="/build" className={`navlink ${active('/build') ? 'on' : ''}`}>{icon}Build a tool</Link>}{owner && scenes && !short && <Link to="/scenes" className={`navlink ${active('/scenes') ? 'on' : ''}`}>{icon}3D scenes</Link>}</>;
}

/** In Ask: something made here before, with the way to its page. A website goes online from there, never from the chat. */
export interface Made { id: string; name: string; about: string; site: boolean; online?: string; published?: boolean }
export function MadeCard({ m, go }: { m: Made; go: (to: string) => void }) {
  return <div className="prop" aria-label={m.name}>
    <div className="prop-h"><span className="eyebrow">{m.site ? 'Website' : 'Tool'}</span></div>
    <div className="prop-what"><b>{m.name}</b></div>
    <div className="small">{m.site ? (m.online ? <>Online at <a href={m.online} target="_blank" rel="noreferrer">{m.online.replace(/^https?:\/\//, '')}</a></> : 'Not online yet. Only owners can see it.') : m.published ? 'In use.' : 'Not published yet. Only owners can see it.'}</div>
    <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button className="btn sm" onClick={() => go(`/tools/${m.id}`)}>{m.site && !m.online ? 'Look at it and put it online' : 'Open it'}</button>{m.site && !m.online && <span className="tiny mute">You see the address before anything goes up.</span>}</div>
  </div>;
}

/** In Ask: a tool the owner asked for, while its plan is written, or a change to one they have. */
export function PlanCard({ x, go }: { x: { id: string; ask: string; changes?: string; notice?: string }; go: (to: string) => void }) {
  const [linked, setLinked] = useState(0), [b, setB] = useState<any>(null), writing = !b || b.status === 'planning';
  useEffect(() => { if (!writing) return; const look = () => api(`/api/ops/builder/builds/${x.id}`).then(r => setB(r.build)).catch(() => {}); look(); const i = setInterval(look, 3000); return () => clearInterval(i); }, [x.id, writing]);
  return <div className="prop" aria-label={x.changes ? `A change to ${x.changes}` : 'A tool being planned'}>
    <div className="prop-h"><span className="eyebrow">{x.changes ? 'Change' : writing ? 'Writing the plan' : SAYS[b.status]}</span></div>
    <div className="prop-what"><b>{x.changes || b?.plan?.name || 'Your tool'}</b></div>
    <div className="small" role="status">{x.changes && b?.status !== 'stopped' ? x.ask : writing ? 'About half a minute.' : b.status === 'stopped' ? b.why : b.plan?.about}</div>
    <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button className="btn sm" disabled={writing} onClick={() => go(`/build?b=${x.id}`)}>{b?.status === 'stopped' ? 'Open it' : b?.plan?.questions?.length ? 'Read it and answer' : x.changes ? 'Read it and start' : 'Read the plan'}</button><span className="tiny mute">{x.changes ? 'The one you have stays as it is until then.' : 'Nothing is built until you say so.'}</span></div>
    {x.notice && <div className="small">{x.notice}</div>}
  </div>;
}
