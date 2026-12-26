// Every edit keeps the earlier version. keepVersion copies a row as it is now into
// record_versions before it is changed or removed. versionsOf lists the copies, newest first.
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const nowIso = () => new Date().toISOString();

const TABLES = new Set(['alerts', 'builder_records', 'builder_tools', 'outside_pages', 'team_agents', 'ad_drafts', 'ad_claims', 'inspections', 'field_tickets', 'dispatch_offers', 'jobs', 'tickets', 'invoices', 'load_checks', 'loadout_items', 'bookings', 'units', 'people', 'customers', 'quotes', 'timesheets', 'sites', 'contacts', 'documents', 'job_photos', 'job_reports', 'opportunities', 'rental_items', 'safety_actions', 'tasks', 'ticket_photos', 'certifications', 'time_off', 'job_log', 'attachments', 'posts', 'yards', 'report_schedules', 'calculators', 'price_items', 'dashboards', 'projects', 'project_budget', 'project_crew', 'divisions', 'suppliers', 'purchase_orders', 'po_lines', 'on_call', 'custom_categories', 'custom_records', 'custom_views', 'items', 'usual_parts', 'vault_folders', 'vault_files']);
// Older versions of these can be seen but not put back from history: their state lives in other rows too
// (invoice and work order lines, a booking's staff, call-out offers). Change them on their own screen.
// Invoices, work orders and bookings are put back by their own code (work orders.ts, routes.ts), with their lines and staff.
export const OWN_RESTORE = new Set(['invoices', 'field_tickets', 'bookings']);
export const NO_RESTORE_EDIT = new Set(['dispatch_offers', 'load_checks', 'tickets', 'purchase_orders', 'po_lines']);
// Rows kept alongside a removed record that come back with it.
const KIDS = new Set(['crew', 'posts', 'attachments', 'unit_status_history', 'certifications', 'pay_rates', 'person_kit', 'contacts', 'loadout_items', 'quote_lines']);
const SKIP_COLS = new Set(['id', 'company_id', 'created_at']);
const isBin = (v: unknown) => typeof v === 'string' && v.startsWith('[binary');
const val = (v: unknown) => v !== null && typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v;
async function insertRow(db: D1Database, tbl: string, row: Record<string, any>) {
  const cols = Object.keys(row).filter(k => /^[a-z_][a-z0-9_]*$/.test(k) && !isBin(row[k]));
  await db.prepare(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT DO NOTHING`).bind(...cols.map(k => val(row[k]))).run();
}
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });

/** Put a kept version back (owner, office). Restoring is itself a new version: the record as it was just before is
 *  kept first, and a 'restore' entry records what came back, so nothing is lost either way. */
export async function versionFor(db: D1Database, vid: string) {
  const v = await db.prepare('SELECT * FROM record_versions WHERE id=?').bind(vid).first<any>();
  if (!v || !TABLES.has(v.tbl)) throw fail('That version is gone.', 404);
  if (v.action === 'takeback' || v.action === 'restore') throw fail(v.action === 'takeback' ? 'A taken-back accept is not put back from history. Offer the call-out again instead.' : 'That entry records a restore. Pick the version you want back.');
  return { ...v, data: JSON.parse(v.data || '{}'), extra: JSON.parse(v.extra || '{}') };
}
/** The 'restore' entry: restoring is itself a version. */
export async function noteRestore(db: D1Database, v: any, actor: string) {
  await db.prepare('INSERT INTO record_versions (id,tbl,row_id,action,data,extra,actor,note,at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(nid('rv'), v.tbl, v.row_id, 'restore', JSON.stringify(v.data), JSON.stringify({ from: v.id }), actor, `Restored the version from ${String(v.at).slice(0, 16).replace('T', ' ')} UTC`, new Date(Date.now() + 1).toISOString()).run();   // after the copy kept just before it
}
export { insertRow };

export async function restoreVersion(db: D1Database, vid: string, actor: string, control?: { db: D1Database; companyId: string }) {
  const v0 = await db.prepare('SELECT * FROM record_versions WHERE id=?').bind(vid).first<any>();
  if (!v0 || !TABLES.has(v0.tbl)) throw fail('That version is gone.', 404);
  const v = v0;
  if (v.tbl === 'calculators') {   // lives in the control database, for this company only
    if (!control || !['remove', 'edit'].includes(v.action)) throw fail('That version can’t be put back.');
    const data = JSON.parse(v.data || '{}');
    if (data.company_id !== control.companyId) throw fail('That version is gone.', 404);
    if (v.action === 'edit') {   // what it asks and works out comes back; whether it is in use stays as it is
      const now = await control.db.prepare('SELECT * FROM calculators WHERE id=? AND company_id=?').bind(data.id, control.companyId).first<any>(); if (!now) throw fail('That calculator was removed since. Restore it from Removed records in Settings first.');
      await keepCopy(db, 'calculators', now, 'edit', actor, 'Before restoring an older version');
      await control.db.prepare('UPDATE calculators SET title=?, description=?, request=?, spec=?, updated_at=? WHERE id=? AND company_id=?').bind(data.title, data.description, data.request, typeof data.spec === 'string' ? data.spec : JSON.stringify(data.spec), nowIso(), data.id, control.companyId).run();
      await noteRestore(db, { ...v, data }, actor);
      return { tbl: v.tbl, row_id: v.row_id, action: v.action as string, data };
    }
    if (await control.db.prepare('SELECT 1 x FROM calculators WHERE id=?').bind(data.id).first()) throw fail('That record is already back.');
    await insertRow(control.db, 'calculators', data);
    await noteRestore(db, { ...v, data }, actor);
    return { tbl: v.tbl, row_id: v.row_id, action: v.action as string, data };
  }
  if (v.action === 'takeback' || v.action === 'restore') throw fail(v.action === 'takeback' ? 'A taken-back accept is not put back from history. Offer the call-out again instead.' : 'That entry records a restore. Pick the version you want back.');
  const data = JSON.parse(v.data || '{}'); const extra = JSON.parse(v.extra || '{}');
  const cur = await db.prepare(`SELECT * FROM ${v.tbl} WHERE id=?`).bind(v.row_id).first<any>();
  if (v.tbl === 'price_items' && v.action === 'remove') {   // a rate is turned off, not deleted: turn it back on
    if (!cur) throw fail('That rate is gone.', 404);
    if (cur.active) throw fail('That record is already back.');
    if (await db.prepare('SELECT 1 x FROM price_items WHERE active=1 AND code=? AND COALESCE(customer_id,\'\')=COALESCE(?,\'\')').bind(cur.code, cur.customer_id).first()) throw fail(`${cur.code} already has an active rate. Remove that one first if this one should come back.`);
    await db.prepare('UPDATE price_items SET active=1 WHERE id=?').bind(cur.id).run();
  } else if (v.action === 'remove') {
    if (cur) throw fail('That record is already back.');
    await insertRow(db, v.tbl, data);
    for (const [k, rows] of Object.entries(extra)) if (KIDS.has(k) && Array.isArray(rows)) for (const r of rows) await insertRow(db, k, r);
  } else {
    if (!cur) throw fail('That record was removed since. Restore it from Removed records in Settings first.');
    if (NO_RESTORE_EDIT.has(v.tbl)) throw fail('This older version can be seen but not put back from here. Change it on its own screen.');
    if (v.tbl === 'price_items') {   // a rate edit comes back under the same rules as editing it by hand
      if (!cur.active) throw fail('That rate is turned off. Turn it back on from Removed records in Settings first.');
      delete data.active;
      if (data.code !== cur.code && await db.prepare('SELECT 1 x FROM price_items WHERE active=1 AND COALESCE(customer_id,\'\')=COALESCE(?,\'\') AND code=? AND id<>?').bind(cur.customer_id, data.code, cur.id).first()) throw fail(`${data.code} already has an active rate. Change that one first.`);
      if (Number(data.rate) !== Number(cur.rate)) {
        const tz = await db.prepare("SELECT 1 x FROM price_rates WHERE price_item_id=? LIMIT 1").bind(cur.id).first().catch(() => null);
        if (tz) throw fail('This rate has dated changes, so its base rate is not put back from history. Add a dated rate instead, so work orders before and after keep the right rate.');
      }
    }
    // A page for people outside comes back as a draft only. What visitors see, and whether it is open, changes when an owner publishes or closes it.
    if (v.tbl === 'outside_pages') { for (const k of Object.keys(data)) if (k !== 'name' && k !== 'draft') delete data[k]; data.updated_at = nowIso(); }
    // A quote the customer answered is a record of what they signed. Before that, only what the quote says comes back, never its
    // status or signature, and the totals only with the lines they add up.
    if (v.tbl === 'quotes') {
      if (!['draft', 'sent'].includes(cur.status)) throw fail('The customer has answered this quote, so it stays as it was. Make a new one to change it.');
      const lines = Array.isArray(extra.quote_lines), keep = ['title', 'scope', 'est_date', 'hours', 'days', 'needs', 'valid_until', 'site_id', 'contact_id', 'notes', ...(lines ? ['options', 'subtotal', 'gst', 'total', 'tax_name', 'tax_rate'] : [])];
      for (const k of Object.keys(data)) if (!keep.includes(k)) delete data[k]; data.updated_at = nowIso();
      await keepVersion(db, v.tbl, v.row_id, 'edit', actor, 'Before restoring an older version', { quote_lines: (await db.prepare('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY sort').bind(v.row_id).all<any>()).results });
      if (lines) { await db.prepare('DELETE FROM quote_lines WHERE quote_id=?').bind(v.row_id).run(); for (const l of extra.quote_lines) await insertRow(db, 'quote_lines', l); }
    }
    const cols = Object.keys(data).filter(k => !SKIP_COLS.has(k) && k in cur && /^[a-z_][a-z0-9_]*$/.test(k) && !isBin(data[k]));
    if (!cols.length) throw fail('Nothing to put back.');
    if (v.tbl !== 'quotes') await keepVersion(db, v.tbl, v.row_id, 'edit', actor, 'Before restoring an older version');
    await db.prepare(`UPDATE ${v.tbl} SET ${cols.map(k => `${k}=?`).join(',')} WHERE id=?`).bind(...cols.map(k => val(data[k])), v.row_id).run();
  }
  await noteRestore(db, { ...v, data }, actor);
  return { tbl: v.tbl, row_id: v.row_id, action: v.action as string, data };
}

/** Which of these removed rows are back in their table. */
export async function stillGone(db: D1Database, rows: { tbl: string; row_id: string }[]) {
  const back = new Set<string>();
  const by = new Map<string, string[]>(); for (const r of rows) if (TABLES.has(r.tbl)) by.set(r.tbl, [...(by.get(r.tbl) ?? []), r.row_id]);
  for (const [tbl, ids] of by) for (const x of (await db.prepare(`SELECT id FROM ${tbl} WHERE id IN (${ids.map(() => '?').join(',')})${tbl === 'price_items' ? ' AND active=1' : ''}`).bind(...ids).all<any>().catch(() => ({ results: [] as any[] }))).results) back.add(`${tbl}|${x.id}`);
  return back;
}

export async function keepVersion(db: D1Database, tbl: string, rowId: string, action: 'edit' | 'remove' | 'takeback' | 'restore', actor: string, note = '', extra: any = {}) {
  if (!TABLES.has(tbl)) throw new Error(`No version history for ${tbl}.`);
  const row = await db.prepare(`SELECT * FROM ${tbl} WHERE id=?`).bind(rowId).first<any>();
  if (!row) return null;
  for (const k of Object.keys(row)) if (row[k] instanceof ArrayBuffer || ArrayBuffer.isView(row[k])) row[k] = '[binary kept in attachments]';
  const id = nid('rv');
  await db.prepare('INSERT INTO record_versions (id,tbl,row_id,action,data,extra,actor,note,at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(id, tbl, rowId, action, JSON.stringify(row), JSON.stringify(extra ?? {}), actor, note, nowIso()).run();
  return id;
}

/** Keep a copy of a row read from elsewhere (calculators live in the control database). */
export async function keepCopy(db: D1Database, tbl: string, row: any, action: 'edit' | 'remove', actor: string, note = '') {
  if (!TABLES.has(tbl)) throw new Error(`No version history for ${tbl}.`);
  await db.prepare('INSERT INTO record_versions (id,tbl,row_id,action,data,extra,actor,note,at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(nid('rv'), tbl, row.id, action, JSON.stringify(row), '{}', actor, note, nowIso()).run();
}

export async function versionsOf(db: D1Database, tbl: string, rowId: string) {
  const rows = (await db.prepare('SELECT id, action, data, extra, actor, note, at FROM record_versions WHERE tbl=? AND row_id=? ORDER BY at DESC').bind(tbl, rowId).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const all = rows.map(r => ({ ...r, data: JSON.parse(r.data || '{}'), extra: JSON.parse(r.extra || '{}') }));
  // A save that changed nothing leaves a copy equal to what came after it: leave those out.
  const cur = TABLES.has(tbl) ? await db.prepare(`SELECT * FROM ${tbl} WHERE id=?`).bind(rowId).first<any>().catch(() => null) : null;
  const same = (a: any, b: any) => !!a && !!b && Object.keys(a).every(k => k === 'updated_at' || /^\[binary/.test(String(a[k])) || String(a[k] ?? '') === String(b[k] ?? ''));
  const out: any[] = []; let next: any = cur;
  for (const v of all) { if (v.action !== 'edit' || !same(v.data, next)) out.push(v); next = v.data; }
  return out;
}
