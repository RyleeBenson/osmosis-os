// modelpick.tsx: which AI model does the work, beside the typing box (Rylee, 2026-12-23: anyone can switch between the models up
// to their plan, and everyone starts on their plan's). A pick is for this chat or this build. "Start on it every time" keeps it
// for that kind of work, on the server, so it follows the person to their phone. The server checks every pick against the plan
// (worker/src/ops/seats.ts modelFor). Setup has none: it picks its own.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api';
import { toast, toastErr } from './ui';
import { PICKS, PICK_NAME, PICK_PLAN, WORKS, WORK_NAME, covers, type Choice, type Choices, type Pick, type Work } from '../../worker/src/ops/models';

const EV = 'sr-model-start';
const GOOD: Record<Pick, string> = {
  luna: 'Quick and light. Good for looking something up, short answers and simple lists.',
  sol: 'Good for longer questions, comparing records and writing.',
  astra: 'The strongest. Good for hard questions with many parts, and for building.',
};
const EACH: Record<Work, string> = { ask: 'chat', build: 'build', film: 'film' };

export interface Model { work: Work; choice: Choice | null; /** The company's own AI key answers: what its maker calls each size. */ own?: Record<Pick, string>; pick: Pick | null; setPick: (p: Pick) => void; keep: () => void; /** Goes in the request: nothing when it is the one they start on. */ send: { model?: Pick } }
/** The person's model for one kind of work. was: the one an unfinished build is already on. */
export function useModel(work: Work, skip = false, was?: Pick): Model {
  const [all, setAll] = useState<Choices | null>(null), [mine, setMine] = useState<Pick | null>(null);
  useEffect(() => { if (skip) { setAll(null); return; } const get = () => { api<Choices>('/api/ops/seats/models').then(setAll).catch(() => setAll(null)); }; get(); addEventListener(EV, get); return () => removeEventListener(EV, get); }, [skip]);
  const choice = all?.[work] ?? null, own = all?.own, want = mine ?? was, pick = choice ? want && covers(choice.top, want) ? want : choice.start : null;
  const keep = () => { if (pick) startOn(work, pick).then(() => setMine(null)); };
  return { work, choice, own, pick, setPick: setMine, keep, send: choice && pick && (mine || was || pick !== choice.start) ? { model: pick } : {} };
}
const startOn = (work: Work, pick: Pick) => api('/api/ops/seats/models', { method: 'PUT', json: { work, pick } }).then(() => { toast(`${WORK_NAME[work]} starts on ${PICK_NAME[pick]} from now on.`); dispatchEvent(new Event(EV)); }).catch(e => { toastErr(e.message); throw e; });

/** What the plan doesn't cover, in one line, so nobody wonders where the others are. */
const above = (top: Pick) => { const x = PICKS.filter(p => !covers(top, p)); return x.length ? `${x.map((p, i) => `${PICK_NAME[p]} comes with ${PICK_PLAN[p]}`).join(' and ')}. An owner can change your plan.` : ''; };

/** amount: this draws on the company's building amount (tools and films). Lists, views, calculators and pages don't. */
export function ModelPicker({ m, disabled, amount }: { m: Model; disabled?: boolean; amount?: boolean }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus(); } };
    addEventListener('mousedown', out); addEventListener('keydown', esc, true); return () => { removeEventListener('mousedown', out); removeEventListener('keydown', esc, true); };
  }, [open]);
  // The menu opens above the button. It slides left when it would run off the screen, and opens below when there is no room above.
  useLayoutEffect(() => {
    const el = menu.current, b = box.current; if (!open || !el || !b) return;
    el.style.left = '0'; el.classList.toggle('below', b.getBoundingClientRect().top - el.offsetHeight < 70);
    const over = el.getBoundingClientRect().right - (document.documentElement.clientWidth - 12); if (over > 0) el.style.left = `${-over}px`;
  }, [open]);
  if (!m.choice || !m.pick) return null;
  const { top, start, usual } = m.choice, now = m.pick, note = above(top), name = m.own ?? PICK_NAME;
  if (m.own && new Set(Object.values(m.own)).size === 1) return null;   // their account has one model: nothing to pick
  return (
    <div className="mode mdl" ref={box}>
      <button type="button" className="mode-b" aria-haspopup="true" aria-expanded={open} aria-label={`AI model: ${name[now]}`} title="Which AI model does the work" disabled={disabled} onClick={() => setOpen(o => !o)}>
        {name[now]}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      </button>
      {open && <div className="mode-m" ref={menu}>
        <div role="radiogroup" aria-label="AI model" className="mode-l">
          {PICKS.filter(p => covers(top, p)).map(p => <button key={p} type="button" role="radio" aria-checked={p === now} className={`mode-o ${p === now ? 'on' : ''}`} onClick={() => { m.setPick(p); setOpen(false); }}>
            <b>{name[p]}{p === start && <span className="mode-tag">You start here</span>}</b><span>{GOOD[p]}</span>
          </button>)}
        </div>
        <div className="mode-f tiny mute">
          {amount && !m.own ? 'This uses your company’s building amount, and a smaller model uses less of it.' : `${now === start ? 'A different' : 'This'} pick is for this ${m.work === 'ask' ? 'chat' : 'draft'} only.`}
          {now !== start && <> <button type="button" className="linkbtn tiny" onClick={() => { m.keep(); setOpen(false); }}>Start every {EACH[m.work]} on {name[now]}</button></>}
          {now === start && start !== usual && <> The usual one is {name[usual]}.</>}
          {note && <div>{note}</div>}
        </div>
      </div>}
    </div>
  );
}

/** Settings, You: what each kind of work starts on. */
export function ModelStarts() {
  const [all, setAll] = useState<Choices | null>(null), [busy, setBusy] = useState('');
  useEffect(() => { const get = () => { api<Choices>('/api/ops/seats/models').then(setAll).catch(() => setAll(null)); }; get(); addEventListener(EV, get); return () => removeEventListener(EV, get); }, []);
  const rows = WORKS.filter(w => all?.[w]); if (!all || !rows.length) return null;
  const asks = all.ask ? above(all.ask.top) : '';
  return <div className="sheet"><div className="sheet-h"><h2>AI models</h2></div><div className="sheet-b stack small">
    <p className="mute" style={{ margin: 0 }}>What each kind of work starts on. You can still switch for one chat or one build, beside the typing box. Setting up a company picks its own.</p>
    {rows.map(w => { const c = all[w]!; return <div key={w} className="ms-row"><label htmlFor={`ms-${w}`}>{WORK_NAME[w]}</label>
      <select id={`ms-${w}`} className="input sm" value={c.start} disabled={busy === w} onChange={e => { setBusy(w); startOn(w, e.target.value as Pick).catch(() => {}).finally(() => setBusy('')); }}>{PICKS.filter(p => covers(c.top, p)).map(p => <option key={p} value={p}>{(all.own ?? PICK_NAME)[p]}{p === c.usual ? ' (usual)' : ''}</option>)}</select>
      <span className="mute">{GOOD[c.start]}</span></div>; })}
    {all.film && <p className="tiny mute" style={{ margin: 0 }}>Tools and films use your company’s building amount, and a smaller model uses less of it.</p>}
    {asks && <p className="tiny mute" style={{ margin: 0 }}>For asking, {asks}</p>}
  </div></div>;
}
