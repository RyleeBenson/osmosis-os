// A card on Home (2026-12-28). One surface: a small picture of the screen, its name, and under it something real from it. With
// nothing to show it is one short line that says what the screen is for and what to do first, never an empty box.
// How tall each one is, and where it sits: hublook.ts flow().
import { useState, type ReactNode } from 'react';
import { price } from '../../../worker/src/ops/currency';
import type { Card } from '../../../worker/src/ops/hub';
import type { Style } from '../../../worker/src/ops/page';
import { dayLabel, say } from '../ops';
import { photoAt, picture, room, rowsOf, type Spot } from '../hublook';
import { ToolCover } from './Builder';
import { MarkIcon, ScreenIcon } from './HubArt';
import { lookOf } from './Hub';

/** What to do first on a screen with nothing in it, and what it is for in a line that fits. A screen that isn't here only opens. */
const FIRST: Record<string, [string, string]> = {
  '/jobs': ['Add the first job', 'Every job, who it’s for and when'], '/board': ['Book the first job', 'Who and what is on each job'], '/calendar': ['Put the first job on it', 'Jobs, time off and due dates'],
  '/customers': ['Add the first customer', 'Who you work for, and how to reach them'], '/quotes': ['Write the first quote', 'Price it and send it to be signed'], '/invoices': ['Make the first invoice', 'Bill the work and see who owes you'],
  '/people': ['Add the first person', 'Your staff, certificates and time off'], '/files': ['Add the first file', 'Every file you have, in one place'], '/tickets': ['Write the first work order', 'What was done, signed and approved'],
  '/fleet': ['Add the first vehicle', 'Your vehicles and what’s due on them'], '/stock': ['Add the first item', 'Tools and parts, and what’s running low'], '/rentals': ['Add something to rent out', 'What’s out, and when it’s due back'],
  '/prices': ['Add the first price', 'What you charge, used on every quote'], '/tasks': ['Add the first follow-up', 'Calls and emails to get back to'], '/sales/pipeline': ['Add the first deal', 'Open deals and who to call next'],
};
const cash = (n: unknown) => { const v = Number(n ?? 0); return `${v < 0 ? '-' : ''}${price(Math.abs(v))}`; };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
const STATE = { building: 'Being built', waiting: 'Waiting for you', stopped: 'Stopped', new: 'New, only you see it', next: 'Next in line' } as const;
const uses = (xs?: Card['connected']) => !xs?.length ? '' : xs.length === 1 ? `Uses ${xs[0].name}` : `Uses ${xs[0].name} and ${xs.length - 1} more`;
const soon = (d: string) => Date.parse(d) - Date.now() < 7 * 864e5 && Date.parse(d) - Date.now() > -2 * 864e5;

function Mark({ c }: { c: Card }) {
  if (c.kind === 'build') return <span className="hf-i none"><span className={`hc-ring ${c.state ?? ''}`} /></span>;
  return <span className={`hf-i ${lookOf(c)} ${c.look?.tone ? 'own' : ''}`} aria-hidden="true">{c.kind === 'screen' ? <ScreenIcon to={c.to} /> : c.kind === 'conn' ? <b>{initials(c.title) || '•'}</b> : <MarkIcon kind={c.kind} />}</span>;
}
/** The first few of what is in it, one to a line. */
function Rows({ c, spot }: { c: Card; spot?: Spot }) {
  const w = spot?.w ?? 1, most = c.look?.size === 'big' ? 1 : w, xs = c.peek!.slice(0, room(spot?.h ?? 3) * most), deep = Math.ceil(xs.length / most), across = Math.ceil(xs.length / deep), dated = c.to === '/jobs' || xs.some(x => x.day);
  return <div className={`hf-rows ${dated ? 'dated' : ''}`} aria-hidden="true" style={{ '--across': across, '--deep': deep } as React.CSSProperties}>{xs.map((x, i) => <span key={i} className="hf-r">
    {dated ? <i className="hf-day">{x.day ? <><b>{dayLabel(x.day, { day: 'numeric' })}</b>{dayLabel(x.day, soon(x.day) ? { weekday: 'short' } : { month: 'short' }).replace('.', '')}</> : <b>–</b>}</i>
      : c.kind === 'skill' ? <i className="hf-no">{i + 1}</i>
      : c.to === '/people' || c.to === '/customers' ? <i className="hf-who">{initials(x.name)}</i>
      : c.to === '/files' ? <i className="hf-no"><MarkIcon kind="file" /></i> : null}
    <span className="hf-w"><b>{x.name}</b>{x.sub && !(c.to === '/prices') ? <em>{x.sub}</em> : null}</span>
    {x.amount != null && <strong>{cash(x.amount)}{x.per ? <small> a {x.per}</small> : null}</strong>}</span>)}</div>;
}
/** first: this person may add to it, so an empty one says how to begin. title: the name, as a link where the card has other buttons on it. */
export function Face({ c, style = 'clean', spot, title, right, first, line, under }: { c: Card; style?: Style; spot?: Spot; title?: ReactNode; right?: ReactNode; first?: boolean; /** Say what it is for even when it has a picture (the ready-made list). */ line?: boolean; under?: string }) {
  const [bad, setBad] = useState(''), photo = c.kind !== 'build' && c.look?.photo && c.look.photo !== bad ? c.look.photo : '', n = rowsOf(c), one = n === 1 && !photo ? c.peek![0] : null;
  const shown = photo ? 'photo' : c.cover ? 'tool' : picture(c) ? 'pic' : n > 1 ? 'rows' : '', none = c.count === 0 || !!c.peek && !n && c.kind === 'screen', st = c.connected?.[0]?.status, by = c.kind === 'conn' ? '' : uses(c.connected);
  const about = one ? [one.name, one.day ? dayLabel(one.day, { weekday: 'short', month: 'short', day: 'numeric' }) : '', one.amount != null ? cash(one.amount) : !one.day ? one.sub : ''].filter(Boolean).join(', ')
    : c.kind === 'conn' ? (c.count ? `${c.count} ${c.count === 1 ? 'action' : 'actions'}` : 'Linked') : c.kind === 'dash' || c.kind === 'view' ? (c.peek ?? []).map(x => x.name).join(', ') || c.line : c.now ?? c.line;
  const start = none && !c.now && first ? FIRST[c.to] : undefined, step = c.kind === 'conn' ? '' : c.state && c.kind === 'build' ? STATE[c.state] : c.kind === 'list' ? (none && first ? 'Add the first one' : '') : start ? say(start[0]) : '';
  const count = c.online ? 'Online' : c.kind === 'tool' && c.state ? STATE[c.state] : c.kind !== 'conn' && c.kind !== 'skill' && c.count ? c.count.toLocaleString('en-CA') : '';
  return <div className={`hub-face ${shown || 'short'} ${c.look?.tone && !photo && !c.cover && c.kind !== 'build' ? `toned ${c.look.tone}` : ''}`}>
    <div className="hf-h"><Mark c={c} /><div className="hf-t">
      <span className="hub-nt"><b>{title ?? c.title}</b>{count && <i>{count}</i>}{shown && by && <span className="hc-conn-tag">{by}</span>}</span>
      {(!shown || line) && about && <span className="hf-say" role={c.state === 'building' ? 'status' : undefined}>{start && !one ? say(start[1]) : about}</span>}
      {under ? <span className="hf-step">{under}</span> : !shown && (c.kind === 'conn' ? <span className={`hf-live ${st ?? ''}`}>{st === 'live' ? 'Connected' : st === 'signin' ? 'Sign in again' : 'Finish setting it up'}</span> : step ? <span className="hf-step">{step}</span> : by ? <span className="hf-by">{by}</span> : null)}
    </div>{right}</div>
    {shown === 'photo' ? <div className="hf-pic" aria-hidden="true"><img src={photoAt(photo)} alt="" draggable={false} onError={() => setBad(photo)} /></div>
      : shown === 'tool' ? <div className="hf-tool"><ToolCover at={c.cover!} name={c.title} /></div>
      : shown === 'pic' ? <div className="hf-pic" aria-hidden="true"><img src={c.pic} alt="" draggable={false} /></div>
      : shown === 'rows' ? <Rows c={c} spot={spot} /> : null}
  </div>;
}
