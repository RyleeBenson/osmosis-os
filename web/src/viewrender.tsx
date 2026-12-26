// Experimental views (Layer 3), the screen side. A view is a spec checked against the fixed catalog in
// worker/src/ops/viewspec.ts, here again before anything is drawn. Each block type maps to one of our own components
// below; nothing in a spec is run as code. Data comes from the viewer's own API calls, so a block on something the
// viewer's role cannot open shows a plain "not open to you" line instead of data. The one write (a row button) asks the
// person to confirm, then calls the regular record endpoint, which checks again and keeps the earlier version.
import { price } from '../../worker/src/ops/currency';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { useMeta, can, coTax } from './ops';
import { isGst5 } from '../../worker/src/ops/tax';
import { Link, useRoute, toast, toastErr } from './ui';
import { Modal } from './pages/Projects';
import { homeView, makeMap, maplibregl, type Base } from './map';
import { mathOf, sayFormula, workOut } from '../../worker/src/ops/workedout';
import { checkSpec, withCalcs, daysUntilDate, CORE_SOURCES, coreRows, corePath, placeOf, sourceOpen, DATE_RANGES, RANGE_LABEL, passes, dateWindow, type DateRange, type FilterItem, type Field, type ViewSpec, type ViewElement } from '../../worker/src/ops/viewspec';

export type Sources = Record<string, { name: string; slug?: string; fields: Field[] }>;
type Rows = Record<string, any>[];
type Load = { rows: Rows | null; blocked?: string };
type Range = { within?: DateRange; from?: string; to?: string; custom?: boolean };
type Filters = Record<string, { q: string; picks: Record<string, string>; range?: Range | null }>;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const money = (n: number) => `${n < 0 ? '-' : ''}${price(Math.abs(n))}`;
const nice = (s: string) => s ? s.replace(/_/g, ' ').replace(/^./, m => m.toUpperCase()) : '';

/** All the fields a source has, with the two every category record carries. */
function fieldsFor(src: string, sources: Sources): Field[] | null {
  if (sources[src]) return sources[src].fields;
  if (src.startsWith('core:')) { const f = CORE_SOURCES[src.slice(5)]?.fields ?? null, t = coTax(); return f && !isGst5(t) ? f.map(x => x.key === 'gst' ? { ...x, label: t.rate ? t.name : 'Tax' } : x) : f; }
  return null;
}

const dayOf = (v: any) => new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
/** "19 days ago", for a date that has run out. */
/** A model year reads 2020, not 2,020. */
const YEAR = /^(model |build )?year( built)?$/i;
const agoOf = (v: any) => { const n = -daysUntilDate(TODAY, String(v).slice(0, 10)); return n === 1 ? 'yesterday' : `${n.toLocaleString('en-CA')} days ago`; };

/** Show one value the way its type reads. */
function Value({ f, v }: { f?: Field; v: any }) {
  if (v === undefined || v === null || v === '') return <span className="faint">—</span>;
  switch (f?.type) {
    case 'money': return <span className="mono">{money(Number(v))}</span>;
    case 'number': return <span className="mono">{Number(v).toLocaleString('en-CA', { useGrouping: !YEAR.test(f.label) })}{f.unit ?? ''}</span>;
    case 'date': if (f.expires && String(v).slice(0, 10) < TODAY) return <span className="vr-late">{dayOf(v)} <b>{agoOf(v)}</b></span>; return <span>{new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}</span>;
    case 'yesno': return <span>{v === 'yes' ? 'Yes' : 'No'}</span>;
    case 'link': return <a href={String(v)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{String(v).replace(/^https?:\/\//, '').slice(0, 40)}</a>;
    case 'email': return <a href={`mailto:${v}`} onClick={e => e.stopPropagation()}>{String(v)}</a>;
    case 'choice': return <span>{nice(String(v))}</span>;
    default: return <span>{String(v)}</span>;
  }
}

// Date ranges count from the company's today (meta.today), not the browser's clock.
let TODAY = new Date().toISOString().slice(0, 10);
const matches = (row: any, filter: FilterItem[] = []) => filter.every(f => passes(row, f, TODAY));
function measure(rows: Rows, m: { op: string; field?: string }) {
  if (m.op === 'count' || !m.field) return rows.length;
  const nums = rows.map(r => r[m.field!]).filter(v => v !== '' && v !== null && v !== undefined).map(Number).filter(Number.isFinite);
  const sum = nums.reduce((a, b) => a + b, 0);
  return m.op === 'avg' ? (nums.length ? sum / nums.length : NaN) : rows.length && !nums.length ? NaN : sum;   // nobody's figures, or figures this person can't see, are not $0
}
const showMeasure = (n: number, m: { op: string; field?: string }, fields: Field[]) => {
  const on = fields.find(f => f.key === m.field), t = on?.type; if (!Number.isFinite(n)) return '—';   // nothing to average yet
  if (m.op !== 'count' && t === 'money') return money(n);
  return n.toLocaleString('en-CA', { maximumFractionDigits: m.op === 'avg' ? 1 : 2 }) + (m.op !== 'count' ? on?.unit ?? '' : '');
};

/** Where a row opens: a category record's page, or the core record's own page. */
function rowLink(src: string, row: any, sources: Sources) {
  if (src.startsWith('core:')) { const c = CORE_SOURCES[src.slice(5)]; return !c ? '' : c.link === '{link}' ? String(row.link ?? '') : c.link.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(row[k] ?? '')); }
  const s = sources[src]; return s?.slug ? `/custom/${s.slug}?record=${encodeURIComponent(row.id)}` : '';
}

/** Check the spec here too. Returns the clean spec or the plain reason it cannot be drawn. */
export function checkHere(spec: any, sources: Sources): { spec?: ViewSpec; error?: string } {
  const cats = Object.keys(sources).filter(k => k.startsWith('cat:'));
  try { return { spec: checkSpec(spec, { fieldsOf: s => fieldsFor(s, sources), categorySources: cats }) }; }
  catch (e) { return { error: (e as Error).message }; }
}

/** The whole view. `sources` are the categories this viewer can open (from the server); core sources are fixed. */
export function ViewRender({ spec: raw, sources: given }: { spec: any; sources: Sources }) {
  const checked = useMemo(() => checkHere(raw, given), [JSON.stringify(raw), JSON.stringify(given)]);
  // The columns this view works out itself join their source's fields, so every block reads them like any other.
  const calcs = checked.spec?.calculated;
  const sources = useMemo<Sources>(() => ({ ...given, ...Object.fromEntries([...new Set((calcs ?? []).map(x => x.source))].map(s => [s, { ...given[s], name: given[s]?.name ?? CORE_SOURCES[s.slice(5)]?.label ?? s, fields: withCalcs(s, fieldsFor(s, given) ?? [], calcs) }])) }), [JSON.stringify(given), JSON.stringify(calcs)]);
  const [got, setData] = useState<Record<string, Load>>({});
  const [filters, setFilters] = useState<Filters>({});
  const used = useMemo(() => checked.spec ? [...new Set(Object.values(checked.spec.elements).flatMap(e => [e.props.source, e.props.also?.source]).filter(Boolean))] as string[] : [], [checked.spec]);

  const { meta } = useMeta();
  if (meta?.today) TODAY = meta.today;
  const data = useMemo<Record<string, Load>>(() => !calcs?.length ? got : Object.fromEntries(Object.entries(got).map(([s, d]) => { const mine = withCalcs(s, [], calcs); return [s, !d.rows || !mine.length ? d : { ...d, rows: d.rows.map(r => ({ ...r, ...Object.fromEntries(mine.map(f => [f.key, workOut(f, sources[s].fields, r, TODAY) ?? ''])) })) }]; })), [got, sources, meta?.today]);
  async function load(src: string, again = false) {
    try {
      if (src.startsWith('core:')) {
        const c = CORE_SOURCES[src.slice(5)];
        // Don't ask for what this role can't open (the server refuses it anyway): say so without a refused request.
        if (c?.need && meta && !sourceOpen(c.need, meta.role, p => can(meta, p))) throw Object.assign(new Error('not open'), { status: 403 });
        const rows = coreRows(src.slice(5), await api(corePath(src.slice(5), TODAY)));
        setData(d => ({ ...d, [src]: { rows } }));
      } else {
        const r = await api(`/api/ops/custom/rows/${encodeURIComponent(src.slice(4))}`); setData(d => ({ ...d, [src]: { rows: r.rows } }));
      }
    } catch (e: any) {
      if (again && e.status !== 403 && e.status !== 404) return;   // a refresh that did not get through keeps what is on screen
      const what = src.startsWith('core:') ? CORE_SOURCES[src.slice(5)]?.label ?? 'this' : sources[src]?.name ?? 'this category';
      setData(d => ({ ...d, [src]: { rows: [], blocked: e.status === 403 || e.status === 404 ? `This part reads ${what}, which your role can't open, so it stays empty.` : `${what} did not load: ${e.message}` } }));
    }
  }
  useEffect(() => { if (meta) for (const s of used) load(s); }, [used.join(','), !!meta]);
  // Keeps itself current (2026-12-16): once a minute while the screen is being looked at, and when someone comes back to it.
  const again = useRef(() => {}); again.current = () => { if (document.visibilityState === 'visible' && navigator.onLine !== false) for (const s of used) load(s, true); };
  useEffect(() => {
    let last = Date.now(); const go = () => { last = Date.now(); again.current(); };
    const t = setInterval(go, 60_000), back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 15_000) go(); };
    document.addEventListener('visibilitychange', back); addEventListener('focus', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); removeEventListener('focus', back); };
  }, []);

  if (checked.error) return <div className="vr-broken small" role="alert">This view cannot be drawn: {checked.error} Use Revert to default to go back to the regular list.</div>;
  const spec = checked.spec!;
  const rowsOf = (src: string): Rows | null => {
    const d = data[src]; if (!d?.rows) return null;
    const bar = Object.values(spec.elements).find(e => e.type === 'FilterBar' && e.props.source === src && e.props.dateField);
    const f = filters[src] ?? { q: '', picks: {} };
    const range = f.range !== undefined ? f.range : bar?.props.dateRange ? { within: bar.props.dateRange as DateRange } : null;
    const dateItem: FilterItem | null = bar && range && (range.within || range.from || range.to) ? { field: bar.props.dateField, ...(range.within ? { within: range.within } : { from: range.from || undefined, to: range.to || undefined }) } : null;
    const q = f.q.trim().toLowerCase();
    return d.rows.filter(r => Object.entries(f.picks).every(([k, v]) => !v || String(r[k] ?? '') === v) && (!q || Object.values(r).some(v => String(v ?? '').toLowerCase().includes(q))) && (!dateItem || passes(r, dateItem, TODAY)));
  };
  const ctx: Ctx = { sources, rowsOf, blocked: s => data[s]?.blocked, all: s => data[s]?.rows ?? null, filters, setFilter: (s, f) => setFilters(x => ({ ...x, [s]: f })), reload: load };
  return <div className="vr">{draw(spec, spec.root, ctx)}</div>;
}

interface Ctx { sources: Sources; rowsOf: (s: string) => Rows | null; all: (s: string) => Rows | null; blocked: (s: string) => string | undefined; filters: Filters; setFilter: (s: string, f: Filters[string]) => void; reload: (s: string) => void }

function draw(spec: ViewSpec, id: string, ctx: Ctx): ReactNode {
  const e = spec.elements[id]; if (!e) return null;
  const kids = () => e.children.map(k => <div key={k} className="vr-cell">{draw(spec, k, ctx)}</div>);
  switch (e.type) {
    case 'Stack': return <div className="vr-stack">{kids()}</div>;
    case 'Grid': return <div className={`vr-grid ${e.children.every(k => spec.elements[k]?.type === 'KpiCard') ? 'vr-nums' : ''}`} style={{ ['--cols' as any]: e.props.columns }}>{kids()}</div>;
    case 'Heading': return <h2 className="vr-h">{e.props.text}</h2>;
    case 'Note': return <p className="small mute vr-note">{e.props.text}</p>;
    default: return <Block e={e} ctx={ctx} />;
  }
}

/** A block that reads a source: waits for it, says so if the viewer cannot open it. */
function Block({ e, ctx }: { e: ViewElement; ctx: Ctx }) {
  const p = e.props, src: string = p.source;
  if (e.type === 'ActionButton') return <ActionBtn p={p} ctx={ctx} />;
  const blocked = ctx.blocked(src), fields = fieldsFor(src, ctx.sources) ?? [];
  if (blocked) return <div className="vr-card vr-blocked small mute" role="note">{blocked}</div>;
  const rows = ctx.rowsOf(src);
  if (!rows) return <div className="vr-card"><div className="skeleton" style={{ height: 18, width: "40%" }} /><div className="skeleton" style={{ height: 14, marginTop: 10 }} /></div>;
  const fl = (k: string) => fields.find(f => f.key === k);
  switch (e.type) {
    case 'KpiCard': return <Kpi p={p} fields={fields} rows={rows.filter(x => matches(x, p.filter))} ctx={ctx} />;
    case 'StatusBadges': {
      const f = fl(p.field), order = f?.type === 'yesno' ? ['yes', 'no'] : f?.options ?? [];
      const counts = new Map<string, number>(); for (const r of rows) { const v = String(r[p.field] ?? ''); if (v) counts.set(v, (counts.get(v) ?? 0) + 1); }
      const keys = [...new Set([...order.filter(o => counts.has(o)), ...counts.keys()])];
      return <div className="vr-badges">{p.field.endsWith('__due') && <span className="small mute vr-badge-l">{f?.label.replace(/: status$/, '')}</span>}{keys.length ? keys.map(k => <span key={k} className="vr-badge"><span>{f?.type === 'yesno' ? `${f.label}: ${k === 'yes' ? 'Yes' : 'No'}` : nice(k)}</span><b className="mono">{counts.get(k)}</b></span>) : <span className="small mute">Nothing to count yet.</span>}</div>;
    }
    case 'FilterBar': return <FilterBar p={p} fields={fields} rows={ctx.all(src) ?? []} ctx={ctx} />;
    case 'DataTable': return <Table p={p} fields={fields} rows={rows} ctx={ctx} />;
    case 'BarChart': return <Bars p={p} fields={fields} rows={rows.filter(x => matches(x, p.filter))} />;
    case 'LineChart': return <Line p={p} fields={fields} rows={rows.filter(x => matches(x, p.filter))} />;
    case 'KanbanList': return <Kanban p={p} fields={fields} rows={rows.filter(x => matches(x, p.filter))} ctx={ctx} />;
    case 'MapBlock': return <MapBlock p={p} rows={rows.filter(x => matches(x, p.filter))} ctx={ctx} />;
    default: return null;
  }
}

/** The columns worth showing for the records behind a number: what they are called, what they were picked on, and the figure. */
function behind(p: any, fields: Field[]) {
  const want = [...fields.slice(0, 3).map(f => f.key), ...((p.filter ?? []) as FilterItem[]).map(f => f.field), p.measure.field, ...fields.slice(3).map(f => f.key)];
  return [...new Set(want.filter(k => k && fields.some(f => f.key === k)))].slice(0, 6) as string[];
}
const TONE_SAYS: Record<string, string> = { good: 'Good', watch: 'Keep an eye on it', bad: 'Needs attention' };
/** One number. Pressing it opens the records it counts. A status colour is on only when the view asked for one; a watch or
 *  bad number at zero is good news, so it shows green. */
function Kpi({ p, fields, rows, ctx }: { p: any; fields: Field[]; rows: Rows; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const n = measure(rows, p.measure), tone = !p.tone || !Number.isFinite(n) ? '' : p.tone !== 'good' && n === 0 ? 'good' : p.tone as string;
  return <>
    <button type="button" className={`vr-card vr-kpi ${tone ? `t-${tone}` : ''}`} onClick={() => setOpen(true)} title="See the records behind this number">
      <span className="eyebrow">{p.label}</span><b>{showMeasure(n, p.measure, fields)}</b>{tone && <span className="sr-only">{TONE_SAYS[tone]}</span>}</button>
    {open && <Modal title={p.label} onClose={() => setOpen(false)}><div onClick={e => { if ((e.target as Element).closest('a, tr.click')) setOpen(false); }}>
      <Table p={{ source: p.source, title: ctx.sources[p.source]?.name ?? CORE_SOURCES[p.source.slice(5)]?.label ?? 'Records', columns: behind(p, fields), limit: 200 }} fields={fields} rows={rows} ctx={ctx} /></div></Modal>}
  </>;
}

function FilterBar({ p, fields, rows, ctx }: { p: any; fields: Field[]; rows: Rows; ctx: Ctx }) {
  const cur = ctx.filters[p.source] ?? { q: '', picks: {} };
  const opts = (f: Field) => f.type === 'yesno' ? ['yes', 'no'] : f.options?.length ? f.options : [...new Set(rows.map(r => String(r[f.key] ?? '')).filter(Boolean))].sort().slice(0, 40);
  const df = p.dateField ? fields.find(x => x.key === p.dateField) : undefined;
  const range: Range | null = cur.range !== undefined ? cur.range ?? null : p.dateRange ? { within: p.dateRange } : null;
  const pick = range?.custom ? 'custom' : range?.within ?? '';
  const setRange = (r: Range | null) => ctx.setFilter(p.source, { ...cur, range: r });
  const win = range?.within ? dateWindow(range.within, TODAY) : null;
  return <div className="vr-filter row wrap">
    <input className="input" style={{ flex: '1 1 200px' }} placeholder="Search" aria-label="Search this view" value={cur.q} onChange={e => ctx.setFilter(p.source, { ...cur, q: e.target.value })} />
    {df && <select className="select" style={{ flex: '0 1 200px' }} aria-label={`${df.label}: when`} value={pick}
      onChange={e => { const v = e.target.value; setRange(v === '' ? null : v === 'custom' ? { custom: true, from: win?.from ?? TODAY, to: win?.to ?? TODAY } : { within: v as DateRange }); }}>
      <option value="">{df.label}: any time</option>
      {DATE_RANGES.map(r => <option key={r} value={r}>{df.label}: {RANGE_LABEL[r].toLowerCase()}</option>)}
      <option value="custom">{df.label}: pick dates</option>
    </select>}
    {df && range?.custom && <span className="row" style={{ gap: 6, flex: '1 1 260px', alignItems: 'center' }}>
      <input type="date" className="input" style={{ flex: '1 1 120px', minWidth: 0 }} aria-label={`${df.label} from`} value={range.from ?? ''} max={range.to || undefined} onChange={e => setRange({ ...range, from: e.target.value })} />
      <span className="small mute">to</span>
      <input type="date" className="input" style={{ flex: '1 1 120px', minWidth: 0 }} aria-label={`${df.label} to`} value={range.to ?? ''} min={range.from || undefined} onChange={e => setRange({ ...range, to: e.target.value })} />
    </span>}
    {(p.fields as string[]).map(k => { const f = fields.find(x => x.key === k); if (!f) return null; return <select key={k} className="select" style={{ flex: '0 1 180px' }} aria-label={f.label} value={cur.picks[k] ?? ''} onChange={e => ctx.setFilter(p.source, { ...cur, picks: { ...cur.picks, [k]: e.target.value } })}>
      <option value="">{f.label.replace(/: status$/, '')}: any</option>{opts(f).map(o => <option key={o} value={o}>{f.type === 'yesno' ? (o === 'yes' ? 'Yes' : 'No') : nice(o)}</option>)}</select>; })}
  </div>;
}

/** How each worked-out column on a block is worked out, in the fields' own names. */
function HowWorked({ keys, fields }: { keys: string[]; fields: Field[] }) {
  const set = keys.map(k => fields.find(f => f.key === k)).filter(f => f?.formula) as Field[];
  return set.length ? <div className="vr-how tiny mute">{set.map(f => <div key={f.key}><b>{f.label}</b> = {sayFormula(f.formula!, fields)}</div>)}</div> : null;
}

/** A table. Rows open the record. A row button sets one pick-list or yes/no field, after the person confirms. */
function Table({ p, fields, rows: all, ctx }: { p: any; fields: Field[]; rows: Rows; ctx: Ctx }) {
  const { go } = useRoute();
  const [ask, setAsk] = useState<any | null>(null); const [busy, setBusy] = useState(false);
  let rows = all.filter(x => matches(x, p.filter));
  if (p.sort?.field) { const k = p.sort.field, t = fields.find(f => f.key === k)?.type, dir = p.sort.dir === 'desc' ? -1 : 1; rows = [...rows].sort((a, b) => (a[k] ?? '') === '' || (b[k] ?? '') === '' ? ((a[k] ?? '') === '' ? 1 : 0) - ((b[k] ?? '') === '' ? 1 : 0) : (t === 'number' || t === 'money' ? (Number(a[k]) || 0) - (Number(b[k]) || 0) : String(a[k] ?? '').localeCompare(String(b[k] ?? ''))) * dir); }
  const limit = p.limit ?? 50, shown = rows.slice(0, limit), act = p.rowAction, af = act ? fields.find(f => f.key === act.field) : undefined;
  const label = (row: any) => String(row[p.columns[0]] ?? row.title ?? 'this record');
  async function run() {
    if (!ask) return; setBusy(true);
    try { await api(`/api/ops/custom/records/${encodeURIComponent(ask.id)}`, { method: 'PATCH', json: { data: { [act.field]: act.value } } }); toast(`${label(ask)}: ${af?.label ?? act.field} set to ${af?.type === 'yesno' ? (act.value === 'yes' ? 'Yes' : 'No') : nice(act.value)}. The earlier version is kept.`); setAsk(null); ctx.reload(p.source); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return <div className="vr-card vr-table">
    {p.title && <div className="vr-card-h"><b>{p.title}</b><span className="tiny mute">{rows.length > limit ? `First ${limit} of ${rows.length}` : `${rows.length} ${rows.length === 1 ? 'record' : 'records'}`}</span></div>}
    {shown.length === 0 ? <div className="small mute" style={{ padding: 14 }}>Nothing matches yet.</div> : <div className="vr-scroll"><table className="log tight">
      <thead><tr>{p.columns.map((k: string) => { const f = fields.find(x => x.key === k); return <th key={k} className={f?.type === 'number' || f?.type === 'money' ? 'n' : ''}>{f?.label ?? k}</th>; })}{act && <th aria-label="Row action" />}</tr></thead>
      <tbody>{shown.map((r, i) => { const to = rowLink(p.source, r, ctx.sources); return <tr key={r.id ?? i} className={to ? 'click' : ''} onClick={() => to && go(to)}>
        {p.columns.map((k: string, n: number) => { const f = fields.find(x => x.key === k); return <td key={k} className={f?.type === 'number' || f?.type === 'money' ? 'n' : f?.type === 'date' || f?.type === 'phone' || (!!r[k] && String(r[k]).length <= 12 && !/\s/.test(String(r[k]))) ? 'nb' : String(r[k] ?? '').length > 60 ? 'long' : ''} title={f?.formula ? mathOf(f, fields, r, TODAY) : undefined}>{n === 0 && to ? <Link to={to}><Value f={f} v={r[k]} /></Link> : <Value f={f} v={r[k]} />}</td>; })}
        {act && <td className="n" onClick={e => e.stopPropagation()}>{String(r[act.field] ?? '') === act.value ? <span className="tiny mute">Done</span> : <button className="btn sm ghost" onClick={() => setAsk(r)}>{act.label}</button>}</td>}
      </tr>; })}</tbody></table></div>}
    {shown.length > 0 && <HowWorked keys={p.columns} fields={fields} />}
    {ask && <div className="vr-confirm row wrap" role="alertdialog" aria-label="Confirm the change">
      <span className="small" style={{ flex: '1 1 240px' }}>Set <b>{af?.label}</b> to <b>{af?.type === 'yesno' ? (act.value === 'yes' ? 'Yes' : 'No') : nice(act.value)}</b> on <b>{label(ask)}</b>? The way it is now is kept in its history.</span>
      <button className="btn sm" disabled={busy} onClick={run}>{busy ? 'Saving…' : 'Yes, change it'}</button><button className="btn sm ghost" onClick={() => setAsk(null)}>Cancel</button>
    </div>}
  </div>;
}

function Bars({ p, fields, rows }: { p: any; fields: Field[]; rows: Rows }) {
  const g = fields.find(f => f.key === p.groupBy);
  const groups = new Map<string, Rows>(); for (const r of rows) { const k = String(r[p.groupBy] ?? '') || '(blank)'; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const list = [...groups].map(([k, rs]) => ({ k, n: measure(rs, p.measure) })).filter(x => Number.isFinite(x.n)).sort((a, b) => b.n - a.n).slice(0, 12);
  const max = Math.max(1, ...list.map(x => x.n));
  return <div className="vr-card"><div className="vr-card-h"><b>{p.title}</b></div>
    {list.length === 0 ? <div className="small mute">Nothing to show yet.</div> : <div className="vr-bars" role="list">{list.map(x => <div key={x.k} className="vr-bar" role="listitem">
      <span className="small vr-bar-l" title={x.k}>{g?.type === 'yesno' ? (x.k === 'yes' ? 'Yes' : x.k === 'no' ? 'No' : x.k) : nice(x.k)}</span>
      <span className="vr-bar-t"><i style={{ width: `${Math.max(2, (x.n / max) * 100)}%` }} /></span>
      <b className="small mono">{showMeasure(x.n, p.measure, fields)}</b></div>)}</div>}
  </div>;
}

function Line({ p, fields, rows }: { p: any; fields: Field[]; rows: Rows }) {
  const key = (d: string) => { if (p.bucket === 'month') return d.slice(0, 7); if (p.bucket === 'day') return d; const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); };
  const groups = new Map<string, Rows>(); for (const r of rows) { const d = String(r[p.dateField] ?? '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue; const k = key(d); groups.set(k, [...(groups.get(k) ?? []), r]); }
  const pts = [...groups].sort(([a], [b]) => a.localeCompare(b)).slice(-24).map(([k, rs]) => ({ k, n: measure(rs, p.measure) })).filter(x => Number.isFinite(x.n));
  const W = 600, H = 160, pad = 24, max = Math.max(1, ...pts.map(x => x.n));
  const xy = pts.map((x, i) => [pad + (pts.length > 1 ? (i / (pts.length - 1)) * (W - pad * 2) : (W - pad * 2) / 2), H - pad - (x.n / max) * (H - pad * 2)]);
  const label = (k: string) => p.bucket === 'month' ? new Date(`${k}-15T12:00:00`).toLocaleDateString('en-CA', { month: 'short', year: '2-digit' }) : new Date(`${k}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  return <div className="vr-card"><div className="vr-card-h"><b>{p.title}</b><span className="tiny mute">{p.bucket === 'week' ? 'By week' : p.bucket === 'month' ? 'By month' : 'By day'}</span></div>
    {pts.length === 0 ? <div className="small mute">Nothing dated yet.</div> : <>
      <svg viewBox={`0 0 ${W} ${H}`} className="vr-line" role="img" aria-label={`${p.title}: ${pts.map(x => `${label(x.k)} ${showMeasure(x.n, p.measure, fields)}`).join(', ')}`}>
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} className="vr-axis" />
        {xy.length > 1 && <polygon points={`${xy[0][0]},${H - pad} ${xy.map(q => q.join(',')).join(' ')} ${xy[xy.length - 1][0]},${H - pad}`} className="vr-area" />}
        <polyline points={xy.map(q => q.join(',')).join(' ')} className="vr-path" />
        {xy.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={3} className="vr-dot"><title>{label(pts[i].k)}: {showMeasure(pts[i].n, p.measure, fields)}</title></circle>)}
      </svg>
      <div className="row tiny mute" style={{ justifyContent: 'space-between' }}><span>{label(pts[0].k)}</span><span>Highest {showMeasure(max, p.measure, fields)}</span><span>{label(pts[pts.length - 1].k)}</span></div>
    </>}
  </div>;
}

function Kanban({ p, fields, rows, ctx }: { p: any; fields: Field[]; rows: Rows; ctx: Ctx }) {
  const g = fields.find(f => f.key === p.groupBy);
  const cols = g?.type === 'yesno' ? ['yes', 'no'] : [...new Set([...(g?.options ?? []), ...rows.map(r => String(r[p.groupBy] ?? '')).filter(Boolean)])];
  const blank = rows.some(r => !r[p.groupBy]);
  // Columns that don't fit scroll sideways inside the card; a More cue on the right edge says so (2026-12-14, the Mac app
  // cut the fifth column with no hint). It goes away at the end of the row.
  const ref = useRef<HTMLDivElement>(null); const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const f = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    f(); el.addEventListener('scroll', f, { passive: true }); const ro = new ResizeObserver(f); ro.observe(el);
    return () => { el.removeEventListener('scroll', f); ro.disconnect(); };
  }, [rows.length, cols.length]);
  const next = () => ref.current?.scrollBy({ left: 240, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return <div className="vr-card">{p.title && <div className="vr-card-h"><b>{p.title}</b></div>}
    <div className="vr-kwrap">{more && <button type="button" className="vr-kmore" onClick={next} aria-label="Scroll to more columns">More <span aria-hidden="true">&rarr;</span></button>}
    <div className="vr-kanban" ref={ref}>{[...cols, ...(blank ? [''] : [])].map(c => { const rs = rows.filter(r => String(r[p.groupBy] ?? '') === c); return <div key={c || '_'} className="vr-col">
      <div className="vr-col-h small"><b>{c ? (g?.type === 'yesno' ? (c === 'yes' ? 'Yes' : 'No') : nice(c)) : 'Not set'}</b><span className="mute mono">{rs.length}</span></div>
      {rs.slice(0, 8).map((r, i) => { const to = rowLink(p.source, r, ctx.sources); const body = <><b className="small">{String(r[p.cardTitle] ?? '') || 'Untitled'}</b>{(p.cardFields ?? []).map((k: string) => { const f = fields.find(x => x.key === k); return <div key={k} className="tiny mute">{f?.label}: <Value f={f} v={r[k]} /></div>; })}</>;
        return to ? <Link key={r.id ?? i} to={to} className="vr-kcard">{body}</Link> : <div key={r.id ?? i} className="vr-kcard">{body}</div>; })}
      {rs.length > 8 && <div className="tiny mute vr-kmore-n">and {rs.length - 8} more</div>}
    </div>; })}</div></div>
    <HowWorked keys={p.cardFields ?? []} fields={fields} />
  </div>;
}

/** A map with a pin per record that has a place (2026-12-15). One or two layers; pins open the record. Records with no
 * place are counted, never dropped without a word. Satellite by default, as every map in Ops. */
export const LAYER = ['#D4AF37', '#6FA8DC']; // on satellite imagery in either theme: gold and a light blue, dark text on both
export interface PinLayer { src: string; i: number; name: string; label?: string; rows: Rows; placed: Rows; missing: number; blocked?: string }
/** The one or two layers of a map block: the rows that have a place, and how many have none. */
export function pinLayers(p: any, rows: Rows, alsoRows: Rows, blocked: (s: string) => string | undefined): PinLayer[] {
  return [{ src: p.source as string, rows, label: p.label as string | undefined }, ...(p.also ? [{ src: p.also.source as string, rows: alsoRows, label: p.also.label as string | undefined }] : [])]
    .map((l, i) => { const key = l.src.slice(5), placed = l.rows.filter(r => placeOf(key, r));
      return { ...l, i, placed, missing: l.rows.length - placed.length, name: CORE_SOURCES[key]?.label.replace(/ \(.*\)$/, '') ?? l.src, blocked: blocked(l.src) }; });
}
/** Put the pins of each layer on a map. Records at the same spot (jobs at one site, vehicles in one location) share one pin with
 * a count; it lists them. Pins open the record. Returns the markers (to take off later) and the area they cover. */
export function placePins(m: maplibregl.Map, layers: PinLayer[], go: (to: string) => void, sources: Sources) {
  const markers: maplibregl.Marker[] = [], b = new maplibregl.LngLatBounds();
  for (const l of layers) {
    const key = l.src.slice(5), spots = new Map<string, { pos: [number, number]; rows: any[] }>();
    for (const r of l.placed) { const pos = placeOf(key, r)!, k = `${pos[0].toFixed(4)},${pos[1].toFixed(4)}`; b.extend(pos); (spots.get(k) ?? spots.set(k, { pos, rows: [] }).get(k)!).rows.push(r); }
    for (const { pos, rows: here } of spots.values()) {
      const nameOf = (r: any) => String((l.label && r[l.label]) || r.number || r.unit_no || r.name || r.title || 'Record');
      const dot = document.createElement('button'); dot.type = 'button'; dot.className = `vr-pin${here.length > 1 ? ' many' : ''}`; dot.style.background = LAYER[l.i];
      if (here.length > 1) dot.textContent = String(here.length);
      const label = here.length > 1 ? `${here.length} ${l.name.toLowerCase()} here` : nameOf(here[0]); dot.setAttribute('aria-label', label); dot.title = label;
      dot.addEventListener('click', ev => {
        ev.stopPropagation();
        if (here.length === 1) { const to = rowLink(l.src, here[0], sources); if (to) go(to); return; }
        const box = document.createElement('div'); box.className = 'vr-pop';
        for (const r of here.slice(0, 12)) { const to = rowLink(l.src, r, sources), btn = document.createElement('button'); btn.type = 'button'; btn.textContent = [r.number, nameOf(r) !== r.number ? nameOf(r) : ''].filter(Boolean).join(' · '); btn.addEventListener('click', () => to && go(to)); box.appendChild(btn); }
        if (here.length > 12) { const more = document.createElement('div'); more.className = 'tiny mute'; more.textContent = `and ${here.length - 12} more`; box.appendChild(more); }
        new maplibregl.Popup({ offset: 14, maxWidth: '260px' }).setLngLat(pos).setDOMContent(box).addTo(m);
      });
      markers.push(new maplibregl.Marker({ element: dot }).setLngLat(pos).addTo(m));
    }
  }
  return { markers, bounds: b };
}
/** The legend line of one layer. */
export const layerLine = (l: PinLayer) => l.blocked ? `${l.name}: not open to your role` : `${l.name}: ${l.placed.length} on the map${l.missing ? `, ${l.missing} with no place` : ''}`;
/** Rows of a map layer after its own filter. */
export const layerRows = (rows: Rows, filter?: FilterItem[], today = TODAY) => rows.filter(x => (filter ?? []).every(f => passes(x, f, today)));
function MapBlock({ p, rows, ctx }: { p: any; rows: Rows; ctx: Ctx }) {
  const { go } = useRoute();
  const el = useRef<HTMLDivElement>(null), map = useRef<maplibregl.Map | null>(null), pins = useRef<maplibregl.Marker[]>([]);
  const alsoRows = p.also ? layerRows(ctx.rowsOf(p.also.source) ?? [], p.also.filter) : [];
  const layers = pinLayers(p, rows, alsoRows, ctx.blocked);
  const key = layers.map(l => l.placed.map(r => r.id).join(',')).join('|');
  useEffect(() => {
    if (!el.current) return;
    if (!map.current) map.current = makeMap(el.current, (p.base as Base) ?? 'satellite', ...homeView());
    const m = map.current; pins.current.forEach(x => x.remove());
    const { markers, bounds: b } = placePins(m, layers, go, ctx.sources); pins.current = markers;
    const fit = () => { if (!b.isEmpty()) m.fitBounds(b, { padding: 48, maxZoom: 12, duration: 0 }); };
    if (m.loaded()) fit(); else m.once('load', fit);
  }, [key]);
  useEffect(() => () => { map.current?.remove(); map.current = null; }, []);
  const total = layers.reduce((n, l) => n + l.placed.length, 0);
  return <div className="vr-card vr-mapcard">{p.title && <div className="vr-card-h"><b>{p.title}</b></div>}
    <div className="vr-mapwrap"><div ref={el} className="vr-map" role="region" aria-label={`Map: ${layers.map(l => `${l.placed.length} ${l.name.toLowerCase()}`).join(', ')}`} />
      {!total && <div className="vr-map-empty small">{layers.some(l => l.rows.length) ? 'None of these have a place on the map yet. Add a site with a location, or set the location.' : 'Nothing matches yet.'}</div>}</div>
    <div className="vr-legend tiny">{layers.map(l => <span key={l.i}><i style={{ background: LAYER[l.i] }} />{layerLine(l)}</span>)}</div>
  </div>;
}

function ActionBtn({ p, ctx }: { p: any; ctx: Ctx }) {
  const { go } = useRoute();
  const to = p.action === 'add_record' ? (ctx.sources[p.target]?.slug ? `/custom/${ctx.sources[p.target]!.slug}?add=1` : '') : p.target;
  if (!to) return null;
  return <div><button className="btn sm ghost" onClick={() => go(to)}>{p.label}</button></div>;
}
