// Calculators (Mac app review finding 12c). The owner describes a calculator, the AI drafts it, the owner tries it and
// adds it; no Service Road review since 2026-12-16. Every one a company makes is marked Experimental. A calculator is
// inputs and formulas, worked out here on the screen; it never reads company data (worker/src/ops/calc.ts, calcEval.ts).
import { useEffect, useMemo, useState } from 'react';
import { AskBox, overLimit } from '../askbox';
import { api } from '../api';
import { ModelPicker, useModel } from '../modelpick';
import { toast, Skeleton, toastErr } from '../ui';
import { ExpBadge } from './Custom';
import { EditedMark } from '../history';
import { runCalc, type CalcSpec } from '../../../worker/src/ops/calcEval';

type Calc = { id: string; title: string; description: string; request: string; spec: CalcSpec; status: string; review_note: string; requested_by: string; reviewed_by: string; reviewed_at: string; sample: boolean; updated_at?: string };
/** A calculator in plain words, for its history. Its notes say what each change was for. */
const toldCalc = (r: any) => { let s: any = r.spec; if (typeof s === 'string') try { s = JSON.parse(s); } catch { s = {}; } return { Name: r.title, 'You type in': (s?.inputs ?? []).map((i: any) => i.label).join(', '), 'It works out': (s?.outputs ?? []).map((o: any) => o.label).join(', '), Notes: s?.notes ?? '' }; };
const STATUS: Record<string, string> = { pending: 'Not turned on', rejected: 'Not turned on', off: 'Turned off' };
const nice = (iso: string) => iso ? new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const show = (v: number | null, d = 2) => v === null ? '' : v.toLocaleString('en-CA', { minimumFractionDigits: d, maximumFractionDigits: d });

/** The working calculator: type the numbers, read the results. */
function Run({ k, trying = false }: { k: Pick<Calc, 'id' | 'spec'> & Partial<Calc>; trying?: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(k.spec.inputs.map(i => [i.key, i.default === undefined ? '' : String(i.default)])));
  const nums = Object.fromEntries(k.spec.inputs.map(i => [i.key, vals[i.key] === '' ? NaN : Number(vals[i.key])]));
  const res = useMemo(() => runCalc(k.spec, nums), [k.spec, JSON.stringify(vals)]);
  const outOfRange = k.spec.inputs.filter(i => i.kind === 'number' && Number.isFinite(nums[i.key]) && ((i.min !== undefined && nums[i.key] < i.min) || (i.max !== undefined && nums[i.key] > i.max)));
  return (
    <div className="calc-run">
      <div className="calc-in">
        {k.spec.inputs.map(i => <label key={i.key} className="calc-field"><span className="small">{i.label}</span>
          <span className="calc-box">{i.kind === 'choice'
            ? <select className="input" value={vals[i.key]} onChange={e => setVals({ ...vals, [i.key]: e.target.value })}>{i.options!.map(o => <option key={o.label} value={o.value}>{o.label}</option>)}</select>
            : <input className="input mono" inputMode="decimal" value={vals[i.key]} onChange={e => setVals({ ...vals, [i.key]: e.target.value.replace(',', '.').replace(/[^0-9.\-]/g, '') })} aria-label={`${i.label}${i.unit ? `, ${i.unit}` : ''}`} />}
            {i.unit && i.kind !== 'choice' && <span className="calc-unit tiny mute">{i.unit}</span>}</span></label>)}
      </div>
      <div className="calc-out" aria-live="polite">
        {k.spec.outputs.map((o, n) => <div key={n} className="calc-res"><span className="small mute">{o.label}</span><span className="calc-num mono">{res[n] === null ? <span className="mute">fill in the numbers</span> : <>{show(res[n], o.decimals ?? 2)}{o.unit && <span className="calc-unit tiny mute"> {o.unit}</span>}</>}</span></div>)}
        {outOfRange.length > 0 && <div className="tiny calc-warn" role="status">{outOfRange.map(i => `${i.label} is outside ${i.min ?? 'any'} to ${i.max ?? 'any'}${i.unit ? ` ${i.unit}` : ''}`).join('. ')}. Check the number.</div>}
      </div>
      {!trying && k.spec.notes && <div className="tiny mute calc-notes">{k.spec.notes}</div>}
      <div className="tiny mute calc-notes">{trying ? 'Not added yet. ' : k.sample ? 'Sample calculator. ' : k.reviewed_by ? `Checked by ${k.reviewed_by}${k.reviewed_at ? ` on ${nice(k.reviewed_at)}` : ''}. ` : `Drafted by AI, added by ${k.requested_by || 'the owner'}${k.reviewed_at ? ` on ${nice(k.reviewed_at)}` : ''}. Service Road has not checked it. `}It only does the arithmetic. Check the result before you rely on it.</div>
    </div>);
}

/** What a calculator is made of, in words: for a draft, or one that is not in use. */
function Parts({ spec }: { spec: CalcSpec }) {
  return <div className="calc-parts small">
    <div className="eyebrow">You type in</div>
    <ul>{spec.inputs.map(i => <li key={i.key}><b>{i.label}</b>{i.unit ? ` (${i.unit})` : ''}{i.kind === 'choice' ? `: ${i.options!.map(o => o.label).join(', ')}` : i.default !== undefined ? `, starts at ${i.default}` : ''} <span className="mono tiny mute">{i.key}</span></li>)}</ul>
    <div className="eyebrow">It works out</div>
    <ul>{spec.outputs.map((o, n) => <li key={n}><b>{o.label}</b>{o.unit ? ` (${o.unit})` : ''} <span className="mono tiny calc-formula">= {o.formula}</span></li>)}</ul>
    {spec.notes && <div className="tiny mute">{spec.notes}</div>}
  </div>;
}

export type Answered = { q: string; a: string };
export const withAnswers = (request: string, answers: Answered[]) => answers.length ? `${request}\n\n${answers.map(x => `${x.q}\n${x.a}`).join('\n')}` : request;
/** A drafted calculator, or what the AI still needs: the questions are answered right here and the first words are kept. */
export function CalcDraft({ draft, busy, saving, onAnswer, onAdd, onDrop }: { draft: any; busy: boolean; saving: boolean; onAnswer: (list: Answered[]) => void; onAdd: () => void; onDrop?: () => void }) {
  const [said, setSaid] = useState<Record<string, string>>({}), qs: string[] = draft.spec ? [] : draft.questions ?? [];
  const done = qs.map(q => ({ q, a: (said[q] ?? '').trim() })).filter(x => x.a);
  return <>
    <div className="eyebrow">{draft.spec ? draft.changes ? `Draft by the AI · changes ${draft.changes.title}` : 'Draft by the AI · not added yet' : 'Not built yet'}</div>
    {qs.length > 0 && <form className="calc-q stack" style={{ gap: 10 }} onSubmit={e => { e.preventDefault(); if (done.length && !busy) onAnswer(done); }}>
      <b className="small">{qs.length === 1 ? 'One thing first' : 'A few things first'}</b>
      {qs.map((q, i) => <label key={q} className="field" style={{ margin: 0 }}><span className="small">{q}</span><AskBox rows={1} autoFocus={i === 0} value={said[q] ?? ''} onText={v => setSaid({ ...said, [q]: v })} /></label>)}
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy || !done.length || done.some(x => overLimit(x.a))}>{busy ? 'Drafting…' : 'Send and draft it'}</button><span className="tiny mute">Leave one blank if you don't know it.</span></div></form>}
    {draft.problem && <div className="small" role="alert">The draft did not hold together: {draft.problem} Try describing it another way.</div>}
    {draft.spec && <>
      <div className="row wrap" style={{ gap: 8 }}><h3>{draft.title}</h3><ExpBadge /></div><div className="small mute">{draft.description}</div>
      {draft.questions?.length > 0 && <div className="tiny mute">Worth checking: {draft.questions.join(' ')}</div>}
      <div className="eyebrow">Try it with numbers you know the answer to</div>
      <Run key={JSON.stringify(draft.spec)} k={{ id: 'draft', spec: draft.spec }} trying />
      {draft.spec.notes && <div className="small mute">{draft.spec.notes}</div>}
      <details className="calc-how"><summary className="small">How it works it out</summary><Parts spec={{ ...draft.spec, notes: undefined }} /></details>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={saving} onClick={onAdd}>{saving ? (draft.changes ? 'Saving…' : 'Adding…') : draft.changes ? 'Save the change for everyone' : 'Add it for everyone on staff'}</button>{onDrop && <button className="btn sm ghost" disabled={saving} onClick={onDrop}>Not now</button>}<span className="tiny mute">{draft.changes ? 'The one you have is kept in its history.' : 'You can turn it off any time.'} If a formula is wrong, say what to change and draft it again.</span></div>
    </>}
  </>;
}

export function Calculators() {
  const [d, setD] = useState<{ calculators: Calc[]; mine: Calc[]; can_ask: boolean } | null>(null); const [cur, setCur] = useState('');
  const [ask, setAsk] = useState<{ request: string; answers: Answered[]; busy: boolean; draft: any | null } | null>(null); const [saving, setSaving] = useState(false);
  const mp = useModel('build', !d?.can_ask);
  const load = () => api('/api/ops/calculators').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  const open = d?.calculators.find(k => k.id === cur) ?? d?.calculators[0];
  async function draft(answers: Answered[] = []) { if (!ask) return; const was = ask; setAsk({ ...ask, busy: true, answers }); try { const r = await api('/api/ops/calculators/draft', { method: 'POST', json: { request: ask.request, answers, ...mp.send } }); setAsk({ ...ask, answers, busy: false, draft: r }); } catch (e: any) { toastErr(e.message); setAsk({ ...was, busy: false }); } }
  async function add() { if (!ask?.draft?.spec || saving) return; setSaving(true); try { const r = await api('/api/ops/calculators', { method: 'POST', json: { title: ask.draft.title, description: ask.draft.description, request: withAnswers(ask.request, ask.answers), spec: ask.draft.spec, replaces: ask.draft.changes?.id } }); toast(`${ask.draft.title} is ready. Everyone on staff can use it.`); setAsk(null); setCur(r.id); load(); } catch (e: any) { toastErr(e.message); } finally { setSaving(false); } }
  async function remove(k: Calc) { if (!confirm(`Remove "${k.title}"?`)) return; try { await api(`/api/ops/calculators/${k.id}`, { method: 'DELETE' }); load(); } catch (e: any) { toastErr(e.message); } }
  async function turn(k: Calc, off: boolean) { try { await api(`/api/ops/calculators/${k.id}`, { method: 'PATCH', json: { off } }); load(); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="calc">
      <div className="head"><div><div className="eyebrow">Tools</div><h1 style={{ marginTop: 6 }}>Calculators</h1><p>Small calculators for the numbers your teams work out by hand. {d?.can_ask ? 'Describe one in your own words, the AI drafts it, and you add it once you have tried it.' : 'Your owner can add a new one.'}</p></div>{d?.can_ask && <button className="btn" onClick={() => setAsk({ request: '', answers: [], busy: false, draft: null })}>Make a calculator</button>}</div>

      {ask && <div className="sheet calc-ask">
        <div className="sheet-h"><h2>Make a calculator</h2><button className="x" aria-label="Close" onClick={() => setAsk(null)}>×</button></div>
        <div className="sheet-b stack" style={{ gap: 10 }}>
          <label className="small" htmlFor="calc-req">What should it work out? Give the rule and the numbers, the way you would explain it to a new hand.</label>
          <AskBox id="calc-req" rows={4} placeholder="Example: Work out how many loads to empty a tank. Tank is round, I give diameter and fluid height in metres. Our vehicles hold 13 or 16 cubes." value={ask.request} onText={v => setAsk({ ...ask, request: v })} />
          <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={ask.busy || ask.request.trim().length < 12 || overLimit(ask.request)} onClick={() => draft()}>{ask.busy ? 'Drafting…' : ask.draft ? 'Draft it again' : 'Draft it'}</button><ModelPicker m={mp} disabled={ask.busy} /><span className="tiny mute">Anything it assumes is written under the draft. It can use the prices you have on file.</span></div>
          {ask.draft && <div className="calc-draft">
            <CalcDraft draft={ask.draft} busy={ask.busy} saving={saving} onAnswer={list => draft([...ask.answers, ...list])} onAdd={add} />
          </div>}
        </div>
      </div>}

      {!d ? <Skeleton rows={6} /> : d.calculators.length === 0 ? <div className="sheet empty" style={{ marginTop: 14 }}>No calculators yet.{d.can_ask ? ' Make one above.' : ''}</div> : <div className="calc-grid">
        <div className="calc-list" role="tablist" aria-label="Calculators">{d.calculators.map(k => <button key={k.id} role="tab" aria-selected={open?.id === k.id} className={`calc-pick ${open?.id === k.id ? 'on' : ''}`} onClick={() => setCur(k.id)}><span className="row wrap" style={{ gap: 6 }}><b className="small">{k.title}</b>{!k.sample && <ExpBadge />}</span><span className="tiny mute">{k.description}</span></button>)}</div>
        {open && <div className="sheet calc-card" role="tabpanel"><div className="sheet-h"><div className="row wrap" style={{ gap: 8 }}><h2>{open.title}</h2>{!open.sample && <ExpBadge />}{!open.sample && <EditedMark tbl="calculators" id={open.id} bump={open.updated_at ?? ''} read={toldCalc} current={toldCalc(open)} onRestore={load} />}</div>{d.can_ask && !open.sample && <button className="linkbtn tiny" onClick={() => turn(open, true)}>Turn off</button>}</div><div className="sheet-b"><Run key={`${open.id} ${open.updated_at ?? ''}`} k={open} /></div></div>}
      </div>}

      {d && d.mine.length > 0 && <div className="sheet" style={{ marginTop: 14 }}>
        <div className="sheet-h"><h2>Not in use</h2><span className="tiny mute">Only the owner sees these</span></div>
        {d.mine.map(k => <div key={k.id} className="sheet-b calc-mine">
          <div className="row"><div style={{ minWidth: 0 }}><b className="small">{k.title}</b><div className="tiny mute">{STATUS[k.status] ?? k.status}{k.status === 'rejected' && k.review_note ? `: ${k.review_note}` : ''}</div></div><span className="sp" /><button className="btn ghost sm" onClick={() => turn(k, false)}>Turn on</button><button className="linkbtn tiny" onClick={() => remove(k)}>Remove</button></div>
          <Parts spec={k.spec} />
        </div>)}
      </div>}
    </div>);
}
