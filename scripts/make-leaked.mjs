// Makes worker/src/leaked.ts: the passwords from public leaks that our own rule (password-rules.ts) would let through, as 32-bit marks, so the
// list is small and nobody has to read it. Run again only with a newer list: node scripts/make-leaked.mjs <file, one password a line, commonest first>
// The list used: Mark Burnett's ten million passwords (public domain), the commonest million, as npm's fxa-common-password-list 0.0.4 carries it.
import { readFileSync, writeFileSync } from 'node:fs';
import { bare, mark, weakSignIn } from '../worker/src/password-rules.ts';

// Sayings and examples people pick when they are told to use a few words. Checked the same way, spaces or not.
const SAID = ['correct horse battery staple', 'to be or not to be', 'to be or not to be that is the question', 'may the force be with you', 'may the fourth be with you', 'maythe4thbewithyou', 'the quick brown fox', 'the quick brown fox jumps over the lazy dog', 'once upon a time', 'once upon a time in a land far far away', 'live laugh love', 'all you need is love', 'let there be light', 'in the beginning was the word', 'open sesame please', 'three blind mice', 'twinkle twinkle little star', 'the lord is my shepherd', 'in god we trust', 'winter is coming', 'i am the owner here', 'this is my password', 'use three or four words', 'three or four words', 'four ordinary words', 'i love my family', 'i love my children', 'carpe diem carpe diem', 'hakuna matata'];
const out = new Set(SAID.map(bare));
readFileSync(process.argv[2], 'utf8').split(/\r?\n/).forEach((x, i) => {
  const k = bare(x); if ([...x].length >= 15 && k.length >= 15) { if (!weakSignIn(x) || !weakSignIn(k)) out.add(k); }
  else if (i < 100_000 && k.length >= 11 && !weakSignIn(k.replace(/(.{4})/g, '$1 '))) out.add(k);   // short on its own, long enough with spaces put in
});
const marks = Uint32Array.from([...new Set([...out].map(mark))]).sort();
writeFileSync(new URL('../worker/src/leaked.ts', import.meta.url), `// Made by scripts/make-leaked.mjs: ${marks.length} passwords known from public leaks, as marks. Don't edit by hand.\nexport const LEAKED = '${Buffer.from(marks.buffer).toString('base64')}';\n`);
console.log(marks.length, 'kept');
