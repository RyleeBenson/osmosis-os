// The company's own AI key (Rylee, 2026-12-23): the owner's card in Settings, and what the rest of the app shows a free account
// before it has one. Whose AI answers is the server's to decide (worker/src/company-ai.ts, ops/ai-key.ts); this only shows it.
import { useEffect, useState } from 'react';
import { api, when } from './api';
import { useMeta, type Meta } from './ops';
import { Link, toast, toastErr } from './ui';
import { AGENT, PRODUCT } from '../../worker/src/brand';

/** A free account whose owner hasn't added a key: no AI at all, so nothing offers it. */
export const noAi = (meta: Meta | null | undefined) => meta?.ai?.mode === 'none';
/** The AI is a model on this server's own computer: it answers questions, and nothing starts it by itself. */
export const localAi = (meta: Meta | null | undefined) => meta?.ai?.mode === 'local';
const KEY_PAGE: Record<string, string> = { openai: 'https://platform.openai.com/api-keys', anthropic: 'https://platform.claude.com/settings/keys' };

interface Maker { id: string; name: string; site: string; models: string[] }
interface Data { mode: 'ours' | 'own' | 'local' | 'none'; free: boolean; provider: string; problem: string; can: boolean; makers: Maker[]; end?: string; by?: string; at?: string; checked?: string; uses?: string[]; missing?: string[]; model?: string; where?: string; /** the model on this server's computer that answers once the key is gone */ back?: string }

export function AiKeyCard() {
  const { reload } = useMeta();
  const [d, setD] = useState<Data | null>(null), [busy, setBusy] = useState(''), [open, setOpen] = useState(false), [who, setWho] = useState(''), [key, setKey] = useState(''), [err, setErr] = useState(''), [sure, setSure] = useState(false);
  useEffect(() => { api<Data>('/api/ops/ai-key').then(setD).catch(() => setD(null)); }, []);
  if (!d?.can) return null;
  const run = async (what: string, fn: () => Promise<Data>, done: string) => {
    if (busy) return; setBusy(what); setErr('');
    try { const x = await fn(); setD(x); setKey(''); setOpen(false); setSure(false); if (done && !x.problem) toast(done); reload(); }
    catch (e: any) { what === 'save' ? setErr(e.message) : toastErr(e.message); } finally { setBusy(''); }
  };
  const has = d.mode === 'own', here = d.mode === 'local', now = d.makers.find(m => m.id === d.provider), m = d.makers.find(x => x.id === who), form = open || d.mode === 'none';
  return <div className="sheet" id="ai-key">
    <div className="sheet-h"><h2>{here ? 'Your AI' : 'Your AI key'}</h2><span className="sp" /><span className={`pill ${d.problem ? 'red' : has || here ? 'green' : ''}`}>{d.problem ? 'Needs you' : has || here ? 'On' : 'Off'}</span></div>
    <div className="sheet-b stack small">
      {has ? <>
        {d.problem && <p className="err" role="alert" style={{ margin: 0 }}>{d.problem}</p>}
        <p style={{ margin: 0 }}>{AGENT} runs on your {now?.name} account with the key ending <b className="mono">{d.end}</b>. {now?.name} bills you for what it uses. {PRODUCT} adds nothing.</p>
        <p className="mute" style={{ margin: 0 }}>It uses {d.uses?.join(', ')}.{d.missing?.length ? ` Your account can’t use ${d.missing.join(' or ')} yet, so bigger jobs run on the best one it can.` : ''}</p>
        {!d.free && <p style={{ margin: 0 }}>Your plan has AI in it already. Remove the key to use that instead.</p>}
        {!d.free && <p className="mute" style={{ margin: 0 }}>Listening to recordings, writing up calls and the phone assistant still use Service Road’s speech service, which is in your plan.</p>}
        <p className="tiny mute" style={{ margin: 0 }}>Added by {d.by}, {when(d.at!)}{d.checked && d.checked !== d.at ? ` · last checked ${when(d.checked)}` : ''}</p>
      </> : here ? <>
        {d.problem && <p className="err" role="alert" style={{ margin: 0 }}>{d.problem}</p>}
        <p style={{ margin: 0 }}>{AGENT} runs on <b>{d.model}</b> through Ollama at <span className="mono">{d.where}</span>. Questions and records stay between this server and that computer, and nobody bills you for them.</p>
        <p style={{ margin: 0 }}><b>Experimental. What to expect:</b> it answers questions from your records. It is slower and wrong more often than the big AI models (in our test a small one got 12 of 20 questions right), so open the records behind an answer before you act on it.</p>
        <p className="mute" style={{ margin: 0 }}>It can’t go online, read photos or files, set the company up, or make lists, calculators or changes. It stops when that computer is off. For those, add an OpenAI or Anthropic key and {AGENT} uses that instead.</p>
      </> : <p style={{ margin: 0 }}>{d.free ? `Your records, jobs, invoices and files all work without AI. Add a key from OpenAI or Anthropic and ${AGENT} can answer questions, read files and draft things for you.` : `${AGENT} runs on Service Road’s AI, which is in your plan. You can run it on your own OpenAI or Anthropic account instead.`}</p>}
      {form ? <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); if (!who) { setErr('Pick OpenAI or Anthropic.'); return; } run('save', () => api<Data>('/api/ops/ai-key', { method: 'PUT', json: { provider: who, key } }), `${AGENT} is on, with your key.`); }}>
        <div className="seg" role="radiogroup" aria-label="Whose AI" style={{ alignSelf: 'flex-start' }}>{d.makers.map(x => <button key={x.id} type="button" role="radio" aria-checked={who === x.id} className={who === x.id ? 'on' : ''} onClick={() => { setWho(x.id); setErr(''); }}>{x.name}</button>)}</div>
        {m && <p className="mute" style={{ margin: 0 }}>Make a key on <a href={KEY_PAGE[m.id]} target="_blank" rel="noreferrer">{m.site}</a> and add some credit there. {m.id === 'anthropic' ? 'A Claude subscription is separate and can’t be used here.' : 'A ChatGPT subscription is separate and can’t be used here.'}</p>}
        <div className="field"><label htmlFor="ai-key-in">Key</label><input id="ai-key-in" className="input mono" type="password" autoComplete="off" spellCheck={false} placeholder={m?.id === 'anthropic' ? 'sk-ant-…' : 'sk-…'} value={key} onChange={e => { setKey(e.target.value); setErr(''); }} /></div>
        {err && <div className="err" role="alert">{err}</div>}
        <p className="tiny mute" style={{ margin: 0 }}>What {AGENT} reads to answer (records, files, questions) goes to {m?.name ?? 'the one you pick'} under your account and their terms. The key is encrypted, never shown again, and you can remove it any time.</p>
        <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={!!busy || !key.trim()}>{busy === 'save' ? 'Trying the key…' : 'Add key'}</button>{open && <button type="button" className="btn ghost sm" onClick={() => { setOpen(false); setKey(''); setErr(''); }}>Cancel</button>}</div>
      </form> : <div className="row wrap" style={{ gap: 8 }}>
        {(has || here) && <button className="btn sm" disabled={!!busy} onClick={() => run('check', () => api<Data>('/api/ops/ai-key/check', { method: 'POST' }), here ? 'It is there and ready.' : 'The key works.')}>{busy === 'check' ? 'Checking…' : 'Check again'}</button>}
        <button className="btn ghost sm" disabled={!!busy} onClick={() => { setWho(d.provider); setOpen(true); setSure(false); }}>{has ? 'Replace key' : 'Use your own key'}</button>
        {has && !sure && <button className="btn ghost sm danger-t" disabled={!!busy} onClick={() => setSure(true)}>Remove key</button>}
      </div>}
      {sure && <div className="note-box stack small" style={{ gap: 8 }} role="group" aria-label="Remove the key">
        <span><b>Remove the key?</b> {d.back ? `${AGENT} goes back to ${d.back} on your own computer.` : d.free ? `${AGENT} stops for everyone until you add another. Your records stay as they are.` : `${AGENT} goes back to Service Road’s AI, which is in your plan.`}</span>
        <div className="row" style={{ gap: 8 }}><button className="btn sm danger" disabled={!!busy} onClick={() => run('drop', () => api<Data>('/api/ops/ai-key', { method: 'DELETE' }), 'The key is removed.')}>Remove key</button><button className="btn ghost sm" onClick={() => setSure(false)}>Keep it</button></div>
      </div>}
    </div>
  </div>;
}

/** In place of the Ask bar on Home while there is no AI: one line for the owner, nothing for anyone else. */
export function NoAiLine() {
  const { meta } = useMeta(); if (meta?.role !== 'owner' || meta.viewing) return null;
  return <div className="no-ai"><span><b>{AGENT} is off.</b> Your records, jobs, invoices and files all work without it. Add your own OpenAI or Anthropic key to switch it on.</span><Link to="/settings#ai-key" className="btn ghost sm">Add your key</Link></div>;
}
/** The Ask panel while there is no AI, for the buttons across the app that open it. */
export function NoAiPanel({ onGo }: { onGo: () => void }) {
  const { meta } = useMeta(), owner = meta?.role === 'owner' && !meta.viewing;
  return <div className="stack small"><h3 style={{ margin: 0 }}>{AGENT} needs an AI key</h3>
    <p style={{ margin: 0 }}>{owner ? `${AGENT} runs on your own OpenAI or Anthropic key. Everything else works without it.` : `${meta?.company.name} hasn’t switched ${AGENT} on. An owner can add an AI key in Settings. Everything else works without it.`}</p>
    {owner && <Link to="/settings#ai-key" className="btn sm" onClick={onGo}>Add your key</Link>}</div>;
}
