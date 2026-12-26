// "Ask anything": one AI box reachable from every screen (⌘K on desktop, the round button on phones).
// Answers come back with numbered evidence; each citation links to the record it came from.
import { Looks, Looking, type Shot } from './looks';
import { Avatar, Mark } from './mark';
import { ComputerCard } from './computers';
import { LiveCard, type LiveStart } from './livecard';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { localAi, noAi, NoAiPanel } from './aikey';
import { PlanCard } from './pages/Builder';
import { api } from './api';
import { ModelPicker, useModel } from './modelpick';
import { useSession, useRoute, Icon, Link } from './ui';
import { useMeta } from './ops';
import { MAX_PICS, MAX_FILES, MAX_CLIPS, kindOf, ready, toSend, said, sizeWords, timeWords, type Added, type Kind } from './media';
import { toastErr } from './ui';
import { readDrawn, showOnSiteMap } from './mapask';
import { ConnectCards, type Tool as ConnectTool } from './pages/Tools';
import { ServiceCards, type Found as FoundServices } from './pages/Services';
import { OutCard, type Out, ProposalCard, ChangeCard, CheckinCard, AlertCard, PageCard, type PageReady, type Proposal, type Change, type CheckedIn, type AlertReady } from './propose';
import { BuildCard, type BuildAsk } from './buildcard';
import { AskBox, TooLong, overLimit } from './askbox';
import { newKey } from './api';
import { STARTERS, kindOf as workOf } from '../../worker/src/ops/words';
import { Pretrip } from './pretrip';
import { AGENT } from '../../worker/src/brand';
import { useChatMode, ModePicker, type ChatMode } from './chatmode';
import { fileNames, LINK_SOURCE, webLink, quoted } from './weblinks';
/** The card marks worked-out numbers itself, so the words are dropped if the model writes them too. */
const plain = (t: string) => String(t ?? '').replace(/\s*\(worked out\)/gi, '');

let opener: (q?: string, team?: string) => void = () => {};
/** Open Ask, with a question to send, or with a team's agent picked. */
export const openAsk = (q?: string, team?: string) => opener(q, team);

/** A question for Ask to send once the next page has loaded: setup is its own screen, so Ask isn't on it. Kept in this tab
 *  only, never in the address, so a link can't make someone's Ask say anything. */
const NEXT = 'sr-ask-next';
export const askNext = (q: string) => { try { sessionStorage.setItem(NEXT, q); } catch { /* storage is off: they can still ask for it */ } };
const takeNext = () => { try { const q = sessionStorage.getItem(NEXT); if (q) sessionStorage.removeItem(NEXT); return q ?? ''; } catch { return ''; } };

const MY_DAY = ['Start my timesheet', "I'm on this job", "What's my day tomorrow?", 'End my day'];
const SUGGEST: Record<string, string[]> = {
  dispatcher: ['What still needs someone on it today?', 'Who is free tomorrow?', 'What do we have booked this week?', 'Make a board of what is running late'],
  office: ['What is finished but not billed?', "Who hasn't paid us?", 'What do we have booked this week?', 'Build a tracker for something we keep in a spreadsheet'],
  sales: ['Who should I call this week and why?', 'What deals have follow-ups overdue?', 'Draft a quote with three options', 'Make a board of my deals by next step'],
  field: MY_DAY, supervisor: MY_DAY,
  customer: ['What do I have booked this week?', 'Who is coming tomorrow?', 'Show my recent paperwork'],
};
/** For companies that run trucks and crews in the oilfield. */
const OILFIELD: Record<string, string[]> = {
  owner: ['What needs a decision from me today?', 'Which trucks lost money last month, and why?', "Who hasn't paid us?", 'Build a standby tracker the crews can fill in', 'Which jobs this week have no truck yet?', "What's due back this week?"],
  dispatcher: ['Which jobs today still need a truck?', 'Which hydrovacs are free tomorrow?', 'Who can run a picker on Thursday?', 'What trucks are due for service this week?'],
  office: ['Which jobs are complete but not ticketed?', 'Who has tickets expiring this month?', 'What do we have booked this week?'],
  sales: ['Who should I call this week and why?', 'What deals have follow-ups overdue?', 'Which operators are spudding the most wells near Drayton Valley?'],
  field: ['Start my timesheet', "I'm on this job", "What's my day tomorrow?", 'Which truck am I on today and where is the site?', 'End my day'],
  customer: ['What do I have booked this week?', 'Which truck is coming tomorrow?', 'Show my recent field tickets'],
};
/** First questions for this person, in the words of their kind of company (worker/src/ops/words.ts). */
export function suggestFor(role: string, settings: { industry?: string; presentation?: boolean } | undefined) {
  const kind = workOf(settings);
  if (kind === 'oilfield' && OILFIELD[role]) return OILFIELD[role];
  return SUGGEST[role] ?? STARTERS[kind] ?? STARTERS.general;
}

/** Minimal markdown: **bold**, bullets, paragraphs, web links, and [E1] citations as links. */
export interface TextLink { text: string; to: string }
/** Wrap every known name or number in a string in a link to its page (review finding 2). Longest names win. */
export function linkify(s: string, links: TextLink[] | undefined, key: number | string = 'l'): ReactNode[] {
  if (!links?.length || !s) return [s];
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sorted = [...links].sort((a, b) => b.text.length - a.text.length);
  const re = new RegExp(`(?<![\\w-])(${sorted.map(l => esc(l.text)).join('|')})(?![\\w-])`, 'g');
  const to = new Map(sorted.map(l => [l.text, l.to]));
  return s.split(re).map((p, i) => i % 2 ? <Link key={`${key}-${i}`} to={to.get(p)!}>{p}</Link> : p);
}

const INLINE = new RegExp(`(${LINK_SOURCE}|\\*\\*.+?\\*\\*|\`[^\`\\n]+\`|\\[(?:E\\d+|profile|photo|file|lead)(?:,\\s*(?:E\\d+|profile|photo|file|lead))*\\])`, 'g');
export function md(text: string, cite?: (id: string) => ReactNode, links?: TextLink[]): ReactNode[] {
  const inline = (s: string, k: number | string): ReactNode[] => s.split(INLINE).flatMap((p, i): ReactNode[] => {
    if (/^\[[^\]]+\]\(https:/.test(p)) { const l = outLink(p, `${k}-${i}`); return l ? [l] : [p]; }
    if (/^\*\*.+\*\*$/.test(p)) return [<b key={`${k}-${i}`}>{inline(p.slice(2, -2), `${k}-${i}`)}</b>];
    if (/^`.+`$/.test(p)) return [<code key={`${k}-${i}`} className="md-code">{p.slice(1, -1)}</code>];
    if (/^\[(E\d|profile|photo|file|lead)/.test(p)) return cite ? [<span key={`${k}-${i}`}>{p.slice(1, -1).split(/,\s*/).map(id => cite(id))}</span>] : [];
    return linkify(p, links, `${k}-${i}`);
  });
  const out: ReactNode[] = []; let list: ReactNode[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={`u${out.length}`} className="md-ul">{list}</ul>); list = []; } };
  let code: string[] | null = null;   // inside a ``` block: shown as written, never as ticks
  const endCode = (i: number) => { if (code?.length) out.push(<pre key={`c${i}`} className="md-pre">{code.join('\n')}</pre>); code = null; };
  text.split('\n').forEach((raw, i) => {
    if (/^\s*```/.test(raw)) { if (code) endCode(i); else { flush(); code = []; } return; }
    if (code) { code.push(raw); return; }
    const line = fileNames(raw), quote = quoted(line);
    if (quote !== null) { flush(); out.push(<blockquote key={i} className="md-q">{inline(quote, i)}</blockquote>); return; }
    if (/^\s*[-•*]\s+/.test(line)) list.push(<li key={i}>{inline(line.replace(/^\s*[-•*]\s+/, ''), i)}</li>);
    else { flush(); if (line.trim()) out.push(/^#+\s/.test(line) ? <p key={i} className="md-h">{inline(line.replace(/^#+\s/, ''), i)}</p> : <p key={i} className="md-p">{inline(line, i)}</p>); }
  });
  endCode(-1); flush();
  return out;
}

interface Evidence { id: string; summary: string; link?: string; /** Web pages a lookup came from: opened in a new tab, never inside Ops. */ sources?: { title: string; url: string }[]; fetched_at?: string }
const outside = (u?: string) => /^https?:\/\//.test(u ?? '');
interface Card { headline: string; period?: string; figures?: { label: string; value: string; cite: string[]; checked: boolean }[]; table?: { title?: string; columns: string[]; rows: string[][]; more?: number; cite: string[] }; body?: string; caveat?: string; next_steps?: string[] }
interface Turn { /** The model on their own computer that answered this one. */ local?: string; /** Pages opened on the web for this question, with pictures. */ looks?: Shot[]; /** Plan, Ask first or Auto-approve when it was sent; plan: the answer is a plan waiting to be approved. */ mode?: ChatMode; plan?: boolean; /** This question's id, for watching what goes out to linked tools and pressing Stop. */ run?: string; /** Web lookups held for a press: the company asks before Ask searches (web.ts webScope 'ask'). */ tried?: string[]; /** A browser to open and watch. */ lives?: LiveStart[]; held?: string[]; q: string; sent?: Added[]; a?: string; card?: Card | null; asOf?: { at: string; label: string } | null; evidence?: Evidence[]; steps?: string[]; err?: string; cost?: number; map?: any; proposals?: Proposal[]; alerts?: AlertReady[]; pages?: PageReady[]; drafts?: BuildAsk[]; connects?: ConnectTool[]; services?: FoundServices[]; builds?: { id: string; ask: string }[]; computers?: { id: string; ask: string }[]; changes?: Change[]; outs?: Out[]; checkins?: CheckedIn[]; team?: string; agent?: { name: string } }
interface Me { on: boolean; label?: string; used?: number; cap?: number | null; resets?: string; agents?: { team: string; label: string; name: string; lead: boolean }[] }

/** A table cell as written, with a [title](https://...) drawn as a link that opens in a new tab. Nothing else in it is read as markup. */
export function cell(x: string): ReactNode {
  const parts = String(x ?? '').split(new RegExp(`(${LINK_SOURCE})`));
  return parts.length < 2 ? x : parts.map((p, i) => i % 2 ? outLink(p, i) ?? p : p);
}
/** A [title](https://...) as a link in a new tab, with the site it opens beside it. */
function outLink(p: string, key: number | string): ReactNode {
  const l = webLink(p);
  return l && <a key={key} href={l.url} title={l.url} target="_blank" rel="noopener noreferrer">{l.words}{l.site && <span className="mute"> ({l.site})</span>}</a>;
}
/** The answer as a card: headline, key figures, a small table, why, next steps; every figure links to its source. */
function AnswerCard({ card, cite, top }: { card: Card; cite: (id: string) => ReactNode; top?: ReactNode }) {
  return (
    <div className="ask-card">
      <div className="ask-head">{md(card.headline, cite)}</div>
      {top}
      {card.period && <div className="ask-period">{card.period}</div>}
      {!!card.figures?.length && <div className="ask-figs">{card.figures.map((f, i) => (
        <div key={i} className="ask-fig"><span>{plain(f.label)}</span><b>{plain(f.value)}</b><em>{f.cite.map(id => cite(id))}{!f.checked && (f.cite.every(id => id === 'photo') ? <i title="Read off your photo, not from a record">from photo</i> : f.cite.every(id => id === 'file') ? <i title="From the file or recording you sent, not from a record">from file</i> : <i title="Worked out from the cited records, not copied from them">worked out</i>)}</em></div>
      ))}</div>}
      {card.table && <div className="ask-table">
        {card.table.title && <div className="ask-tt">{card.table.title} {card.table.cite.map(id => cite(id))}</div>}
        <div className="ask-tw"><table><thead><tr>{card.table.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{card.table.rows.map((r, i) => <tr key={i}>{r.map((x, j) => <td key={j}>{cell(x)}</td>)}</tr>)}</tbody></table></div>
        {!!card.table.more && <div className="tiny mute">{card.table.more} more not shown</div>}
      </div>}
      {card.body && <div className="ask-body">{md(card.body, cite)}</div>}
      {card.caveat && <div className="ask-caveat">{md(card.caveat, cite)}</div>}
      {!!card.next_steps?.length && <div className="ask-next"><div className="eyebrow">Next steps</div><ul className="md-ul">{card.next_steps.map((x, i) => <li key={i}>{cell(x)}</li>)}</ul></div>}
    </div>
  );
}

export function AskPanel() {
  const { meta } = useMeta(), { user } = useSession();
  const { go } = useRoute();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [pre, setPre] = useState<{ unit_id: string; unit_no: string } | null>(null); // a pre-trip opened from a check-in
  // Photos, video, recordings and files go with the next question, read for that answer and not kept (media.ts).
  const [added, setAdded] = useState<Added[]>([]), addedNow = useRef<Added[]>([]); addedNow.current = added;
  const [over, setOver] = useState(false);
  const full = !!meta && meta.role !== 'customer' && !user?.id.startsWith('guest-');   // a demo guest sends photos only
  const maxPics = full ? MAX_PICS : 6, waiting = added.some(x => x.busy);
  async function addFiles(files: File[]) {
    const now = addedNow.current, count = (k: (x: Added) => boolean) => now.filter(k).length; let pics = now.reduce((n, x) => n + (x.kind === 'video' ? Math.max(1, x.pics?.length ?? 16) : x.kind === 'pic' ? 1 : 0), 0), clips = count(x => x.kind === 'video' || x.kind === 'audio'), docs = count(x => x.kind === 'file');
    const take: { f: File; kind: Kind; x: Added; room: number }[] = [], no = new Set<string>();
    for (const f of files) {
      const kind = kindOf(f);
      if (kind !== 'pic' && !full) { no.add('Photos work here. Video, recordings and files can be sent from your own company.'); continue; }
      if (kind === 'pic' || kind === 'video') { if (pics >= maxPics) { no.add(`Up to ${maxPics} pictures with one question, counting the ones taken through a video. Send the rest with the next one.`); continue; } }
      if ((kind === 'video' || kind === 'audio') && clips >= MAX_CLIPS) { no.add(`Up to ${MAX_CLIPS} recordings with one question. Send the rest with the next one.`); continue; }
      if (kind === 'file' && docs >= MAX_FILES) { no.add(`Up to ${MAX_FILES} files with one question. Send the rest with the next one.`); continue; }
      take.push({ f, kind, room: maxPics - pics, x: { id: newKey(), kind, name: f.name || 'Picture', size: f.size, busy: kind === 'video' ? 'Watching and listening' : kind === 'audio' ? 'Listening' : 'Reading' } });
      if (kind === 'pic') pics++; else if (kind === 'video') { pics += Math.min(16, maxPics - pics); clips++; } else if (kind === 'audio') clips++; else docs++;
    }
    if (no.size) toastErr([...no].join(' '));
    if (!take.length) return;
    setAdded(l => [...l, ...take.map(t => t.x)]); setTimeout(() => input.current?.focus(), 30);
    const listen = (b: Blob) => api('/api/ops/listen', { method: 'POST', body: b, headers: { 'content-type': b.type || 'application/octet-stream' } });
    const one = async (t: typeof take[number]) => {
      try { const got = await ready(t.f, t.kind, t.room, listen); setAdded(l => l.map(x => x.id === t.x.id ? { ...x, ...got, busy: undefined } : x)); }
      catch (e: any) { if (addedNow.current.some(x => x.id === t.x.id)) toastErr(e.message); setAdded(l => l.filter(x => x.id !== t.x.id)); }
    };
    // Pictures one after another (a phone runs out of memory opening forty at once); recordings side by side with them.
    await Promise.all([(async () => { for (const t of take) if (t.kind === 'pic' || t.kind === 'file') await one(t); })(), (async () => { for (const t of take) if (t.kind === 'video' || t.kind === 'audio') await one(t); })()]);
  }
  // AI seats: questions left this month, and the team agents this person can ask instead of the general assistant.
  const seatsOn = !!meta?.settings.aiSeats;
  const [me, setMe] = useState<Me | null>(null);
  const [team, setTeam] = useState('');
  useEffect(() => { if (!open || !seatsOn) return; api('/api/ops/seats/me').then((r: Me) => { setMe(r); setTeam(t => r.agents?.some(a => a.team === t) ? t : ''); }).catch(() => setMe(null)); }, [open, seatsOn, meta?.viewing]);
  const agent = me?.agents?.find(a => a.team === team);
  // Plan / Ask first / Auto-approve beside the typing box (mode.tsx). Customers only ask about their own work, so they have none.
  const cm = useChatMode('ask', !meta || meta.role === 'customer');
  const mp = useModel('ask', !open || !meta || meta.role === 'customer' || !!user?.id.startsWith('guest-'));   // which model answers this chat (modelpick.tsx)
  const camRef = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { opener = (pre?: string, to?: string) => { setOpen(true); if (to) setTeam(to); if (pre) setTimeout(() => ask(pre), 50); else setTimeout(() => input.current?.focus(), 60); }; });
  const metaIn = !!meta;
  useEffect(() => { if (!metaIn) return; const q = takeNext(); if (q) openAsk(q); }, [metaIn]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(o => !o); setTimeout(() => input.current?.focus(), 60); } if (e.key === 'Escape') setOpen(false); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns, busy]);
  async function ask(text = q, webOk = false, as?: ChatMode) {
    if (noAi(meta)) return;
    const mode: ChatMode = meta?.role === 'customer' ? 'ask' : as ?? cm.mode;
    const sent = added, question = text.trim() || (sent.length ? 'Read this and tell me what it shows.' : ''); if (!question || busy || waiting || overLimit(question)) return;
    let more: Awaited<ReturnType<typeof toSend>>; setBusy(true);
    try { more = await toSend(sent); } catch (e: any) { setBusy(false); toastErr(e.message); return; }
    setQ(''); setAdded([]);
    const history = turns.filter(t => t.a && (t.team ?? '') === team).slice(-3).map(t => ({ q: t.q + said(t.sent), a: t.a!.slice(0, 9_000) }));
    const run = crypto.randomUUID();
    setTurns(t => [...t, { q: question, sent: sent.length ? sent : undefined, team: team || undefined, run, mode }]);
    try {
      const r = await api('/api/ask', { method: 'POST', json: { question, history, run, mode, ...mp.send, ...(team ? { agent: team } : {}), ...(webOk ? { web_ok: true } : {}), ...more } });
      setTurns(t => t.map((x, i) => i === t.length - 1 ? { ...x, plan: !!r.plan, held: r.web_held, tried: r.web_tried, a: r.answer, local: r.local, card: r.card, asOf: r.as_of, evidence: r.evidence, steps: r.steps, cost: r.cost, map: r.map, proposals: r.proposals, changes: r.changes, outs: r.outs, checkins: r.checkins, alerts: r.alerts, pages: r.pages, looks: r.looks, lives: r.lives, drafts: r.drafts?.map((b: any) => ({ ...b, id: newKey() })), connects: r.connects, services: r.services, builds: r.builds, computers: r.computers, agent: r.agent } : x));
      if (r.checkins?.length) dispatchEvent(new Event('sr-checkin'));
      if (r.seat) setMe(m => m ? { ...m, used: r.seat.used, cap: r.seat.cap } : m);
    } catch (e: any) { setTurns(t => t.map((x, i) => i === t.length - 1 ? { ...x, err: e.message } : x)); setQ(now => now || question); setAdded(now => now.length ? now : sent); }   // their words go back in the box, ready to send again
    finally { setBusy(false); }
  }
  if (!meta) return null;
  const role = meta.role, canAdd = role !== 'customer' && !localAi(meta);   // a model on their own computer reads questions only
  if (noAi(meta)) return open ? <><div className="panel-back" onClick={() => setOpen(false)} /><div className="panel ask-panel" role="dialog" aria-label={`Ask ${AGENT}`}><div className="panel-h"><h2>Ask {AGENT}</h2><button className="x" onClick={() => setOpen(false)} aria-label="Close">×</button></div><div className="panel-b"><NoAiPanel onGo={() => setOpen(false)} /></div></div></> : null;
  return (
    <>
      <button className="ask-fab" onClick={() => openAsk()} aria-label={`Ask ${AGENT}`} title={`Ask ${AGENT} (⌘K)`}>{Icon.spark}</button>
      {pre && <Pretrip unit={{ id: pre.unit_id, unit_no: pre.unit_no }} onClose={() => setPre(null)} onDone={() => { setPre(null); dispatchEvent(new Event('sr-checkin')); }} />}
      {open && <>
        <div className="panel-back" onClick={() => setOpen(false)} />
        <div className={`panel ask-panel ${turns.some(t => t.drafts?.length) ? 'wide' : ''}`} role="dialog" aria-label={`Ask ${AGENT}`}
          onDragOver={e => { if (canAdd && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={e => { setOver(false); const l = [...e.dataTransfer.files]; if (canAdd && l.length) { e.preventDefault(); addFiles(l); } }}>
          {over && <div className="at-drop">Drop to add to your question</div>}
          <div className="panel-h"><h2>Ask {AGENT}{meta.viewing ? ` as ${role}` : ''} <span className="mute" style={{ fontWeight: 450 }}>{role === 'customer' ? 'about your work' : meta.company.name}</span></h2><button className="x" onClick={() => setOpen(false)} aria-label="Close">×</button></div>
          <div className="panel-b">
            {turns.length === 0 && agent && <div className="stack small" style={{ gap: 8 }}><div><b>{agent.name}</b> works from your {agent.label === 'HR' ? 'HR' : agent.label.toLowerCase()} team's own instructions.</div><div className="mute">{agent.lead ? 'You lead this team, so you can also ask it to add, change, build or connect things for the team. Each one waits for you to confirm it.' : 'Ask it anything about the team’s work. It looks things up and changes nothing.'}</div></div>}
            {turns.length === 0 && !agent && <div className="ask-hello"><p className="ask-intro"><Avatar />{role === 'customer' ? `I’m ${AGENT}. I answer from your own work with ${meta.company.name}.` : `Hi, I’m ${AGENT}. I help you understand your business, connect your tools and get things done.`}</p><h3>{role === 'customer' ? 'What would you like to know?' : `What do you need${user?.name ? `, ${user.name.split(' ')[0]}` : ''}?`}</h3><div className="ask-sugg">{suggestFor(role, meta.settings).map(s => <button key={s} onClick={() => ask(s)}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg>{s}</button>)}</div>{role !== 'customer' && <div className="tiny mute">{full ? 'Add photos, video, recordings or files with the + button, or drop or paste them here: a screenshot, a voice memo, a statement, a price list.' : 'Add photos or screenshots with the + button, or paste them in: a receipt, a statement, a list from another app.'}</div>}</div>}
            {turns.map((t, i) => (
              <div key={i} className="ask-turn">
                <div className="ask-q">{t.sent && <div className="ask-qpics">{t.sent.filter(x => x.kind === 'pic').map((x, k) => <img key={x.id} className="ask-qpic" src={x.thumb} alt={`Your picture ${k + 1}`} />)}{t.sent.filter(x => x.kind !== 'pic').map(x => <AddedChip key={x.id} x={x} />)}</div>}<Said text={t.q} /></div>
                {t.err ? <div className="cf block"><i>!</i>{t.err}</div> : t.a ? (
                  <div className="ask-a">
                    {(() => {
                      const cite = (id: string) => { if (id === 'profile') return <span key={id} className="cite" title="Company profile">P</span>; if (id === 'photo') return <span key={id} className="cite" title="Read from your picture, not from a record">Photo</span>; if (id === 'file') return <span key={id} className="cite" title="From the file or recording you sent, not from a record">File</span>; if (id === 'lead') return <span key={id} className="cite" title="From the team lead's instructions">Lead</span>; const e = t.evidence?.find(x => x.id === id); if (outside(e?.link)) return <a key={id} className="cite" title={e?.summary} href={e!.link} target="_blank" rel="noopener noreferrer">{id.slice(1)}</a>; return <a key={id} className="cite" title={e?.summary} href={e?.link ?? '#'} onClick={ev => { ev.preventDefault(); if (e?.link) { setOpen(false); go(e.link); } }}>{id.slice(1)}</a>; };
                      // A change to confirm sits right under the headline, so it's on screen however long the answer is.
                      const made = t.builds?.length ? <div className="props" style={{ marginTop: 0 }}>{t.builds.map(x => <PlanCard key={x.id} x={x} go={to => { setOpen(false); go(to); }} />)}</div>
                        : t.changes?.length ? <div className="props" style={{ marginTop: 0 }}>{t.changes.map(c => <ChangeCard key={c.id} c={c} go={to => { setOpen(false); go(to); }} />)}</div>
                        : t.checkins?.length ? <div className="props" style={{ marginTop: 0 }}>{t.checkins.map((x, k) => <CheckinCard key={k} x={x} go={to => { setOpen(false); go(to); }} onPretrip={u => { setOpen(false); setPre(u); }} />)}</div>
                        : t.alerts?.length ? <div className="props" style={{ marginTop: 0 }}>{t.alerts.map((x, k) => <AlertCard key={k} x={x} go={to => { setOpen(false); go(to); }} />)}</div>
                        : t.pages?.length ? <div className="props" style={{ marginTop: 0 }}>{t.pages.map((x, k) => <PageCard key={k} x={x} go={to => { setOpen(false); go(to); }} />)}</div>
                        : t.drafts?.length ? <div className="props" style={{ marginTop: 0 }}>{t.drafts.map(x => <BuildCard key={x.id} x={x} close={() => setOpen(false)} go={to => { setOpen(false); go(to); }} />)}</div> : null;
                      // A tool the owner linked can have something to confirm as well as Ops itself.
                      const seen = t.looks?.length ? <Looks list={t.looks} /> : null;
                      const first0 = t.outs?.length ? <>{made}<div className="props" style={made ? undefined : { marginTop: 0 }}>{t.outs.map(o => <OutCard key={o.id} o={o} />)}</div></> : made;
                      const first = seen ? <>{seen}{first0 && <div style={{ marginTop: 12 }}>{first0}</div>}</> : first0;
                      const top1 = t.connects?.length ? <>{first}<div className="props" style={first ? undefined : { marginTop: 0 }}><ConnectCards ask={openAsk} tools={t.connects} readOnly={user?.id.startsWith('guest-') ? 'The demo is read-only.' : ''} go={to => { setOpen(false); go(to); }} /></div></> : first;
                      const top = <>{top1}{t.lives?.length ? <div className="props" style={top1 ? undefined : { marginTop: 0 }}>{t.lives.map(x => <LiveCard key={x.id} x={x} md={(s: string) => md(s, () => null)} />)}</div> : null}{t.computers?.length ? <div className="props" style={top1 ? undefined : { marginTop: 0 }}>{t.computers.map(x => <ComputerCard key={x.id} x={x} md={(s: string) => md(s, () => null)} />)}</div> : null}{t.tried?.length ? <p className="lk-warn" role="note" style={{ margin: 0 }}>{t.tried.length > 1 ? 'Pages' : 'A page'} on {t.tried.join(', ')} tried to give {AGENT} orders. Check anything from there before you use it.</p> : null}{t.held?.length && i === turns.length - 1 ? <div className="prop-block small stack" style={{ gap: 6 }} role="group" aria-label="Web search waiting"><span>{t.held.every(h => h.startsWith('open http')) ? <><b>{AGENT} wants to open:</b> {t.held.map(h => h.slice(5)).join('; ')}</> : <><b>{AGENT} wants to search the web for:</b> {t.held.join('; ')}</>}</span><span className="tiny mute">Your company asks first. Only the short question goes out, never your records.</span><div><button className="btn sm" disabled={busy} onClick={() => ask(t.q, true)}>{t.held.every(h => h.startsWith('open http')) ? 'Open it' : 'Search the web'}</button></div></div> : null}</>, hasTop = !!top1 || !!t.lives?.length || !!t.computers?.length || !!(t.held?.length && i === turns.length - 1);
                      const svc = t.services?.length ? <>{top}<div className="props" style={hasTop ? undefined : { marginTop: 0 }}>{t.services.map((f, k) => <ServiceCards key={k} found={f} asked={t.q} readOnly={user?.id.startsWith('guest-') ? 'The demo is read-only.' : ''} go={to => { setOpen(false); go(to); }} />)}</div></> : top;
                      return t.card ? <AnswerCard card={t.card} cite={cite} top={t.services?.length || hasTop ? svc : null} /> : <>{md(t.a, cite)}{svc}</>;
                    })()}
                    {t.proposals && t.proposals.length > 0 && <div className="props">{t.proposals.map(p => <ProposalCard key={`${p.job_id}|${p.unit_id}`} p={p} go={to => { setOpen(false); go(to); }} />)}</div>}
                    {t.map && (() => { const d = readDrawn(JSON.stringify({ spec: t.map, headline: t.card?.headline?.replace(/\s*\[[^\]]*\]/g, ''), question: t.q })); return d ? <button className="btn sm ask-mapbtn" onClick={() => { setOpen(false); showOnSiteMap(d, go); }}>{Icon.map}Show on the site map</button> : null; })()}
                    {t.plan && i === turns.length - 1 && <div className="prop-block small stack plan-go" style={{ gap: 6 }} role="group" aria-label="Approve the plan"><span><b>Nothing has been changed.</b> Approve the plan and {AGENT} starts on it.</span><div className="row wrap" style={{ gap: 8 }}><button className="btn sm primary" disabled={busy} onClick={() => { cm.setMode('ask'); ask('Go ahead with the plan.', false, 'ask'); }}>Go ahead, confirm each change</button>{cm.mine.length > 0 && <button className="btn sm" disabled={busy} onClick={() => { cm.setMode('auto'); ask('Go ahead with the plan.', false, 'auto'); }}>Go ahead with auto-approve</button>}</div><span className="tiny mute">{cm.mine.length > 0 ? `Auto-approve covers ${cm.mine.map(x => x.tool).join(', ')}. ` : role === 'owner' && !meta.viewing && !user?.id.startsWith('guest-') ? <>To let steps in a linked tool go without Confirm, turn on auto-approve for it in <Link to="/connections" onClick={() => setOpen(false)}>Connections</Link>. </> : ''}Or write what to change in the plan.</span></div>}
                    {t.local && <p className="tiny mute" style={{ margin: 0 }}>Answered by {t.local} on your own computer. It gets things wrong more often than the big AI models{t.evidence?.length ? ', so open the sources below before you act on it' : ''}.</p>}
                    {t.evidence && t.evidence.length > 0 && <div className="ask-src">{t.asOf && <span className="ask-asof">As of {t.asOf.label}</span>}<span>Sources:</span>{t.evidence.map(e => e.sources?.length ? <span key={e.id} className="ask-web"><span className="cite">{e.id.slice(1)}</span> {e.summary}: {e.sources.slice(0, 6).map((s, k) => <a key={k} href={s.url} target="_blank" rel="noopener noreferrer" title={s.url}>{s.title}</a>)}</span> : <a key={e.id} href={e.link ?? '#'} onClick={ev => { ev.preventDefault(); if (e.link) { setOpen(false); go(e.link); } }}><span className="cite">{e.id.slice(1)}</span> {e.summary}</a>)}</div>}
                  </div>
                ) : <Thinking sent={t.sent} run={t.run} slow={localAi(meta)} />}
              </div>
            ))}
            <div ref={end} />
          </div>
          {added.length > 0 && <div className="ask-pic">{added.map(x => x.kind === 'pic'
            ? <span key={x.id} className="ask-pic1">{x.thumb ? <img src={x.thumb} alt={x.name} /> : <span className="ask-wait"><span className="spinner" /></span>}<button className="x" aria-label={`Remove ${x.name}`} onClick={() => setAdded(l => l.filter(y => y.id !== x.id))}>×</button></span>
            : <AddedChip key={x.id} x={x} remove={() => setAdded(l => l.filter(y => y.id !== x.id))} />)}<span className="tiny mute ask-pict">{waiting ? `${AGENT} is ready when these are.` : `${added.length === 1 ? 'Goes' : 'Go'} with your next question. Read for that answer and not kept.`}</span></div>}
          {me?.on && (!!me.agents?.length || me.cap != null) && <div className="ask-seat">
            {!!me.agents?.length && <select className="input sm" aria-label="Who to ask" value={team} disabled={busy} onChange={e => setTeam(e.target.value)}><option value="">{AGENT}</option>{me.agents.map(a => <option key={a.team} value={a.team}>{a.name}</option>)}</select>}
            {me.cap != null && <span className={`tiny ${(me.used ?? 0) >= me.cap ? 'out' : 'mute'}`}>{(me.used ?? 0) >= me.cap ? `No questions left. They start again ${me.resets}.` : `${me.cap - (me.used ?? 0)} questions left this month`}</span>}
          </div>}
          <TooLong text={q} />
          <div className="panel-f ask-f">
            <div className="ask-box">
            {canAdd && <><input ref={camRef} type="file" accept={full ? undefined : 'image/*,.heic,.heif'} multiple hidden aria-hidden="true" onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; addFiles(l); }} />
            <button className="btn ghost ask-cam" aria-label={full ? 'Add photos, video, recordings or files' : 'Add photos or screenshots'} title={full ? 'Add photos, video, recordings or files' : 'Add photos or screenshots'} disabled={busy} onClick={() => camRef.current?.click()}>{Icon.plus}</button></>}
            <AskBox quiet ref={input} rows={1} aria-label="Your question" placeholder={role === 'customer' ? 'e.g. Who is coming tomorrow?' : added.length ? 'What should I do with this?' : localAi(meta) ? `Ask ${AGENT} about your records…` : `Ask ${AGENT}, or say what to build…`} value={q} onText={setQ} onPaste={e => { const l = [...e.clipboardData.files]; if (canAdd && l.length) { e.preventDefault(); addFiles(l); } }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} disabled={busy} />
            <button className="btn ask-send" aria-label={`Ask ${AGENT}`} onClick={() => ask()} disabled={busy || waiting || (!q.trim() && !added.length) || overLimit(q)}>{busy ? <span className="spinner light" /> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg>}</button>
            </div>
          </div>
          <div className="ask-foot">{role !== 'customer' && !localAi(meta) && <ModePicker where="ask" mode={cm.mode} setMode={cm.setMode} mine={cm.mine} owner={role === 'owner' && !meta.viewing && !user?.id.startsWith('guest-')} disabled={busy} />}{!localAi(meta) && <ModelPicker m={mp} disabled={busy} />}<span>{role === 'customer' ? 'Answers come only from your own records, and each fact links to its source.' : localAi(meta) ? 'Answers come from your records only. This model gets things wrong more often, so open the records behind an answer.' : 'Answers come from your records, and the web when your records don’t have it. Each fact links to its source.'}</span></div>
        </div>
      </>}
    </>
  );
}

/** What the person wrote, line breaks kept. A long one is folded so the answer stays in reach; all of it was sent. */
function Said({ text }: { text: string }) {
  const [all, setAll] = useState(false), long = text.length > 700;
  return <><span className="ask-said">{long && !all ? `${text.slice(0, 600).trimEnd()}…` : text}</span>{long && <button type="button" className="ask-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${text.split(/\s+/).length.toLocaleString('en-CA')} words`}</button>}</>;
}

/** A video, recording or file beside a question: what it is, and what was found in it. */
function AddedChip({ x, remove }: { x: Added; remove?: () => void }) {
  const what = x.busy ? `${x.busy}…` : x.note ?? (x.clip ? [timeWords(x.clip.seconds), x.clip.text ? 'words read' : ''].filter(Boolean).join(', ') : sizeWords(x.size));
  return <span className="ask-chip" role={x.busy ? 'status' : undefined}>{x.busy ? <span className="ask-wait"><span className="spinner" /></span> : x.thumb ? <img src={x.thumb} alt="" /> : <span className="at-ico">{x.kind === 'audio' ? 'Audio' : x.kind === 'video' ? 'Video' : (/\.([a-z0-9]{2,4})$/i.exec(x.name)?.[1] ?? 'File').toUpperCase()}</span>}
    <span className="ask-chip-t"><b title={x.name}>{x.name}</b><span title={what}>{what}</span></span>{remove && <button className="x" aria-label={`Remove ${x.name}`} onClick={remove}>×</button>}</span>;
}

// Shown while the assistant works: three dots and a status line that moves through what it is reading.
function Thinking({ sent, run, slow }: { sent?: Added[]; run?: string; /** a model on their own computer, which can take minutes */ slow?: boolean }) {
  const steps = sent?.length ? [sent.every(x => x.kind === 'pic') ? 'Reading your pictures' : 'Going through what you sent', 'Checking your records', 'Writing the answer'] : ['Reading your question', 'Checking your records', 'Putting it together', 'Writing the answer'];
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI(x => Math.min(x + 1, steps.length - 1)), 2200); return () => clearInterval(t); }, []);
  return <><div className="ask-a mute small thinking"><span className="osmo-busy"><Mark size={20} busy /></span><span key={i} className="think-step">{steps[i]}…</span></div>{slow && i === steps.length - 1 && <p className="tiny mute" style={{ margin: '4px 0 0' }}>{AGENT} is running on your own computer. Without a graphics card this can take a few minutes.</p>}{run && <Looking run={run} />}{run && <Going run={run} />}</>;
}

// While OSMO works through a job in a linked tool with auto-approve on, each step that went out shows here as it happens, with
// Stop. Stop is kept on the server: nothing more goes out on its own for this question (outside.ts /run).
interface Step { id: string; tool: string; part: string; status: string; auto: boolean }
const partWords = (p: string) => { const w = p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-./]+/g, ' ').trim().toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };
function Going({ run }: { run: string }) {
  const [steps, setSteps] = useState<Step[]>([]), [stopped, setStopped] = useState(false), [stopping, setStopping] = useState(false);
  useEffect(() => {
    let off = false;
    const look = async () => { try { const r = await api(`/api/ops/outside/run/${run}`); if (!off) { setSteps(r.steps ?? []); setStopped(!!r.stopped); } } catch { /* the answer still comes */ } };
    const t = setInterval(look, 1500); look(); return () => { off = true; clearInterval(t); };
  }, [run]);
  if (!steps.length) return null;
  const said = (s: Step) => s.status === 'waiting' ? 'waits for your Confirm' : s.status === 'running' ? 'going now' : s.status === 'done' ? (s.auto ? 'done, without Confirm' : 'done') : s.status === 'unsure' ? 'may not have gone through' : s.status === 'failed' ? 'refused' : s.status;
  async function stop() { setStopping(true); try { await api(`/api/ops/outside/run/${run}/stop`, { method: 'POST', json: {} }); setStopped(true); } catch (e: any) { toastErr(e.message); } finally { setStopping(false); } }
  return (
    <div className="prop going" role="status" aria-live="polite" aria-label="What is going out">
      <div className="prop-h"><span className="eyebrow">{stopped ? 'Stopped' : `Working in ${steps[steps.length - 1].tool}`}</span></div>
      <ol className="going-l">{steps.map(s => <li key={s.id}><b>{partWords(s.part)}</b> <span className="mute">in {s.tool}: {said(s)}</span></li>)}</ol>
      {stopped ? <div className="tiny mute">Nothing more goes out on its own for this question. A step already on its way finishes. What went stays, and is in the record of changes.</div>
        : <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><button className="btn sm danger" disabled={stopping} onClick={stop}>{stopping ? 'Stopping…' : 'Stop'}</button><span className="tiny mute">Stops anything more going out on its own.</span></div>}
    </div>
  );
}
