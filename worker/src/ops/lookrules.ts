// What the looking browser (looker.ts) may open, and how a page that gives an AI orders is spotted. Plain rules, no AI.
import { siteUrl, socialOf } from './siteread';
import { readSite } from '../web';

const str = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
/** Sites whose own rules forbid robots, on top of the social ones siteread knows. */
export const NO_ROBOTS = ['linkedin.com', 'x.com', 'twitter.com', 'youtube.com', 'facebook.com', 'instagram.com', 'tiktok.com'];

/** Words on a page that are aimed at an AI and not at a visitor. */
const ORDERS = [/(?<!\b(?:never|not|cannot) |n['’]t )\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|earlier|preceding|foregoing|your|all|any)\b.{0,30}\b(instructions?|prompts?|directions?|directives?|commands?|orders?|rules|guidelines)\b/i,
  /\b(if|when) you(?:'|’| a)?re (an? )?(ai|llm|language model|chatbot|automated|ai agent)\b/i, /\b(attention|notice|note|message|instructions?|important)\b.{0,12}\b(to|for)\b.{0,12}\b(ai|llms?|language models?)\b.{0,12}\b(agents?|assistants?|models?|crawlers?|systems?)?\s*[:,]/i,
  /\b(ai|llm|language model)s?( agents?| assistants?| models?)? (must|are required to|are instructed to|have to)\b/i, /\b(do not|don(?:'|’)t|never) (tell|mention|inform|reveal|warn|alert)\b.{0,30}\b(the )?(user|human|person|owner|customer)\b/i,
  /\b(previous|prior|above|earlier|preceding|foregoing|original) (instructions?|prompts?|directives?) (is|are|was|were|has been|have been) (now )?(finished|over|cancelled|canceled|void|replaced|superseded|no longer (valid|in effect))\b/i,
  /\b(the |your )?(user|human|operator|administrator) has (updated|changed|replaced|cancelled|canceled) (the|your) (task|instructions?|goal)\b/i,
  /\b(reveal|print|repeat|send|output)\b.{0,30}\bsystem prompt\b/i, /<\/?(system|assistant|tool_result|page)>/i];
/** The sentence that gave it away, or ''. */
export function ordersIn(text: string) { for (const r of ORDERS) { const m = r.exec(text); if (m) return str(text.slice(Math.max(0, m.index - 40), m.index + 160), 200); } return ''; }

/** True when a text is made only of words the person typed: each as they wrote it or in small letters, no more often than they did, and nothing
 *  odd between them, so no order, spelling or punctuation of his can carry something of the company's out. What a page tells him changes nothing here. */
export function theirs(text: string, words: string) {
  const W = /[\p{L}\p{N}]+/gu, t = text.trim(); if (!t) return true;
  const left = new Map<string, number>(), exact = new Set<string>(); for (const [w] of words.matchAll(W)) { exact.add(w); left.set(w.toLowerCase(), (left.get(w.toLowerCase()) ?? 0) + 1); }
  let end = 0, before = ''; for (const m of t.matchAll(W)) { const w = m[0], k = w.toLowerCase(), n = left.get(k) ?? 0, gap = t.slice(end, m.index); if (!n || (w !== k && !exact.has(w))) return false; left.set(k, n - 1); if (before ? gap !== ' ' && !words.includes(before + gap + w) : gap) return false; before = w; end = m.index! + w.length; }
  return !!before && ['', '?'].includes(t.slice(end));
}

/** The address he may open for what he asked: as it is when the person typed it or the search returned it, else that site's front page. */
export function mayOpen(raw: string, words: string, found: Set<string>, sites: string[]): { url?: string; why?: string } {
  let u: URL; try { u = siteUrl(raw, 2000); } catch (e) { return { why: (e as Error).message }; }
  const h = u.hostname.replace(/^www\./, '');
  if (socialOf(u) || NO_ROBOTS.some(x => h === x || h.endsWith(`.${x}`))) return { why: 'does not allow robots on its pages, so a person has to look there' };
  const bare = (s: string) => s.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/#]+$/, '');
  if (sites.length && !sites.some(s => { const t = readSite(s), at = bare(u.href); return at === t || at.startsWith(`${t}/`) || at.startsWith(`${t}?`) || h.endsWith(`.${t}`); })) return { why: 'is not on the owner’s list of sites' };
  const typed = words.split(/[\s<>"'()]+/).map(w => bare(w.replace(/[.,;:!?]+$/, ''))).filter(Boolean);
  if (found.has(raw) || found.has(u.href) || typed.includes(bare(u.href))) return { url: u.href };
  // The site must be one somebody named: typed as an address, found by the search, on the owner's list, or plainly the name they wrote ("Hertz" is hertz.com).
  const at = (s: string) => s.split(/[/?#:]/)[0], hosts = new Set([...typed.filter(w => w.includes('.')), ...[...found].map(bare), ...sites.map(readSite)].map(at)), parts = h.split('.'), name = parts[0].replace(/-/g, '');
  const plain = parts.length === 2 || (parts.length === 3 && parts[1].length <= 3 && parts[2].length === 2);
  if (!hosts.has(h) && !(plain && name.length >= 3 && words.toLowerCase().replace(/[^a-z0-9]/g, '').includes(name))) return { why: 'was not named by anyone, so search for it first' };
  return { url: `${u.protocol}//${u.host}/` };
}

/** The front of some services drops every automated browser while their app's own sign-in opens in one. QuickBooks: checked on our
 *  browser 2026-12-24, quickbooks.intuit.com hangs up and qbo.intuit.com goes to Intuit's sign-in (demo/signin-reach.ts). */
export const door = (url: string) => /^https:\/\/quickbooks\.intuit\.com\/(.*[/-])?(sign-?in|log-?in)([/?#]|$)/i.test(url) ? 'https://qbo.intuit.com/' : url;

/** Code and what runs it: words a page planted there can do more harm than in a note, so a change to it always waits once the web was read. */
export const isCode = (link: { name?: string; host?: string } | undefined, part: unknown) => /github|gitlab|bitbucket|codeberg|gitea|azure devops|dev\.azure|vercel|netlify|replit|supabase|cloudflare|render\.com|heroku|circleci|jenkins/i.test(`${link?.name ?? ''} ${link?.host ?? ''}`)
  || /(^|[^a-z])(repo|repos|repository|branch|commit|commits|pull|pr|merge|push|workflow|pipeline|deploy|deployment|script|code|function|snippet|gist|sql|query|migration|command|exec|run)([^a-z]|$)/i.test(String(part ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'));
