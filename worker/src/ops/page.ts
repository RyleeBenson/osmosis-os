// The shape of a company's page (settings.hub, drawn by hub.ts) and what a new company starts with. No imports, so sign-up can use it.
export interface HubCat { id: string; name: string; items: string[] }
/** Something the owner asked for that waits its turn: one tool is built at a time. */
export interface Next { id: string; name: string; ask: string; cat: string }
/** How an owner set one card: anything left out is worked out by the page itself. */
export interface CardLook { size?: Size; tone?: Tone; /** A picture of theirs, from the folder everyone can open (ourlook.ts). */ photo?: string }
/** How an owner set the whole page. */
export interface PageLook {
  /** What it says at the top, in place of the company's name. */
  title?: string;
  paper?: Paper;
  photo?: string;
  cards?: 'small';
  corners?: Corner;
  /** Visual card art style: clean live-data UI by default, never forced novelty 3D art. */
  style?: Style;
  /** Custom brand accent hex (#RRGGBB) applied across the workspace. */
  accent?: string;
  /** Spacing density across the workspace grid and cards. */
  density?: Density;
  /** Hide empty built-in screen cards automatically on Home (kept intact in + Add / Premade). */
  hideEmpty?: boolean;
  /** Hide the "Finish setting up" reminder bar after the owner dismisses it. */
  hideSetup?: boolean;
  /** Optional pinned live connector widget IDs shown on Home (e.g., "conn:<linkId>:summary"). */
  widgets?: string[];
  /** Built-in module keys hidden from the company UI (kept intact in Settings / API). */
  hiddenModules?: string[];
}
export const SIZES = ['small', 'wide', 'big', 'full'] as const;
export const TONES = ['blue', 'sky', 'ink', 'leaf', 'sand', 'sun', 'clay', 'rose', 'plum'] as const;
export const PAPERS = ['mist', 'cream', 'mint', 'blush', 'stone'] as const;
export const STYLES = ['clean', 'editorial', 'photo', 'illustrated'] as const;
export const DENSITIES = ['comfortable', 'compact'] as const;
export const CORNERS = ['round', 'crisp', 'square'] as const;
export type Size = typeof SIZES[number]; export type Tone = typeof TONES[number]; export type Paper = typeof PAPERS[number];
export type Style = typeof STYLES[number]; export type Density = typeof DENSITIES[number]; export type Corner = typeof CORNERS[number];
export interface Hub { cats: HubCat[]; off: string[]; queue?: Next[]; /** By ref. */ cards?: Record<string, CardLook>; look?: PageLook }
/** What a new company starts with. Only names to begin with: setup names them after the company (arrange), and an owner can rename them. */
export const NEW_HUB: Hub = { cats: [{ id: 'work', name: 'Day to day', items: [] }, { id: 'customers', name: 'Customers and money', items: [] }, { id: 'team', name: 'Team and files', items: [] }], off: [], look: { style: 'clean' } };
export const hubOf = (settings: any): Hub | null => settings?.hub && Array.isArray(settings.hub.cats) ? settings.hub : null;
