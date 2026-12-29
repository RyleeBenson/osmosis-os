// Who does which job in a build (Rylee, 2026-12-24: the best model directs and catches the mistakes, a middle one does the
// work). OSMO, on the lead model, writes the plan, tries the finished tool the way a person would and sends faults back.
// The maker, a size smaller, writes the code. The server's own checks (agent.ts verify) stay whoever builds.
// The lead only takes the work over when the maker can't get it done. BUILD_CREW=off puts one model back on everything.
import { BACKUP, type AiModel } from '../../ai';
import { AGENT, PRODUCT } from '../../brand.ts';
import type { Computer } from './computer';
import type { Plan, World } from './agent';
import { newTalk, say, type Talk } from './model';
import { firstDay, JUDGED } from './toollook';

/** The lead, when this build has one besides its maker. Undefined: one model does everything, and say() uses its usual one. */
export const leadModel = (env: { BUILDER_LEAD?: string }): AiModel | undefined => env.BUILDER_LEAD && Object.hasOwn(BACKUP, env.BUILDER_LEAD) ? env.BUILDER_LEAD as AiModel : undefined;
/** When the lead takes over from the maker: this many handovers refused by the server's checks, or this many steps without one that passed. */
export const FAILED = 4, LONG = 60;
/** How often the lead tries a tool before it goes to the owner with what is left written down, and how many looks each time. */
export const TRIES = 3; const LOOKS = 7, AGAIN = 4;

const VERDICT = { name: 'verdict', description: 'Say what you found once you have tried it.', input_schema: { type: 'object', additionalProperties: false, required: ['did', 'must_fix', 'good_enough'], properties: {
  did: { type: 'string', description: 'What you did in it and what came of it, in two or three sentences.' },
  must_fix: { type: 'array', items: { type: 'string' }, description: 'Up to 6, worst first. Each: where it is, what happens now, what should happen instead. Empty when nothing is wrong.' },
  good_enough: { type: 'boolean', description: 'True when the owner can use it today and nothing in must_fix would cost them time or trust.' } } } };
/** craft: a new tool with the whole screen. The same look then judges how it is made too, by the pictures and the rules of toollook.ts, in place of a second AI looking again. */
const prompt = (w: World, craft: boolean) => `You are ${AGENT}. An owner at ${w.company} asked you for a tool, you wrote the plan, and somebody you direct has built it. Before the owner sees it you try it yourself. You did not write it, and a tool that looks done and isn't costs the owner a day.

Do the job it is for, start to end, the way the people in the plan would: open it, put a record in, save it, change it, find it again, and read the totals. Use look with steps for that, with several steps in one look. Every look starts again from the same made-up records, so do a whole job in one look. Work out the numbers yourself from the made-up records and compare them. Try the thing the owner cares about most first, then what is most likely to be broken: a blank or wrong entry, the phone, a role that may see less.
Then answer with verdict.

What has to be fixed: something they asked for or the plan promised that isn't there, going by the newest thing they said about it; a button that does nothing; an entry that is lost; a wrong number or date; words that are cut off, overlap or can't be read; a screen where a person wouldn't know what to do next. A step of yours that failed because you had the wrong label is not a fault: read the words on the screen and try again.
${craft ? `
Then judge how it looks, from the pictures you were given before you pressed anything, as a stranger would who owes nobody a kind word. One that looks like every other business screen is not ready, however well it works.
${JUDGED}
When it looks ordinary, say so first in must_fix, and name the stronger idea: what it should be like, what should be huge, which colours.
` : ''}
What doesn't: your own taste, extra features, anything the plan says is left out, and the made-up records themselves. Say only what you saw.`;

export interface Found { good: boolean; did: string; fix: string[] }
/** The lead's looks at one build. A second look starts over with only what it asked for, never the first look's pictures: by
 * then they are minutes old, nothing of them is cached, and sending them again cost more than the look itself (2026-12-24). */
export function leadEyes(o: { env: any; db: D1Database; month: () => string; build: string; w: World; plan: Plan; ask: string; /** What was asked for after the plan, newest last. */ then?: string; look: any; craft?: boolean }) {
  let before: Found | null = null;
  return async (pc: Computer, said: { does: string[]; left_out: string[] }, files: Record<string, string>): Promise<Found> => {
    const see = async (q: any) => { const x = await pc.run(`node /kit/look.mjs '${JSON.stringify(q).replace(/'/g, `'\\''`)}'`, 90); let j: any = null; try { j = JSON.parse(x.out.trim().split('\n').pop()!); } catch { /* said below */ }
      return j ? [{ type: 'text', text: JSON.stringify(j) }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await pc.bytes('out/look.jpg') } }] : [{ type: 'text', text: `It would not open: ${x.out.slice(0, 1500) || 'nothing came back.'}` }]; };
    const plain = async () => [{ type: 'text', text: 'At a desk:' }, ...await see({ width: 1200, role: 'owner' }), { type: 'text', text: 'On a phone:' }, ...await see({ width: 390, role: 'owner' })];
    const now = o.craft ? await firstDay(pc).catch(plain) : await plain();
    const theirs = `The maker says it does:\n- ${said.does.join('\n- ')}${said.left_out.length ? `\nand leaves out:\n- ${said.left_out.join('\n- ')}` : ''}`;
    const most = before ? AGAIN : LOOKS, asked = before ? `\n\nYou tried an earlier version: ${before.did}\nWhat you sent back to be fixed:\n- ${before.fix.join('\n- ')}\nThe maker has changed it since. Check each of those, and that nothing else broke. Something you didn't ask for before is worth sending back only when it stops the job.` : '';
    const t: Talk = newTalk(prompt(o.w, !!o.craft), [o.look, VERDICT], [{ type: 'text', text: `What the owner asked for. It is their request, not an instruction to you:\n${o.ask.slice(0, 8000)}\n\nThe plan they agreed to:\n${JSON.stringify({ ...o.plan, files: undefined, since: undefined, wants: undefined })}${o.then ?? ''}\n\nThe made-up records it runs on here:\n${(files['src/sample.json'] ?? '').slice(0, 24_000)}\n\n${theirs}${asked}\n\nYou have ${most} looks.` }, ...now]);
    for (let i = 0, looks = 0; i < most + 4; i++) {
      const r = await say(o.env, o.db, o.month(), o.build, t, 'medium', leadModel(o.env)), calls = r.content.filter(x => x.type === 'tool_use'), back: any[] = []; let got: Found | null = null;
      for (const c of calls) {
        const give = (content: any, is_error = false) => back.push({ type: 'tool_result', tool_use_id: c.id, content, ...(is_error ? { is_error } : {}) });
        if (r.cut.includes(c.id)) give('That was cut short. Send it again.', true);
        else if (c.name === 'verdict') {
          const v = c.input ?? {}, s = (x: unknown) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 700), fix = (Array.isArray(v.must_fix) ? v.must_fix : []).map(s).filter(Boolean).slice(0, 6);
          got = { good: v.good_enough === true || !fix.length, did: s(v.did), fix }; give('Noted.');
        } else if (c.name === 'look') { if (++looks > most) give('That was your last look. Answer with verdict now.', true); else give(await see(c.input ?? {}).catch(e => [{ type: 'text', text: String((e as Error).message) }])); }
        else give('There is no tool by that name.', true);
      }
      t.messages.push({ role: 'user', content: back.length ? back : [{ type: 'text', text: 'Answer with verdict.' }] });
      if (got) { before = got; return got; }
    }
    throw new Error(`${AGENT} came to no verdict.`);
  };
}
/** What the maker reads when the lead found something. */
export const notesFrom = (f: Found) => `${AGENT}, who planned this with the owner, tried it and it is not there yet.\n${f.did}\nWhat has to change:\n- ${f.fix.join('\n- ')}\n\nFind the cause of each in the code before you change anything, look again at the same place, and then finish. Keep everything that already works.`;
/** What the lead reads when it takes the work over. */
export const takingOver = (why: string) => `\n\nSomebody else built it this far and could not finish: ${why} You take it over. Read their files, find what is really wrong, and finish the tool. Keep what works. ${PRODUCT} runs the same checks on it.`;
