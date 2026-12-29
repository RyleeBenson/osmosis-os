// What a password has to be, said once for the server and the screens: the one people sign in with (password.ts) and the vault password
// (web/src/pwlock.ts). No rule about capitals or symbols: length and not being guessable are what help (NIST 800-63B-4, OWASP, read 2026-12-28).

/** The password is the only thing asked for at sign-in, and for that NIST's shortest is 15. */
export const SIGNIN_MIN = 15, SIGNIN_MAX = 200;

const COMMON = 'password passwort motdepasse contrasena passord wachtwoord qwertyuiop qwerty azerty asdfgh zxcvbn letmein welcome bienvenue osmosis iloveyou admin administrator monkey dragon football baseball hockey soccer superman batman princess sunshine shadow master trustno1 whatever changeme default secret vault login access company office canada calgary edmonton toronto vancouver london newyork january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday spring summer autumn winter fall abcdef abc'.split(' ').sort((a, b) => b.length - a.length);
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
/** Why a password won't do, or ''. An ordinary word with a year and a mark on the end doesn't pass, however many kinds of character that
 *  makes. about: names an outsider would try. */
export function weak(p: string, about: string[] = [], min = 12): string {
  const few = min >= SIGNIN_MIN ? 'three or four' : 'four or five', MORE = `That one would be guessed quickly. Use ${few} words that don’t belong together, or let us make one.`;
  if ([...p].length < min) return `Use at least ${min} characters. ${few[0].toUpperCase()}${few.slice(1)} words works well.`;
  const low = p.toLowerCase(), names = about.flatMap(x => x.toLowerCase().split(/[^a-z0-9\u0080-\uffff]+/)).filter(x => x.length > 2), known = [...names, ...COMMON].sort((a, b) => b.length - a.length);
  // Read as an attacker would: with 0 for o and $ for s undone, then without the words they try first, then without years and repeats.
  const strip = (x: string) => known.reduce((t, w) => t.split(w).join(' '), x).replace(/(19|20)\d\d|\d{2,}/g, ' ').replace(/(.{1,4})\1+/g, '$1'), plain = low.replace(/[013457@$!]/g, c => LEET[c]);
  const words = (x: string) => x.split(/[^a-z\u0080-\uffff]+/).filter(w => w.length > 1), left = [strip(low), strip(plain)].map(x => x.replace(/[^a-z0-9\u0080-\uffff]/g, '').length), n = words(strip(plain)).length;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length, letters = strip(low).replace(/[^a-z\u0080-\uffff]/g, '').length;
  const sort = [...p].map(c => /[a-z]/.test(c) ? 0 : /[A-Z]/.test(c) ? 1 : /\d/.test(c) ? 2 : 3), turns = sort.filter((k, i) => i && k !== sort[i - 1]).length / (p.length - 1);
  const odd = min >= SIGNIN_MIN && left[0] >= low.replace(/[^a-z0-9\u0080-\uffff]/g, '').length - 3;   // next to nothing in it is a word, a year or a repeat: Chrome's own suggestions come out as little mixed as .3
  const mixed = kinds >= 3 && (p.length >= 14 ? turns >= (odd ? .28 : .4) : turns >= .8);   // the sort a password maker gives, not Word2026!
  return new Set(low).size >= 7 && (mixed ? Math.max(...left) >= 6 : Math.min(...left) >= 8 && (n >= 3 || letters >= (min > 12 ? 14 : 16))) ? '' : MORE;
}
/** The same letters typed on two keyboards can arrive as different bytes; this makes them one. */
export const typed = (p: string) => p.normalize('NFKC');
/** Only its letters and numbers, small: spaces, dashes and capitals don't hide a password everybody knows. */
export const bare = (p: string) => typed(p).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** A 32-bit mark for one password (FNV-1a), for leaked.ts. About one good password in a million shares a mark and is asked to be another. */
export function mark(s: string): number { let h = 0x811c9dc5; for (const b of new TextEncoder().encode(s)) h = Math.imul(h ^ b, 0x01000193) >>> 0; return h; }
/** Why a password known from other companies' leaks won't do, or ''. marks: LEAKED from leaked.ts, which screens fetch only when somebody is
 *  choosing one. The check runs where they type and again on the server; the password goes to nobody else. */
export function leaked(p: string, marks: string): string {
  const k = mark(bare(p)), all = atob(marks); let lo = 0, hi = all.length / 4 - 1;
  while (lo <= hi) { const i = (lo + hi) >> 1, o = i * 4, v = (all.charCodeAt(o) | all.charCodeAt(o + 1) << 8 | all.charCodeAt(o + 2) << 16 | all.charCodeAt(o + 3) << 24) >>> 0; if (v === k) return 'That one is well known: it’s on lists of leaked passwords that people try first. Pick a different one.'; if (v < k) lo = i + 1; else hi = i - 1; }
  return '';
}
/** Why this won't do for signing in as `email`, or ''. */
export function weakSignIn(p: string, email = '', name = ''): string {
  const t = typed(p); if ([...t].length > SIGNIN_MAX) return `Use ${SIGNIN_MAX} characters or fewer.`;
  return weak(t, [email, name, 'service road serviceroad'], SIGNIN_MIN);
}
/** The whole check for a new sign-in password. */
export const unfit = (p: string, email: string, name: string, marks: string) => weakSignIn(p, email, name) || leaked(p, marks);
