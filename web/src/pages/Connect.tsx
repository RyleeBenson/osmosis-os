// Connections, Inbox and Spend: the plug-in layer. Every outside system plugs into the same pipeline:
// live once connected, from an uploaded file, or on demo data until the company connects its own.
import { Costs } from './Capture';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Link, useRoute, toast, Skeleton, useSession, toastErr } from '../ui';
import { useMeta, can, dayLabel, oil, roleGroup, vw, cap } from '../ops';
import { JobForm } from './Jobs';
import { ToolsSheet } from './Tools';
import { LinkedSheet } from './LinkTools';
import { OwnAiSheet } from './OwnAi';
import { openAsk } from '../ask';
import { AGENT, PRODUCT, SIGN_IN_NAME } from '../../../worker/src/brand';

const KIND: Record<string, { label: string; d: string }> = {
  email: { label: 'Company email', d: 'The AI reads incoming mail, sorts it, and files it against customers and jobs.' },
  cards: { label: 'Fuel and company cards', d: 'Every charge is matched to the employee, the vehicle and the job, and anything odd is flagged.' },
  accounting: { label: 'Accounting', d: 'Real revenue, invoices and receivables.' },
  telematics: { label: 'Vehicle GPS and engine data', d: 'Where vehicles are, real km and engine hours.' },
  field: { label: 'Work orders', d: 'Finished work and hours from your field system.' },
};
const STATUS: Record<string, [string, string]> = { off: ['Not connected', ''], demo: ['Demo data', 'amber'], connected: ['Connected', 'green'], error: ['Needs attention', 'red'] };

export function Connections() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const { user } = useSession();
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const load = () => api('/api/ops/connect').then(setD).catch(e => toastErr(e.message));
  // A mailbox shows in three places on this page: the list on top, Your mailboxes, and its card. One change refreshes all three.
  const [mailAt, setMailAt] = useState(0); const mailChanged = () => { setMailAt(n => n + 1); load(); };
  useEffect(() => { load(); }, []);
  if (!meta) return null;
  if (!can(meta, 'connect')) return <div className="empty">Connections are managed by owners and office.</div>;
  async function demo(p: any) { setBusy(p.id); try { const r = await api(`/api/ops/connect/${p.id}/demo`, { method: 'POST' }); toast(p.kind === 'email' ? `${r.sorted} demo emails sorted by the AI.` : `${r.added} demo charges matched, ${r.flagged} flagged.`); load(); go(p.kind === 'email' ? '/inbox' : '/spend'); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function off(p: any) { if (!confirm(`Turn off ${p.name}? Demo data from it is removed.`)) return; await api(`/api/ops/connect/${p.id}`, { method: 'DELETE' }); load(); }
  async function upload(p: any, f: File) { setBusy(p.id); try { const r = await api(`/api/ops/connect/${p.id}/upload`, { method: 'POST', body: await f.text(), headers: { 'content-type': 'text/csv' } }); toast(`${r.added} charges imported, ${r.flagged} flagged${r.skipped ? `, ${r.skipped} rows skipped` : ''}.`); load(); go('/spend'); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  // FieldCap (an oilfield work order system) is listed for oilfield companies, or for any company that already used it.
  const shown = (p: any) => p.id !== 'fieldcap' || oil() || p.status !== 'off';
  const kinds = ['email', 'cards', 'accounting', 'telematics', 'field'].filter(k => !d || d.providers.some((p: any) => p.kind === k && shown(p)));
  return (
    <div className="conn-page">
      <div className="head"><div><h1>Connections</h1><p>Plug in what the company already uses. Mailboxes and the accounts below are read. A linked tool works at the level you pick, and a change goes out only when a person confirms it.</p></div><Link to="/import" className="btn ghost sm">Import a list</Link></div>
      <ToolsSheet fresh={mailAt} onMail={mailChanged} readOnly={user?.id.startsWith('guest-') ? 'The demo is read-only.' : meta.viewing ? 'Switch back from the role preview to change this.' : ''} />
      <LinkedSheet readOnly={user?.id.startsWith('guest-') ? 'The demo is read-only.' : meta.viewing ? 'Switch back from the role preview to change this.' : ''} />
      <OwnAiSheet readOnly={meta.viewing ? 'Switch back from the role preview to change this.' : ''} />
      <WebSearchSheet readOnly={user?.id.startsWith('guest-') ? 'The demo is read-only.' : meta.viewing ? 'Switch back from the role preview to change this.' : ''} />
      {!d ? <Skeleton rows={10} /> : kinds.map(k => (
        <div key={k} className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h"><div><h2>{KIND[k].label}</h2><div className="tiny mute">{KIND[k].d}</div></div>{k === 'email' && <Link to="/inbox" className="small mute">Inbox</Link>}{k === 'cards' && <Link to="/spend" className="small mute">Spend</Link>}</div>
          {k === 'email' && <Mailboxes fresh={mailAt} onChange={mailChanged} readOnly={user?.id.startsWith('guest-') ? 'The demo is read-only' : meta.viewing ? 'Switch back from the role preview to connect' : ''} />}
          {/* One line per system: name, what it is, its status, one control. What it unlocks and how it connects wait under Details. */}
          <div className="tool-rows">
            {d.providers.filter((p: any) => p.kind === k && shown(p)).map((p: any) => {
              const [label, tone] = STATUS[p.status] ?? STATUS.off;
              return (
                <div key={p.id} className={`tool-row conn ${p.status}`}>
                  <span className="tool-ico" aria-hidden="true">{p.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 1)}</span>
                  <div style={{ minWidth: 0 }}><b>{p.name}</b><span className="small mute">{p.blurb}</span>
                    {p.note && <div className="tiny" style={{ color: 'var(--blue)' }}>{p.note}</div>}
                    <details className="tiny mute conn-more"><summary>Details</summary><div><b>Unlocks:</b> {p.unlocks}</div><ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>{p.setup.map((s: string) => <li key={s}>{s}</li>)}</ul></details></div>
                  <span className={`pill ${tone}`}>{label}</span>
                  <div className="row wrap" style={{ gap: 6, justifyContent: 'flex-end' }}>
                    {p.how === 'file' && p.live && k === 'cards' && <label className="btn sm">{busy === p.id ? 'Importing…' : 'Upload statement'}<input type="file" accept=".csv,text/csv" hidden onChange={e => e.target.files?.[0] && upload(p, e.target.files[0])} /></label>}
                    {p.id === 'fieldcap' && <Link to="/settings" className="btn sm">Upload export</Link>}
                    {p.kind !== 'email' && (p.how === 'oauth' || p.how === 'api_key' || p.how === 'forward') && <button className="btn sm ghost" onClick={() => openAsk(`We use ${p.name}. Set up the closest thing that works in ${PRODUCT} today.`)}>Set up what works now</button>}
                    {p.demo && (p.kind === 'email' ? p.status === 'off' : p.status !== 'demo') && <button className="btn sm ghost" disabled={!!busy} onClick={() => demo(p)}>{busy === p.id ? 'Loading…' : 'Try with demo data'}</button>}
                    {(p.kind === 'email' ? p.demo_on : p.status !== 'off') && <button className="btn sm ghost" onClick={() => off(p)}>{p.kind === 'email' && p.status !== 'demo' ? 'Remove demo data' : 'Turn off'}</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <p className="tiny faint" style={{ marginTop: 24 }}>{d?.sends ? 'Nothing is changed in these systems. Email is sent only when an owner has turned replies on and a person presses Send. ' : 'These connections are read-only. '}Email and card data are stored with {meta.company.name}'s own records, on servers in Canada.</p>
    </div>
  );
}

const MAILMSG: Record<string, string> = { connected: 'Mailbox connected. New mail shows in the inbox within a few minutes.', declined: 'Sign-in was cancelled. Nothing was connected.', expired: 'That sign-in link expired. Try again.', forbidden: 'Only owners and office can connect a mailbox.', norefresh: 'The provider didn’t allow ongoing access. Try again and accept every permission.', failed: 'The connection didn’t complete. Try again.', unavailable: 'That sign-in isn’t set up on this server yet.',
  'replies-on': 'Replies are on. Open an email in the Inbox to answer it.', 'replies-refused': 'Sending wasn’t allowed at sign-in, so replies are still off. Try again and tick every permission.', 'replies-other': 'That was a different mailbox, so replies are still off. Sign in with the mailbox you are turning on.', 'replies-owner': 'Only an owner can turn on replies.', 'replies-failed': 'Replies didn’t turn on. Try again.' };
const MAILBAD = new Set(['failed', 'norefresh', 'forbidden', 'replies-refused', 'replies-other', 'replies-owner', 'replies-failed']);
const PROVNAME: Record<string, string> = { m365: 'Outlook', google: 'Gmail', forward: 'Forwarding' };
// Started from marketing's words (20-marketing/OWED-WORDING-2026-12-07.md); corrected 2026-12-15 to match the code and the
// privacy page (AI region, forwarding, deleting, the Daily sales report). Marketing reviews these later.
// Nobody's mailbox is read until they have been shown this and agreed. Change the words, change `version` here and
// CONSENT_VERSION in worker/src/connectors/mailbox.ts: every mailbox then waits until someone agrees to the new words.
export const MAILCOPY = {
  version: 'mail-2026-12-15-v2',
  consent: `${PRODUCT} reads this mailbox’s inbox and never writes to it. It starts with mail from the last 14 days, then checks for new mail every few minutes. For each message it keeps the sender, the subject and the text (up to 8,000 characters) in this company’s inbox, where AI sorts it, writes a one-line summary and files it against customers and jobs. It can also draft a job from a work request for a person to check. The AI runs through Microsoft Azure, and a message may be processed in the United States or another country. Your mail is never used to train AI models. ${PRODUCT} never sends, deletes, moves or changes anything in the mailbox. Disconnect any time: ${PRODUCT} stops reading straight away. Mail already filed stays here until you ask us to delete it.`,
  consentForward: `${PRODUCT} gets only the email forwarded to this address and has no access to your mailbox. For each message it keeps the sender, the subject and the text (up to 8,000 characters) in this company’s inbox, where AI sorts it, writes a one-line summary and files it against customers and jobs. It can also draft a job from a work request for a person to check. The AI runs through Microsoft Azure, and a message may be processed in the United States or another country. Your mail is never used to train AI models. Disconnect any time: the address stops taking mail straight away. Mail already filed stays here until you ask us to delete it.`,
  team: `Your team works from this mail in ${PRODUCT}: follow-ups are listed from it, and ${AGENT} can answer questions from it. Inbox rules can alert a teammate about a message or email them a copy. One rule is on from the start: it emails safety reports to your schedulers. You can change or turn off any rule. The morning brief emails your staff a short list of urgent messages: who sent each one, the subject and a suggested next step. Each person can turn it off.`,
  report: 'An owner or the office can also schedule a daily sales report, sent by email to the person who schedules it. From this mail it uses only work requests, quote requests and complaints: who sent it, the subject and a one-line summary.',
  gmail: 'For Gmail, the first read takes the newest 100 messages from those 14 days. Gmail data is used only for what this page describes. It is never sold, used for ads or used to train AI, and Google’s Limited Use rules apply to it.',
  forward: `Forwarded mail passes through Cloudflare on its way to ${PRODUCT}.`,
  gmailTesting: `Google has not finished reviewing ${SIGN_IN_NAME}, so it shows a warning page during Gmail sign-in. Forwarding works with any Gmail account and skips that page.`,
};
// Shown to the owner before replies are turned on for a mailbox. Nobody sees this until MAIL_SEND names a provider, and that
// waits for Rylee's yes to these words (and to MAILCOPY and serviceroad.ca/privacy, which say Ops never sends).
// Change the words, change `version` here and SEND_VERSION in worker/src/connectors/mailbox.ts.
export const SENDCOPY = {
  version: 'replies-2026-12-15',
  what: (a: string) => `Owners, the office and schedulers will be able to answer an email that came to ${a}, from the ${PRODUCT} Inbox. The reply goes from ${a} to whoever the email asks replies to go to, and a copy lands in that mailbox’s Sent folder.`,
  person: 'A person reads the reply and presses Send every time. The AI can draft the words when someone asks it to. It never sends, and no rule or schedule sends.',
  keeps: `${PRODUCT} keeps a copy of each reply, with who sent it and when. It can’t move, label or delete anything in the mailbox.`,
  off: `You sign in once more to allow sending. Turn replies off here any time: ${PRODUCT} deletes that permission and carries on reading.`,
};
const FWDSTEPS: [string, string][] = [
  ['Outlook / Microsoft 365', 'Settings, Mail, Forwarding: turn on forwarding to this address and keep a copy. An admin may need to allow forwarding outside the company.'],
  ['Gmail / Google Workspace', `Settings, See all settings, Forwarding and POP/IMAP: add this address, enter the code Google sends (it shows in the ${PRODUCT} inbox), then forward a copy.`],
  ['Anything else', 'Add a forwarding rule on dispatch@ or office@ that sends a copy here.'],
];

/** Shown before any mailbox is connected, and again on one connected under older wording. Nothing is read before Agree. */
export function MailConsent({ provider, again, busy, onAgree, onCancel }: { provider: string; again?: string; busy: boolean; onAgree: (skipOld: boolean) => void; onCancel: () => void }) {
  const [ok, setOk] = useState(false), [skip, setSkip] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); box.current?.focus({ preventScroll: true }); }, []);
  const act = again ? 'Agree' : provider === 'm365' ? 'Agree and sign in with Microsoft' : provider === 'google' ? 'Agree and sign in with Google' : 'Agree and get the address';
  return (
    <div className="mail-consent stack" ref={box} tabIndex={-1} role="group" aria-label={`What ${PRODUCT} does with your email`}>
      <b>{again ? `Before ${PRODUCT} reads ${again}` : `Before ${PRODUCT} reads any mail`}</b>
      <p className="small">{provider === 'forward' ? MAILCOPY.consentForward : MAILCOPY.consent}</p>
      <p className="small">{MAILCOPY.team}</p>
      <p className="small">{MAILCOPY.report}</p>
      {provider === 'google' && <p className="small">{MAILCOPY.gmail}</p>}
      {provider === 'forward' && <p className="small">{MAILCOPY.forward}</p>}
      <p className="small">How we handle email: <a href="https://serviceroad.ca/privacy" target="_blank" rel="noreferrer">serviceroad.ca/privacy</a></p>
      {!again && provider !== 'forward' && <label className="row small mail-consent-ok"><input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)} /><span>Skip the last 14 days. {PRODUCT} reads only mail that arrives after I connect.</span></label>}
      <label className="row small mail-consent-ok"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /><span>This is my mailbox, or the person whose mailbox it is has read this and said yes.</span></label>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={!ok || busy} onClick={() => onAgree(skip)}>{busy ? 'One moment…' : act}</button><button className="btn sm ghost" disabled={busy} onClick={onCancel}>Not now</button></div>
    </div>
  );
}

/** Shown to an owner before replies go on for one mailbox. */
function SendConsent({ m, busy, onAgree, onCancel }: { m: any; busy: boolean; onAgree: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); box.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="mail-consent stack" ref={box} tabIndex={-1} role="group" aria-label="What turning on replies does">
      <b>Let your team answer email from {m.address}</b>
      <p className="small">{SENDCOPY.what(m.address)}</p><p className="small">{SENDCOPY.person}</p><p className="small">{SENDCOPY.keeps}</p><p className="small">{SENDCOPY.off}</p>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy} onClick={onAgree}>{busy ? 'One moment…' : `Agree and sign in with ${m.provider === 'm365' ? 'Microsoft' : 'Google'}`}</button><button className="btn sm ghost" disabled={busy} onClick={onCancel}>Not now</button></div>
    </div>
  );
}

/** The company's real mailboxes: sign in with Microsoft or Google, or forward from any email system. */
function Mailboxes({ readOnly, fresh, onChange }: { readOnly: string; fresh: number; onChange: () => void }) {
  const { meta } = useMeta(); const owner = meta?.role === 'owner'; const [sendFor, setSendFor] = useState<any>(null);
  const [d, setD] = useState<any>(null); const [busy, setBusy] = useState(''); const [fwd, setFwd] = useState(''); const [asking, setAsking] = useState('');
  const [consent, setConsent] = useState<{ provider: string; id?: string; address?: string } | null>(null);
  const load = () => api('/api/ops/connect/mailboxes').then(r => { setD(r); const f = r.mailboxes?.find((m: any) => m.provider === 'forward'); setFwd(f?.address ?? ''); }).catch(() => setD({ ready: {}, mailboxes: [] }));
  useEffect(() => { load(); }, [fresh]);
  useEffect(() => {
    const q = new URLSearchParams(location.search); const m = q.get('mail');
    if (m) { (MAILBAD.has(m) ? toastErr : toast)(MAILMSG[m] ?? 'Done.'); history.replaceState(null, '', location.pathname); }
  }, []);
  async function start(p: string, skipOld: boolean) { setBusy(p); try { const r = await api(`/api/ops/connect/mailboxes/${p}/start`, { method: 'POST', json: { agree: MAILCOPY.version, skipOld } }); location.href = r.url; } catch (e: any) { toastErr(e.message); setBusy(''); } }
  async function forward() { setBusy('forward'); try { const r = await api('/api/ops/connect/mailboxes/forward', { method: 'POST', json: { agree: MAILCOPY.version } }); setFwd(r.address); setConsent(null); onChange(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function disconnect(m: any) { setBusy(m.id); try { await api(`/api/ops/connect/mailboxes/${m.id}/disconnect`, { method: 'POST' }); toast(`${m.address} disconnected. Mail already in the inbox stays.`); if (m.provider === 'forward') setFwd(''); setAsking(''); onChange(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function agree(id: string) { setBusy(id); try { await api(`/api/ops/connect/mailboxes/${id}/agree`, { method: 'POST', json: { agree: MAILCOPY.version } }); toast('Agreed. New mail shows in the inbox within a few minutes.'); setConsent(null); onChange(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function repliesOn(m: any) { setBusy(m.id); try { const r = await api(`/api/ops/connect/mailboxes/${m.id}/replies/start`, { method: 'POST', json: { agree: SENDCOPY.version } }); location.href = r.url; } catch (e: any) { toastErr(e.message); setBusy(''); } }
  async function repliesOff(m: any) { setBusy(m.id); try { await api(`/api/ops/connect/mailboxes/${m.id}/replies/off`, { method: 'POST' }); toast(`Replies are off for ${m.address}. ${PRODUCT} still reads it.`); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } }
  async function copy() { try { await navigator.clipboard.writeText(fwd); toast('Address copied.'); } catch { toast('Select the address and copy it.'); } }
  if (!d) return <div className="sheet-b"><Skeleton rows={2} /></div>;
  const r = d.ready ?? {}; const off = !!readOnly || !!busy;
  const why = (p: string) => readOnly || (r[p] ? '' : 'Not set up on this server yet');
  return (
    <div className="sheet-b stack mailboxes" style={{ gap: 12, borderBottom: '1px solid var(--rule)' }}>
      <div className="row wrap" style={{ gap: 8, alignItems: 'baseline' }}><b className="small">Your mailboxes</b><span className="tiny mute">{d.mailboxes.length ? `${d.mailboxes.length} connected` : 'None connected yet.'}</span></div>
      {d.mailboxes.length > 0 && <div className="stack" style={{ gap: 8 }}>{d.mailboxes.map((m: any) => (
        <div key={m.id} className="row wrap mailbox-row" style={{ gap: 8 }}>
          <span className={`pill ${!m.agreed ? 'amber' : m.status === 'live' ? 'green' : 'red'}`}>{!m.agreed ? 'Not being read' : m.status === 'live' ? 'Live' : 'Needs attention'}</span>
          <b className="small" style={{ overflowWrap: 'anywhere' }}>{m.address}</b><span className="tiny mute">{PROVNAME[m.provider]}{!m.agreed ? ` · waiting for someone to read and agree to how ${PRODUCT} handles email` : m.last_sync ? ` · last mail ${new Date(m.last_sync).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : m.provider === 'forward' ? ' · nothing received yet' : ' · first check within 5 minutes'}{m.since ? ` · only mail since ${new Date(m.since).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}{m.error ? ` · ${m.error}` : ''}{m.agreed && m.consent_by ? ` · agreed by ${m.consent_by}, ${new Date(m.consent_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</span>
          <span className="sp" />
          {asking === m.id ? <>
            <span className="tiny">Stop reading this mailbox?</span>
            <button className="btn sm danger" disabled={off} onClick={() => disconnect(m)}>{busy === m.id ? 'Disconnecting…' : 'Disconnect'}</button>
            <button className="btn sm ghost" onClick={() => setAsking('')}>Keep it</button>
          </> : <>
            {!m.agreed && <button className="btn sm" disabled={off} onClick={() => setConsent({ provider: m.provider, id: m.id, address: m.provider === 'forward' ? 'forwarded mail' : m.address })}>Read and agree</button>}
            {m.agreed && m.status !== 'live' && m.provider !== 'forward' && <button className="btn sm" disabled={off || !r[m.provider]} onClick={() => setConsent({ provider: m.provider })}>Reconnect</button>}
            {m.agreed && d.replies?.[m.provider] && owner && (m.replies
              ? <button className="btn sm ghost" disabled={off} onClick={() => repliesOff(m)}>Turn off replies</button>
              : <button className="btn sm ghost" disabled={off} onClick={() => { setConsent(null); setSendFor(m); }}>Turn on replies</button>)}
            <button className="btn sm ghost" disabled={off} onClick={() => setAsking(m.id)}>Disconnect</button>
          </>}
          {m.agreed && d.replies?.[m.provider] && <span className="tiny mute mailbox-replies">{m.replies ? `Replies on: your team can answer this mailbox’s email from the Inbox. Turned on by ${m.send_by}, ${new Date(m.send_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}.` : owner ? `Replies off: ${PRODUCT} only reads this mailbox.` : `Replies off: ${PRODUCT} only reads this mailbox. An owner can turn them on.`}</span>}
        </div>))}</div>}
      {sendFor && <SendConsent key={sendFor.id} m={sendFor} busy={!!busy} onCancel={() => setSendFor(null)} onAgree={() => repliesOn(sendFor)} />}
      {consent ? <MailConsent key={consent.id ?? consent.provider} provider={consent.provider} again={consent.id ? consent.address : undefined} busy={!!busy} onCancel={() => setConsent(null)}
        onAgree={skipOld => consent.id ? agree(consent.id) : consent.provider === 'forward' ? forward() : start(consent.provider, skipOld)} />
        : <p className="small" style={{ margin: 0 }}>{PRODUCT} only reads a mailbox after you have seen what it reads and agreed. {d.replies?.google || d.replies?.m365 ? 'It never deletes or changes anything there, and it sends a reply only when an owner has turned replies on and a person presses Send.' : 'It never sends, deletes or changes anything there.'}</p>}
      <div className="mail-ways">
        {([['m365', 'Outlook / Microsoft 365', 'Sign in with the company’s Microsoft account.'], ['google', 'Gmail / Google Workspace', 'Sign in with the company’s Google account.']] as const).map(([p, label, line]) => (
          <div key={p} className="mail-way">
            <b className="small">{label}</b><span className="tiny mute">{line}</span>
            <button className="btn sm" disabled={off || !r[p]} onClick={() => setConsent({ provider: p })}>{busy === p ? (p === 'm365' ? 'Opening Microsoft…' : 'Opening Google…') : `Connect ${PROVNAME[p]}`}</button>
            {why(p) && <span className="tiny mute">{why(p)}</span>}
          </div>))}
        <div className="mail-way">
          <b className="small">Forward from any email</b><span className="tiny mute">A private address only this company’s mail goes to.</span>
          {!fwd && <button className="btn sm" disabled={off || !r.forward} onClick={() => setConsent({ provider: 'forward' })}>{busy === 'forward' ? 'Making it…' : 'Get a forwarding address'}</button>}
          {!fwd && why('forward') && <span className="tiny mute">{why('forward')}</span>}
          {fwd && <div className="row wrap" style={{ gap: 6 }}><b className="mono small" style={{ userSelect: 'all', wordBreak: 'break-all' }}>{fwd}</b><button className="btn sm ghost" onClick={copy}>Copy</button></div>}
        </div>
      </div>
      {fwd && <details className="small"><summary>How to forward to it</summary><dl className="stack" style={{ gap: 6, margin: '8px 0 0' }}>{FWDSTEPS.map(([k, v]) => <div key={k}><dt><b>{k}</b></dt><dd className="mute" style={{ margin: 0 }}>{v}</dd></div>)}</dl><p className="tiny mute" style={{ margin: '8px 0 0' }}>Anything sent to this address lands in this company’s inbox. Keep it private; Disconnect retires it.</p></details>}
      {r.google && <div className="tiny mute">{MAILCOPY.gmailTesting}</div>}
    </div>
  );
}

const REPLY: Record<string, [string, string]> = { sent: ['Sent', 'green'], failed: ['Not sent', 'red'], unknown: ['May not have gone', 'amber'], sending: ['Sending', 'amber'] };
/** Answer one email: write it or start from an AI draft, then press Send. Shows only for a mailbox whose owner turned replies on. */
function ReplyBox({ m, open, setOpen, onSent }: { m: any; open: boolean; setOpen: (o: boolean) => void; onSent: () => void }) {
  const [text, setText] = useState(''), [say, setSay] = useState(''), [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [unsure, setUnsure] = useState(false);
  const id = useRef(crypto.randomUUID()), box = useRef<HTMLTextAreaElement>(null), going = useRef(false);
  const past = m.replies ?? [], r = m.reply;
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  async function draft() {
    if (busy) return; setBusy('draft'); setErr('');
    try { const d = await api(`/api/ops/connect/inbox/${m.id}/draft`, { method: 'POST', json: { say: say || text } }); setText(d.text); setAi(true); } catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  }
  async function send() {
    if (going.current || !text.trim()) return; going.current = true; setBusy('send'); setErr('');
    try {
      const d = await api(`/api/ops/connect/inbox/${m.id}/reply`, { method: 'POST', json: { id: id.current, text, to: r.to, ai } });
      if (d.reply.status === 'sent') { toast(`Sent to ${d.reply.to_addr}.`); setText(''); setSay(''); setAi(false); setOpen(false); id.current = crypto.randomUUID(); onSent(); }
      // The words stay. A new attempt is a new reply; the same id would only bring this answer back.
      else { setErr(d.reply.error || 'It did not go.'); setUnsure(d.reply.status === 'unknown'); id.current = crypto.randomUUID(); onSent(); }
    } catch (e: any) { setErr(e.message); } finally { going.current = false; setBusy(''); }
  }
  return (
    <div className="stack mail-reply" style={{ gap: 10 }}>
      {past.map((p: any) => <div key={p.id} className="mail-sent">
        <div className="row wrap" style={{ gap: 6 }}><span className={`pill ${REPLY[p.status]?.[1] ?? ''}`}>{REPLY[p.status]?.[0] ?? p.status}</span><b className="small">{p.sent_by}</b><span className="tiny mute">to {p.to_addr} · {new Date(p.created_at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></div>
        <div className="small mail-sent-b">{p.body}</div>{p.error && <div className="tiny" style={{ color: p.status === 'failed' ? 'var(--red)' : 'var(--ink-2)' }}>{p.error}</div>}
      </div>)}
      {r && (r.why ? <p className="tiny mute" style={{ margin: 0 }}>{r.why}</p> : !open ? <div><button className="btn ghost sm" onClick={() => setOpen(true)}>{past.some((p: any) => p.status === 'sent') ? 'Reply again' : 'Reply'}</button></div> : <div className="mail-write stack" style={{ gap: 10 }}>
        <div className="tiny mail-who"><span className="mute">To</span> <b>{r.to.join(', ')}</b><br /><span className="mute">From</span> <b>{r.from}</b></div>
        {r.elsewhere && <p className="small mail-elsewhere">This goes to a different address than the one that sent the email ({m.from_addr}). If you didn’t expect that, check with them by phone first.</p>}
        <div className="row wrap mail-ask" style={{ gap: 8 }}><input className="input" aria-label="What to tell them (optional)" placeholder="What to tell them, e.g. yes, Thursday 7 am" maxLength={100000} value={say} onChange={e => setSay(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); draft(); } }} /><button className="btn ghost sm" disabled={!!busy} onClick={draft}>{busy === 'draft' ? 'Drafting…' : ai ? 'Draft again' : 'Draft with AI'}</button></div>
        <textarea ref={box} className="input" rows={11} aria-label="Your reply" placeholder="Write your reply" maxLength={100000} value={text} disabled={busy === 'draft'} onChange={e => setText(e.target.value)} />
        {err && <p className="small mail-err" role="alert">{err}</p>}
        <div className="row wrap" style={{ gap: 8 }}><button className="btn" disabled={!!busy || !text.trim()} onClick={send}>{busy === 'send' ? 'Sending…' : unsure ? 'Send it again' : 'Send reply'}</button><button className="btn ghost" disabled={!!busy} onClick={() => setOpen(false)}>Close</button><span className="tiny mute">{ai ? 'Read it before you send it. Their email goes underneath.' : 'Their email goes underneath.'}</span></div>
      </div>)}
    </div>
  );
}

const CAT: Record<string, [string, string]> = { request: ['Work request', 'blue'], complaint: ['Complaint', 'red'], invoice: ['Invoice', ''], quote: ['Quote request', 'green'], ticket: ['Work order / paperwork', ''], schedule: ['Schedule change', 'amber'], safety: ['Safety', 'red'], other: ['Other', ''] };
export function Inbox() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [f, setF] = useState('open');
  const [sel, setSel] = useState<any>(null);
  const [jobFrom, setJobFrom] = useState<any>(null);
  const [rules, setRules] = useState(false);
  const [writing, setWriting] = useState(false); useEffect(() => { setWriting(false); }, [sel?.id]); // Send is the one main button while a reply is open
  // /inbox?open=<id>: a report or a notice opens the one email it names.
  const load = (keep?: string) => api('/api/ops/connect/inbox').then(r => {
    setD(r); if (keep) setSel((s: any) => s?.id === keep ? r.messages.find((x: any) => x.id === keep) ?? s : s);
    const id = new URLSearchParams(location.search).get('open'); if (!id) return;
    history.replaceState(null, '', location.pathname);
    const m = r.messages.find((x: any) => x.id === id); if (m) setSel(m); else toast('That email is no longer in the inbox.');
  }).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!meta) return null;
  const list = (d?.messages ?? []).filter((m: any) => f === 'all' ? true : f === 'open' ? m.state !== 'done' : f === 'urgent' ? m.urgency === 'urgent' && m.state !== 'done' : f === 'reply' ? m.needs_reply && m.state !== 'done' : m.category === f);
  async function done(m: any) { await api(`/api/ops/connect/inbox/${m.id}`, { method: 'PATCH', json: { state: m.state === 'done' ? 'new' : 'done' } }); setSel(null); load(); }
  return (
    <>
      <div className="head"><div><h1>Inbox</h1></div><div className="row"><button className="btn ghost sm" onClick={() => setRules(true)}>Forwarding rules</button><Link to="/connections" className="btn ghost sm">Connections</Link></div></div>
      {rules && <RulesPanel onClose={() => setRules(false)} onSaved={() => load()} />}
      {d && d.messages.length === 0 && <div className="sheet empty">No email connected yet. <Link to="/connections"><b>Connect Microsoft 365 or Gmail, or try it on demo data</b></Link>.</div>}
      {d && d.messages.length > 0 && <>
        <div className="kpis">
          <div className="kpi"><b>{d.stats.open}</b><span>open</span></div>
          <div className={`kpi ${d.stats.urgent ? 'red' : ''}`}><b>{d.stats.urgent}</b><span>urgent</span></div>
          <div className={`kpi ${d.stats.needsReply ? 'amber' : ''}`}><b>{d.stats.needsReply}</b><span>need a reply</span></div>
          <div className="kpi"><b>{d.stats.requests}</b><span>work requests</span></div>
          <div className="kpi"><b>${Math.round(d.stats.invoices).toLocaleString('en-CA')}</b><span>in invoices received</span></div>
        </div>
        <div className="filters">{[['open', 'Open'], ['urgent', 'Urgent'], ['reply', 'Needs reply'], ['request', 'Requests'], ['quote', 'Quotes'], ['complaint', 'Complaints'], ['safety', 'Safety'], ['invoice', 'Invoices'], ['all', 'All']].map(([k, l]) => <button key={k} className={`fchip ${f === k ? 'on' : ''}`} onClick={() => setF(k)}>{l}</button>)}</div>
        <div className="sheet">
          {list.length === 0 ? <div className="empty small">Nothing here.</div> : list.map((m: any) => (
            <div key={m.id} className={`mail ${m.state === 'done' ? 'done' : ''} ${m.urgency}`} onClick={() => setSel(m)}>
              <div className="row"><b className="small">{m.from_name || m.from_addr}</b>{m.urgency === 'urgent' && <span className="pill red">Urgent</span>}<span className={`pill ${CAT[m.category]?.[1]}`}>{CAT[m.category]?.[0]}</span>{m.needs_reply ? <span className="pill amber">Reply</span> : null}<span className="sp" /><span className="tiny mute">{new Date(m.received_at).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
              <div className="small" style={{ fontWeight: 600 }}>{m.subject}</div>
              <div className="small mute">{m.summary}</div>
              <div className="tiny" style={{ marginTop: 3 }}>{m.routed_to && m.routed_to !== '-' && <span className="mail-tag fwd">Forwarded to {m.routed_to}</span>}{m.draft_id && <span className="mail-tag fwd">{m.draft_status === 'review' ? 'Job draft in Capture' : m.draft_status === 'applied' ? 'Booked from Capture' : 'Draft discarded'}</span>}{m.customer && <span className="mail-tag">{m.customer}</span>}{m.job_number && <span className="mail-tag">{m.job_number}</span>}{m.amount ? <span className="mail-tag">${Number(m.amount).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> : null}{m.action && <span style={{ color: 'var(--ink-2)' }}>→ {m.action}</span>}</div>
            </div>
          ))}
        </div>
      </>}
      {sel && <>
        <div className="panel-back" onClick={() => setSel(null)} />
        <div className="panel">
          <div className="panel-h"><div><div className="eyebrow">{CAT[sel.category]?.[0]} · {sel.mailbox}</div><h2>{sel.subject}</h2><div className="small mute">{sel.from_name} &lt;{sel.from_addr}&gt; · {new Date(sel.received_at).toLocaleString('en-CA')}</div></div><button className="x" onClick={() => setSel(null)}>×</button></div>
          <div className="panel-b">
            <div className="cf ok"><i /><span><b>{sel.summary}</b>{sel.action && <><br />Next: {sel.action}</>}</span></div>
            <div className="row wrap">{sel.customer_id && <Link to={`/customers/${sel.customer_id}`} className="btn ghost sm">{sel.customer}</Link>}{sel.job_id && <Link to={`/jobs/${sel.job_id}`} className="btn ghost sm">{sel.job_number}</Link>}</div>
            <div className="mail-body">{sel.body}</div>
            {(sel.reply || sel.replies?.length > 0) && <ReplyBox key={sel.id} m={sel} open={writing} setOpen={setWriting} onSent={() => load(sel.id)} />}
          </div>
          <div className="panel-f">
            {sel.draft_id && sel.draft_status === 'review' && can(meta, 'jobs.write') ? <Link to={`/capture?open=${sel.draft_id}`} className={`btn ${writing ? 'ghost' : ''}`}>Check the job draft</Link> : (sel.category === 'request' || sel.category === 'safety' || sel.category === 'quote') && can(meta, 'jobs.write') && <button className={`btn ${writing ? 'ghost' : ''}`} onClick={() => setJobFrom(sel)}>Create job from this</button>}
            <span className="sp" /><button className="btn ghost" onClick={() => done(sel)}>{sel.state === 'done' ? 'Reopen' : 'Mark handled'}</button>
          </div>
        </div>
      </>}
      {jobFrom && <JobForm date={meta.today} customerId={jobFrom.customer_id ?? undefined} prefill={{ title: jobFrom.subject.replace(/^(re|fw|fwd):\s*/i, '').replace(/^urgent:\s*/i, ''), scope: `${jobFrom.summary}\n\nFrom ${jobFrom.from_name}: ${jobFrom.body.slice(0, 600)}`, priority: jobFrom.urgency === 'urgent' ? 'urgent' : 'normal' }}
        onClose={() => setJobFrom(null)} onSaved={async (id) => { await api(`/api/ops/connect/inbox/${jobFrom.id}`, { method: 'PATCH', json: { state: 'done', job_id: id } }); setJobFrom(null); setSel(null); go(`/jobs/${id}`); }} />}
    </>
  );
}

// Money going out is one screen with two tabs (Rylee, 2026-12-06): card and fuel charges, and supplier invoices and receipts.
export function Spend() {
  const [tab, setTab] = useState<'cards' | 'costs'>(() => new URLSearchParams(location.search).get('tab') === 'costs' ? 'costs' : 'cards');
  const pick = (k: 'cards' | 'costs') => { setTab(k); history.replaceState(null, '', k === 'costs' ? '/spend?tab=costs' : '/spend'); };
  return (
    <>
      <div className="head"><div><h1>Spend</h1><p>Money going out: card and fuel charges, and supplier invoices and receipts.</p></div><div className="row"><Link to="/capture" className="btn ghost sm">Scan an invoice</Link><Link to="/connections" className="btn ghost sm">Connections</Link></div></div>
      <div className="seg" role="tablist" style={{ marginBottom: 14 }}><button role="tab" aria-selected={tab === 'cards'} className={tab === 'cards' ? 'on' : ''} onClick={() => pick('cards')}>Cards and fuel</button><button role="tab" aria-selected={tab === 'costs'} className={tab === 'costs' ? 'on' : ''} onClick={() => pick('costs')}>Supplier costs</button></div>
      {tab === 'cards' ? <CardSpend /> : <Costs embedded />}
    </>
  );
}
function CardSpend() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [view, setView] = useState<'review' | 'person' | 'unit' | 'job' | 'all'>('review');
  const load = () => api('/api/ops/connect/spend').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!meta) return null;
  async function review(x: any, state: string) { const note = state === 'query' ? prompt('What do you want to ask them?') ?? '' : ''; await api(`/api/ops/connect/spend/${x.id}`, { method: 'PATCH', json: { review: state, note } }); load(); }
  const $ = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const flagged = (d?.transactions ?? []).filter((x: any) => x.flags.length && x.review === 'open');
  const group = view === 'person' ? d?.byPerson : view === 'unit' ? d?.byUnit : view === 'job' ? d?.byJob : null;
  return (
    <>
      {d && d.transactions.length === 0 && <div className="sheet empty">No card data yet. <Link to="/connections"><b>Upload a fuel card or bank statement, or try it on demo data</b></Link>.</div>}
      {d && d.transactions.length > 0 && <>
        <div className="kpis">
          <div className="kpi"><b>{$(d.totals.total).replace(/\.\d+$/, '')}</b><span>last 30 days</span></div>
          <div className="kpi"><b>{$(d.totals.fuel).replace(/\.\d+$/, '')}</b><span>fuel · {d.totals.litres.toLocaleString('en-CA')} L</span></div>
          <div className={`kpi ${d.totals.flagged ? 'red' : 'green'}`}><b>{d.totals.flagged}</b><span>to review</span></div>
          <div className="kpi"><b>{d.totals.matchedToJob}%</b><span>matched to a job</span></div>
        </div>
        <div className="filters"><div className="seg">{([['review', `To review · ${flagged.length}`], ['person', 'By person'], ['unit', 'By vehicle'], ['job', 'By job'], ['all', 'All charges']] as const).map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div></div>
        {view === 'review' && <div className="sheet">{flagged.length === 0 ? <div className="empty small">Nothing to review. Every charge matches the board.</div> : flagged.map((x: any) => (
          <div key={x.id} className="mail urgent">
            <div className="row"><b>{$(x.amount)}</b><span className="small">{x.merchant}{x.city ? `, ${x.city}` : ''}</span><span className="sp" /><span className="tiny mute">{dayLabel(x.posted_at.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' })} {x.posted_at.slice(11)}</span></div>
            <div className="small">{x.person ?? <span style={{ color: 'var(--red)' }}>Unknown cardholder ({x.cardholder || `card ${x.card}`})</span>}{x.unit_no ? ` · ${x.unit_no}` : ''}{x.litres ? ` · ${Math.round(x.litres)} L` : ''}{x.job_number ? ` · ${x.job_number}` : ''}</div>
            <div className="tiny" style={{ color: 'var(--red)', fontWeight: 600 }}>{x.flags.join(' · ')}</div>
            <div className="row" style={{ marginTop: 6 }}><button className="btn sm ghost" onClick={() => review(x, 'ok')}>Looks fine</button><button className="btn sm ghost" onClick={() => review(x, 'query')}>Ask them about it</button>{x.person_id && <Link to={`/people/${x.person_id}`} className="small mute">Their record</Link>}</div>
          </div>))}</div>}
        {group && <div className="sheet scroll-x"><table className="log"><thead><tr><th>{view === 'person' ? 'Person' : view === 'unit' ? cap(vw().vehicle) : 'Job'}</th><th className="n">Charges</th><th className="n">Fuel</th><th className="n">Litres</th><th className="n">Total</th><th className="n">To review</th></tr></thead>
          <tbody>{group.map((g: any) => <tr key={g.key}><td><b>{g.key}</b></td><td className="n">{g.n}</td><td className="n">{$(g.fuel)}</td><td className="n">{g.litres || '—'}</td><td className="n"><b>{$(g.total)}</b></td><td className="n">{g.flagged ? <span className="pill red">{g.flagged}</span> : ''}</td></tr>)}</tbody></table></div>}
        {view === 'all' && <div className="sheet scroll-x"><table className="log"><thead><tr><th>When</th><th>Who / vehicle</th><th>Merchant</th><th>Job</th><th className="n">Litres</th><th className="n">Amount</th></tr></thead>
          <tbody>{d.transactions.map((x: any) => <tr key={x.id} className={x.job_id ? 'click' : ''} onClick={() => x.job_id && go(`/jobs/${x.job_id}`)}><td className="small">{x.posted_at.replace('T', ' ')}</td><td className="small">{x.person ?? x.cardholder}<div className="tiny mute">{x.unit_no ?? ''} · card {x.card}</div></td><td className="small">{x.merchant}<div className="tiny mute">{x.category}</div></td><td className="small">{x.job_number ?? '—'}</td><td className="n small">{x.litres ? Math.round(x.litres) : ''}</td><td className="n">{$(x.amount)}{x.flags.length ? <span className="dot" style={{ background: x.review === 'open' ? 'var(--red)' : 'var(--faint)', marginLeft: 6 }} /> : null}</td></tr>)}</tbody></table></div>}
        <p className="tiny faint" style={{ marginTop: 8 }}>Checks: card not assigned to anyone, no work booked that day, purchases before 5 AM or after 10 PM, more litres than the vehicle's tank, two fills within 3 hours, merchants that look personal, and single charges over $1,500.</p>
      </>}
    </>
  );
}

const CATS: [string, string][] = [['', 'Any kind'], ['safety', 'Safety'], ['request', 'Work request'], ['schedule', 'Schedule change'], ['complaint', 'Complaint'], ['invoice', 'Invoice'], ['quote', 'Quote request'], ['ticket', 'Work order / paperwork']];
function RulesPanel({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null);
  const [f, setF] = useState({ name: '', match_category: '', match_urgency: '', match_text: '', forward_role: 'dispatcher', forward_person: '', email_copy: false });
  const load = () => api('/api/ops/connect/rules').then(setD);
  useEffect(() => { load(); }, []);
  const write = can(meta, 'connect');
  async function add() { try { const r = await api('/api/ops/connect/rules', { method: 'POST', json: f }); toast(`Rule saved. ${r.routed} emails forwarded.`); setF({ ...f, name: '', match_text: '' }); load(); onSaved(); } catch (e: any) { toastErr(e.message); } }
  async function toggle(r: any, k: string) { await api(`/api/ops/connect/rules/${r.id}`, { method: 'PATCH', json: { [k]: !r[k] } }); load(); }
  async function del(r: any) { await api(`/api/ops/connect/rules/${r.id}`, { method: 'DELETE' }); load(); }
  const who = (r: any) => r.forward_person ? d?.people.find((p: any) => p.id === r.forward_person)?.name : ({ owner: 'Owner', dispatcher: 'Schedulers', office: 'Office', sales: 'Sales' } as any)[r.forward_role];
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel" style={{ width: 560 }}>
        <div className="panel-h"><div><div className="eyebrow">Inbox</div><h2>Forwarding rules</h2><div className="tiny mute">After the AI sorts each email, these rules send it to the right people: in the app and as a phone notification, plus an email copy if you tick it.</div></div><button className="x" onClick={onClose}>×</button></div>
        <div className="panel-b">
          {!d ? <div className="skeleton" /> : d.rules.map((r: any) => (
            <div key={r.id} className={`rule ${r.active ? '' : 'off'}`}>
              <div style={{ flex: 1 }}><b className="small">{r.name}</b><div className="tiny mute">{[CATS.find(c => c[0] === r.match_category)?.[1] ?? 'Any kind', r.match_urgency === 'urgent' ? 'urgent only' : '', r.match_text ? `mentions “${r.match_text}”` : ''].filter(Boolean).join(' · ')} → <b>{who(r)}</b>{r.email_copy ? ' · + email copy' : ''}</div></div>
              {write && <><label className="row tiny"><input type="checkbox" checked={!!r.active} onChange={() => toggle(r, 'active')} /> On</label><button className="x" style={{ fontSize: 16, margin: 0 }} onClick={() => del(r)}>×</button></>}
            </div>
          ))}
          {write && <div className="sheet sheet-b stack" style={{ gap: 8 }}>
            <div className="eyebrow">New rule</div>
            <input className="input" placeholder="Name, e.g. Anything from Silverberry to Dana" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
            <div className="two"><select className="select" value={f.match_category} onChange={e => setF({ ...f, match_category: e.target.value })}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select className="select" value={f.match_urgency} onChange={e => setF({ ...f, match_urgency: e.target.value })}><option value="">Any urgency</option><option value="urgent">Urgent only</option></select></div>
            <input className="input" placeholder="Only if it mentions… (optional, e.g. a customer or address)" value={f.match_text} onChange={e => setF({ ...f, match_text: e.target.value })} />
            <div className="two"><select className="select" value={f.forward_person ? 'person' : f.forward_role} onChange={e => setF({ ...f, forward_role: e.target.value === 'person' ? '' : e.target.value, forward_person: e.target.value === 'person' ? (d?.people[0]?.id ?? '') : '' })}><option value="dispatcher">To schedulers</option><option value="owner">To the owner</option><option value="office">To the office</option><option value="sales">To sales</option><option value="person">To a person…</option></select>
              {f.forward_person ? <select className="select" value={f.forward_person} onChange={e => setF({ ...f, forward_person: e.target.value })}>{d?.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select> : <label className="row small"><input type="checkbox" checked={f.email_copy} onChange={e => setF({ ...f, email_copy: e.target.checked })} /> Also send an email copy</label>}</div>
            <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={add} disabled={!f.name}>Save rule</button>
          </div>}
        </div>
      </div>
    </>
  );
}

/** Where Ask and the company's built tools may search the web (worker/src/web.ts webScope). Owner picks; everyone else sees it. */
const WEB_MODES: { id: 'open' | 'sites' | 'ask' | 'off'; label: string; about: string }[] = [
  { id: 'open', label: 'The whole web', about: `${AGENT} looks things up wherever the answer is, and shows the pages it used.` },
  { id: 'sites', label: 'Only these sites', about: `${AGENT} searches just the sites you list, like a supplier, a regulator or your own site.` },
  { id: 'ask', label: 'Ask me first', about: `${AGENT} says what it wants to look up, and searches only when someone presses Search the web. Built tools stay off the web.` },
  { id: 'off', label: 'Off', about: `No web searches, in ${AGENT} or in built tools.` },
];
function WebSearchSheet({ readOnly }: { readOnly: string }) {
  const { meta, reload } = useMeta(), was = (meta?.settings as any)?.webSearch ?? {}, owner = meta?.role === 'owner' && !readOnly;
  const [mode, setMode] = useState<string>(was.mode ?? 'open'), [sites, setSites] = useState<string>((was.sites ?? []).join('\n')), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (!meta || meta.role === 'customer') return null;
  const list = sites.split(/[\s,]+/).map(x => x.trim()).filter(Boolean), same = mode === (was.mode ?? 'open') && list.join(' ') === (was.sites ?? []).join(' ');
  async function save() {
    setBusy(true); setErr('');
    try { await api('/api/ops/settings', { method: 'PATCH', json: { webSearch: { mode, sites: mode === 'sites' ? list : [] } } }); reload(); toast(`Saved. ${AGENT} uses it from the next question.`); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><div><h2>Web search</h2><div className="tiny mute">Where {AGENT} and the tools you build may look things up. It only ever sends the short question, never your records.</div></div></div>
      <div className="sheet-b stack" style={{ gap: 10 }}>
        <div role="radiogroup" aria-label={`Where ${AGENT} may search`} className="stack" style={{ gap: 6 }}>
          {WEB_MODES.map(m => <label key={m.id} className="row small" style={{ alignItems: 'flex-start', gap: 8, cursor: owner ? 'pointer' : 'default' }}>
            <input type="radio" name="web-mode" value={m.id} checked={mode === m.id} disabled={!owner || busy} onChange={() => setMode(m.id)} style={{ marginTop: 3 }} />
            <span><b>{m.label}</b><span className="mute"> · {m.about}</span></span></label>)}
        </div>
        {mode === 'sites' && <div className="field"><label htmlFor="web-sites">Sites, one a line</label><textarea id="web-sites" className="input mono" rows={4} placeholder={'supplier.com\nregulator.gov/rules'} value={sites} disabled={!owner || busy} onChange={e => setSites(e.target.value)} /><span className="tiny mute">A site covers its pages: supplier.com also searches parts.supplier.com/catalog.</span></div>}
        {err && <div className="prop-block small" role="alert">{err}</div>}
        {owner ? <div><button className="btn sm" disabled={busy || same || (mode === 'sites' && !list.length)} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></div> : <p className="tiny mute" style={{ margin: 0 }}>{readOnly || 'An owner picks this.'}</p>}
      </div>
    </div>
  );
}
