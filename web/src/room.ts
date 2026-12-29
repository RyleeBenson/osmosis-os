// A card on the page and the screen it opens are one thing: the screen takes the card's colours, edge to edge, with its name
// big and its rows plain (hub.css, "Rooms"). Only for companies on the one-page home, and only on screens that are a list.
import { useLayoutEffect } from 'react';
import { useMeta } from './ops';

/** The colours of our own screens. A colour goes with a kind of thing, so a card keeps it wherever it is moved. */
export const LOOK: Record<string, string> = { '/people': 'blue', '/customers': 'sand', '/prices': 'ink', '/files': 'sky', '/passwords': 'ink', '/prompts': 'sand', '/jobs': 'leaf', '/stock': 'clay', '/rentals': 'sky', '/fleet': 'ink', '/quotes': 'clay', '/invoices': 'leaf', '/calendar': 'blue', '/board': 'ink', '/tickets': 'clay', '/team': 'blue', '/timesheets': 'leaf', '/safety': 'clay', '/calls': 'sky', '/inbox': 'sand', '/dash': 'blue', '/alerts': 'clay', '/calculators': 'sand', '/tasks': 'leaf', '/sales/pipeline': 'blue', '/pages': 'ink', '/ads': 'clay', '/finance': 'blue', '/spend': 'sand', '/scheduled': 'sky', '/sheets': 'sand', '/renewals': 'ink', '/live': 'leaf', '/agents': 'blue', '/scan': 'sand', '/sitemap': 'leaf', '/records': 'ink', '/capture': 'clay', '/settings': 'sand', '/help': 'sky', '/more': 'blue', '/brief': 'ink', '/catch-up': 'ink', '/purchasing': 'sand', '/import': 'sky', '/roster': 'blue', '/projects': 'leaf', '/time': 'leaf', '/ask': 'ink', '/estimates': 'clay', '/master-tickets': 'clay', '/controls': 'leaf', '/accounting': 'leaf' };
const RING = ['leaf', 'clay', 'plum', 'rose'];   // not the four every company has: people, customers, prices and files. Nor sun: that is how the house does things (a skill)
/** A company's own list or tool: by its name, so it is the same on the card and on its screen. */
export const ringOf = (name: string) => RING[[...name].reduce((n, x) => n + x.charCodeAt(0), 0) % RING.length];

/** The room a screen is in, from its address: a job's own page is in the same room as the list it came from. */
export const roomOf = (path: string): string | undefined => LOOK[path] ?? LOOK['/' + path.split('/')[1]];
/** Takes the colour while the screen is open. */
export function useRoomIf(on: boolean, look: string | undefined) {
  // The window and the list inside it both ask for one, and the list goes first when a person is opened from it: the last still asking has it.
  useLayoutEffect(() => { if (!on || !look) return; const mine = { look }; asked.push(mine); paint(); return () => { asked.splice(asked.indexOf(mine), 1); paint(); }; }, [on, look]);
}
const asked: { look: string }[] = [], paint = () => { const h = document.documentElement, x = asked[asked.length - 1]; if (x) h.dataset.room = x.look; else delete h.dataset.room; };
/** For a screen whose colour depends on what it shows (a list of the company's own). Returns whether this company has rooms. */
export function useRoom(look: string | undefined, ref = '') { const { meta } = useMeta(), on = !!(meta?.settings as any)?.hub; useRoomIf(on, look && (toneOf(meta?.settings, ref) ?? look)); return on; }
/** The colour its owner gave a card, which its screen takes too. */
export const toneOf = (settings: any, ref: string): string | undefined => settings?.hub?.cards?.[ref]?.tone;
