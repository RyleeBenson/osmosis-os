// The blanks in a saved prompt: [client name] is something to fill in each time. Read from the words themselves, so there is no second
// list that can disagree with them. The server and the screens share it. A link written [like this](address) and a tick box are not blanks.
const BLANK = /\[(?:\{([a-z0-9_ -]{1,80})\}|([^[\]{}\n]{2,80}))\](?!\()/gi;
const named = (key: string | undefined, words: string | undefined) => (key ? key.replace(/[_-]+/g, ' ') : words ?? '').replace(/\s+/g, ' ').trim();
export function blanksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(BLANK)) { const n = named(m[1], m[2]); if (n && !out.some(x => x.toLowerCase() === n.toLowerCase())) out.push(n); }
  return out;
}
/** The words with the blanks filled. One left empty stays in its brackets, so it is still seen. */
export const fillBlanks = (text: string, filled: Record<string, string>) => text.replace(BLANK, (all, key, words) => { const n = named(key, words).toLowerCase(), k = Object.keys(filled).find(x => x.toLowerCase() === n), v = k ? filled[k].trim() : ''; return v || (n ? `[${named(key, words)}]` : all); });
