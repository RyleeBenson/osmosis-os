import { AGENT } from '../brand.ts';
// Sorting a company's folder before anything in it is read (setup from a folder, 2026-12-20). Used on both sides: the
// browser sorts what the owner picked and shows it for their OK (web/src/folder.tsx); the server refuses the same kinds
// again, so a password file never reaches the model even if a page skips the check. No imports: node tests load it.

export type Kind = 'read' | 'personal' | 'secret' | 'system' | 'program' | 'media' | 'unsupported' | 'big';
export interface Sorted { kind: Kind; why: string; type: string }

/** Folders a computer fills with its own files: everything under them is left alone. */
const SKIP_DIR = /(^|\/)(\.[^/]+|node_modules|AppData|Library|\$RECYCLE\.BIN|System Volume Information|__MACOSX|Program Files( \(x86\))?|Windows|Applications)(\/|$)/i;
/** Passwords, keys and logins. Never read, never sent. */
const SECRET_NAME = /\b(pass ?words?|passwd|pwds?|passcodes?|logins?|log-?ins|credentials?|secrets?|2fa|recovery codes?|backup codes?|keychain|private keys?|seed phrase)\b/i;
const SECRET_EXT = /\.(kdbx|kdb|1pif|1pux|agilekeychain|opvault|pem|key|p12|pfx|ppk|asc|gpg|keystore|jks|ovpn)$/i;
const SECRET_FILE = /^(id_rsa|id_ed25519|id_ecdsa|\.env(\..*)?|\.npmrc|\.netrc|credentials|known_hosts)$/i;
/** Papers about one person that a workspace has no use for: left out unless the owner ticks them. */
const PERSONAL = /\b(direct deposit|void(ed)? (cheque|check)|bank(ing)? (info|details|form|statement)s?|sin|social insurance|t4s?|td1|t1|passports?|driver'?s? licen[cs]es?|health cards?|medical|sick notes?|doctor'?s? notes?|pay ?stubs?|payslips?|resumes?|background checks?|criminal record|wcb claim|disability)\b/i;
const SYSTEM = /^(\.|~\$|~lock\.|thumbs\.db$|desktop\.ini$|icon\r?$|\.ds_store$)|\.(lnk|tmp|temp|crdownload|part|partial|swp|ini|db|log|plist|url|webloc|alias)$/i;
const PROGRAM = /\.(exe|msi|dmg|pkg|app|dll|bat|cmd|com|sh|ps1|jar|apk|ipa|zip|rar|7z|tar|gz|tgz|bz2|iso|img|vhd|vmdk)$/i;
const MEDIA = /\.(mp4|mov|m4v|avi|wmv|mkv|webm|mp3|m4a|wav|aac|flac|ogg|aiff?)$/i;
const READ: [RegExp, string][] = [
  [/\.(xlsx|xlsm)$/i, 'Spreadsheet'], [/\.(csv|tsv)$/i, 'Spreadsheet'], [/\.pdf$/i, 'PDF'], [/\.docx$/i, 'Word document'],
  [/\.eml$/i, 'Saved email'], [/\.(txt|md|text)$/i, 'Note'], [/\.(jpe?g|png|webp|gif|heic|heif)$/i, 'Photo'],
];
const LATER: [RegExp, string][] = [
  [/\.xls$/i, 'an old Excel file: open it and save it as .xlsx'], [/\.doc$/i, 'an old Word file: open it and save it as .docx or PDF'],
  [/\.msg$/i, 'an Outlook message: drag it out of Outlook as .eml, or save it as PDF'], [/\.(pages|numbers|key)$/i, 'an Apple iWork file: export it as PDF, .docx or .xlsx'],
  [/\.(pptx?|odp)$/i, 'a slide deck: save it as PDF'], [/\.(odt|ods|rtf)$/i, 'save it as .docx, .xlsx or PDF'],
];
export const FILE_MAX = 20_000_000, PHOTO_MAX_BYTES = 40_000_000;
/** Past this many files the review says about how long the read takes before the owner presses Read. It is not a limit
 *  (Rylee 2026-12-20: setup reads the whole company folder, no setup fee). */
export const FOLDER_READ_MAX = 100;
/** About how long one file takes to read, for that estimate (the 2026-12-20 batch runs: 9 files in 29 s). */
export const FOLDER_SECONDS_A_FILE = 4;
/** A folder is walked this far and no further: a whole drive is not a company folder. */
export const FOLDER_WALK_MAX = 5000;

export const skipDir = (path: string) => SKIP_DIR.test(path);
const base = (p: string) => p.split('/').pop() ?? p;
const stem = (n: string) => n.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ');

/** Which pile a file goes in, by its path, name and size. */
export function sortFile(path: string, size: number): Sorted {
  const name = base(path), s = stem(name);
  if (SECRET_FILE.test(name) || SECRET_EXT.test(name) || SECRET_NAME.test(s)) return { kind: 'secret', type: 'Passwords or keys', why: 'Looks like passwords, logins or keys. Never read, and never leaves this computer.' };
  if (SYSTEM.test(name)) return { kind: 'system', type: 'System file', why: 'A file the computer keeps for itself.' };
  if (PROGRAM.test(name)) return { kind: 'program', type: 'Program or archive', why: 'Programs and zipped archives are not opened.' };
  if (MEDIA.test(name)) return { kind: 'media', type: 'Video or audio', why: `Video and audio are not read here. ${AGENT} can read a recording later.` };
  const r = READ.find(([re]) => re.test(name));
  if (!r) { const l = LATER.find(([re]) => re.test(name)); return { kind: 'unsupported', type: 'Other', why: l ? `This is ${l[1]}.` : `Not a kind of file ${AGENT} reads.` }; }
  const photo = r[1] === 'Photo';
  if (size > (photo ? PHOTO_MAX_BYTES : FILE_MAX)) return { kind: 'big', type: r[1], why: `Over ${photo ? 40 : 20} MB. Save a smaller copy to include it.` };
  if (PERSONAL.test(s) || PERSONAL.test(path)) return { kind: 'personal', type: r[1], why: 'Looks like a personal document. Left out unless you tick it.' };
  return { kind: 'read', type: r[1], why: '' };
}

/** True when a text file holds passwords (checked on the text itself, whatever the file is called). */
export function holdsPasswords(text: string): boolean {
  const lines = text.slice(0, 200_000).split(/\r?\n/);
  const hits = lines.filter(l => /\b(password|passwd|pwd|passcode|pin)\b\s*[:=]/i.test(l) || /\/\s*(password|pass)\s+\S{3,}/i.test(l) || /\b(password|passwd)\s+(is\s+)?\S*\d\S*/i.test(l)).length;
  return hits >= 1 && (hits >= 2 || /\b(user(name)?|login|email|account)\b/i.test(text));
}
