// Getting a company's people on (Rylee, 2026-12-17). An owner adds people by email with a name, a role and an AI tier, one
// at a time or a list at once. Someone joins the first time they sign in with that address: their role and tier apply,
// and they are tied to their record in People, so a team member sees their own jobs straight away. A person who
// already has a workspace of their own is asked before they join another one (signup.ts, /join).
import type { Env, User } from '../env';
import { companyDb } from '../db/companies';
import { platformAudit } from '../platform-audit';
import { pinSeat, readSeat, seatForRole, type Seat } from './seats';
import { syncSeats } from './billing';
import { logEvent } from './timeline';

export const INVITE_ROLES = ['owner', 'manager', 'dispatcher', 'office', 'field', 'supervisor', 'sales', 'customer'];
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });

export interface Wanted { email: string; name: string; role: string; seat: Seat | ''; person_id: string | null }
/** Check what an owner typed. The role only suggests the tier when none was picked. */
export function readInvite(b: any, fallbackRole = ''): Wanted {
  const email = String(b?.email ?? '').trim().toLowerCase(), role = String(b?.role || fallbackRole), seat = String(b?.seat ?? '');
  if (!EMAIL.test(email) || email.length > 200) throw fail(email ? `${email.slice(0, 80)} is not an email address.` : 'Enter a valid email address.');
  if (!INVITE_ROLES.includes(role)) throw fail('Pick a role.');
  const tier = readSeat(seat);
  return { email, role, name: String(b?.name ?? '').trim().slice(0, 80), seat: role === 'customer' ? '' : tier ?? seatForRole(role) ?? '', person_id: b?.person_id ? String(b.person_id) : null };
}

/** Turn this person's invite into a membership. Returns the People record they are tied to, if any. */
export async function acceptInvite(env: Env, user: User, companyId: string, ip: string): Promise<string | null> {
  const inv = await env.DB.prepare(`SELECT i.*, co.db_binding FROM company_invites i JOIN companies co ON co.id=i.company_id WHERE i.company_id=? AND i.email=?`).bind(companyId, user.email.toLowerCase()).first<any>();
  if (!inv) throw fail('That invite is gone. Ask the owner to add you again.', 404);
  const db = companyDb(env, inv.db_binding), at = new Date().toISOString(), name = user.name || inv.name || '';
  let person: string | null = null;
  if (db && inv.role !== 'customer') {
    const free = async (id: string) => !(await env.DB.prepare('SELECT 1 AS ok FROM memberships WHERE company_id=? AND person_id=?').bind(companyId, id).first());
    const named = inv.person_id ? await db.prepare('SELECT id FROM people WHERE id=?').bind(inv.person_id).first<any>() : null;
    const byEmail = named ?? await db.prepare(`SELECT id FROM people WHERE lower(email)=? AND status<>'inactive' LIMIT 1`).bind(user.email.toLowerCase()).first<any>();
    if (byEmail && await free(byEmail.id)) person = byEmail.id;
    // Staff need a People record to be booked and to see their own day; the office can do without one.
    else if (!byEmail && name && ['field', 'supervisor'].includes(inv.role)) {
      person = `p-${crypto.randomUUID().slice(0, 12)}`;
      await db.prepare(`INSERT INTO people (id,name,position,phone,email,status,created_at,updated_at) VALUES (?,?,?,?,?,'active',?,?)`).bind(person, name, inv.role === 'supervisor' ? 'Supervisor' : '', user.phone ?? '', user.email.toLowerCase(), at, at).run();
      await logEvent(db, { kind: 'created', actor: name, title: `${name} added when they joined`, links: [['person', person]] });
    }
    await pinSeat(db, user.id, inv.role, inv.invited_by, inv.seat || undefined);   // kept on its own line from the first day, so a later change of role never moves it
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO memberships (user_id,company_id,role,person_id,created_at) VALUES (?,?,?,?,?) ON CONFLICT (user_id,company_id) DO NOTHING').bind(user.id, companyId, inv.role, person, at),
    env.DB.prepare('DELETE FROM company_invites WHERE company_id=? AND email=?').bind(companyId, user.email.toLowerCase()),
    ...(!user.name && inv.name ? [env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(inv.name, user.id)] : []),
  ]);
  await platformAudit(env, 'invite.joined', { actor: user.id, subject: companyId, detail: `as ${inv.role}`, ip });
  await syncSeats(env, companyId);
  return person;
}
