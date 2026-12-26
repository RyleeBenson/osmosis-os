// The setup assistant (worker/src/ops/wizard.ts). A new company's owner sees SetupStart first; choosing the assistant opens
// SetupWizard: the interview on the left, how far along the company is on the right. "Build my company" drafts every
// part at once with its progress on screen, then one review shows the whole company; nothing is added until Finish setup.
import { sym } from '../../../worker/src/ops/currency';
import { TooLong, overLimit } from '../askbox';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Icon } from '../ui';
import { MAILCOPY, MailConsent } from './Connect';
import { ToolsList, type Tool } from './Tools';
import { ImportPanel } from './Import';
import { askNext } from '../ask';
import { signInWindow } from '../linkin';
import { useMeta } from '../ops';
import { localAi, noAi } from '../aikey';
import { hasDesk } from '../computers';
import { fromInput, fromDrop, fromComputer, fromDesk, readComputer, onComputer, dropEntries, hasFolder, FolderReview, FolderProgress, type Folder, type Step } from '../folder';
import { AGENT, PRODUCT } from '../../../worker/src/brand';
import { useChatMode, ModePicker } from '../chatmode';

type Field = { key: string; label: string; type: string; options?: string[] | 'types' | 'yards' | 'timezones' | 'industries' | 'rentals'; required?: boolean; hint?: string };
type Sub = { key: string; label: string; fields: Field[] };
type Part = { key: string; label: string; what: string; to: string; single: boolean; fields: Field[]; subs: Sub[]; coverage: string; hasNotes: boolean; build: boolean; applied: { added: number; failed: number } | null; existing: number | null; detail?: string | null };
type Msg = { role: 'owner' | 'assistant'; text: string; at: string; widget?: string; section?: string; chips?: string[] };
type Choice = { value: string; label: string };
type SiteInfo = { url: string; pages: { url: string; title: string }[]; missed: { url: string; why: string }[]; more: number; social: { platform: string; url: string }[]; hasLogo: boolean; groups: { key: string; label: string; held: boolean; items: { text: string; url: string; pdf?: boolean }[] }[] };
interface WizardState { status: string | null; company: string; sections: Part[]; messages: Msg[]; docs: { name: string; what: string }[]; builds?: { name: string; ask: string }[]; site: SiteInfo | null; tools: Tool[]; choices: Record<string, Choice[]>; draft: { at: string; records: number; newer: boolean } | null }

const leave = (to = '/home') => { location.href = to; };

/** First screen for a new company: how to start. */

// Phone photos arrive large (12 to 48 MP, often HEIC from a Mac or AirDrop) and stored sideways with an EXIF turn.
// The browser draws an <img> the right way up, so redraw it on a canvas at a size the model reads well and send a
// JPEG. HEIC opens wherever the browser can show it (Safari and the Mac app); elsewhere the owner gets a plain ask.
const ACCEPT = '.pdf,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.docx,.eml,image/*,.heic,.heif,.png,.jpg,.jpeg,.webp';
const PHOTO_MAX = 2000;
function isPhoto(f: File) { return f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name); }
async function shrinkPhoto(f: File): Promise<string> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch {
      throw new Error(/\.hei[cf]$/i.test(f.name) || /heic|heif/i.test(f.type)
        ? `${f.name} is a HEIC photo this browser can't open. Open it in Safari or the ${PRODUCT} app, or save it as JPEG first.`
        : `${f.name} could not be opened as a photo.`);
    }
    const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, PHOTO_MAX / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext('2d'); if (!g) throw new Error(`${f.name} could not be opened as a photo.`);
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/** A file as the server reads it: text for spreadsheets kept as text, notes and saved emails; a shrunk JPEG for photos;
 *  the bytes for everything else (Excel, Word, PDF). */
const openFile = async (f: File): Promise<{ name: string; text?: string; data?: string }> => /\.(csv|txt|tsv|md|eml)$/i.test(f.name) || f.type.startsWith('text/')
  ? f.text().then(t => ({ name: f.name, text: t }))
  : isPhoto(f) ? shrinkPhoto(f).then(data => ({ name: f.name, data }))
  : new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: f.name, data: String(r.result) }); r.onerror = () => rej(new Error(`${f.name} could not be opened.`)); r.readAsDataURL(f); });

export function SetupStart({ company, onPick }: { company: string; onPick: (c: string) => Promise<void> }) {
  const [busy, setBusy] = useState('');
  const { meta } = useMeta(), off = noAi(meta) || localAi(meta);   // a small model on their own computer answers questions, but gets a whole setup wrong
  const pick = async (c: string) => { setBusy(c); try { await onPick(c); } catch (e: any) { toastErr(e.message); setBusy(''); } };
  return (
    <div className="wz-start">
      <div className="wz-start-box">
        <img src="/logo.svg" alt="" className="wz-logo" />
        <h1>Set up {company}</h1>
        {off ? <p className="mute">{AGENT} can set the whole company up from a conversation and your files, once you add your own OpenAI or Anthropic key. You can also do it by hand, or go straight in.</p> : <p className="mute">Tell {AGENT} how your company works, the way you'd tell a new hire. It asks a few questions, including what you already use (email, accounting, spreadsheets), reads any lists you have, then builds the whole company: locations, equipment, people, customers and rates. You check it once before anything is added.</p>}
        <div className="wz-choices">
          {off ? <button className="wz-choice primary" disabled={!!busy} onClick={async () => { await pick('empty'); location.href = '/settings#ai-key'; }}>
            <span className="wz-choice-ico" aria-hidden="true">{Icon.spark}</span>
            <b>Add your AI key first</b>
            <span>Then open setup from Home and {AGENT} does the rest with you.</span>
          </button> : <button className="wz-choice primary" disabled={!!busy} onClick={() => pick('assistant')}>
            <span className="wz-choice-ico" aria-hidden="true">{Icon.spark}</span>
            <b>{busy === 'assistant' ? 'Starting…' : `Set it up with ${AGENT}`}</b>
            <span>About 10 minutes of answering questions. Connect your email and bring over the lists you already have to go faster.</span>
          </button>}
          <button className="wz-choice" disabled={!!busy} onClick={() => pick('manual')}>
            <b>Set it up myself</b>
            <span>A checklist on Home walks you through each screen.</span>
          </button>
          <button className="wz-choice" disabled={!!busy} onClick={() => pick('empty')}>
            <b>Start with an empty workspace</b>
            <span>Go straight in. You can open {AGENT} later from Settings.</span>
          </button>
        </div>
        <p className="tiny mute">{AGENT} only ever adds to {company}'s own workspace, and only after you press Finish setup, or Import on a list you bring over. Everything it adds can be edited or removed like anything else, with its history kept.</p>
        <p className="tiny mute" style={{ margin: 0 }}>{off ? 'Your account and AI key are in ' : 'Your plan, card and cancelling are in '}<a href="/settings#billing">Settings, under Plan and workspace</a>.</p>
      </div>
    </div>
  );
}


// Draft order: what other parts point at goes first (a unit names its type and location), the rest after, a few at a time.
const SETTING = ['company', 'brand', 'areas'];
const FIRST = ['company', 'areas', 'yards', 'types'];
const ADD_ORDER = ['company', 'brand', 'areas', 'yards', 'types', 'units', 'equipment', 'inventory', 'people', 'customers', 'prices', 'rentals', 'bookings'];
const STEPS = ['Tell it about the company', 'Build', 'Check', 'Begin'];
type Draft = { state: 'wait' | 'busy' | 'done' | 'none' | 'err'; rows: any[]; keep: boolean[]; gaps: string[]; err?: string };
type Added = { key: string; label: string; added: number; failed: number; results: { label: string; ok: boolean; note: string; look?: boolean }[] };
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EDIT_LINKS: [string, string][] = [['Company details', '/settings#company'], ['Brand and voice', '/settings#brand'], ['Vehicles', '/fleet'], ['Equipment and stock', '/stock'], ['People', '/people'], ['Customers', '/customers'], ['Price book', '/prices']];

export default function SetupWizard() {
  const [d, setD] = useState<WizardState | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'' | 'send' | 'upload' | 'site' | 'folder' | 'search'>('');
  const [folder, setFolder] = useState<Folder | null>(null);
  const [steps, setSteps] = useState<{ name: string; list: Step[] } | null>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const [siteOpen, setSiteOpen] = useState(false);
  // open: carry on with the draft kept from last time when there is one. again: draft everything from the start.
  const [building, setBuilding] = useState<false | 'open' | 'again'>(false);
  const [phase, setPhase] = useState<'draft' | 'check' | 'add' | 'done'>('draft');
  const [partsOpen, setPartsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [bring, setBring] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const cm = useChatMode('setup');   // Plan, Ask first or Auto-approve, shared with Ask (chatmode.tsx)
  const load = () => api<WizardState>('/api/ops/wizard').then(setD).catch(e => setErr(e.message));
  useEffect(() => {
    load();
    const m = new URLSearchParams(location.search).get('mail');
    if (m) { toast(m === 'connected' ? 'Mailbox connected. New mail shows in the Inbox within 5 minutes.' : m === 'declined' ? 'Sign-in was cancelled. Nothing was connected.' : 'The mailbox was not connected. Try again from Connections.'); history.replaceState(null, '', '/setup'); }
  }, []);
  // After the build panel closes the last question jumps into view: a smooth scroll started while the panel goes away gets
  // dropped in WebKit, and the buttons under the question were left below the fold.
  useEffect(() => {
    const jump = reduce() || d?.messages[d.messages.length - 1]?.widget === 'finished';
    const id = requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: 'end', behavior: jump ? 'auto' : 'smooth' }));
    return () => cancelAnimationFrame(id);
  }, [d?.messages.length, busy, building, !!folder, !!steps]);
  useEffect(() => { document.title = d ? `Set up ${d.company} · ${PRODUCT}` : `Set up · ${PRODUCT}`; }, [d?.company]);

  async function start() { await api('/api/ops/wizard/choice', { method: 'POST', json: { choice: 'assistant' } }); await load(); }
  async function send(t = text) {
    const v = t.trim(); if (!v || busy || overLimit(v)) return;
    setBusy('send'); setText(''); if (inputRef.current) inputRef.current.style.height = '';
    setD(x => x && { ...x, messages: [...x.messages, { role: 'owner', text: v, at: new Date().toISOString() }] });
    try {
      const r: WizardState = await api('/api/ops/wizard/message', { method: 'POST', json: { text: v, mode: cm.mode } }); setD(r);
      // Auto-approve: drafting starts by itself once the assistant says it has enough (it offers Build). Nothing is added until
      // the review and Finish setup, which always wait for the owner.
      const lastA = [...r.messages].reverse().find(m => m.role === 'assistant');
      if (cm.mode === 'auto' && lastA?.widget === 'build' && r.sections.some(p => p.hasNotes) && !r.sections.some(p => p.applied?.added)) setBuilding('open');
    }
    catch (e: any) { toastErr(e.message); setText(v); load(); } finally { setBusy(''); }
  }
  async function upload(list: FileList | File[] | null) {
    const files = Array.from(list ?? []).slice(0, 20); if (!files.length || busy) return;
    const big = files.find(f => isPhoto(f) ? f.size > 40_000_000 : f.size > 20_000_000);
    if (big) { toastErr(`${big.name} is over ${isPhoto(big) ? 40 : 20} MB. Split it or save a smaller copy.`); return; }
    setBusy('upload');
    try {
      // One file at a time: each is read by the AI, and a pile of them in one request would run out of time.
      const open = openFile;
      const problems: string[] = [];
      if (files.length === 1) {
        const f = files[0]; try { const r = await api('/api/ops/wizard/upload', { method: 'POST', json: { files: [await open(f)] } }); setD(r); problems.push(...(r.problems ?? [])); } catch (e: any) { problems.push(`${f.name}: ${e.message}`); }
      } else {
        // Several at once: each is read quietly, then one answer covers them all (the same path a folder takes), never one reply per file.
        const names: string[] = []; let failed = 0;
        for (const f of files) {
          try { const r = await api<{ read: { name: string }[]; problems: string[] }>('/api/ops/wizard/upload', { method: 'POST', json: { files: [await open(f)], quiet: true } }); if (r.read?.length) names.push(...r.read.map(x => x.name)); else failed++; problems.push(...(r.problems ?? [])); }
          catch (e: any) { failed++; problems.push(`${f.name}: ${e.message}`); if (e.status === 429) break; }
        }
        setD(await api('/api/ops/wizard/folder-done', { method: 'POST', json: { folder: "the files they picked", names, failed, kept: {} } }));
      }
      if (problems.length) toastErr(problems.join(' '));
    } catch (e: any) { toastErr(e.message); } finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  }
  /** A drop: a folder opens the review, plain files go up as before. */
  function dropped(dt: DataTransfer) {
    const entries = dropEntries(dt);
    if (!hasFolder(entries)) return upload(dt.files);
    if (busy) return;
    fromDrop(entries).then(f => f ? setFolder(f) : toastErr('That folder is empty.')).catch(() => toastErr('That folder could not be opened. Try Choose a folder instead.'));
  }
  /** Choose a folder: the app's own folder chooser on this computer, or the browser's folder picker. */
  async function chooseFolder() {
    if (busy) return;
    if (!onComputer()) return dirRef.current?.click();
    try {
      const own = await fromDesk(() => setBusy('search')).finally(() => setBusy(''));
      if (own !== undefined) { if (own) { if (own.found.length) setFolder(own); else toastErr('Nothing setup can read was found there. Open another folder, or tell me about the company.'); } return; }
      const f = await fromComputer(); if (f) { if (f.found.length) setFolder(f); else toastErr('That folder is empty.'); } }
    catch (e: any) { toastErr(String(e?.message ?? e)); }
  }
  function pickedFolder(list: FileList | null) {
    const f = fromInput(list); if (dirRef.current) dirRef.current.value = '';
    if (f) setFolder(f); else toastErr('That folder is empty.');
  }
  /** The owner pressed Read: each ticked file goes up on its own, then one reply for the whole folder. */
  async function readFolder(f: Folder) {
    const take = f.found.filter(x => x.pick), list: Step[] = take.map(x => ({ path: x.path, state: 'wait', note: '' }));
    const left = f.found.filter(x => !x.pick), kept = { secret: left.filter(x => x.kind === 'secret').length, personal: left.filter(x => x.kind === 'personal').length, other: left.filter(x => x.kind !== 'secret' && x.kind !== 'personal').length };
    setFolder(null); setBusy('folder'); setSteps({ name: f.name, list: [...list] });
    const mark = (i: number, state: Step['state'], note = '') => { list[i] = { ...list[i], state, note }; setSteps({ name: f.name, list: [...list] }); };
    const names: string[] = []; let failed = 0, stop = '';
    const one = async (i: number) => {
      if (stop) { mark(i, 'failed', stop); failed++; return; }
      mark(i, 'reading');
      try {
        const r = await api<{ read: { name: string; what: string }[]; problems: string[] }>('/api/ops/wizard/upload', { method: 'POST', json: { files: [{ ...await openFile(take[i].computer ? await readComputer(take[i]) : take[i].file), path: take[i].path }], quiet: true } });
        if (r.read?.length) { names.push(r.read[0].name); mark(i, 'done', r.read[0].what); } else { failed++; mark(i, 'failed', (r.problems ?? []).join(' ').replace(/^[^:]*: /, '') || 'Nothing could be read from it.'); }
      } catch (e: any) {
        failed++; mark(i, 'failed', String(e?.message ?? e).replace(/^[^:]*: /, ''));
        if (/limit|429/i.test(String(e.message)) || e.status === 429) stop = 'Not read: the setup run reached its limit.';
      }
    };
    let next = 0; await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, take.length) }, async () => { while (next < take.length) await one(next++); }));
    try { setD(await api('/api/ops/wizard/folder-done', { method: 'POST', json: { folder: f.name, names, failed, kept } })); }
    catch (e: any) { toastErr(e.message); load(); }
    finally { setBusy(''); setSteps(null); }
  }
  async function readSite(v: { website: string; social: string[]; ours: boolean }) {
    if (busy) return false;
    setBusy('site');
    try { setD(await api('/api/ops/wizard/site', { method: 'POST', json: v })); setSiteOpen(false); return true; }
    catch (e: any) { toastErr(e.message); return false; } finally { setBusy(''); }
  }
  /** Setup is over. With something to build, Ask opens on Home and starts on it (ask.tsx askNext). */
  async function finish(build?: string) {
    try { await api('/api/ops/wizard/choice', { method: 'POST', json: { choice: 'done' } }); if (build) askNext(build); leave('/home'); } catch (e: any) { toastErr(e.message); }
  }
  function chip(c: string) {
    if (/^let'?s begin$/i.test(c)) return finish();
    if (/^i have a question$/i.test(c)) return inputRef.current?.focus();
    if (/^bring .*\bover$/i.test(c.trim())) return setBring(true);
    if (/upload/i.test(c)) return fileRef.current?.click();
    if (/^build\b/i.test(c.trim())) return setBuilding('open');
    send(c);
  }

  if (err) return <div className="wz-start"><div className="wz-start-box"><h1>{AGENT}</h1><p className="mute">{err}</p><button className="btn ghost" onClick={() => leave('/')}>Back to {PRODUCT}</button></div></div>;
  if (!d) return <div className="wz-start"><div className="wz-start-box"><span className="spinner" /> <span className="mute">Opening {AGENT}…</span></div></div>;
  if (!d.messages.length) return <SetupStart company={d.company} onPick={async c => { if (c === 'assistant') await start(); else { await api('/api/ops/wizard/choice', { method: 'POST', json: { choice: c } }); leave('/home'); } }} />;

  const parts = d.sections;
  const told = parts.filter(p => p.hasNotes || p.applied?.added || p.existing || p.coverage === 'skip').length;
  const finished = d.messages.some(m => m.widget === 'finished');
  const step = finished && !building ? 3 : building ? (phase === 'draft' ? 1 : phase === 'done' ? 3 : 2) : 0;
  const canBuild = parts.some(p => p.hasNotes);
  const lastAssistant = [...d.messages].reverse().find(m => m.role === 'assistant');
  const setTools = (tools: Tool[]) => setD(x => x && { ...x, tools });
  const partList = (
    <div className="wz-parts">
      {parts.map(p => {
        const [label, tone] = p.applied?.added ? [SETTING.includes(p.key) ? 'Saved' : `${p.applied.added} added`, 'green'] : p.hasNotes && p.coverage !== 'skip' ? ['Got it', 'blue'] : p.existing ? [`${p.existing} in ${PRODUCT}`, 'green'] : p.coverage === 'skip' ? ['Skipped', ''] : ['Not yet', ''];
        return (
          <div key={p.key} className="wz-part">
            <div className="wz-part-t"><b>{p.label}</b>{p.existing && label === 'Got it' ? <span className="tiny mute">{p.existing} in {PRODUCT}</span> : null}<span className={`pill ${tone}`}>{label}</span></div>
          </div>);
      })}
    </div>
  );

  return (
    <div className="wz">
      <header className="wz-top">
        <img src="/logo.svg" alt="" className="wz-logo sm" />
        <div className="wz-title"><b>Set up {d.company}</b><span className="tiny mute">Step {step + 1} of 4 · {STEPS[step]}</span></div>
        <ol className="wz-steps" aria-label="Setup steps">{STEPS.map((x, i) => <li key={x} className={i < step ? 'done' : i === step ? 'now' : ''} aria-current={i === step ? 'step' : undefined}><span>{i + 1}</span>{x}</li>)}</ol>
        <span className="sp" />
        <button className="btn ghost sm" onClick={() => leave('/home')}>Finish later</button>
      </header>
      <button className="wz-parts-toggle" onClick={() => setPartsOpen(o => !o)} aria-expanded={partsOpen}>
        <span>Your company · {told} of {parts.length} parts covered</span><span aria-hidden="true">{partsOpen ? 'Hide' : 'Show'}</span>
      </button>
      <div className="wz-body">
        <main className="wz-chat" aria-live="polite">
          <div className="wz-msgs">
            {d.messages.map((m, i) => m.role === 'owner' && /^\(.*\)$/s.test(m.text)
              ? <div key={i} className="wz-note">{m.text.slice(1, -1)}</div>
              : <div key={i} className={`wz-msg ${m.role}`}>
                  {m.role === 'assistant' && <div className="wz-who"><span aria-hidden="true">{Icon.spark}</span>{AGENT}</div>}
                  <div className="wz-text">{m.text}</div>
                  {m === lastAssistant && m.widget === 'site' && onComputer() && !folder && !steps && <PcCard busy={!!busy} onOpen={chooseFolder} />}
                  {m === lastAssistant && m.widget === 'site' && <div className="wz-card wz-site"><SiteForm site={d.site} busy={busy === 'site'} onRead={readSite} /></div>}
                  {m === lastAssistant && m.widget === 'siteread' && d.site && <div className="wz-card wz-site"><SiteFacts site={d.site} /></div>}
                  {m === lastAssistant && m.widget === 'upload' && !folder && !steps && <UploadCard busy={!!busy} onFiles={upload} onDrop={dropped} onFolder={chooseFolder} />}
                  {m === lastAssistant && m.widget === 'tools' && !!d.tools.length && <div className="wz-card wz-tools">
                    <b className="small">What you use today</b>
                    <span className="tiny mute">Pick one to see what can be done with it. Nothing is read or connected until you say so, and you can come back to this any time.</span>
                    <ToolsList key={d.tools.map(t => t.id).join()} tools={d.tools} onTools={setTools} inSetup onImported={load} />
                    <button className="btn sm ghost" disabled={!!busy} onClick={() => send('That\'s what we use. Carry on.')}>Carry on</button>
                  </div>}
                  {m === lastAssistant && m.widget === 'import' && <div className="wz-card"><b className="small">Bring the list over</b><span className="tiny mute">You pick the file again, check the columns, and press Import. Nothing is added before that.</span><button className="btn sm" onClick={() => setBring(true)}>Bring a list over</button></div>}
                  {m === lastAssistant && m.widget === 'email' && <EmailCard />}
                  {m === lastAssistant && m.widget === 'build' && !d.draft && <BuildCard plan={cm.mode === 'plan'} disabled={!!busy || !canBuild} onBuild={() => setBuilding('open')} />}
                  {m === lastAssistant && d.draft && <KeptCard draft={d.draft} disabled={!!busy} onOpen={() => setBuilding('open')} onAgain={() => setBuilding('again')} />}
                  {m === lastAssistant && m.widget === 'finished' && !!d.builds?.length && <div className="wz-card"><b className="small">Build what you asked for</b><span className="tiny mute">{AGENT} starts on it and shows you. Nothing is kept until you confirm it.</span><div className="row wrap" style={{ gap: 6 }}>{d.builds.map(x => <button key={x.name} className="btn sm" disabled={!!busy} onClick={() => finish(`Build this for us: ${x.name}. ${x.ask}`)}>{x.name}</button>)}</div>{d.builds.length > 1 && <div><button className="btn sm ghost" disabled={!!busy} onClick={() => finish(`Build each of these for us:\n${d.builds!.map((x, i) => `${i + 1}. ${x.name}: ${x.ask}`).join('\n')}`)}>Start {d.builds.length === 2 ? 'both' : 'all of them'}</button></div>}</div>}
                  {m === lastAssistant && m.widget === 'finished' && <div className="wz-card"><b className="small">Edit before you begin</b><div className="row wrap" style={{ gap: 6 }}>{EDIT_LINKS.filter(([l]) => l !== 'Vehicles' || d.sections.find(x => x.key === 'units')?.coverage !== 'skip').map(([l, to]) => <a key={to} className="btn sm ghost" href={to}>{l}</a>)}</div><button className="btn sm" onClick={() => finish()}>Let's begin</button></div>}
                </div>)}
            {folder && <div className="wz-msg assistant"><div className="wz-who"><span aria-hidden="true">{Icon.spark}</span>{AGENT}</div><div className="wz-text">Here is what I found. Check it, then press Read. Nothing has been read yet.</div><FolderReview folder={folder} busy={!!busy} onRead={readFolder} onCancel={() => setFolder(null)} /></div>}
            {steps && <div className="wz-msg assistant"><div className="wz-who"><span aria-hidden="true">{Icon.spark}</span>{AGENT}</div><FolderProgress name={steps.name} steps={steps.list} /></div>}
            {busy && busy !== 'folder' && <div className="wz-msg assistant"><div className="wz-who"><span aria-hidden="true">{Icon.spark}</span>{AGENT}</div><div className="wz-text mute"><span className="spinner" /> {busy === 'search' ? 'Searching what you opened. Nothing is read yet…' : busy === 'upload' ? 'Reading your files closely…' : busy === 'site' ? 'Reading your website page by page. This can take a minute or two…' : 'Thinking…'}</div></div>}
            <div ref={endRef} />
          </div>
          {!busy && !!lastAssistant?.chips?.length && <div className="chips wz-chips">{lastAssistant.chips.map(c => <button key={c} className="chip" onClick={() => chip(c)}>{c}</button>)}</div>}
          <div className="wz-mode"><ModePicker where="setup" mode={cm.mode} setMode={cm.setMode} mine={cm.mine} owner disabled={!!busy} /><span className="tiny mute">Nothing is added until you review it and press Finish setup.</span></div>
          <form className="wz-compose" onSubmit={e => { e.preventDefault(); send(); }}
            onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); dropped(e.dataTransfer); }}>
            <input ref={fileRef} type="file" multiple hidden accept={ACCEPT} onChange={e => upload(e.target.files)} />
            <input ref={dirRef} type="file" hidden {...{ webkitdirectory: '', directory: '' } as any} aria-label="Folder" onChange={e => pickedFolder(e.target.files)} />
            <button type="button" className="btn ghost wz-attach" disabled={!!busy} onClick={chooseFolder} aria-label={onComputer() ? 'Set up from this computer' : 'Set up from a folder'} title={onComputer() ? 'Set up from this computer' : 'Set up from a folder'}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" /></svg></button>
            <button type="button" className="btn ghost wz-attach" disabled={!!busy} onClick={() => fileRef.current?.click()} aria-label="Upload a file" title="Upload a file"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg></button>
            <textarea ref={inputRef} className="input wz-input" rows={1} value={text} placeholder="Type your answer…" aria-label="Your answer"
              onChange={e => { setText(e.target.value); const el = e.target; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`; }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <button className="btn wz-send" aria-label="Send" title="Send" disabled={!!busy || !text.trim() || overLimit(text)}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg></button>
          </form>
          <TooLong text={text} />
        </main>
        <aside className={`wz-side ${partsOpen ? 'open' : ''}`}>
          <div className="wz-side-h"><b>Your company</b><span className="tiny mute">What {AGENT} has so far. When it's enough, build the whole company and check it once.</span></div>
          <div className="meter wz-meter" aria-label={`${told} of ${parts.length} parts covered`}><i style={{ width: `${Math.round(told / Math.max(1, parts.length) * 100)}%` }} /></div>
          {partList}
          <button className={`btn wz-build ${finished ? 'ghost' : ''}`} disabled={!!busy || (!canBuild && !d.draft)} onClick={() => { setPartsOpen(false); setBuilding('open'); }} title={canBuild ? '' : `Tell ${AGENT} about the company first`}>{d.draft ? 'Check your draft' : parts.some(p => p.applied?.added) ? 'Build what\'s new' : 'Build my company'}</button>
          <div className="wz-docs">
            <div className="eyebrow">What you use today</div>
            {d.tools.map(t => <div key={t.id} className="wz-tool"><span className="tiny"><b>{t.name}</b></span><span className={`pill ${t.tone}`}>{t.state}</span></div>)}
            <div className="row wrap" style={{ gap: 6 }}><button className="btn ghost sm" onClick={() => setToolsOpen(true)}>{d.tools.length ? 'Connect or bring over' : 'Add what you use'}</button><button className="btn ghost sm" onClick={() => setBring(true)}>Bring a list over</button></div>
          </div>
          <div className="wz-docs">
            <div className="eyebrow">Website and social pages</div>
            {d.site ? <div className="tiny">{d.site.url && <><b>{hostOf(d.site.url)}</b> <span className="mute">{d.site.pages.length} {d.site.pages.length === 1 ? 'page' : 'pages'} read</span></>}{d.site.social.map(x => <div key={x.platform}><b>{x.platform}</b> <span className="mute">link saved, not read</span></div>)}</div> : <span className="tiny mute">Not read yet.</span>}
            <div className="row wrap" style={{ gap: 6 }}><button className="btn ghost sm" disabled={!!busy} onClick={() => setSiteOpen(true)}>{d.site ? 'See or read again' : 'Read our website'}</button></div>
          </div>
          {!!d.docs.length && <div className="wz-docs"><div className="eyebrow">What was read</div>{d.docs.map((x, i) => <div key={i} className="tiny"><b>{x.name}</b> <span className="mute">{x.what}</span></div>)}<div className="tiny mute">Files are read and not kept.</div></div>}
        </aside>
      </div>
      {siteOpen && <ToolsPanel eyebrow="Public pages" title="Your website and social pages" onClose={() => setSiteOpen(false)}><div className="stack wz-site" style={{ gap: 16 }}><SiteForm site={d.site} busy={busy === 'site'} onRead={readSite} />{d.site && <SiteFacts site={d.site} />}</div></ToolsPanel>}
      {toolsOpen && !bring && <ToolsPanel onClose={() => setToolsOpen(false)}><ToolsList tools={d.tools} onTools={setTools} inSetup onImported={load} /></ToolsPanel>}
      {bring && <ImportPanel title="A list you already have" onClose={() => setBring(false)} onDone={load} />}
      {building && <Build key={building} d={d} again={building === 'again'} onAgain={() => { setPhase('draft'); setBuilding('again'); }} onPhase={setPhase} onClose={() => { setBuilding(false); setPhase('draft'); load(); }} onDone={x => { setD(x); setBuilding(false); setPhase('draft'); }} />}
    </div>
  );
}

const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const pathOf = (u: string) => { try { const x = new URL(u); return x.pathname === '/' ? 'front page' : decodeURI(x.pathname).replace(/\/$/, ''); } catch { return u; } };
/** Only a web link is ever made clickable: these addresses came from a page. */
const PageLink = ({ url, children }: { url: string; children: React.ReactNode }) => /^https?:\/\//i.test(url) ? <a href={url} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <>{children}</>;
const SOCIALS = ['Facebook', 'Instagram', 'LinkedIn', 'YouTube', 'Google Business'];

function SiteForm({ site, busy, onRead }: { site: SiteInfo | null; busy: boolean; onRead: (v: { website: string; social: string[]; ours: boolean }) => Promise<boolean> }) {
  const [web, setWeb] = useState(site?.url ?? '');
  const [links, setLinks] = useState<Record<string, string>>(() => Object.fromEntries((site?.social ?? []).map(x => [x.platform, x.url])));
  const [more, setMore] = useState(!!site?.social.length);
  const [ours, setOurs] = useState(false);
  const social = Object.values(links).map(x => x.trim()).filter(Boolean), any = !!web.trim() || !!social.length;
  return (
    <form className="stack" style={{ gap: 10, width: '100%' }} onSubmit={e => { e.preventDefault(); if (any && ours && !busy) onRead({ website: web.trim(), social, ours }); }}>
      <div className="stack" style={{ gap: 3 }}><b className="small">{site ? 'Read it again' : onComputer() ? 'Have a website? (optional)' : 'Have a website? Start there (optional)'}</b>
      <span className="tiny mute">{PRODUCT} reads your public pages and sorts your services, equipment, rates, contacts, colours and the way you write. No website? Just answer below.</span></div>
      <label className="field"><span>Website</span><input className="input" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} placeholder="yourcompany.ca" value={web} disabled={busy} onChange={e => setWeb(e.target.value)} /></label>
      {!more ? <button type="button" className="btn ghost sm wz-site-more" onClick={() => setMore(true)}>Add social pages</button>
        : <div className="stack" style={{ gap: 8 }}><div className="wz-social">{[...SOCIALS, ...Object.keys(links).filter(k => !SOCIALS.includes(k))].map(k => <label key={k} className="field"><span>{k}</span><input className="input" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} placeholder="Paste the link" value={links[k] ?? ''} disabled={busy} onChange={e => setLinks({ ...links, [k]: e.target.value })} /></label>)}</div>
          <span className="tiny mute">{PRODUCT} saves these links but doesn't read them: social networks limit what other software may read. Upload a screenshot or paste the text to use what is there.</span></div>}
      <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={ours} disabled={busy} onChange={e => setOurs(e.target.checked)} /><span>These are our company's own pages.</span></label>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy || !any || !ours}>{busy ? 'Reading…' : web.trim() ? (site?.url ? 'Read again' : 'Read our website') : 'Save links'}</button></div>
    </form>
  );
}

/** What the website gave, part by part, each line with the page it is on. */
function SiteFacts({ site }: { site: SiteInfo }) {
  return (
    <div className="stack" style={{ gap: 8, width: '100%' }}>
      {!!site.url && !site.groups.length && <span className="small mute">No facts could be taken from the pages.</span>}
      {site.groups.map((g, n) => (
        <details key={g.key} className="wz-added" open={n === 0}>
          <summary><b className="small">{g.label}</b> <span className="tiny mute">{g.items.length}{g.held ? ' · listed only, not added' : ''}</span></summary>
          <ul className="wz-facts">{g.items.map((x, i) => <li key={i} className="small">{x.text} <span className="tiny mute"><PageLink url={x.url}>{pathOf(x.url)}</PageLink>{x.pdf ? ' (PDF, check it)' : ''}</span></li>)}</ul>
        </details>))}
      {!!site.missed.length && <details className="wz-added"><summary><b className="small">Not read</b> <span className="tiny mute">{site.missed.length}</span></summary><ul className="wz-facts">{site.missed.map((x, i) => <li key={i} className="small"><PageLink url={x.url}>{pathOf(x.url)}</PageLink> <span className="tiny mute">{x.why}</span></li>)}</ul></details>}
      {site.more > 0 && <span className="tiny mute">{site.more} more {site.more === 1 ? 'page was' : 'pages were'} left unread: {PRODUCT} stops at a set number of pages. Upload anything important it missed.</span>}
    </div>
  );
}

function ToolsPanel({ onClose, children, eyebrow = 'Connect or bring over', title = 'What you use today' }: { onClose: () => void; children: React.ReactNode; eyebrow?: string; title?: string }) {
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel" role="dialog" aria-label={title}>
        <div className="panel-h"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="panel-b">{children}</div>
      </div>
    </>
  );
}

function BuildCard({ disabled, onBuild, plan }: { disabled: boolean; onBuild: () => void; plan?: boolean }) {
  return (
    <div className="wz-card">
      <b className="small">Ready to build</b>
      <span className="tiny mute">{AGENT} drafts every part of the company from what you've told it. You check it all on one screen, fix anything, and only then is it added.</span>
      <button className="btn" disabled={disabled} onClick={onBuild}>{plan ? 'Approve the plan and build' : 'Build my company'}</button>
    </div>
  );
}

/** Setup was closed before Finish setup: the draft and every edit are still here. */
function KeptCard({ draft, disabled, onOpen, onAgain }: { draft: NonNullable<WizardState['draft']>; disabled: boolean; onOpen: () => void; onAgain: () => void }) {
  return (
    <div className="wz-card">
      <b className="small">Your draft is saved</b>
      <span className="tiny mute">{draft.records ? `${draft.records} ${draft.records === 1 ? 'record' : 'records'} drafted, with your edits.` : 'What was drafted is here, with your edits.'} Nothing is added until you press Finish setup.{draft.newer ? ` You have told ${AGENT} more since: draft it again to include that, which replaces your edits.` : ''}</span>
      <div className="row wrap" style={{ gap: 6 }}><button className="btn sm" disabled={disabled} onClick={onOpen}>Check your draft</button><button className="btn sm ghost" disabled={disabled} onClick={onAgain}>Draft it again</button></div>
    </div>
  );
}

/** Files of a folder read at the same time: enough to keep a few hundred files to minutes, few enough to leave the AI room for others. */
const READ_AT_ONCE = 4;
/** In the desktop app the quickest start is the computer itself, so it comes first and says what happens before anything is read. */
function PcCard({ busy, onOpen }: { busy: boolean; onOpen: () => void }) {
  return <div className="wz-card wz-pc">
    <div className="stack" style={{ gap: 3 }}><b>Set up from this computer</b>
      <span className="small mute">{hasDesk() ? 'Pick folders, or open the whole computer.' : 'Pick a folder, like your Desktop or Documents.'} I look through it for lists, price sheets, documents and emails, and show you what I found before I read any of it. Files that look like passwords or keys stay shut.</span></div>
    <button type="button" className="btn" disabled={busy} onClick={onOpen}>{hasDesk() ? 'Choose what to open' : 'Choose a folder'}</button>
  </div>;
}

function UploadCard({ busy, onFiles, onDrop, onFolder }: { busy: boolean; onFiles: (f: FileList | null) => void; onDrop: (dt: DataTransfer) => void; onFolder: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className={`wz-card wz-drop ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); onDrop(e.dataTransfer); }}>
      <b className="small">{onComputer() ? 'Set up from this computer' : 'Upload lists, documents or a whole folder'}</b>
      <span className="tiny mute">{'Vehicle lists, staff lists, price sheets, customer lists, old invoices or work orders.'} Excel, CSV, Word, PDF, saved emails, photos or text, 20 MB each. {onComputer() ? hasDesk() ? "Pick folders on this computer, or open the whole computer. I'll look through what you open and show you what I'll read before I read anything. Files that look like passwords stay on the computer." : "Pick a folder on this computer, like your Desktop, Documents or a shared drive. I'll look through every folder in it and show you what I'll read before I read anything. Files that look like passwords stay on the computer." : "Pick a folder, like your Desktop or Documents, and I'll look through every folder in it and show you what I'll read before I read anything."}</span>
      <span className="tiny">Don't upload personal documents you don't want in {PRODUCT}: driver's licences, tax ID cards, medical or banking papers. {AGENT} skips those details if it finds them.</span>
      <span className="tiny mute">Your files are read to fill in your setup and are not stored. Only what they say about your company is kept, and only owners see it.</span>
      <input ref={ref} type="file" multiple hidden accept={ACCEPT} onChange={e => onFiles(e.target.files)} />
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy} onClick={onFolder}>{hasDesk() ? 'Choose what to open' : onComputer() ? 'Choose a folder on this computer' : 'Choose a folder'}</button><button className="btn sm ghost" disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Reading…' : 'Choose files'}</button></div>
    </div>
  );
}

function EmailCard() {
  const [m, setM] = useState<any>(null); const [busy, setBusy] = useState(''); const [ask, setAsk] = useState(''); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { api('/api/ops/connect/mailboxes').then(setM).catch(() => setM({ ready: {}, mailboxes: [] })); }, []);
  useEffect(() => { if (m) box.current?.scrollIntoView({ block: 'nearest' }); }, [!!m]);
  const [wait, setWait] = useState<ReturnType<typeof signInWindow> | null>(null);
  // The mailbox's own sign-in opens in a small window; this card carries on when it comes back (linkin.tsx).
  async function start(p: string, skipOld: boolean) {
    setBusy(p); const w = signInWindow(async () => (await api(`/api/ops/connect/mailboxes/${p}/start?from=setup`, { method: 'POST', json: { agree: MAILCOPY.version, skipOld } })).url); setWait(w);
    try { const back = await w.result; if (back) { (back.mail === 'connected' ? toast : toastErr)(back.mail === 'connected' ? 'Mailbox connected. New mail shows in the Inbox within 5 minutes.' : back.mail === 'declined' ? 'Sign-in was cancelled. Nothing was connected.' : 'The mailbox was not connected. Try again.'); setAsk(''); setM(await api('/api/ops/connect/mailboxes')); } }
    catch (e: any) { toastErr(e.message); } finally { setWait(null); setBusy(''); }
  }
  if (!m) return <div className="wz-card"><span className="spinner" /></div>;
  const live = (m.mailboxes ?? []).filter((x: any) => x.status === 'live' && x.agreed);
  return (
    <div className="wz-card" ref={box}>
      <b className="small">Connect the company email (optional)</b>
      {live.length ? <span className="tiny"><span className="pill green">Connected</span> {live.map((x: any) => x.address).join(', ')}</span> : null}
      {wait ? <div className="link-wait" role="status"><span className="small"><b>Sign in to your mailbox in the window that opened.</b> This card carries on when you’re done.</span><div className="row"><button type="button" className="btn ghost sm" onClick={wait.reopen}>Open it again</button><button type="button" className="btn ghost sm" onClick={wait.cancel}>Cancel</button></div></div>
      : ask ? <MailConsent key={ask} provider={ask} busy={!!busy} onCancel={() => setAsk('')} onAgree={skipOld => start(ask, skipOld)} /> : <>
      <span className="tiny mute">{PRODUCT} only reads a mailbox after you have seen what it reads and agreed. It never sends, deletes or changes anything there.</span>
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="btn sm" disabled={!!busy || !m.ready?.google} onClick={() => setAsk('google')}>{busy === 'google' ? 'Opening Google…' : 'Connect Gmail'}</button>
        <button className="btn sm ghost" disabled={!!busy || !m.ready?.m365} onClick={() => setAsk('m365')}>{busy === 'm365' ? 'Opening Microsoft…' : 'Connect Outlook'}</button>
      </div></>}
    </div>
  );
}


// ---------------------------------------------------------------- build: draft every part, check it once, add it in order
function Build({ d, again: fresh0, onAgain, onClose, onDone, onPhase }: { d: WizardState; again: boolean; onAgain: () => void; onClose: () => void; onDone: (d: WizardState) => void; onPhase: (p: 'draft' | 'check' | 'add' | 'done') => void }) {
  const parts = d.sections;
  const want = parts.filter(p => p.build);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(want.map(p => [p.key, { state: 'wait', rows: [], keep: [], gaps: [] }])));
  const [phase, setPhase] = useState<'draft' | 'check' | 'add' | 'done'>('draft');
  const [added, setAdded] = useState<Added[]>([]);
  const [adding, setAdding] = useState('');
  const [fresh, setFresh] = useState<WizardState | null>(null);
  const live = useRef(true);
  const body = useRef<HTMLDivElement>(null);
  // Kept on the server as it goes, so closing setup, another computer or a reload never loses it (0091).
  const from = useRef(new Date().toISOString());
  const [newer, setNewer] = useState(false);
  const latest = useRef(drafts), saved = useRef(''), saving = useRef<Promise<unknown>>(Promise.resolve());
  latest.current = drafts;
  const keepNow = () => {
    const ready = Object.fromEntries(Object.entries(latest.current).filter(([, x]) => x.state === 'done' || x.state === 'none').map(([k, { state, rows, keep, gaps }]) => [k, { state, rows, keep, gaps }]));
    const body = JSON.stringify(ready);
    if (body === saved.current || !Object.keys(ready).length) return saving.current;
    saved.current = body;
    // One at a time and in order, so an older copy never lands on a newer one.
    return saving.current = saving.current.then(() => api('/api/ops/wizard/build', { method: 'PUT', json: { from: from.current, drafts: ready } })).catch(() => { saved.current = ''; });
  };
  useEffect(() => { if (phase !== 'draft' && phase !== 'check') return; const id = setTimeout(keepNow, 500); return () => clearTimeout(id); }, [drafts, phase]);
  const close = async () => { if (phase === 'draft' || phase === 'check') await keepNow(); onClose(); };
  const put = (k: string, v: Partial<Draft>) => live.current && setDrafts(x => ({ ...x, [k]: { ...x[k], ...v } }));

  async function draftOne(key: string, pend: { types: string[]; yards: { name: string; address: string }[]; rentals?: string[] }) {
    put(key, { state: 'busy', err: undefined });
    try {
      // A busy AI usually clears in seconds, and a part left out is easy to miss: wait and ask again before saying so.
      let r: any;
      for (let n = 0; ; n++) {
        try { r = await api(`/api/ops/wizard/draft/${key}`, { method: 'POST', json: pend }); break; }
        catch (e: any) { if (n >= 2 || !live.current || !/busy|could not be reached/i.test(e.message ?? '')) throw e; await new Promise(res => setTimeout(res, n ? 15_000 : 6_000)); }
      }
      const rows = r.rows ?? [];
      put(key, { state: rows.length ? 'done' : 'none', rows, keep: rows.map((x: any) => !x.found && !x.unsure), gaps: r.gaps ?? [] });
      // A vehicle of a kind the types step missed brings its type with it.
      const extra: string[] = r.newTypes ?? [];
      if (extra.length && live.current) setDrafts(x => { const ty = x.types, add = extra.filter(l => ty && !ty.rows.some(y => String(y.label ?? '').toLowerCase() === l.toLowerCase())); return add.length ? { ...x, types: { ...ty, state: 'done', rows: [...ty.rows, ...add.map(label => ({ label }))], keep: [...ty.keep, ...add.map(() => true)] } } : x; });
      return rows;
    } catch (e: any) { put(key, { state: 'err', err: String(e.message ?? '').replace(/ ?Wait a minute and send that again\.| ?Send that again in a minute; nothing was lost\./, '') + ' This part is not drafted yet.' }); return []; }
  }
  const esc = useRef(() => {}); esc.current = () => { if (phase !== 'add') close(); };
  useEffect(() => {
    live.current = true;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') esc.current(); }; addEventListener('keydown', k);
    (async () => {
      // Carry on with what was kept. Only parts it does not have are drafted, so nothing is paid for twice.
      let have: Record<string, Draft> = {};
      if (fresh0) await api('/api/ops/wizard/build', { method: 'PUT', json: { drafts: null } }).catch(() => {});
      else {
        const r = await api<{ drafts: Record<string, Draft> | null; from: string | null; newer: boolean }>('/api/ops/wizard/build').catch(() => null);
        if (!live.current) return;
        // Not the same as nothing kept: drafting now would write over a draft that could not be read.
        if (!r) { toastErr('Your setup could not be opened. Check the connection and try again.'); return onClose(); }
        if (r.drafts) { have = r.drafts; if (r.from) from.current = r.from; setNewer(r.newer); setDrafts(x => ({ ...x, ...have })); }
      }
      const first = want.filter(p => FIRST.includes(p.key)).map(p => p.key);
      const got = Object.fromEntries(await Promise.all(first.map(async k => [k, have[k] ? have[k].rows.filter((_, i) => have[k].keep[i]) : await draftOne(k, { types: [], yards: [] })] as const)));
      const pend = { types: (got.types ?? []).map((r: any) => String(r.label ?? '')).filter(Boolean), yards: places(got.yards ?? []) };
      const rest = want.filter(p => !FIRST.includes(p.key) && p.key !== 'bookings' && !have[p.key]).map(p => p.key);
      let i = 0; let rented: any[] = have.rentals ? have.rentals.rows.filter((_, n) => have.rentals.keep[n]) : [];
      await Promise.all(Array.from({ length: 3 }, async () => { while (i < rest.length) { const key = rest[i++]; const rows = await draftOne(key, pend); if (key === 'rentals') rented = rows; } }));
      // A booking names one of the rental items, so it goes once those are drafted.
      if (want.some(p => p.key === 'bookings') && !have.bookings) await draftOne('bookings', { ...pend, rentals: named(rented) });
      // One location and no address said for it: start from the company's mailing address, and say so.
      const at = (got.company as any)?.[0]?.address;
      if (live.current && !have.yards && at && got.yards?.length === 1 && !String((got.yards[0] as any).address ?? '').trim()) setDrafts(o => ({ ...o, yards: { ...o.yards, rows: o.yards.rows.map((r: any) => ({ ...r, address: at })), gaps: [...(o.yards.gaps ?? []), 'The address here is the mailing address. Change it if the location is somewhere else.'] } }));
      if (live.current) setPhase('check');
    })();
    return () => { live.current = false; removeEventListener('keydown', k); };
  }, []);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); onPhase(phase); }, [phase]);

  const states = Object.values(drafts);
  const failed = want.filter(p => drafts[p.key]?.state === 'err'), waiting = states.some(x => x.state === 'busy');
  const again = (k: string) => draftOne(k, { types: draftTypes, yards: places((drafts.yards?.rows ?? []).filter((_, i) => drafts.yards.keep[i])), rentals: draftRentals });
  const doneN = states.filter(x => x.state === 'done' || x.state === 'none' || x.state === 'err').length;
  // Choices in the review include what this build drafted, so a unit can name a type that isn't added yet.
  const draftTypes = (drafts.types?.rows ?? []).filter((_, i) => drafts.types.keep[i]).map((r: any) => String(r.label ?? '')).filter(Boolean);
  const draftYards = (drafts.yards?.rows ?? []).filter((_, i) => drafts.yards.keep[i]).map((r: any) => String(r.name ?? '')).filter(Boolean);
  const draftRentals = named((drafts.rentals?.rows ?? []).filter((_, i) => drafts.rentals.keep[i]));
  const choices: Record<string, Choice[]> = { ...d.choices, rentals: [...(d.choices.rentals ?? []), ...draftRentals.filter(x => !(d.choices.rentals ?? []).some(c => c.value.toLowerCase() === x.toLowerCase())).map(x => ({ value: x, label: `${x} (new)` }))], types: [...d.choices.types, ...draftTypes.filter(x => !d.choices.types.some(c => c.label.toLowerCase() === x.toLowerCase())).map(x => ({ value: x, label: `${x} (new)` }))], yards: [...d.choices.yards, ...draftYards.filter(x => !d.choices.yards.some(c => c.value.toLowerCase() === x.toLowerCase())).map(x => ({ value: x, label: `${x} (new)` }))] };
  // Rentals drafted from a website or a file, but the owner left Rentals off: say so here, not as a refusal afterwards.
  const isOff = (k: string) => (k === 'rentals' || k === 'bookings') && !!drafts.areas?.rows.some((r: any) => r.area === 'rentals' && r.use !== true);
  // Never asked is not a no: when their files list rentals, Finish setup asks once instead of dropping them.
  const setRentals = (use: boolean) => put('areas', { rows: drafts.areas.rows.map((r: any) => r.area === 'rentals' ? { ...r, use, said: use ? 'yes' : 'no' } : r) });
  const rentN = isOff('rentals') ? drafts.rentals?.rows.length ?? 0 : 0;
  const rentAsk = phase === 'check' && rentN > 0 && drafts.areas.rows.some((r: any) => r.area === 'rentals' && r.said == null);
  const toAdd = (k: string) => { const x = drafts[k]; if (!x || x.state !== 'done' || isOff(k)) return 0; return SETTING.includes(k) ? 1 : x.keep.filter(Boolean).length; };
  const total = ADD_ORDER.reduce((n, k) => n + (SETTING.includes(k) ? 0 : toAdd(k)), 0);

  // Anything that would be refused is named here, before a single record goes in (2026-12-15: five people with no name
  // failed only after Finish setup).
  const stuck = phase === 'check' ? want.map(p => ({ part: p, rows: drafts[p.key].state !== 'done' || isOff(p.key) ? [] : drafts[p.key].rows.flatMap((r, i) => { const why = drafts[p.key].keep[i] ? missing(p, r, choices) : []; return why.length ? [{ i, why }] : []; }) })).filter(x => x.rows.length) : [];
  const [asked, setAsked] = useState(false);
  const goTo = (k: string, i: number) => { const el = document.getElementById(`wzr-${k}-${i}`); el?.scrollIntoView({ block: 'center', behavior: reduce() ? 'auto' : 'smooth' }); (el?.querySelector('[aria-invalid="true"]') as HTMLElement | null)?.focus({ preventScroll: true }); };
  const finish = () => { if (!stuck.length && !rentAsk) return addAll(); if (!stuck.length) return setAsked(true); setAsked(true); goTo(stuck[0].part.key, stuck[0].rows[0].i); };
  const leaveOut = (k: string, rows: { i: number }[]) => put(k, { keep: drafts[k].keep.map((x, j) => rows.some(r => r.i === j) ? false : x) });

  async function addAll() {
    setPhase('add'); await keepNow();
    const out: Added[] = []; let last: WizardState | null = null;
    for (const key of ADD_ORDER) {
      const x = drafts[key]; const p = parts.find(q => q.key === key);
      if (!x || !p || x.state !== 'done' || isOff(key)) continue;
      const rows = SETTING.includes(key) ? x.rows : x.rows.filter((_, i) => x.keep[i]);
      if (!rows.length) continue;
      setAdding(p.label);
      try {
        const r = await api(`/api/ops/wizard/apply/${key}`, { method: 'POST', json: { rows, quiet: true } });
        out.push({ key, label: p.label, added: r.added, failed: r.failed, results: r.results }); last = r;
      } catch (e: any) { out.push({ key, label: p.label, added: 0, failed: rows.length, results: [{ label: p.label, ok: false, note: e.message }] }); }
      setAdded([...out]);
    }
    setAdding('');
    try { last = await api('/api/ops/wizard/finished', { method: 'POST', json: { parts: out.map(({ key, added, failed }) => ({ key, added, failed })) } }); } catch (e: any) { toastErr(e.message); }
    setFresh(last); setPhase('done');
  }

  const title = phase === 'draft' ? 'Building your company' : phase === 'check' ? 'Check your company' : phase === 'add' ? `Adding it to ${PRODUCT}` : 'Your company is set up';
  return (
    <>
      <div className="panel-back" onClick={() => phase !== 'add' && close()} />
      <div className="panel wz-review wz-build-panel" role="dialog" aria-label={title}>
        <div className="panel-h"><div><div className="eyebrow">{phase === 'draft' ? 'Step 2 of 4' : phase === 'done' ? 'Step 4 of 4' : 'Step 3 of 4'}</div><h2>{title}</h2></div>{phase !== 'add' && <button className="btn ghost sm" onClick={() => phase === 'done' && fresh ? onDone(fresh) : close()}>Close</button>}</div>
        <div className="panel-b" ref={body}>
          {phase === 'draft' && <div className="stack" style={{ gap: 12 }} aria-live="polite">
            <p className="small mute" style={{ margin: 0 }}>Drafting every part from what you told {AGENT} and the files it read. Nothing is added yet.</p>
            <div className="meter wz-meter" aria-label={`${doneN} of ${want.length} parts drafted`}><i style={{ width: `${Math.round(doneN / Math.max(1, want.length) * 100)}%` }} /></div>
            <ol className="wz-queue">{want.map(p => { const x = drafts[p.key]; const n = SETTING.includes(p.key) ? '' : x.rows.length; return (
              <li key={p.key} className={x.state}>
                <span className="wz-q-dot" aria-hidden="true">{x.state === 'busy' ? <span className="spinner" /> : null}</span>
                <b className="small">{p.label}</b>
                <span className="tiny mute">{x.state === 'wait' ? 'Waiting' : x.state === 'busy' ? 'Drafting…' : x.state === 'none' ? 'Nothing to add' : x.state === 'err' ? 'Could not draft' : n !== '' ? `${n} drafted` : 'Drafted'}</span>
              </li>); })}</ol>
          </div>}
          {phase === 'check' && <div className="stack" style={{ gap: 18 }}>
            <nav className="chips wz-jump" aria-label="Parts">{want.map(p => <a key={p.key} className={`chip ${drafts[p.key]?.state === 'err' ? 'wz-bad' : ''}`} href={`#wzc-${p.key}`} onClick={e => { e.preventDefault(); document.getElementById(`wzc-${p.key}`)?.scrollIntoView({ block: 'start', behavior: reduce() ? 'auto' : 'smooth' }); }}>{p.label}{drafts[p.key]?.state === 'done' && !SETTING.includes(p.key) ? (isOff(p.key) ? rentAsk ? ' · your call' : ' · left out' : ` · ${drafts[p.key].keep.filter(Boolean).length}`) : drafts[p.key]?.state === 'err' ? ' · not drafted' : ''}</a>)}</nav>
            <p className="small mute" style={{ margin: 0 }}>This is the whole company as {AGENT} understood it. Fix anything wrong, fill in what you know, untick what you don't want. Blank stays blank. Nothing is added until you press Finish setup, and this draft is kept if you close it.</p>
            {newer && <div className="wz-card"><span className="small">You have told {AGENT} more since this was drafted.</span><div className="row wrap" style={{ gap: 8, alignItems: 'center' }}><button className="btn sm ghost" onClick={onAgain}>Draft it again</button><span className="tiny mute">Your edits here are replaced.</span></div></div>}
            {want.map(p => { const x = drafts[p.key]; return (
              <section key={p.key} id={`wzc-${p.key}`} className="wz-check" aria-label={p.label}>
                <div className="wz-check-h"><h3>{p.label}</h3><span className="tiny mute">{x.state === 'err' ? '' : x.state === 'none' ? 'Nothing new to add' : isOff(p.key) ? (rentAsk ? 'Your call' : 'Will not be added') : SETTING.includes(p.key) ? 'Saved to Settings' : `${x.keep.filter(Boolean).length} of ${x.rows.length} ticked`}</span></div>
                {x.state === 'err' ? <div className="row wrap" style={{ gap: 8 }}><span className="err small">{x.err}</span><button className="btn sm ghost" onClick={() => again(p.key)}>Try again</button></div>
                  : x.state === 'busy' ? <div className="mute small"><span className="spinner" /> Drafting…</div>
                  : isOff(p.key) && x.rows.length ? <div className="stack small" style={{ gap: 8 }}><span>{x.rows.map((r: any) => p.key === 'bookings' ? [r.item, r.customer && `for ${r.customer}`].filter(Boolean).join(' ') : r.name).filter(Boolean).slice(0, 6).join(', ')}{x.rows.length > 6 ? ` and ${x.rows.length - 6} more` : ''}. {rentAsk ? 'These are in what I read, and Rentals is not turned on yet.' : <>You left Rentals off, so {x.rows.length === 1 ? 'this stays' : 'these stay'} out.</>}</span><button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setRentals(true)}>Turn Rentals on and add {x.rows.length === 1 ? 'it' : 'them'}</button></div>
                  : <PartRows part={p} draft={x} choices={choices} onChange={v => put(p.key, v)} flag={asked} />}
              </section>); })}
          </div>}
          {(phase === 'add' || phase === 'done') && <div className="stack" style={{ gap: 12 }} aria-live="polite">
            {phase === 'add' && <div className="mute small"><span className="spinner" /> Adding {adding.toLowerCase() || 'your company'}…</div>}
            {added.map(a => (
              <details key={a.key} className="wz-added" open={a.failed > 0 || a.results.some(r => r.look)}>
                <summary><b className="small">{a.label}</b> <span className={`pill ${a.failed ? (a.added ? 'amber' : 'red') : 'green'}`}>{SETTING.includes(a.key) ? (a.failed ? 'Not saved' : 'Saved') : `${a.added} added${a.failed ? `, ${a.failed} not added` : ''}`}</span>{a.results.some(r => r.look) && <> <span className="pill amber">{a.results.filter(r => r.look).length} to look at</span></>}</summary>
                <div className="stack" style={{ gap: 4, marginTop: 6 }}>{a.results.map((r, i) => <div key={i} className="wz-result"><span className={`pill ${r.ok ? 'green' : 'red'}`}>{r.ok ? 'Added' : 'Not added'}</span> <span className="small">{r.label}</span> {r.note && <span className="tiny mute">{r.note}</span>}</div>)}</div>
              </details>))}
            {phase === 'done' && rentN > 0 && <div className="wz-added row" style={{ gap: 8 }}><b className="small">Rental items</b> <span className="pill">{rentN} left out</span></div>}
            {phase === 'done' && fresh?.sections.filter(p => p.detail && !added.some(a => a.key === p.key)).map(p => <div key={p.key} className="wz-added row" style={{ gap: 8 }}><b className="small">{p.label}</b> <span className="pill green">{p.detail} in {PRODUCT}</span></div>)}
          </div>}
        </div>
        {phase === 'check' && asked && !!stuck.length && <div className="wz-stuck" role="alert">
          <b className="small">Not added yet. {stuck.length === 1 && stuck[0].rows.length === 1 ? 'One record needs' : 'These records need'} something first.</b>
          {stuck.map(x => <div key={x.part.key} className="row wrap" style={{ gap: 8 }}>
            <span className="small">{x.part.label}: {stuckLine(x.part, x.rows)}</span>
            <span className="row" style={{ gap: 8 }}><button className="btn ghost sm" onClick={() => goTo(x.part.key, x.rows[0].i)}>Show me</button>
            <button className="btn ghost sm" onClick={() => leaveOut(x.part.key, x.rows)}>Leave {x.rows.length === 1 ? 'it' : `these ${x.rows.length}`} out</button></span>
          </div>)}
        </div>}
        {asked && rentAsk && <div className="wz-stuck wz-ask" role="alert"><div className="row wrap" style={{ gap: 8 }}>
          <span className="small"><b>One question first.</b> What I read lists {rentN === 1 ? 'a rental item' : `${rentN} rental items`}. Turn Rentals on and add {rentN === 1 ? 'it' : 'them'}?</span>
          <span className="row" style={{ gap: 8 }}><button className="btn sm" onClick={() => setRentals(true)}>Turn Rentals on</button><button className="btn ghost sm" onClick={() => setRentals(false)}>Leave {rentN === 1 ? 'it' : 'them'} out</button></span></div></div>}
        {phase === 'check' && !!failed.length && <div className="wz-stuck" role="alert"><div className="row wrap" style={{ gap: 8 }}>
          <span className="small"><b>{failed.map(p => p.label).join(', ')}: not drafted.</b> {AGENT} was too busy. Try again, or finish now and add {failed.length === 1 ? 'that part' : 'those parts'} later.</span>
          <button className="btn ghost sm" onClick={async () => { for (const p of failed) await again(p.key); }}>Try again</button></div></div>}
        {phase === 'check' && <div className="panel-f wz-review-f">
          <span className="tiny mute">{total} records to add, plus your company details, brand and the parts you use. Everything added can be edited later, with its history kept.</span>
          <button className="btn" disabled={waiting} onClick={finish}>{waiting ? 'Drafting…' : 'Finish setup'}</button>
        </div>}
        {phase === 'done' && <div className="panel-f wz-review-f">
          <span className="tiny mute">Anything not added can be added on its own screen, or tell {AGENT} and build again.</span>
          <button className="btn" onClick={() => fresh ? onDone(fresh) : onClose()}>Back to {AGENT}</button>
        </div>}
      </div>
    </>
  );
}

/** The logo found on the site: shown, and saved only while ticked. */
function LogoPick({ id, value, on }: { id: string; value: any; on: (v: unknown) => void }) {
  const [pic] = useState(value);
  if (!pic) return <span className="small mute">No new logo found. Add or change it in Settings.</span>;
  return <label className="row small" style={{ gap: 10 }}><input id={id} type="checkbox" checked={!!value} onChange={e => on(e.target.checked ? pic : null)} /><img src={pic} alt="Logo from your website" className="wz-logo-pick" /><span>Use this logo</span></label>;
}

const empty = (v: unknown) => v == null || String(v).trim() === '';
const named = (rows: any[]) => rows.map(r => String(r.name ?? '').trim()).filter(Boolean);
const places = (rows: any[]) => rows.map(r => ({ name: String(r.name ?? '').trim(), address: String(r.address ?? '') })).filter(y => y.name);
/** The fields that would get a record refused: a needed one left blank, or a type or location that isn't in this company. */
function missing(p: Part, r: any, choices: Record<string, Choice[]>): { key: string; say: string }[] {
  if (p.single || p.key === 'areas') return [];
  return p.fields.flatMap(f => {
    const v = r[f.key];
    // A unit with no number gets the next free one, so only a blank type stops it.
    if (empty(v)) return f.required && !(p.key === 'units' && f.key === 'unit_no') ? [{ key: f.key, say: `no ${f.label.toLowerCase().replace(/ \(\$\)$/, '')}` }] : [];
    if (((p.key === 'units' || p.key === 'people') && (f.options === 'types' || f.options === 'yards') || f.options === 'rentals') && !(choices[f.options] ?? []).some(c => [c.value, c.label].some(x => x.toLowerCase() === String(v).trim().toLowerCase()))) return [{ key: f.key, say: `a ${f.label.toLowerCase()} that isn't set up (${v})` }];
    return [];
  });
}
/** "5 have no name." or "Row 2, Row 4: no type." */
function stuckLine(p: Part, rows: { i: number; why: { say: string }[] }[]) {
  const by = new Map<string, number[]>(); for (const r of rows) for (const w of r.why) by.set(w.say, [...(by.get(w.say) ?? []), r.i + 1]);
  return [...by].map(([say, at]) => `${at.length === 1 ? `row ${at[0]} has` : at.length <= 4 ? `rows ${at.slice(0, -1).join(', ')} and ${at[at.length - 1]} have` : `${at.length} rows have`} ${say}`).join('; ') + '.';
}

function PartRows({ part, draft, choices, onChange, flag }: { part: Part; draft: Draft; choices: Record<string, Choice[]>; onChange: (v: Partial<Draft>) => void; flag?: boolean }) {
  const { rows, keep, gaps } = draft;
  const set = (i: number, k: string, v: unknown) => onChange({ rows: rows.map((x, j) => j === i ? { ...x, [k]: v } : x) });
  const input = (f: Field, v: any, on: (v: unknown) => void, id: string, bad = false) => {
    const no = bad || undefined;
    const list = Array.isArray(f.options) ? f.options.map(o => ({ value: o, label: o })) : f.options ? choices[f.options] ?? [] : null;
    if (f.type === 'bool') return <input id={id} type="checkbox" checked={!!v} onChange={e => on(e.target.checked)} />;
    if (f.type === 'select' && list) return <select id={id} aria-invalid={no} className="select" value={v ?? ''} onChange={e => on(e.target.value || null)}><option value="">Not given</option>{list.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}{v && !list.some(o => o.value === v) && <option value={v}>{v} (not set up yet)</option>}</select>;
    if (f.type === 'logo') return <LogoPick id={id} value={v} on={on} />;
    if (f.type === 'long') return <textarea id={id} className="input" rows={2} value={v ?? ''} placeholder={f.hint ? `e.g. ${f.hint}` : 'Not given'} onChange={e => on(e.target.value)} />;
    return <input id={id} aria-invalid={no} className="input" type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} value={v ?? ''} placeholder={f.hint ? `e.g. ${f.hint}` : 'Not given'} onChange={e => on(f.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />;
  };
  // Named in a file other than the owner's main list: shown and left for them to tick, never added or dropped on its own.
  const found = rows.flatMap((r, i) => r.found ? [i] : []), left = found.filter(i => !keep[i]);
  if (!rows.length && part.key === 'bookings' && gaps.length) return <div className="wz-gaps"><ul className="md-ul">{gaps.map((g, i) => <li key={i} className="small">{g}</li>)}</ul></div>;
  if (!rows.length) return <div className="empty small">Nothing new from what you've said so far. Tell {AGENT} more, or add them on the {part.label.toLowerCase()} screen later.</div>;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {!!gaps.length && <div className="wz-gaps"><div className="eyebrow">Still missing or unsure</div><ul className="md-ul">{gaps.map((g, i) => <li key={i} className="small">{g}</li>)}</ul></div>}
      {!!found.length && <div className="wz-found"><span className="small"><b>{found.length} not on your main list.</b> {found.length === 1 ? 'It was' : 'They were'} in other files you gave {AGENT}, and {found.length === 1 ? 'is' : 'are'} marked below. Tick the ones that belong.</span>
        <button className="btn ghost sm" onClick={() => onChange({ keep: keep.map((x, i) => rows[i].found ? !!left.length : x) })}>{left.length ? `Tick ${found.length === 1 ? 'it' : `all ${found.length}`}` : `Untick ${found.length === 1 ? 'it' : `all ${found.length}`}`}</button></div>}
      {part.key === 'areas' ? <>
        <p className="small mute" style={{ margin: 0 }}>Only what you said yes to is ticked. Your menu starts short: unticked parts wait under Add on the menu, and you can add any of them later.</p>
        {rows.map((r, i) => (
          <label key={i} className="wz-area"><input type="checkbox" checked={r.use === true} onChange={e => set(i, 'use', e.target.checked)} /><span className="small">{r.label}</span><span className="tiny mute">{r.said === 'yes' ? 'You said yes' : r.said === 'mail' ? 'Your email is connected' : r.said === 'no' ? 'You said no' : 'Not asked'}</span></label>
        ))}</>
        : rows.map((r, i) => (
          <div key={i} id={`wzr-${part.key}-${i}`} className={`wz-row ${r.found ? 'found' : ''} ${keep[i] ? '' : 'off'}`}>
            {!part.single && <label className="wz-keep"><input type="checkbox" checked={keep[i]} onChange={e => onChange({ keep: keep.map((x, j) => j === i ? e.target.checked : x) })} /><b className="small">{r[part.fields[0].key] || `Row ${i + 1}`}{part.key === 'bookings' && r.customer ? `, for ${r.customer}` : ''}</b></label>}
            {r.found && <span className="tiny mute wz-from">Found in {r.found}</span>}
            <div className="wz-fields">{part.fields.map(f => (
              <div key={f.key} className={`field ${f.type === 'long' || f.type === 'logo' ? 'wide' : ''} ${f.type === 'bool' ? 'bool' : ''}`}>
                <label htmlFor={`${part.key}-${i}-${f.key}`}>{f.label.replace('($)', () => `(${sym().trim()})`)}{f.required ? ' *' : ''}</label>
                {input(f, r[f.key], v => set(i, f.key, v), `${part.key}-${i}-${f.key}`, flag && keep[i] && missing(part, r, choices).some(m => m.key === f.key))}
              </div>))}</div>
            {part.subs.map(s => (
              <div key={s.key} className="wz-sub">
                <div className="row" style={{ gap: 8 }}><span className="eyebrow">{s.label}</span><span className="sp" /><button className="btn ghost sm" onClick={() => set(i, s.key, [...(r[s.key] ?? []), {}])}>Add</button></div>
                {(r[s.key] ?? []).map((y: any, j: number) => (
                  <div key={j} className="wz-subrow">
                    {s.fields.map(f => <div key={f.key} className="field"><label htmlFor={`${part.key}-${i}-${s.key}-${j}-${f.key}`}>{f.label}</label>{input(f, y[f.key], v => set(i, s.key, (r[s.key] ?? []).map((z: any, m: number) => m === j ? { ...z, [f.key]: v } : z)), `${part.key}-${i}-${s.key}-${j}-${f.key}`)}</div>)}
                    <button className="btn ghost sm" aria-label={`Remove ${s.label.toLowerCase()} row`} onClick={() => set(i, s.key, (r[s.key] ?? []).filter((_: any, m: number) => m !== j))}>Remove</button>
                  </div>))}
              </div>))}
          </div>))}
    </div>
  );
}
