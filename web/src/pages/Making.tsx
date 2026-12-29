// Watching a tool being made (Rylee, 2026-12-24: it has to show what it is doing and what stage it is on). The stages and the
// words come from the server (worker/src/ops/builder/stages.ts); the pictures are the build's own: its drawings, the things
// drawn for it, and the tool itself each time OSMO tries it.
import { useEffect, useState, type ReactNode } from 'react';
import { ringOf } from '../room';
import { AGENT } from '../../../worker/src/brand';
import type { Making as M, PicKind } from '../../../worker/src/ops/builder/stages';

const SAYS: Record<PicKind, (title: string) => string> = {
  desk: t => t ? 'Being tried, with made-up records in it' : 'The tool so far, with made-up records in it', phone: () => 'On a phone, with made-up records in it',
  design: () => 'A drawing of where it’s heading. The words and numbers in it are made up.', thing: t => `${t}, drawn for this tool`, place: t => `${t}, drawn for this tool`,
};
const SITE_SAYS: Partial<Record<PicKind, (title: string) => string>> = { desk: t => t ? `${t}, on a desk` : 'The front page so far, on a desk', phone: t => t ? `${t}, on a phone` : 'The front page so far, on a phone' };
/** Its name on its own colour and where it has got to, then what is happening now. The same shape as connecting something. */
export function MakingFrame({ name, making, status, children }: { name: string; making: M; status: string; children: ReactNode }) {
  const most = Math.max(5, ...name.split(/\s+/).map(w => w.length)), live = status === 'planning' || status === 'running';
  return <div className={`lk full mg ${ringOf(name) || 'ink'} ${live ? 'live' : ''} ${status === 'running' || making.pics.length ? 'seen' : ''}`}><div className="lk-side"><b className="lk-name" style={{ '--sl': most } as any}>{name}</b>
    <ol className="lk-rail" aria-label="Where this is">{making.stages.map((s, i) => <li key={s} className={i < making.at || status === 'ready' ? 'done' : i === making.at ? 'now' : ''} aria-current={i === making.at ? 'step' : undefined}>{s}</li>)}</ol></div>
    <div className="lk-main">{children}</div></div>;
}
/** What is happening this minute, said large. A new line takes the place of the old one. */
export const Now = ({ says }: { says: string }) => <h2 className="mg-now" role="status" tabIndex={-1}><span key={says}>{says}</span></h2>;

/** The newest picture, large, with the others under it. Pressing one stays on it; the newest comes back on its own press. */
export function Pics({ id, m, first, site }: { id: string; m: M; first?: { name: string; what: string }[]; /** A website: filled from their own records, and each page has its name. */ site?: boolean }) {
  const say = (x: { what: PicKind; title: string }) => (site && SITE_SAYS[x.what] || SAYS[x.what])(x.title);
  const [on, setOn] = useState(''), pics = m.pics, newest = pics.findLast(x => (x.what === 'desk' && !x.title) || x.what === 'design') ?? pics[pics.length - 1], at = pics.find(x => x.ref === on) ?? newest, src = (ref: string) => `/api/ops/builder/builds/${id}/pic/${ref}`;
  if (!at) return first?.length ? <div className="mg-first"><p>What it will have</p><ol>{first.slice(0, 5).map(s => <li key={s.name}>{s.name}</li>)}</ol></div> : null;
  return <figure className="mg-pics"><div className={`mg-big ${at.what}`}><img key={at.ref} src={src(at.ref)} alt={say(at)} /></div>
    <figcaption>{say(at)}</figcaption>
    {pics.length > 1 && <div className="mg-strip" role="group" aria-label="Every picture so far">{pics.map(x => <button key={x.ref} type="button" className={x.what} aria-pressed={x === at} aria-label={say(x)} onClick={() => setOn(x === newest ? '' : x.ref)}><img src={src(x.ref)} alt="" loading="lazy" /></button>)}</div>}</figure>;
}
/** How long it has been, kept by the browser's own clock between answers. */
export function Clock({ began, film, site }: { began: string; film?: boolean; site?: 'site' | 'photos' }) {
  const [, tick] = useState(0); useEffect(() => { const i = setInterval(() => tick(n => n + 1), 20_000); return () => clearInterval(i); }, []);
  const min = began ? Math.floor((Date.now() - Date.parse(began)) / 60_000) : 0;
  // Websites: ten finished on 2026-12-23 and 24, 19 to 60 minutes with the writing of the plan.
  // From 15 real builds on 2026-12-23 and 24: 4 to 21 minutes, and one that stopped at 26.
  return <p className="mg-clock">{min > 0 && <b>{min} minute{min === 1 ? '' : 's'} in.</b>} {site === 'photos' ? 'This takes a few minutes.' : site ? 'A website usually takes 20 to 50 minutes.' : !film && 'Most take 5 to 25 minutes.'} You can close this and {AGENT} carries on.</p>;
}
