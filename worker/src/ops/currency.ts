// The money a company works in. A company has one
// currency, settings.currency: picked for it from its country when it signs up, changed by an owner in Settings until something
// has gone out in it (companycurrency.ts). So totals never add two currencies together, and nothing is ever converted. A company
// with nothing saved works in Canadian dollars, as every company did before. OSMOSIS's own prices are always Canadian dollars and
// don't use this file. Pure data and functions: the server and the web app both read it.
//
// Which company's money it is comes from around the call: currency-scope.ts on the server, setMoney in web/src/ops.ts on the web.

export const HOME = 'CAD';
let from: () => string | undefined = () => HOME;
/** Where "the company's currency" is read from. Set once, when the server or the web app starts. */
export const moneyFrom = (f: () => string | undefined) => { from = f; };
/** The currency of the company this work is for. */
export const cur = () => from() ?? HOME;

// Country to currency, from ISO 4217's own list (six-group.com, "List one", published 2026-09-17, read 2026-12-25). Where a
// country has two, the one its businesses price in: US dollars in Ecuador, El Salvador and Panama.
const BY: Record<string, string> = {
  CAD: 'CA', USD: 'US AS BQ EC FM GU IO MH MP PA PR PW SV TC TL VG VI', EUR: 'AD AT AX BE BG BL CY DE EE ES FI FR GF GP GR HR IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM VA XK YT',
  GBP: 'GB GG IM JE', AUD: 'AU CC CX KI NF NR TV', NZD: 'NZ CK NU TK', XCD: 'AG AI DM GD KN LC MS VC', XOF: 'BF BJ CI GW ML NE SN TG', XAF: 'CF CG CM GA GQ TD', XPF: 'NC PF WF', DKK: 'DK FO GL', NOK: 'NO SJ', CHF: 'CH LI', MAD: 'MA EH', XCG: 'CW SX', SHP: 'SH AC TA',
  AED: 'AE', AFN: 'AF', ALL: 'AL', AMD: 'AM', AOA: 'AO', ARS: 'AR', AWG: 'AW', AZN: 'AZ', BAM: 'BA', BBD: 'BB', BDT: 'BD', BHD: 'BH', BIF: 'BI', BMD: 'BM', BND: 'BN', BOB: 'BO', BRL: 'BR', BSD: 'BS', BTN: 'BT', BWP: 'BW', BYN: 'BY', BZD: 'BZ',
  CDF: 'CD', CLP: 'CL', CNY: 'CN', COP: 'CO', CRC: 'CR', CUP: 'CU', CVE: 'CV', CZK: 'CZ', DJF: 'DJ', DOP: 'DO', DZD: 'DZ', EGP: 'EG', ERN: 'ER', ETB: 'ET', FJD: 'FJ', FKP: 'FK', GEL: 'GE', GHS: 'GH', GIP: 'GI', GMD: 'GM', GNF: 'GN', GTQ: 'GT', GYD: 'GY',
  HKD: 'HK', HNL: 'HN', HTG: 'HT', HUF: 'HU', IDR: 'ID', ILS: 'IL PS', INR: 'IN', IQD: 'IQ', IRR: 'IR', ISK: 'IS', JMD: 'JM', JOD: 'JO', JPY: 'JP', KES: 'KE', KGS: 'KG', KHR: 'KH', KMF: 'KM', KPW: 'KP', KRW: 'KR', KWD: 'KW', KYD: 'KY', KZT: 'KZ',
  LAK: 'LA', LBP: 'LB', LKR: 'LK', LRD: 'LR', LSL: 'LS', LYD: 'LY', MDL: 'MD', MGA: 'MG', MKD: 'MK', MMK: 'MM', MNT: 'MN', MOP: 'MO', MRU: 'MR', MUR: 'MU', MVR: 'MV', MWK: 'MW', MXN: 'MX', MYR: 'MY', MZN: 'MZ', NAD: 'NA', NGN: 'NG', NIO: 'NI', NPR: 'NP',
  OMR: 'OM', PEN: 'PE', PGK: 'PG', PHP: 'PH', PKR: 'PK', PLN: 'PL', PYG: 'PY', QAR: 'QA', RON: 'RO', RSD: 'RS', RUB: 'RU', RWF: 'RW', SAR: 'SA', SBD: 'SB', SCR: 'SC', SDG: 'SD', SEK: 'SE', SGD: 'SG', SLE: 'SL', SOS: 'SO', SRD: 'SR', SSP: 'SS', STN: 'ST', SYP: 'SY', SZL: 'SZ',
  THB: 'TH', TJS: 'TJ', TMT: 'TM', TND: 'TN', TOP: 'TO', TRY: 'TR', TTD: 'TT', TWD: 'TW', TZS: 'TZ', UAH: 'UA', UGX: 'UG', UYU: 'UY', UZS: 'UZ', VES: 'VE', VND: 'VN', VUV: 'VU', WST: 'WS', YER: 'YE', ZAR: 'ZA', ZMW: 'ZM', ZWG: 'ZW',
};
const byCountry = new Map(Object.entries(BY).flatMap(([c, l]) => l.split(' ').map(x => [x, c] as const)));
export const CODES = Object.keys(BY);
export const isCode = (v: unknown): v is string => typeof v === 'string' && Object.hasOwn(BY, v);
/** What people price in there. Canadian dollars for a place not on the list. */
export const currencyIn = (country: string) => byCountry.get(country) ?? HOME;
/** A company's own currency from its saved settings. */
export const currencyOf = (settings: any): string => { const c = settings?.currency; return isCode(c) ? c : HOME; };

// Decimals as ISO 4217 has them, kept here so an old browser can't round differently from the server.
const NONE = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' ')), THREE = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));
export const decimals = (c = cur()) => NONE.has(c) ? 0 : THREE.has(c) ? 3 : 2;

// How big an everyday amount is, to the nearest ten, hundred and so on beside a dollar. Only for "is this a large charge" and
// "that rate looks like a slip of the keyboard", which were set in dollars: 1,500 yen is lunch. Never used to convert an amount.
const SIZE: [number, string][] = [
  [10, 'AFN BOB BTN BWP CNY CUP CVE CZK DKK DOP EGP ERN ETB GHS GMD GTQ GYD HKD HNL HTG INR KGS LSL MAD MDL MKD MOP MRU MUR MVR MXN MZN NAD NIO NOK PHP RUB SCR SEK SRD SZL THB TJS TRY TTD TWD UAH UYU VES YER ZAR ZMW ZWG'],
  [100, 'ALL AMD BDT DJF DZD HUF ISK JMD JPY KES KMF KPW KZT LKR LRD NPR PKR RSD SDG SOS VUV XPF'],
  [1000, 'AOA ARS BIF CDF CLP COP CRC IQD KRW MMK MNT MWK NGN PYG RWF SSP SYP TZS UGX XAF XOF'],
  [10_000, 'GNF IDR IRR KHR LAK LBP MGA UZS VND'],
];
/** An amount thought of in dollars, as big in this currency. big(1500) is 1500 in pounds and 150,000 in yen. */
export const big = (n: number, c = cur()) => n * (SIZE.find(([, l]) => l.split(' ').includes(c))?.[0] ?? 1);

let names: Intl.DisplayNames | null = null;
/** "British Pound". Falls back to the code. */
export const currencyName = (c = cur()) => { try { return (names ??= new Intl.DisplayNames('en', { type: 'currency' })).of(c) ?? c; } catch { return c; } };
const syms = new Map<string, string>([['CAD', '$'], ['CHF', 'CHF\u00a0']]);
/** What goes in front of an amount: "$", "£", "kr ". One made of letters keeps its space. */
export function sym(c = cur()): string {
  let s = syms.get(c); if (s !== undefined) return s;
  try { const p = new Intl.NumberFormat('en-CA', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol' }).formatToParts(0); s = p.slice(0, p.findIndex(x => x.type === 'integer')).map(x => x.value).join(''); } catch { s = ''; }
  if (!s) s = `${c}\u00a0`; syms.set(c, s); return s;
}

/** To the smallest amount of the currency: cents, whole yen, a thousandth of a dinar. */
export const roundTo = (n: number, c = cur()) => { const f = 10 ** decimals(c); return Math.round(n * f) / f; };
/** A price for one of something: two decimals even in yen, because ¥1.5 a kilometre is a real rate. */
export const roundRate = (n: number, c = cur()) => { const f = 10 ** Math.max(2, decimals(c)); return Math.round(n * f) / f; };
const digits = (n: number, d: number) => n.toLocaleString('en-CA', { minimumFractionDigits: d, maximumFractionDigits: d });
/** 1,234.50: the number alone, with the currency's decimals. */
export const amount = (n: number, c = cur()) => digits(Number(n) || 0, decimals(c));
/** £1,234.50 */
export const cash = (n: number, c = cur()) => `${sym(c)}${amount(n, c)}`;
/** -£1,234.50, with the minus in front. */
export const signed = (n: number, c = cur()) => `${n < 0 ? '-' : ''}${cash(Math.abs(n), c)}`;
/** £1,235: for totals where the pennies don't matter. */
export const cash0 = (n: number, c = cur()) => `${sym(c)}${Math.round(Number(n) || 0).toLocaleString('en-CA')}`;
/** £85 or £85.50: a price, as people write it. */
export const price = (n: number, c = cur()) => `${sym(c)}${(Number(n) || 0).toLocaleString('en-CA', { minimumFractionDigits: Number(n) % 1 ? decimals(c) : 0, maximumFractionDigits: Math.max(2, decimals(c)) })}`;
/** 1234.50 with no commas: for files and forms. */
export const fixed = (n: number, c = cur()) => (Number(n) || 0).toFixed(decimals(c));
/** £1234.50 with no commas: for the short lines in the activity log and in alerts. */
export const flat = (n: number, c = cur()) => `${sym(c)}${fixed(n, c)}`;

// Card payments (docs.stripe.com/currencies and /connect/direct-charges, read 2026-12-25). Stripe counts money in the smallest
// unit: cents, or whole yen. Iceland's and Uganda's money has no cents but Stripe still counts two, always 00.
const WHOLE = new Set('BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF'.split(' '));
/** How many of Stripe's units make one: 100, or 1 for yen. */
export const cardUnit = (c = cur()) => WHOLE.has(c) ? 1 : 100;
export const toCard = (n: unknown, c = cur()) => Math.round(roundTo(Number(n) || 0, c) * cardUnit(c));
export const fromCard = (units: number, c = cur()) => (Number(units) || 0) / cardUnit(c);
/** Stripe's smallest payment, in its units, for the currencies it names. Others are left to Stripe to refuse. */
const LEAST: Record<string, number> = { USD: 50, ARS: 50, AUD: 50, BRL: 50, CAD: 50, CHF: 50, COP: 50, EUR: 50, IDR: 50, ILS: 50, INR: 50, NZD: 50, PHP: 50, RUB: 50, SGD: 50, ZAR: 50, AED: 200, CZK: 1500, DKK: 250, GBP: 30, HKD: 400, HUF: 17500, JPY: 50, KRW: 50, MXN: 1000, MYR: 200, NOK: 300, PLN: 200, RON: 200, SEK: 300, THB: 1000 };
export const leastCard = (c = cur()) => LEAST[c] ?? 1;
/** Where a company can take cards on its own Stripe account with our fee on it. Brazil can't: Stripe doesn't let a platform
 *  outside Brazil collect a fee there. */
const CARD_COUNTRIES = new Set('AE AT AU BE BG CA CH CY CZ DE DK EE ES FI FR GB GI GR HK HR HU IE IT JP LI LT LU LV MT MX NL NO NZ PL PT RO SE SG SI SK TH US'.split(' '));
export const cardCountry = (country: string) => CARD_COUNTRIES.has(country);
/** Not in money with three decimals: Stripe rounds it, so an invoice couldn't be paid exactly. */
export const cardMoney = (c = cur()) => !THREE.has(c) && c !== 'MGA';

/** Said once on a quote, work order or invoice, because "$" alone can be several countries' money. Nothing for Canadian dollars, so
 *  those documents stay exactly as they were. */
export const amountsIn = (c = cur()) => c === HOME ? '' : `Amounts are in ${plainName(c)}.`;
/** "British pounds", "US dollars", "Japanese yen": in the middle of a sentence. */
export const plainName = (c = cur()) => {
  const n = currencyName(c); if (n === c) return c;
  let s = n; try { const p = new Intl.NumberFormat('en', { style: 'currency', currency: c, currencyDisplay: 'name' }).formatToParts(2).find(x => x.type === 'currency')?.value; if (p) s = p; } catch { /* the name above does */ }
  return s;
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const once = <T>(make: (c: string) => T) => { const m = new Map<string, T>(); return (c: string) => { let v = m.get(c); if (v === undefined) m.set(c, v = make(c)); return v; }; };
const own = once(c => { const y = sym(c).trim(); return { ends: new RegExp(`^(-?)(?:${esc(c)}|${y.endsWith('$') ? `(?:${c.slice(0, 2)}|${c[0]})?\\$|` : ''}${esc(y)})|(?:${esc(c)}|${esc(y)})$`, 'gi') }; });
/** Takes the company's own money sign, the commas and the spaces off what someone typed or a file holds: "£1,250.00" is 1250.00.
 *  Another country's sign stays on, so the amount is refused and never taken for the company's own money. Outside Canada "85,50"
 *  is read as 85.50, the way much of Europe writes it: with the comma dropped it would be a hundred times too much. */
export function bare(v: unknown, c = cur()): string {
  const s = String(v ?? '').replace(/\s/g, ''); if (c === HOME) return s.replace(/[$,]/g, '');
  const n = s.replace(own(c).ends, '$1');
  return /^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(n) ? n.replace(/\./g, '').replace(',', '.') : /^-?\d+,\d{1,2}$/.test(n) ? n.replace(',', '.') : n.replace(/,/g, '');
}
const inText = once(c => { const y = esc(sym(c).trim()), n = '\\d[\\d,]*(?:\\.\\d+)?'; return `-?(?:\\p{Sc}|(?<!\\p{L})(?:${y}|${c}))\\s?${n}${c === HOME ? '' : `|${n}\\s?(?:\\p{Sc}|(?:${y}|${c})(?!\\p{L}))`}`; });
/** Finds the amounts of money written in a text, in any currency's sign or the company's own letters ("kr 500"). A new one each
 *  time, because one marked g remembers where it stopped. */
export const moneyWords = (c = cur()) => new RegExp(inText(c), 'gu');

/** The amounts in a file's words: with a money sign in front, or two decimals. */
export const figuresIn = (text: string, c = cur()) => (text.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').match(new RegExp(`(?:\\p{Sc}|(?<!\\p{L})(?:${esc(sym(c).trim())}|${c})) ?\\d+(?:\\.\\d+)?|\\b\\d+\\.\\d{2}\\b`, 'gu')) ?? []).map(x => Number(x.replace(/[^\d.]/g, '')));

/** For the AI, after its other rules. Nothing for a company in Canadian dollars, whose instructions already fit. */
export const currencySays = (c = cur()) => c === HOME ? '' : ` This company works in ${plainName(c)} (${c}). Every amount in its own records is in ${c}, whatever a tool or field calls it: write it as ${cash(1250, c)}, never with another currency's sign and never converted. "Dollars" in these instructions means ${plainName(c)}. OSMOSIS's own prices are the exception: those are in Canadian dollars.`;
export const currencyNote = (c = cur()) => c === HOME ? '' : `\n-${currencySays(c)}`;
