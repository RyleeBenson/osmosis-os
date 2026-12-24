// What the company already uses (worker/src/ops/tools.ts): each tool with what can really be done with it today.
// Shown in the setup assistant's chat and side panel, and on Connections. Connect keeps it in sync (email only, after the
// consent step), bring over once opens the import panel, build has Ask set up the closest thing that works today, and ask
// only tells Service Road a live connection is wanted: nothing waits on it.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { openAsk } from '../ask';
import { toast, toastErr } from '../ui';
import { MAILCOPY, MailConsent } from './Connect';
import { ImportPanel, type Kind } from './Import';
import { Feeds } from './Calendar';
import { LinkInline, openLink } from './LinkTools';
import { signInWindow } from '../linkin';
import { PRODUCT } from '../../../worker/src/brand';

export interface Way { /** For build: what it asks Ask to do. */ say?: string; key: 'link' | 'find' | 'build' | 'connect' | 'forward' | 'import' | 'feed' | 'open' | 'ask'; label: string; text: string; provider?: string; lists?: Kind[]; to?: string; off?: string; needs?: 'key' | 'app'; pages?: { name: string; address: string }[] }
export interface Tool { id: string; name: string; kind: string; kindLabel: string; use: string; plan: string; done: Record<string, { note: string; at: string }>; state: string; tone: string; ways: Way[]; listed?: boolean }

export function ToolsList({ tools, onTools, inSetup, readOnly = '', onImported, onMail, inAsk, go, ask }: { ask?: (q?: string) => void; tools: Tool[]; onTools: (t: Tool[]) => void; inSetup?: boolean; inAsk?: boolean; go?: (to: string) => void; readOnly?: string; onImported?: () => void; onMail?: () => void }) {
  const [open, setOpen] = useState<string | null>(() => tools.find(t => t.tone === 'amber')?.id ?? null);
  const [busy, setBusy] = useState('');
  const [consent, setConsent] = useState<{ tool: string; provider: string } | null>(null);
  const [fwd, setFwd] = useState<Record<string, string>>({});
  const [bring, setBring] = useState<{ tool: Tool; way: Way } | null>(null);
  const [feed, setFeed] = useState<Tool | null>(null);
  const [name, setName] = useState('');
  const [drop, setDrop] = useState('');
  // Linking happens in the card that offered it (setup, Ask): the sign-in opens in its own small window.
  const [linking, setLinking] = useState<Record<string, { started?: ReturnType<typeof openLink>; form?: boolean }>>({});
  const here = !!inAsk || !!inSetup;
  const run = async (key: string, fn: () => Promise<void>) => { if (busy) return; setBusy(key); try { await fn(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); } };
  const put = async (method: string, path: string, json?: unknown) => { const r = await api(`/api/ops/tools${path}`, { method, ...(json === undefined ? {} : { json }) }); onTools(r.tools); return r.tools as Tool[]; };
  const refresh = () => api('/api/ops/tools').then(r => onTools(r.tools)).catch(() => {});

  const add = () => run('add', async () => {
    const before = new Set(tools.map(t => t.id)); const list = await put('POST', '', { name }); setName('');
    setOpen(list.find(t => !before.has(t.id))?.id ?? null);
  });
  const agree = (skipOld: boolean) => run('connect', async () => {
    const { tool, provider } = consent!;
    if (provider === 'forward') { const r = await api('/api/ops/connect/mailboxes/forward', { method: 'POST', json: { agree: MAILCOPY.version } }); setFwd(x => ({ ...x, [tool]: r.address })); setConsent(null); await refresh(); onMail?.(); return; }
    const w = signInWindow(async () => (await api(`/api/ops/connect/mailboxes/${provider}/start${inSetup ? '?from=setup' : ''}`, { method: 'POST', json: { agree: MAILCOPY.version, skipOld } })).url);
    setMailWait({ tool, w });
    const back = await w.result.finally(() => setMailWait(null));
    if (back) { (back.mail === 'connected' ? toast : toastErr)(back.mail === 'connected' ? 'Mailbox connected. New mail shows in the Inbox within 5 minutes.' : back.mail === 'declined' ? 'Sign-in was cancelled. Nothing was connected.' : 'The mailbox was not connected. Try again.'); setConsent(null); await refresh(); onMail?.(); onImported?.(); }
  });
  const [mailWait, setMailWait] = useState<{ tool: string; w: ReturnType<typeof signInWindow> } | null>(null);
  // Ask shows tools that may not be on the company's list yet: pressing something on one puts it there first.
  const listed = async (t: Tool) => { if (t.listed === false) await put('POST', '', { name: t.name, kind: t.kind }); };
  async function act(t: Tool, w: Way) {
    if (w.key === 'build' || w.key === 'find') return (ask ?? openAsk)(w.say);
    if (w.key === 'link' && w.to && !here) { location.href = w.to; return; }
    if (w.key === 'link' && here) {
      // Already linked: its card opens right here. Not yet: the sign-in window opens on this press.
      if (w.to || w.needs) { if (t.listed === false) await listed(t).catch(() => {}); setLinking(x => ({ ...x, [t.id]: { form: !w.to } })); return; }
      const started = openLink(t.id); setLinking(x => ({ ...x, [t.id]: { started } }));
      if (t.listed === false) listed(t).catch(() => {});
      return;
    }
    if (t.listed === false) { let ok = false; await run(`${t.id}:${w.key}`, async () => { await listed(t); ok = true; }); if (!ok) return; }
    if (w.key === 'link') return run(`${t.id}:link`, async () => {
      const r = await api('/api/ops/outside', { method: 'POST', json: { known: t.id } }).catch((e: any) => { if (e.status === 409) return { to: `/connections?link=${t.id}` }; throw e; });
      location.href = r.go ?? r.to ?? `/connections?outside=${r.id}`;
    });
    if (w.key === 'connect' || w.key === 'forward') return setConsent({ tool: t.id, provider: w.provider! });
    if (w.key === 'import') return setBring({ tool: t, way: w });
    if (w.key === 'feed') return setFeed(t);
    if (w.key === 'ask') return run(`${t.id}:ask`, async () => { await put('POST', `/${t.id}/ask`); toast(`Noted. ${t.name} is on the list of what to connect next.`); });
  }
  const copy = async (v: string) => { try { await navigator.clipboard.writeText(v); toast('Address copied.'); } catch { toast('Copying is blocked here. Select the address and copy it.'); } };

  return (
    <div className="tools">
      {tools.map(t => {
        const on = open === t.id;
        return (
          <section key={t.id} className={`tool ${on ? 'on' : ''}`}>
            <button className="tool-h" aria-expanded={on} aria-controls={`tool-${t.id}`} onClick={() => { setOpen(on ? null : t.id); setConsent(null); setDrop(''); }}>
              <span className="tool-n"><b>{t.name}</b><span className="tiny mute">{t.use ? `${t.kindLabel}: ${t.use}` : t.kindLabel}</span></span>
              <span className={`pill ${t.tone}`}>{t.state}</span>
            </button>
            {on && <div className="tool-b" id={`tool-${t.id}`}>
              {consent?.tool === t.id ? <MailConsent provider={consent.provider} busy={busy === 'connect'} onCancel={() => setConsent(null)} onAgree={agree} /> : <>
                {/* Ask isn't on the setup screen, so there the closest version is a button once setup is done. */}
                {t.ways.map(w => {
                  if (inSetup && w.key === 'build') return <p key={w.key} className="small tool-way">No live connection to {t.name} yet. Once setup is done, Ask on any screen sets up the closest thing that works today.</p>;
                  if (inSetup && w.key === 'find') return null;
                  if (here && w.key === 'link' && linking[t.id]) return <div key={w.key} className="tool-way"><LinkInline known={t.id} name={t.name} started={linking[t.id].started} form={linking[t.id].form} onChange={refresh} /></div>;
                  const asked = w.key === 'ask' && !!t.done.ask; const off = !!readOnly || !!w.off || !!busy;
                  return (
                    <div key={w.key} className="tool-way">
                      <p className="small">{w.text}{(w.off || readOnly) && <span className="tool-off"> {w.off || readOnly}</span>}</p>
                      {w.pages?.map(p => <div key={p.address} className="tool-page"><span className="tiny mute">{p.name}</span><div className="row" style={{ gap: 6 }}><input className="input mono" readOnly value={p.address} aria-label={`Address of ${p.name}`} onFocus={e => e.target.select()} /><button className="btn sm" onClick={() => copy(p.address)}>Copy</button></div></div>)}
                      {asked ? <span className="pill blue">On the list</span>
                        : w.key === 'open' ? (off ? <button className="btn sm ghost" disabled>{w.label}</button> : <a className="btn sm ghost" href={w.to} onClick={e => { if (go && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(w.to!); } }}>{w.label}</a>)
                        : <button className={`btn sm ${w.key === 'ask' || w.key === 'forward' ? 'ghost' : ''}`} disabled={off} onClick={() => act(t, w)}>{busy === `${t.id}:${w.key}` ? w.key === 'link' ? 'Opening…' : 'Sending…' : w.key === 'import' && t.done.import ? 'Bring over another list' : w.label}</button>}
                    </div>);
                })}
                {mailWait?.tool === t.id && <div className="link-wait" role="status"><span className="small"><b>Sign in to your mailbox in the window that opened.</b> This card carries on when you’re done.</span><div className="row"><button type="button" className="btn ghost sm" onClick={mailWait.w.reopen}>Open it again</button><button type="button" className="btn ghost sm" onClick={mailWait.w.cancel}>Cancel</button></div></div>}
                {fwd[t.id] && <div className="tool-way"><p className="small">Forward mail to this address:</p><div className="row" style={{ gap: 6 }}><input className="input" readOnly value={fwd[t.id]} aria-label="Your forwarding address" onFocus={e => e.target.select()} /><button className="btn sm ghost" onClick={() => copy(fwd[t.id])}>Copy</button></div></div>}
                {!readOnly && !inAsk && <div className="row wrap tool-f">
                  {t.plan === 'keep' ? <button className="btn ghost sm" disabled={!!busy} onClick={() => run('keep', async () => { await put('PATCH', `/${t.id}`, { plan: '' }); })}>Decide later instead</button>
                    : t.tone === 'amber' && <button className="btn ghost sm" disabled={!!busy} onClick={() => run('keep', async () => { const l = await put('PATCH', `/${t.id}`, { plan: 'keep' }); setOpen(l.find(x => x.tone === 'amber')?.id ?? null); })}>Leave it as is</button>}
                  <span className="sp" />
                  {drop === t.id ? <><span className="tiny mute">Take {t.name} off this list? What it brought into {PRODUCT} stays.</span><button className="btn ghost sm" disabled={!!busy} onClick={() => run('drop', async () => { await put('DELETE', `/${t.id}`); setDrop(''); })}>Take it off</button><button className="btn ghost sm" onClick={() => setDrop('')}>Cancel</button></>
                    : <button className="btn ghost sm" onClick={() => setDrop(t.id)}>We don't use this</button>}
                </div>}
              </>}
            </div>}
          </section>);
      })}
      {!readOnly && !inAsk && <form className="tool-add" onSubmit={e => { e.preventDefault(); if (name.trim()) add(); }}>
        <input className="input" value={name} maxLength={300} placeholder={tools.length ? 'Something else you use' : 'Gmail, QuickBooks, Excel…'} aria-label="Something you use" onChange={e => setName(e.target.value)} />
        <button className="btn sm ghost" disabled={!name.trim() || !!busy}>Add</button>
      </form>}
      {/* Outside the card: a panel inside an animated one is drawn under the page. */}
      {bring && createPortal(<ImportPanel title={bring.tool.name} kinds={bring.way.lists} tool={bring.tool.id} onClose={() => setBring(null)} onDone={() => { refresh(); onImported?.(); }} />, document.body)}
      {feed && createPortal(<Feeds kind="company" label={feed.name} onClose={() => setFeed(null)} onMade={() => { put('POST', `/${feed.id}/feed`).catch(() => {}); }} />, document.body)}
    </div>
  );
}

/** Connections page: the list, loaded on its own. */
export function ToolsSheet({ readOnly, fresh = 0, onMail }: { readOnly: string; fresh?: number; onMail?: () => void }) {
  const [tools, setTools] = useState<Tool[] | null>(null);
  useEffect(() => { api('/api/ops/tools').then(r => setTools(r.tools)).catch(e => { toastErr(e.message); setTools(x => x ?? []); }); }, [fresh]);
  return (
    <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><div><h2>What you already use</h2><div className="tiny mute">Add the software and spreadsheets you run on now. Each one shows what can stay in sync, what can be brought over once, and what can't connect yet.</div></div></div>
      <div className="sheet-b">{tools ? tools.length || !readOnly ? <ToolsList tools={tools} onTools={setTools} readOnly={readOnly} onMail={onMail} /> : <div className="empty small">Nothing listed yet.</div> : <span className="spinner" />}</div>
    </div>
  );
}

/** Ask: the cards for the tools a question was about. Looking changes nothing; each button does what it says. */
export function ConnectCards({ tools, readOnly, go, ask }: { ask?: (q?: string) => void; tools: Tool[]; readOnly: string; go: (to: string) => void }) {
  const [mine, setMine] = useState(tools);
  return <div className="prop" aria-label="Connect what you use">
    <div className="prop-h"><span className="eyebrow">What you can connect</span></div>
    <ToolsList inAsk ask={ask} readOnly={readOnly} go={go} tools={mine} onTools={all => setMine(m => m.map(t => { const x = all.find(a => a.id === t.id); return x ? { ...x, listed: true } : t; }))} />
  </div>;
}
