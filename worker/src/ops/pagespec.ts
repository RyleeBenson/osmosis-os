// Pages for people outside the company: what a page may be made of, and the checks. No dependencies but viewspec, so the
// server, the screen and the tests share it. A page is a short list of blocks. Nothing in it runs as code, and the server
// fills each block itself: a visitor's browser gets the finished values, never a record.
import { typed } from '../asktext';
import { FIELD_TYPES, isExpiryField, passes, dueOf, DATE_RANGES, type Field, type FilterItem } from './viewspec';

export type Access = 'private' | 'public';
export interface TextBlock { id: string; type: 'text'; heading?: string; body: string }
/** Facts about the record the link is for. */
export interface FactsBlock { id: string; type: 'facts'; heading?: string; fields: string[] }
/** Rows from one of the company's own lists: only these fields, only rows that match. */
export interface ListBlock { id: string; type: 'list'; heading?: string; source: string; fields: string[]; where: FilterItem[]; empty?: string }
/** One thing that must be true of the linked record before the form is taken. */
export interface Gate { field: string; rule: 'not_expired' | 'filled' | 'is'; value?: string }
export interface FormField { field: string; required?: boolean }
/** Set by the server from the linked record or the picked row, so a visitor can't answer as someone else. */
export interface Fill { field: string; from: 'linked' | 'pick'; take: string }
export interface FormBlock { id: string; type: 'form'; heading?: string; note?: string; /** A category id, or 'linked': a change to the linked record that waits for a person. */ into: string; fields: FormField[];
  files?: { label: string; max: number; required?: boolean }; /** A list block the visitor picks a row from. */ pick?: string; fill: Fill[]; gates: Gate[]; button: string; thanks: string }
export type Block = TextBlock | FactsBlock | ListBlock | FormBlock;
export interface PageDef { access: Access; /** What each private link is about: '' | 'job' | a category id. */ about: string; heading: string; intro: string; blocks: Block[] }
export interface PageCtx { cats: Map<string, { name: string; fields: Field[] }> }

/** What a customer's link may show about a job. Fixed: no money, notes, staff names or other customers. */
export const JOB_FACTS: Field[] = [
  { key: 'number', label: 'Job', type: 'text' }, { key: 'work', label: 'Work', type: 'text' }, { key: 'status', label: 'Status', type: 'text' },
  { key: 'date', label: 'Date', type: 'date' }, { key: 'site', label: 'Site', type: 'text' }, { key: 'units', label: 'Units', type: 'text' },
  { key: 'arrival', label: 'Arrival', type: 'text' },
];
export const MAX_BLOCKS = 60, MAX_ROWS = 2000, MAX_FILES = 20;
const bad = (m: string): never => { throw Object.assign(new Error(m), { status: 400 }); };
const txt = (v: unknown, max: number) => typed(String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' '), max);
/** A page on our address must never collect these, whoever asks for it. */
const NEVER = /\b(pass ?(word|code|phrase)|pin (number|code)|cvv|cvc|security code|(credit|debit|bank) ?card|card number|account number|transit number|routing number|social insurance|s\.?i\.?n\.?|social security|passport|driver'?s? licen[cs]e number)\b/i;
export const neverAsk = (label: string) => NEVER.test(label) && !/business|insur(ance|er) (polic|cert|expir)/i.test(label);

export const aboutFields = (about: string, ctx: PageCtx): Field[] => about === 'job' ? JOB_FACTS : ctx.cats.get(about)?.fields ?? [];

/** Check a page. Every list and field must exist; what a form takes is limited to what it names. */
export function checkPage(raw: any, ctx: PageCtx): PageDef {
  const access: Access = raw?.access === 'public' ? 'public' : 'private';
  const about = access === 'public' ? '' : txt(raw?.about, 60);
  if (about && about !== 'job' && !ctx.cats.has(about)) bad('The page is about a list that is not there.');
  const linked = aboutFields(about, ctx);
  const heading = txt(raw?.heading, 90) || bad('Give the page a heading.');
  const list: any[] = Array.isArray(raw?.blocks) ? raw.blocks : [];
  if (!list.length) bad('Add at least one part to the page.');
  if (list.length > MAX_BLOCKS) bad(`A page can have up to ${MAX_BLOCKS} parts.`);
  const ids = new Set<string>(), idOf = (b: any, i: number) => { let id = /^[a-z][a-z0-9_]{0,20}$/.test(String(b?.id ?? '')) ? String(b.id) : `b${i + 1}`; while (ids.has(id)) id = `${id}x`; ids.add(id); return id; };
  const pickFields = (keys: unknown, fields: Field[], where: string) => {
    const out = [...new Set((Array.isArray(keys) ? keys : []).map(String))]; if (!out.length) bad(`Pick the fields ${where} shows.`);
    for (const k of out) if (!fields.some(f => f.key === k)) bad(`There is no field ${k} for ${where}.`);
    return out.slice(0, 30);
  };
  const blocks: Block[] = list.map((b, i) => {
    const id = idOf(b, i), h = txt(b?.heading, 90), head = h ? { heading: h } : {};
    if (b?.type === 'text') return { id, type: 'text', ...head, body: txt(b.body, 2000) || bad('A text part is empty.') };
    if (b?.type === 'facts') { if (!about) bad('Facts need a private page that is about a job or a record.'); return { id, type: 'facts', ...head, fields: pickFields(b.fields, linked, 'the facts') }; }
    if (b?.type === 'list') {
      const cat = ctx.cats.get(String(b.source ?? '')) ?? bad('A list on the page is not one of your lists.');
      const where: FilterItem[] = (Array.isArray(b.where) ? b.where : []).slice(0, 20).map((w: any) => {
        const f = cat.fields.find(x => x.key === w?.field) ?? bad(`There is no field ${w?.field} in ${cat.name} to filter on.`);
        if (w.within) { if (f.type !== 'date' || !DATE_RANGES.includes(w.within)) bad(`${f.label} can't be filtered that way.`); return { field: f.key, within: w.within }; }
        if (w.from || w.to) { if (f.type !== 'date') bad(`${f.label} is not a date.`); return { field: f.key, ...(w.from ? { from: txt(w.from, 10) } : {}), ...(w.to ? { to: txt(w.to, 10) } : {}) }; }
        const is = txt(w.is, 80); if (!is) bad(`Say what ${f.label} must be.`);
        const opt = f.type === 'choice' ? f.options?.find(o => o.toLowerCase() === is.toLowerCase()) ?? bad(`${f.label} is never "${is}".`) : is;
        return { field: f.key, is: opt };
      });
      return { id, type: 'list', ...head, source: String(b.source), fields: pickFields(b.fields, cat.fields, cat.name), where, ...(txt(b.empty, 160) ? { empty: txt(b.empty, 160) } : {}) };
    }
    if (b?.type === 'form') {
      const into = String(b.into ?? '');
      if (into === 'linked' && (!about || about === 'job')) bad('A form that changes a record needs a private page about one of your lists.');
      const cat = into === 'linked' ? ctx.cats.get(about)! : ctx.cats.get(into) ?? bad('A form needs one of your lists to put answers in.');
      const fields: FormField[] = (Array.isArray(b.fields) ? b.fields : []).map((x: any) => typeof x === 'string' ? { field: x } : x).slice(0, 100).map((x: any) => {
        const f = cat.fields.find(y => y.key === x?.field) ?? bad(`There is no field ${x?.field} in ${cat.name}.`);
        if (neverAsk(f.label)) bad(`A page can't ask for "${f.label}". Passwords, card, bank and government numbers are never collected here.`);
        return { field: f.key, ...(x.required || f.required ? { required: true } : {}) };
      });
      const files = b.files && (b.files.label || b.files.max) ? { label: txt(b.files.label, 80) || 'Files', max: Math.min(MAX_FILES, Math.max(1, Math.round(Number(b.files.max) || 1))), ...(b.files.required ? { required: true } : {}) } : undefined;
      if (files && neverAsk(files.label)) bad(`A page can't ask for "${files.label}".`);
      if (!fields.length && !files) bad('A form needs something to fill in.');
      const pick = b.pick ? String(b.pick) : undefined;
      const gates: Gate[] = (Array.isArray(b.gates) ? b.gates : []).slice(0, 50).map((g: any) => {
        const f = linked.find(x => x.key === g?.field) ?? bad(`There is no field ${g?.field} to check before this form.`);
        if (!['not_expired', 'filled', 'is'].includes(g.rule)) bad('A check must be not expired, filled in, or a set answer.');
        if (g.rule === 'not_expired' && f.type !== 'date') bad(`${f.label} is not a date, so it can't expire.`);
        if (g.rule === 'is' && !txt(g.value, 80)) bad(`Say what ${f.label} must be.`);
        return { field: f.key, rule: g.rule, ...(g.rule === 'is' ? { value: txt(g.value, 80) } : {}) };
      });
      const fill = (Array.isArray(b.fill) ? b.fill : []).slice(0, 50).map((x: any) => {
        const f = cat.fields.find(y => y.key === x?.field) ?? bad(`There is no field ${x?.field} in ${cat.name} to fill in.`);
        if (x.from !== 'linked' && x.from !== 'pick') bad(`${f.label} can only be filled from the linked record or the picked row.`);
        if (x.from === 'linked' && !about) bad(`${f.label} can't be filled: the page is not about a record.`);
        return { field: f.key, from: x.from, take: txt(x.take, 40) || '_title' } as Fill;
      });
      return { id, type: 'form', ...head, ...(txt(b.note, 1000) ? { note: txt(b.note, 1000) } : {}), into, fields: fields.filter(f => !fill.some((x: Fill) => x.field === f.field)), ...(files ? { files } : {}), ...(pick ? { pick } : {}), fill, gates,
        button: txt(b.button, 60) || 'Send', thanks: txt(b.thanks, 1000) || 'Thank you. We have it.' };
    }
    return bad('A page is made of text, facts, lists and forms.');
  });
  // Checks that need every block: the picked list, and the fields a fill takes from it.
  for (const b of blocks) if (b.type === 'form') {
    const l = b.pick ? blocks.find(x => x.id === b.pick && x.type === 'list') as ListBlock | undefined : undefined;
    if (b.pick && !l) bad('A form picks from a list that is not on the page.');
    for (const f of b.fill) {
      if (f.from === 'pick' && !l) bad('A form fills an answer from a picked row, but has no list to pick from.');
      const src = f.from === 'linked' ? linked : ctx.cats.get(l!.source)!.fields;
      if (f.take !== '_title' && !src.some(x => x.key === f.take)) bad(`There is no field ${f.take} to fill from.`);
    }
    // Every field the list must have is either asked for or filled in, or no answer could ever be saved.
    if (b.into !== 'linked') for (const f of ctx.cats.get(b.into)!.fields) if (f.required && !b.fields.some(x => x.field === f.key) && !b.fill.some(x => x.field === f.key)) bad(`${ctx.cats.get(b.into)!.name} needs ${f.label}, so the form has to ask for it.`);
  }
  return { access, about, heading, intro: txt(raw?.intro, 400), blocks };
}

const dayWords = (v: unknown) => { const d = new Date(`${String(v).slice(0, 10)}T12:00:00Z`); return isNaN(+d) ? String(v) : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
/** Why this form is closed to this record today, or ''. The server decides; the page shows the same words. */
export function gateStop(b: FormBlock, fields: Field[], data: Record<string, any>, today: string): string {
  const why: string[] = [];
  for (const g of b.gates) {
    const f = fields.find(x => x.key === g.field), v = data[g.field]; if (!f) { why.push('a check on this page no longer works'); continue; }
    if (g.rule === 'filled' && (v === undefined || v === '')) why.push(`${f.label} is missing`);
    else if (g.rule === 'is' && String(v ?? '').toLowerCase() !== String(g.value).toLowerCase()) why.push(`${f.label} is not ${g.value}`);
    else if (g.rule === 'not_expired') { const d = dueOf(v, today); if (d === 'no date') why.push(`${f.label} is missing`); else if (d === 'expired') why.push(`${f.label}: ${dayWords(v)} has passed`); }
  }
  return why.join('. ');
}
export const rowsFor = (b: ListBlock, rows: Record<string, any>[], today: string) => rows.filter(r => b.where.every(w => passes(r, w, today))).slice(0, MAX_ROWS);

const filterWords = (w: FilterItem, fields: Field[]) => { const l = fields.find(f => f.key === w.field)?.label ?? w.field; return w.is ? `${l} is ${w.is}` : w.within ? `${l} is ${w.within.replace(/_/g, ' ')}` : `${l} ${w.from ? `from ${w.from}` : ''}${w.to ? ` to ${w.to}` : ''}`.trim(); };
/** What publishing opens, in plain sentences, for the owner to read before they press Publish. */
export function opens(d: PageDef, ctx: PageCtx): { who: string; sees: string[]; sends: string[]; checks: string[] } {
  const label = (fs: Field[], k: string) => fs.find(f => f.key === k)?.label ?? k, linked = aboutFields(d.about, ctx), sees: string[] = [], sends: string[] = [], checks: string[] = [];
  for (const b of d.blocks) {
    if (b.type === 'facts') sees.push(`${b.fields.map(k => label(linked, k)).join(', ')} of the one ${d.about === 'job' ? 'job' : `${ctx.cats.get(d.about)?.name} record`} their link is for`);
    if (b.type === 'list') { const c = ctx.cats.get(b.source)!; sees.push(`${b.fields.map(k => label(c.fields, k)).join(', ')} of every record in ${c.name}${b.where.length ? ` where ${b.where.map(w => filterWords(w, c.fields)).join(' and ')}` : ''}`); }
    if (b.type === 'form') { const c = ctx.cats.get(b.into === 'linked' ? d.about : b.into)!; const what = [...b.fields.map(f => label(c.fields, f.field)), ...(b.files ? [`files (${b.files.label})`] : [])].join(', ');
      sends.push(b.into === 'linked' ? `${what}: a change to their ${c.name} record that waits for someone here to accept` : `${what}: a new record in ${c.name}`);
      if (b.gates.length) checks.push(`"${b.heading || b.button}" is refused unless ${b.gates.map(g => `${label(linked, g.field)} ${g.rule === 'not_expired' ? 'is a date that has not passed' : g.rule === 'filled' ? 'is filled in' : `is ${g.value}`}`).join(', and ')} on their ${d.about === 'job' ? 'job' : `${ctx.cats.get(d.about)?.name} record`}`); }
  }
  return { who: d.access === 'public' ? 'Anyone on the internet with the address' : 'Only people holding a private link. Anyone they pass it to can open it too', sees, sends, checks };
}

/** The blocks, for the drafter's instructions. */
export const pagePrompt = () => `Blocks:
- text {heading?, body}: only what the asker said or the page itself shows. Never promise what people here will do (call, confirm, reply within a time) unless the asker said it; a page with facts needs no extra text.
- facts {heading?, fields[]}: facts of the record a private link is for. Job facts: ${JOB_FACTS.map(f => f.key).join(', ')}. arrival is when the team is expected, kept up to date from their own taps; include it whenever the person asks for status, ETA, tracking or "where is my vehicle". Show only the facts the asker named: "only status and ETA" or "nothing else" means status and arrival, and no other fact.
- list {heading?, source, fields[], where[], empty?}: rows of one list. where items: {field, is} or {field, within: ${DATE_RANGES.join('|')}}.
- form {heading?, note?, into, fields: [{field, required?}], files?: {label, max, required?}, pick?, fill?: [{field, from: 'linked'|'pick', take}], gates?: [{field, rule: 'not_expired'|'filled'|'is', value?}], button, thanks}
  into is a list id (each answer is a new record there) or "linked" (a change to the linked record that a person accepts).
  pick is the id of a list block on the same page the visitor chooses a row from. fill copies a field ("_title" for its name) from the linked record or picked row, so the visitor can't type someone else's name.
  gates are checked on the server against the linked record: use not_expired for insurance, workers' compensation, licences and the like.
Field types: ${FIELD_TYPES.map(([k]) => k).filter(k => k !== 'calc').join(', ')}.`;
export { isExpiryField };
