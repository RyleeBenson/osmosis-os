// Deleting a workspace, by its own owner (Rylee, 2026-12-19: "I couldn't figure out how to delete any of the workspaces").
// Mounted at /api/ops/leave, which stays open while a workspace is read-only (billing.ts OPEN_WHEN_LOCKED), so an owner
// whose plan ended can still leave. What happens is in leave.ts ownerDeletes.
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need } from './tenant';
import { isGuest } from '../guest';
import { companyRow, leaveBlockers, ownerDeletes, DELETE_WITHIN_DAYS } from './leave';

type Ctx = { Bindings: Env; Variables: any };
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
export const leaveRoutes = new Hono<Ctx>();
leaveRoutes.onError((e: any, c) => { if (!e.status) throw e; return c.json({ error: e.message }, e.status); });

/** Only the real owner, signed in as themselves: not someone viewing as another role, not a demo guest. */
function realOwner(c: any) {
  const t = need(c, 'admin'), u = c.get('user') as User;
  if (t.role !== 'owner') throw fail('Only an owner can delete the workspace.', 403);
  if (t.viewing) throw fail('Go back to the owner view first.', 409);
  if (isGuest(u) || t.settings.presentation) throw fail('A demo workspace cannot be deleted.', 403);
  return { t, u };
}

leaveRoutes.get('/', async c => {
  const { t } = realOwner(c);
  const co = await companyRow(c.env, t.company.id);
  const why = leaveBlockers(c.env, co).map(w => w.startsWith('Calls to the original line') ? 'Calls to Service Road’s own phone line land in this workspace, so it can’t be deleted here.' : w.startsWith('Only a company created by sign-up') ? 'This workspace was set up by Service Road, not by sign-up, so it can’t be deleted here. Ask at serviceroad.ca/#contact.' : w);
  return c.json({ name: co.name, can: !why.length, why, days: DELETE_WITHIN_DAYS });
});

leaveRoutes.post('/', async c => {
  const { t, u } = realOwner(c);
  const b = await c.req.json<any>().catch(() => ({}));
  return c.json(await ownerDeletes(c.env, t.company.id, String(b.confirm ?? ''), u.name || u.email));
});
