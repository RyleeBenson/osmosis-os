// chatmode.tsx: the chat's three choices beside the typing box, the same wherever someone talks to OSMO or builds with him (Rylee, 2026-12-22):
//   Plan          looks things up and lays out a plan; nothing is prepared or changed until it is approved
//   Ask first     every change waits for Confirm
//   Auto-approve  steps in linked tools the owner turned auto-approve on for go without Confirm, with Stop; new tools are built
//                 as soon as their plan is ready
// The choice only ever narrows what the owner allowed: the server checks auto-approve per tool, per level, per role, and deletes,
// merges, money, messages to customers and records in Ops always wait (outside.ts autoBlock, ask.ts). It is kept per person on
// this device and shared by Ask, the tool builder and setup.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useSession, Link } from './ui';
import { AGENT } from '../../worker/src/brand';

export type ChatMode = 'plan' | 'ask' | 'auto';
export type ModeWhere = 'ask' | 'build' | 'setup';
const KEY = 'sr-chat-mode', EV = 'sr-chat-mode';
export const MODE_NAME: Record<ChatMode, string> = { plan: 'Plan', ask: 'Ask first', auto: 'Auto-approve' };
interface Mine { tool: string; by: string }

const stored = (user: string): ChatMode | null => { try { const v = localStorage.getItem(`${KEY}:${user}`); return v === 'plan' || v === 'ask' || v === 'auto' ? v : null; } catch { return null; } };

/** The person's choice, and the linked tools where auto-approve can work for them. Until they pick, Auto-approve when the owner
 *  turned it on for a tool they may change things in, otherwise Ask first. */
export function useChatMode(where: ModeWhere, skip = false) {
  const { user } = useSession(), id = user?.id ?? 'anon';
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [mode, set] = useState<ChatMode | null>(() => stored(id));
  useEffect(() => { if (skip || where !== 'ask') { setMine([]); return; } api('/api/ops/outside/mine').then((r: { auto: Mine[] }) => setMine(r.auto ?? [])).catch(() => setMine([])); }, [skip, where, id]);
  useEffect(() => { const k = () => set(stored(id)); addEventListener(EV, k); addEventListener('storage', k); return () => { removeEventListener(EV, k); removeEventListener('storage', k); }; }, [id]);
  const fallback: ChatMode = where === 'build' ? 'plan' : where === 'ask' && mine?.length ? 'auto' : 'ask';
  let now = mode ?? fallback;
  if (where === 'build' && now === 'ask') now = 'plan';   // everything in the builder is planned first: Ask first reads as Plan there
  const setMode = (m: ChatMode) => { try { localStorage.setItem(`${KEY}:${id}`, m); } catch { /* private window: this screen only */ } set(m); dispatchEvent(new Event(EV)); };
  return { mode: now, setMode, mine: mine ?? [], ready: mine !== null };
}

function says(m: ChatMode, where: ModeWhere, mine: Mine[], owner: boolean) {
  const names = mine.map(x => x.tool);
  if (where === 'build') return m === 'auto' ? 'Building starts as soon as the plan is ready, unless it has a question for you or a service to link first. Nobody sees it until you publish it.' : 'You read the plan and answer its questions. Nothing is built until you press Build it.';
  if (where === 'setup') return m === 'plan' ? `${AGENT} talks it through and sets out what it will set up. Nothing is drafted until you approve the plan.` : m === 'ask' ? 'Drafts start when you press Build my company. Nothing is added until you review it and press Finish setup.' : `${AGENT} starts drafting on its own once it has enough to go on. Nothing is added until you review it and press Finish setup.`;
  if (m === 'plan') return `${AGENT} looks things up and lays out a plan. Nothing is prepared or changed until you approve it.`;
  if (m === 'ask') return 'Every change waits for you to press Confirm.';
  return names.length
    ? `Steps in ${names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(' and ')} go without Confirm, and you can press Stop. Deletes, merges, money, messages and records in Ops still wait.${owner ? ' New tools are built as soon as their plan is ready.' : ''}`
    : `${owner ? 'New tools are built as soon as their plan is ready. ' : ''}Auto-approve is not on for any linked tool you use, so those changes wait for Confirm.`;
}

/** The choice itself: a small button beside the typing box that opens the three options. */
export function ModePicker({ where, mode, setMode, mine, owner, disabled }: { where: ModeWhere; mode: ChatMode; setMode: (m: ChatMode) => void; mine: Mine[]; owner: boolean; disabled?: boolean }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    addEventListener('mousedown', out); addEventListener('keydown', esc, true); return () => { removeEventListener('mousedown', out); removeEventListener('keydown', esc, true); };
  }, [open]);
  const list: ChatMode[] = where === 'build' ? ['plan', 'auto'] : ['plan', 'ask', 'auto'];
  return (
    <div className="mode" ref={box}>
      <button type="button" className={`mode-b mode-${mode}`} aria-haspopup="true" aria-expanded={open} disabled={disabled} onClick={() => setOpen(o => !o)} title="How changes are approved">
        <span className="mode-dot" aria-hidden="true" />{MODE_NAME[mode]}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      </button>
      {open && <div className="mode-m" role="radiogroup" aria-label="How changes are approved">
        {list.map(m => <button key={m} type="button" role="radio" aria-checked={m === mode} className={`mode-o ${m === mode ? 'on' : ''}`} onClick={() => { setMode(m); setOpen(false); }}>
          <b><span className={`mode-dot mode-${m}`} aria-hidden="true" />{MODE_NAME[m]}</b><span>{says(m, where, mine, owner)}</span>
        </button>)}
        {where === 'ask' && owner && <div className="mode-f tiny mute">Auto-approve is turned on per tool in <Link to="/connections" onClick={() => setOpen(false)}>Connections</Link>, under Linked tools. Never more than each tool's access level.</div>}
      </div>}
    </div>
  );
}
