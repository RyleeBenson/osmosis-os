// Divisions and cost centres (large-project companies, private SSI demo 2026-12-08). A division is a business unit
// (Vacuum and vapour, Mechanical and valve). Its cost centre and location are the department and location codes the
// accounting system uses, so every project, purchase order and export line carries them. People and units can belong
// to a division; a manager linked to a person in a division works inside that division only (tenant.ts divisionScope).
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { keepVersion } from './versions';
import { typed } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const divisions = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
const str = typed;
const CODE = /^[A-Za-z0-9_-]{1,20}$/;

/** Every division with how many projects, people and units are in it. Anyone who works with projects can read the
 *  list (it names business units, nothing else); only owner and office change it. */
divisions.get('/', async c => {
  const t = need(c, 'ops.read');
  const rows = (await t.db.prepare(`SELECT d.*, (SELECT COUNT(*) FROM projects p WHERE p.division_id=d.id) projects, (SELECT COUNT(*) FROM people pe WHERE pe.division_id=d.id) people, (SELECT COUNT(*) FROM units u WHERE u.division_id=d.id) units FROM divisions d ORDER BY d.active DESC, d.name`).all<any>()).results;
  return c.json({ divisions: rows });
});

function read(b: any) {
  const code = str(b.code, 20).toUpperCase(); if (!CODE.test(code)) throw fail('Give the division a short code: letters and numbers, up to 20, for example VAC.');
  const name = str(b.name, 80); if (!name) throw fail('Give the division a name.');
  const cost_centre = str(b.cost_centre, 20), location = str(b.location, 20);
  if (cost_centre && !CODE.test(cost_centre)) throw fail('A cost centre code is letters, numbers, dash or underscore, up to 20.');
  if (location && !CODE.test(location)) throw fail('A location code is letters, numbers, dash or underscore, up to 20.');
  return { code, name, cost_centre, location, active: b.active === false || b.active === 0 ? 0 : 1 };
}

divisions.post('/', async c => {
  const t = need(c, 'divisions'); const v = read(await c.req.json<any>());
  if (await t.db.prepare('SELECT 1 FROM divisions WHERE code=?').bind(v.code).first()) throw fail(`There is already a division ${v.code}.`);
  const id = `dv-${crypto.randomUUID().slice(0, 10)}`; const now = nowIso();
  await t.db.prepare('INSERT INTO divisions (id,code,name,cost_centre,location,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, v.code, v.name, v.cost_centre, v.location, v.active, now, now).run();
  return c.json({ id });
});

divisions.patch('/:id', async c => {
  const t = need(c, 'divisions');
  const row = await t.db.prepare('SELECT * FROM divisions WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!row) throw fail('Division not found', 404);
  const v = read({ ...row, ...(await c.req.json<any>()) });
  if (v.code !== row.code && await t.db.prepare('SELECT 1 FROM divisions WHERE code=? AND id<>?').bind(v.code, row.id).first()) throw fail(`There is already a division ${v.code}.`);
  await keepVersion(t.db, 'divisions', row.id, 'edit', t.actor);
  await t.db.prepare('UPDATE divisions SET code=?, name=?, cost_centre=?, location=?, active=?, updated_at=? WHERE id=?').bind(v.code, v.name, v.cost_centre, v.location, v.active, nowIso(), row.id).run();
  return c.json({ ok: true });
});

/** Put people or units in a division (or take them out with division null). Up to 300 at once. */
divisions.post('/assign', async c => {
  const t = need(c, 'divisions'); const b = await c.req.json<any>();
  const div = b.division_id ? await t.db.prepare('SELECT id FROM divisions WHERE id=?').bind(b.division_id).first<any>() : null;
  if (b.division_id && !div) throw fail('Division not found', 404);
  const people: string[] = Array.isArray(b.people) ? b.people.slice(0, 300).map(String) : [];
  const units: string[] = Array.isArray(b.units) ? b.units.slice(0, 300).map(String) : [];
  if (!people.length && !units.length) throw fail('Pick people or units.');
  const st: D1PreparedStatement[] = [];
  for (const id of people) st.push(t.db.prepare('UPDATE people SET division_id=? WHERE id=?').bind(div?.id ?? null, id));
  for (const id of units) st.push(t.db.prepare('UPDATE units SET division_id=? WHERE id=?').bind(div?.id ?? null, id));
  while (st.length) await t.db.batch(st.splice(0, 200));
  return c.json({ ok: true, people: people.length, units: units.length });
});

/** The customer's ID in the accounting system, used by the export. Owner and office. */
divisions.put('/customer/:id/acct', async c => {
  const t = need(c, 'divisions'); const b = await c.req.json<any>();
  const acct = str(b.acct_id, 21); if (acct && !/^[A-Za-z0-9_.-]{1,21}$/.test(acct)) throw fail('An accounting customer ID is letters, numbers, dot, dash or underscore, up to 21.');
  const r = await t.db.prepare('UPDATE customers SET acct_id=? WHERE id=?').bind(acct, c.req.param('id')).run();
  if (!r.meta?.changes) throw fail('Customer not found', 404);
  return c.json({ ok: true });
});
