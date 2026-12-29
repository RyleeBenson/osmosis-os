// The pictures for our own screens when there is nothing of the company's to draw yet: the premade cards, and an empty screen
// on the page. A real object on the card's own colour, one for each screen; flat shapes in two colours stand in when a picture
// can't be had. They say what the screen is for, never made-up records.
import { useState, type ReactNode } from 'react';

const n = (k: number) => Array.from({ length: k }, (_, i) => i);
const bar = (x: number, y: number, w: number, h: number, o = 1, r = Math.min(w, h) / 2) => <rect key={`${x}-${y}-${w}`} x={x} y={y} width={w} height={h} rx={r} opacity={o} />;
const dot = (x: number, y: number, r: number, o = 1) => <circle key={`${x}-${y}-${r}`} cx={x} cy={y} r={r} opacity={o} />;
const line = (d: string, w = 10, o = 1) => <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" opacity={o} />;
const card = (x: number, y: number, w: number, h: number, o: number, turn = 0, r = 14) => <rect key={`${x}-${y}-${turn}`} x={x} y={y} width={w} height={h} rx={r} opacity={o} transform={turn ? `rotate(${turn} ${x + w / 2} ${y + h / 2})` : undefined} />;
const map = <>{line('M-20 176C60 150 96 208 178 172S300 92 380 118', 22, .16)}{line('M70-10C92 60 60 104 104 150S196 210 188 260', 14, .16)}{line('M250-10C244 54 292 82 284 134S322 214 330 260', 14, .16)}</>;
const pin = (x: number, y: number, k = 1, o = 1) => <path key={`p${x}`} transform={`translate(${x} ${y}) scale(${k})`} opacity={o} fillRule="evenodd" d="M0 0C-24-30-34-46-34-64a34 34 0 1 1 68 0C34-46 24-30 0 0Zm0-78a14 14 0 1 0 0 28 14 14 0 0 0 0-28Z" />;

const ART: Record<string, ReactNode> = {
  '/jobs': <>{[[60, 1], [120, .5], [180, .24]].map(([y, o], i) => <g key={y} opacity={o}>{bar(40, y - 24, 48, 48, 1, 14)}{bar(108, y - 17, 190 - i * 34, 13)}{bar(108, y + 6, 110 - i * 14, 9, .5)}</g>)}</>,
  '/board': <>{[[34, 118, 1], [168, 158, .34], [84, 96, .34], [196, 98, 1], [34, 64, .34], [114, 178, 1]].map(([x, w, o], i) => bar(x, 38 + Math.floor(i / 2) * 60, w, 44, o, 12))}</>,
  '/calendar': <>{n(28).map(i => dot(48 + (i % 7) * 44, 48 + Math.floor(i / 7) * 48, 16, i === 16 ? 1 : [4, 9, 10, 11, 22].includes(i) ? .5 : .18))}</>,
  '/tickets': <>{card(100, 44, 170, 170, .22, -13)}{card(100, 44, 170, 170, .42, -4)}<g transform="rotate(6 189 131)">{card(104, 46, 170, 170, 1)}<g fill="var(--f)">{dot(104, 156, 11)}{dot(274, 156, 11)}{bar(128, 72, 84, 14)}{bar(128, 100, 122, 8, .5)}{bar(128, 118, 96, 8, .5)}{bar(128, 178, 122, 18, 1, 6)}</g><path d="M124 156H256" stroke="var(--f)" strokeWidth={4} strokeDasharray="2 10" strokeLinecap="round" /></g></>,
  '/rentals': <>{line('M82 132a98 66 0 0 1 188-30', 22)}{line('M278 108a98 66 0 0 1-188 30', 22, .4)}{line('M282 58v48h-48', 22)}{line('M78 182v-48h48', 22, .4)}</>,
  '/alerts': <>{dot(180, 120, 26)}{[56, 88, 122, 158].map((r, i) => <circle key={r} cx={180} cy={120} r={r} fill="none" stroke="currentColor" strokeWidth={14} opacity={.52 - i * .12} />)}</>,
  '/dash': <>{card(32, 32, 142, 88, .24)}{card(188, 32, 140, 176, .24)}{card(32, 134, 142, 74, 1)}{[40, 74, 56, 104].map((h, i) => bar(208 + i * 27, 190 - h, 17, h, 1, 5))}</>,
  '/calculators': <>{n(12).map(i => i === 7 ? null : bar(76 + (i % 4) * 54, 36 + Math.floor(i / 4) * 58, 44, i === 3 ? 106 : 48, i === 3 ? 1 : .28, 14))}</>,
  '/customers': <>{[78, 146, 214, 282].map((x, i) => dot(x, 120, 58, [1, .5, .32, .18][i]))}</>,
  '/quotes': <>{[[36, 96, .22], [134, 40, 1], [232, 72, .42]].map(([x, y, o]) => <g key={x}>{card(x, y, 86, 220, o)}</g>)}</>,
  '/tasks': <>{[56, 120, 184].map((y, i) => <g key={y}>{i ? <circle cx={72} cy={y} r={19} fill="none" stroke="currentColor" strokeWidth={6} opacity={.5} /> : <>{dot(72, y, 22)}<path d={`M62 ${y}l7 8 14-16`} fill="none" stroke="var(--f)" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" /></>}{bar(112, y - 8, [170, 200, 134][i], 16, i ? .4 : 1)}</g>)}</>,
  '/sales/pipeline': <>{[292, 220, 150, 84].map((w, i) => bar(34, 34 + i * 45, w, 36, [.2, .36, .6, 1][i], 10))}</>,
  '/inbox': <>{card(62, 48, 236, 150, .28, 0, 20)}{line('M72 62l108 84 108-84', 16)}</>,
  '/calls': <>{[30, 62, 104, 150, 88, 176, 120, 66, 98, 44, 24].map((h, i) => bar(42 + i * 26, 120 - h / 2, 14, h, i < 6 ? 1 : .34))}</>,
  '/pages': <>{card(92, 26, 232, 170, .26)}{card(36, 72, 232, 200, 1)}<g fill="var(--f)">{dot(58, 93, 6)}{dot(76, 93, 6)}{dot(94, 93, 6)}{bar(58, 124, 144, 22, 1, 7)}{bar(58, 158, 96, 12, .6)}</g></>,
  '/ads': <>{card(40, 34, 84, 172, 1)}{card(138, 34, 182, 80, .4)}{card(138, 128, 78, 78, .22)}{card(230, 128, 90, 78, .62)}</>,
  '/prices': <>{[52, 98, 144, 190].map((y, i) => <g key={y}>{bar(38, y - 7, [128, 92, 150, 108][i], 14)}{line(`M${[182, 146, 204, 162][i]} ${y + 5}H258`, 3, .32)}{bar(272, y - 7, 50, 14, i ? .5 : 1)}</g>)}</>,
  '/invoices': <>{card(112, 28, 150, 230, .3, 7)}{card(98, 34, 150, 240, 1)}<g fill="var(--f)">{bar(118, 60, 62, 12)}{[92, 112, 132].map(y => bar(118, y, 110, 6, .45))}{bar(160, 160, 68, 26, 1, 8)}</g></>,
  '/finance': <><path d="M-10 190C54 176 84 126 136 134S212 78 262 74 330 44 372 24V250H-10Z" opacity={.24} />{line('M-10 190C54 176 84 126 136 134S212 78 262 74 330 44 372 24', 12)}{dot(262, 74, 17)}</>,
  '/spend': <><circle cx={180} cy={120} r={68} fill="none" stroke="currentColor" strokeWidth={40} opacity={.22} /><circle cx={180} cy={120} r={68} fill="none" stroke="currentColor" strokeWidth={40} pathLength={100} strokeDasharray="34 66" transform="rotate(-90 180 120)" /><circle cx={180} cy={120} r={68} fill="none" stroke="currentColor" strokeWidth={40} pathLength={100} strokeDasharray="20 80" strokeDashoffset={-36} transform="rotate(-90 180 120)" opacity={.5} /></>,
  '/scheduled': <>{dot(180, 120, 90, .2)}{line('M180 66v54l38 28', 16)}</>,
  '/people': <>{n(6).map(i => <g key={i} opacity={i === 1 ? 1 : .34}>{dot(90 + (i % 3) * 90, 58 + Math.floor(i / 3) * 104, 20)}<path d={`M${54 + (i % 3) * 90} ${114 + Math.floor(i / 3) * 104}a36 30 0 0 1 72 0Z`} /></g>)}</>,
  '/team': <>{bar(36, 34, 188, 60, .28, 28)}{bar(128, 106, 196, 60, 1, 28)}{bar(36, 178, 122, 60, .28, 28)}</>,
  '/timesheets': <>{[[60, 120], [44, 150], [72, 104], [44, 128], [92, 72]].map(([y, h], i) => <g key={i}>{bar(46 + i * 56, 30, 40, 180, .16, 14)}{bar(46 + i * 56, y, 40, h, i === 3 ? 1 : .5, 14)}</g>)}</>,
  '/sheets': <><path d="M60 170a120 120 0 0 1 240 0Z" />{line('M20 194H340', 8, .4)}{line('M20 218H340', 8, .2)}</>,
  '/renewals': <><circle cx={180} cy={120} r={80} fill="none" stroke="currentColor" strokeWidth={20} opacity={.24} /><circle cx={180} cy={120} r={80} fill="none" stroke="currentColor" strokeWidth={20} strokeLinecap="round" pathLength={100} strokeDasharray="78 22" transform="rotate(-90 180 120)" />{line('M150 122l22 22 40-46', 16)}</>,
  '/safety': <><path d="M180 26l84 30v64c0 52-36 84-84 100-48-16-84-48-84-100V56Z" opacity={.26} />{line('M180 80v80M140 120h80', 22)}</>,
  '/live': <>{map}{line('M64 190C110 176 118 130 164 132S222 122 238 106', 8, .7)}{dot(64, 190, 12)}{pin(238, 106, 1.05)}</>,
  '/agents': <>{[[100, 1], [180, .5], [260, .28]].map(([x, o]) => <g key={x} opacity={o}><circle cx={x} cy={120} r={29} fill="none" stroke="currentColor" strokeWidth={11} strokeLinecap="round" pathLength={100} strokeDasharray="80 20" transform={`rotate(-50 ${x} 120)`} />{dot(x, 120, 9)}</g>)}</>,
  '/stock': <>{[[180, 24, .22], [142, 90, .5], [218, 90, .34], [104, 156, 1], [180, 156, .5], [256, 156, .22]].map(([x, y, o]) => card(x - 33, y, 66, 58, o, 0, 10))}</>,
  '/scan': <>{[10, 5, 16, 5, 8, 20, 5, 12, 5, 18, 8, 5, 14].reduce<{ x: number; o: ReactNode[] }>((a, w, i) => ({ x: a.x + w + 9, o: [...a.o, <rect key={i} x={a.x} y={50} width={w} height={140} rx={2} opacity={i > 7 ? .34 : 1} />] }), { x: 58, o: [] }).o}{line('M36 120H324', 6)}</>,
  '/fleet': <><path d="M34 86a22 22 0 0 1 22-22h146v104H34ZM214 90h50c10 0 16 4 22 12l30 34c6 7 10 12 10 20v12H214Z" opacity={.32} />{[92, 262].map(x => <g key={x}>{dot(x, 172, 33)}<circle cx={x} cy={172} r={13} fill="var(--f)" /></g>)}</>,
  '/sitemap': <>{map}{pin(120, 112, .8, .55)}{pin(222, 172, 1.25)}{pin(296, 90, .66, .4)}</>,
  '/files': <>{[[92, 30, .2], [78, 66, .36], [64, 102, .6], [50, 140, 1]].map(([x, y, o]) => card(x, y, 360 - x * 2, 190, o))}</>,
  '/prompts': <><rect x={58} y={46} width={244} height={112} rx={22} fill="none" stroke="currentColor" strokeWidth={14} />{line('M104 158v44l48-44', 14)}{line('M100 86h92M100 118h48', 12, .5)}{line('M176 118h80', 12)}</>,
  '/passwords': <><circle cx={112} cy={148} r={50} fill="none" stroke="currentColor" strokeWidth={24} />{line('M148 112L262 36M206 74l34 44M242 50l26 34', 20, .5)}</>,
  '/records': <>{n(4).map(r => n(3).map(c => bar([36, 166, 252][c], 36 + r * 46, [116, 72, 72][c], 32, r ? (c ? .18 : .4) : 1, 9)))}</>,
  '/capture': <>{line('M84 76V44h34M242 44h34v32M276 164v32h-34M118 196H84v-32', 13)}{dot(180, 120, 38, .34)}{dot(180, 120, 18)}</>,
  '/connections': <>{line('M180 120L78 66M180 120L82 186M180 120l104-62M180 120l98 62', 9, .34)}{dot(180, 120, 36)}{dot(78, 66, 22, .6)}{dot(82, 186, 18, .6)}{dot(284, 58, 18, .6)}{dot(278, 182, 24, .6)}</>,
};
const EDGE = ['/live', '/sitemap', '/finance', '/sheets'];   // these run off both sides, so a wide card crops them instead of showing where they end

/** The real thing on each card, drawn once and shipped with the app (demo/premade-art.mjs): public/still/<name>.webp. */
const STILL = new Set(['jobs', 'board', 'calendar', 'tickets', 'rentals', 'alerts', 'dash', 'calculators', 'customers', 'quotes', 'tasks', 'pipeline', 'inbox', 'calls', 'pages', 'ads', 'prices', 'invoices', 'finance', 'spend', 'scheduled', 'people', 'team', 'timesheets', 'sheets', 'renewals', 'safety', 'live', 'agents', 'stock', 'scan', 'fleet', 'sitemap', 'files', 'records', 'capture', 'connections']);
/** Novelty 3D assets retired from default display (only shown when the owner explicitly selects Illustrated style). */
const SAME: Record<string, string> = { '/sales/pipeline': 'pipeline' }, stillOf = (to: string) => { const n = SAME[to] ?? to.slice(1); return STILL.has(n) ? n : ''; };

const ICON_PATH: Record<string, string> = {
  '/jobs': 'M3 7h18v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm5 0V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  '/board': 'M4 5h6v6H4V5Zm10 0h6v10h-6V5ZM4 15h6v4H4v-4Z',
  '/calendar': 'M4 6h16v14H4V6Zm4-3v4m8-4v4M4 11h16',
  '/tickets': 'M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4V7Zm9 0v12',
  '/rentals': 'M4 12a8 8 0 0 1 14-5m2 5a8 8 0 0 1-14 5M18 3v4h-4M6 21v-4h4',
  '/alerts': 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8Zm-4.5 11a1.5 1.5 0 0 1-3 0',
  '/dash': 'M4 19V5m0 14h16M8 15v-4m4 4V8m4 7v-2',
  '/calculators': 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 4h8m-8 5h2m4 0h2m-8 4h2m4 0h2',
  '/customers': 'M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7 8v-1a3 3 0 0 0-2.2-2.9M5 19v-1a3 3 0 0 1 2.2-2.9',
  '/quotes': 'M6 3h9l4 4v14H6V3Zm8 0v5h5M9 13h6m-6 4h4',
  '/tasks': 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  '/sales/pipeline': 'M4 6h16l-6 7v5l-4-2v-3L4 6Z',
  '/inbox': 'M3 7h18v11H3V7Zm0 0 9 7 9-7',
  '/calls': 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z',
  '/pages': 'M4 5h16v14H4V5Zm0 4h16M8 13h5m-5 3h8',
  '/ads': 'M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1Zm12-3a5 5 0 0 1 0 8',
  '/prices': 'M4 12V4h8l8 8-8 8-8-8Zm4-4h.01',
  '/invoices': 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 6h6m-6 4h6m-6 4h3',
  '/finance': 'M4 17l5-5 4 4 7-7m0 0h-5m5 0v5',
  '/spend': 'M12 3a9 9 0 1 0 9 9h-9V3Zm3 .5A9 9 0 0 1 20.5 9H15V3.5Z',
  '/scheduled': 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  '/people': 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  '/team': 'M4 6h16v10H8l-4 4V6Z',
  '/timesheets': 'M6 3h12v18H6V3Zm3 6h6m-6 4h6m-6 4h4',
  '/sheets': 'M4 6h16v12H4V6Zm0 5h16m-9-5v12',
  '/renewals': 'M12 4a8 8 0 1 1-7.5 5.2M4 4v5h5m0 3 2 2 4-4',
  '/safety': 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Zm0 6v4m0 3h.01',
  '/live': 'M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11Zm0-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  '/agents': 'M12 3l2.2 5.2L19 10l-4.8 1.8L12 17l-2.2-5.2L5 10l4.8-1.8L12 3Z',
  '/stock': 'M4 7l8-4 8 4v10l-8 4-8-4V7Zm0 0 8 4 8-4m-8 4v10',
  '/scan': 'M4 8V5h3m10 0h3v3m0 8v3h-3M7 19H4v-3m3-4h10',
  '/fleet': 'M3 7h11v9H3V7Zm11 2h4l3 3v4h-7V9Zm-8 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm11 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  '/sitemap': 'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2V6Zm5-2v14m6-12v14',
  '/files': 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  '/prompts': 'M5 6h14v9H9l-4 3V6Zm4 4h6m-6 3h4',
  '/passwords': 'M8 15a4 4 0 1 1 3.9-5H21v3h-2v2h-2v-2h-5.1A4 4 0 0 1 8 15Z',
  '/records': 'M4 6h16v12H4V6Zm0 4h16M10 10v8',
  '/capture': 'M4 8h4l1.5-2h5L16 8h4v11H4V8Zm8 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  '/connections': 'M9 7H6a4 4 0 0 0 0 8h3m6-8h3a4 4 0 0 1 0 8h-3m-6-4h6',
};

/** Crisp geometric monoline icon for the default Clean UI & Editorial workspace styles. */
export function ScreenIcon({ to }: { to: string }) {
  const d = ICON_PATH[to] ?? ICON_PATH['/records'];
  return <svg className="hc-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

/** The same for what isn't one of our screens: their own lists, tools, skills and numbers. */
const MARK: Record<string, string> = {
  tool: 'M4 5h16v14H4V5Zm0 4.5h16M7 7.2h.01M9.5 7.2h.01', list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01', skill: 'M12 3l2.2 5.2L19 10l-4.8 1.8L12 17l-2.2-5.2L5 10l4.8-1.8L12 3Zm6 13v4m2-2h-4',
  dash: 'M4 19V5m0 14h16M8 15v-4m4 4V8m4 7v-2', view: 'M4 6h16v12H4V6Zm0 4h16M10 10v8', file: 'M6 3h8l4 4v14H6V3Zm8 0v4h4', add: 'M12 5v14M5 12h14', setup: 'M12 3l2.2 5.2L19 10l-4.8 1.8L12 17l-2.2-5.2L5 10l4.8-1.8L12 3Z',
};
export const MarkIcon = ({ kind }: { kind: string }) => <svg className="hc-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={MARK[kind] ?? MARK.list} /></svg>;

export const hasArt = (to: string) => !!stillOf(to) || !!ART[to];
export function Art({ to, illustrated }: { to: string; illustrated?: boolean }) {
  const n = stillOf(to), [gone, setGone] = useState(false);
  if (illustrated && n && !gone) return <img className="hc-still" src={`/still/${n}.webp`} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setGone(true)} />;
  if (illustrated) return <svg className="hc-draw" viewBox="0 0 360 240" preserveAspectRatio={EDGE.includes(to) ? 'xMidYMid slice' : 'xMidYMid meet'} fill="currentColor" aria-hidden="true">{ART[to]}</svg>;
  return <ScreenIcon to={to} />;
}
