// Who may do what with a shared sign-in. The server (passwords.ts) decides with it on every request; the screen (web/src/pages/Passwords.tsx)
// uses the same rule to know whom to lock a copy for.
export type Level = 'use' | 'copy' | 'manage';
export interface Who { use: string[]; copy: string[]; manage: string[] }
/** Everyone who works in the company; never a customer. */
export const PASSWORD_ROLES = ['owner', 'manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'];
const hits = (l: string[] | undefined, m: { id: string; role: string }) => !!l?.some(x => x === 'all' || x === `role:${m.role}` || x === `user:${m.id}`);
/** Owners manage whatever is shared. What a person kept to themselves is theirs alone, an owner's rank or not. */
export function levelFor(i: { kind: string; mine: boolean; by: string; who: Who }, m: { id: string; role: string }): Level | '' {
  if (i.mine) return i.by === m.id ? 'manage' : ''; if (!PASSWORD_ROLES.includes(m.role)) return ''; if (m.role === 'owner') return 'manage';
  return hits(i.who.manage, m) ? 'manage' : hits(i.who.copy, m) ? 'copy' : i.kind === 'password' && hits(i.who.use, m) ? 'use' : '';
}

// ---------- which address a sign-in is for ----------
/** example.com is that address and nothing else (www. aside). *.example.com is that one and every address under it, and only somebody who
 *  says so gets it: on many websites the addresses under one belong to other people. */
export const hostHit = (host: string, saved: string) => saved.startsWith('*.') ? host === saved.slice(2) || host.endsWith(saved.slice(1)) : host === saved;
/** Names under which anybody can have an address. The well-known ones, not every one there is. */
const SHARED = new Set('github.io gitlab.io pages.dev workers.dev web.app firebaseapp.com appspot.com run.app vercel.app netlify.app netlify.com herokuapp.com onrender.com fly.dev railway.app surge.sh glitch.me replit.app repl.co deno.dev azurewebsites.net azurestaticapps.net azurecontainerapps.io cloudapp.azure.com blob.core.windows.net web.core.windows.net azureedge.net cloudfront.net amazonaws.com awsapprunner.com amplifyapp.com elasticbeanstalk.com on.aws digitaloceanspaces.com ondigitalocean.app myshopify.com shopifypreview.com wixsite.com wixstudio.com editorx.io squarespace.com weebly.com weeblysite.com webflow.io wordpress.com wpengine.com wpcomstaging.com blogspot.com tumblr.com notion.site framer.app framer.website carrd.co strikingly.com godaddysites.com site123.me jimdosite.com square.site bigcartel.com mybigcommerce.com hubspotpagebuilder.com zendesk.com freshdesk.com atlassian.net sharepoint.com onmicrosoft.com slack.com force.com salesforce.com my.site.com service-now.com okta.com auth0.com onelogin.com bubbleapps.io retool.com softr.app glide.page glideapp.io ngrok.io ngrok.app ngrok-free.app loca.lt trycloudflare.com duckdns.org no-ip.org no-ip.com ddns.net dyndns.org hopto.org zapto.org synology.me myds.me quickconnect.to githubusercontent.com googleusercontent.com translate.goog readthedocs.io gitbook.io substack.com medium.com itch.io neocities.org 000webhostapp.com infinityfreeapp.com altervista.org cloudns.net eu.org us.com uk.com co.com gb.net br.com cn.com de.com jpn.com ru.com sa.com za.com'.split(' '));
const SECOND = /^(co|com|net|org|gov|gob|gouv|govt|go|edu|ac|sch|school|mil|or|ne|nom|gen|ltd|plc|me|web|info|biz|name|id|firm|ind|nhs|police|on|qc|bc|ab|mb|sk|ns|nb|nl|pe|yk|nt|nu)$/;
/** Why 'every address under it' won't do for this one, or ''. */
export function tooWide(host: string): string {
  const p = host.split('.'); if (p.length < 2 || SHARED.has(host) || (p.length === 2 && p[1].length === 2 && SECOND.test(p[0]))) return `Anybody can have an address under ${host}, so give the whole address of the sign-in page.`; return '';
}
/** Whether two addresses look like the same website's, for pointing out a sign-in saved for the one next door. Never for filling in. */
export const nextDoor = (a: string, b: string) => { const x = a.replace(/^\*\./, '').split('.'), y = b.replace(/^\*\./, '').split('.'); let n = 0; while (n < x.length && n < y.length && x[x.length - 1 - n] === y[y.length - 1 - n]) n++; return n >= 2 && !tooWide(x.slice(-n).join('.')); };
