/** The web links in an answer. The AI writes them as [words](https://address); a page it read can put words in its mouth, so a link always says which site it opens. */
const LINK = /\[[^\[\]\n]{1,300}\]\(https:\/\/(?:[^\s()<>"]|\([^\s()<>"]*\))+\)/;
/** For splitting text with one capture group: LINK's own groups never capture. */
export const LINK_SOURCE = LINK.source;

export interface WebLink { words: string; url: string; /** The site it opens, when the words don't already say it. */ site?: string }
/** One link as written, or null when it isn't one we would open: https only, a real host, nothing hidden before an @. */
export function webLink(s: string): WebLink | null {
  const m = /^\[([^\[\]\n]{1,300})\]\((https:\/\/.+)\)$/.exec(s);
  if (!m) return null;
  let u: URL;
  try { u = new URL(m[2]); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
  const site = u.hostname.replace(/^www\./, ''), words = m[1].replace(/\*\*|`/g, '').trim() || site;
  return { words, url: u.href, ...(words.toLowerCase().includes(site) ? {} : { site }) };
}

const FILE = /\[([^\[\]\n]{1,300})\]\(<?file:\/\/(?:[^()\n]|\([^()\n]*\))*\)/gi;
/** A file on someone's computer, written as [name](file:///…): the name alone. A page can't open the address, and it shows the person's folders. */
export const fileNames = (s: string) => s.replace(FILE, '$1');
/** A line quoted with a leading ">", without the mark; null when it isn't one. "> 90 days" is a figure, so it stays as written. */
export const quoted = (line: string): string | null => /^\s*>\s?(?![\s$]*\d)(.*\S.*)$/.exec(line)?.[1] ?? null;
