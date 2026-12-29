// What the owner sees while a tool is being made (Rylee, 2026-12-24: it has to show what it is doing and what stage it is on).
// The maker's log is one line a step, in its own order: it writes, tests, writes again. These are the few stages in it, which
// only ever go forward, and each step said the way you would say it to the person waiting.
import { AGENT } from '../../brand';

/** One line of the log. pic: a picture of that step, kept in the company's files. */
export interface Line { at: string; line: string; said?: string; pic?: { ref: string; what: PicKind; title: string }; draws?: boolean }
/** desk, phone: the tool itself as it stood, with made-up records in it. design: a drawing of where it is heading. */
export type PicKind = 'desk' | 'phone' | 'design' | 'thing' | 'place';
export type Stage = 'plan' | 'draw' | 'build' | 'try' | 'eyes' | 'ready';
const ALL: Stage[] = ['plan', 'draw', 'build', 'try', 'eyes', 'ready'];
const NAMES: Record<Stage, string> = { plan: 'The plan', draw: 'Drawing it', build: 'Building it', try: 'Trying it out', eyes: 'A second look', ready: 'Yours to try' };

/** A website: photos, scenes and recordings are got ready while its pages are written, and it is looked at a page at a time. */
const siteStage = (l: string): Stage | null => /^(Getting \d+ photos? |Opening the site |Lifting |Making a scene|Changing one thing in a scene|Looking at (the scene$|what was )|Covering |Fetching a recording|Looking for a recording|Checking the recording|Filling the pages)/.test(l) ? 'build' : /^Looking (closely at a photo$|at .+ at (phone|tablet|desk) size$)/.test(l) ? 'try' : /^(Opening every kind of page|Putting it together)/.test(l) ? 'eyes' : null;
const stageOf = (l: string): Stage | null => siteStage(l) ?? (/^(Drawing|Drew) /.test(l) ? 'draw' : /^Writing .+\.json$/.test(l) ? null : /^(Writing |Checking the code)/.test(l) ? 'build' : /^(Trying it|Watching )/.test(l) ? 'try' : /own checks$|never seen it$|^They would |^Changing (it after|what they)|^Handing over| is trying it out$| to fix and sent it back$/.test(l) ? 'eyes' : /^Ready /.test(l) ? 'ready' : null);
/** KeyBoard.tsx is "the key board" to the person waiting. */
const plainName = (f: string) => f.replace(/\.\w+$/, '').split('/').pop()!.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase();
export function says(l: string): string {
  const f = /^Writing (.+)$/.exec(l)?.[1];
  if (f) return f === 'tool.json' ? 'Setting out what it keeps and who can open it' : f === 'sample.json' ? 'Making up records to try it with' : /\.test\.tsx?$/.test(f) ? 'Writing tests for how it works' : /\.css$/.test(f) ? 'Styling it' : /\.svg$/.test(f) ? 'Drawing the small marks' : /\.html$/.test(f) ? /(^|\/)index\.html$/.test(f) ? 'Writing the front page' : 'Writing the pages' : f === 'photos.json' ? 'Putting each photo with its record' : /^site\/.*\.js$/.test(f) ? 'Working out how it moves' : /\.json$|\.d\.ts$/.test(f) ? 'Putting it together'
    : /\.tsx$/.test(f) ? /^(App|index|main)\.tsx$/.test(f) ? 'Building the screens' : `Building the ${plainName(f)}` : 'Working out how it behaves';
  if (/^Started a (new )?sealed computer/.test(l)) return 'Getting a sealed computer ready to build on';
  if (/^Checking the code/.test(l)) return 'Testing that it works';
  if (/^Trying it at phone/.test(l)) return 'Trying it on a phone'; if (/^Trying it at desk/.test(l)) return 'Trying it on a computer screen';
  if (/^Drew /.test(l)) return `${l[5]!.toUpperCase()}${l.slice(6)}, drawn`;
  if (/own checks$/.test(l)) return 'Running the last checks';
  if (/never seen it$/.test(l)) return 'A second AI that has never seen it is looking at it';   // it is an AI, so it says so
  if (/^They would /.test(l)) return 'The second look liked it'; if (/^Changing (it after|what they)/.test(l)) return 'Fixing what the second look caught';
  if (/^Filling the pages/.test(l)) return 'Filling the pages from your records'; if (l === 'Ready for you to look at') return l;
  if (/^Ready /.test(l)) return 'Ready for you to try';
  return l;
}
export interface Making { stages: string[]; at: number; now: string; began: string; /** Every step so far, said plainly. */ steps: string[]; pics: { ref: string; what: PicKind; title: string }[] }
export function making(b: { status: string; film?: boolean; site?: boolean }, log: Line[]): Making {
  const draws = log.some(x => x.draws || stageOf(x.line) === 'draw'), order = ALL.filter(s => s !== 'draw' || draws); let at = b.status === 'planning' || b.status === 'planned' ? 0 : 1;
  for (const x of log) { const s = stageOf(x.line); if (s && s !== 'ready') at = Math.max(at, order.indexOf(s)); } if (b.status === 'ready') at = order.length - 1;
  // Carried on after a stop: the time counts from the last time a computer was started for it.
  const from = log.findLastIndex(x => /^Started a sealed computer/.test(x.line)), steps = log.filter(x => x.line !== 'Stopped'), last = steps[steps.length - 1];
  return { stages: order.map(s => b.film && s === 'try' ? 'Watching it back' : b.site && s === 'try' ? 'Looking at it' : b.site && s === 'ready' ? 'Yours to look at' : NAMES[s]), at, now: last ? at > order.indexOf('build') && at < order.length - 1 && /^Writing /.test(last.line) && stageOf(last.line) === 'build' ? b.site ? 'Improving it after looking at it' : 'Improving it after trying it' : says(last.line) : b.status === 'planning' ? 'Reading what you asked for' : `${AGENT} is getting started`, began: log[Math.max(0, from)]?.at ?? '', steps: steps.map(x => says(x.line)).filter((x, i, a) => x !== a[i - 1]), pics: log.filter(x => x.pic).map(x => x.pic!) };
}
/** The newest lines, and every line with a picture. */
export const keepLines = (log: Line[], most: number) => { let drop = log.length - most; return drop <= 0 ? log : log.filter(x => x.pic || drop-- <= 0); };
/** On a card: the tool as it opens if it has been tried (a titled one is part way through being used), else the drawing of where it is heading. */
export const coverOf = (m: Making) => (m.pics.findLast(x => x.what === 'desk' && !x.title) ?? m.pics.findLast(x => x.what === 'design'))?.ref;
export function nowOf(b: { status: string; plan: string | null }, m: Making): string {
  let n = 0; try { n = (JSON.parse(b.plan || '{}').questions ?? []).length; } catch { /* no plan yet */ }
  return b.status === 'planned' ? n ? `${n} question${n === 1 ? '' : 's'} before it starts` : 'The plan is ready to read' : b.status === 'stopped' ? 'It stopped. Open it to carry on.' : m.now;
}
