// Approves named company sign-ups as they arrive, for a set time, then exits (2026-12-14, the flagship ad films five
// real sign-ups and Rylee is on camera, so Service Road's approval can't wait for his phone). Only "Set up your company"
// requests (plan 'team') from the exact addresses given; anything else is left for the admin screen. Same function as
// /explore/admin's Approve, so the company, owner, booking address, email and platform audit are identical.
//   APPROVE_EMAILS=a@x,b@x APPROVE_UNTIL=2026-12-14T20:50:00Z node dist/jobs.mjs approve-signups
import { approveCompanyRequest } from '../worker/src/signup';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function approveSignups(env: any, emails: string[], until: number, by: string, everyMs = 4000) {
  const want = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))];
  if (!want.length || !Number.isFinite(until)) throw new Error('approve-signups needs APPROVE_EMAILS and APPROVE_UNTIL');
  for (const e of want) {
    const u = await env.DB.prepare('SELECT id FROM users WHERE lower(email)=?').bind(e).first();
    const m = u ? await env.DB.prepare('SELECT company_id, role FROM memberships WHERE user_id=?').bind(u.id).all() : { results: [] };
    console.log(`APPROVER ready ${e}: ${u ? `account exists, ${m.results.length} membership(s) ${JSON.stringify(m.results)}` : 'no account yet'}`);
  }
  const done = new Map<string, string>(), tried = new Set<string>();
  while (Date.now() < until && done.size < want.length) {
    const rows = (await env.DB.prepare(`SELECT r.id, r.company, lower(u.email) AS email FROM plan_requests r JOIN users u ON u.id=r.user_id WHERE r.plan='team' AND r.status='open' ORDER BY r.created_at`).all()).results as any[];
    for (const r of rows) {
      if (!want.includes(r.email) || done.has(r.email) || tried.has(r.id)) continue;
      tried.add(r.id);
      try { const out = await approveCompanyRequest(env, r.id, by); done.set(r.email, out.company.id); console.log(`APPROVER approved ${r.email} "${r.company}" as ${out.company.id} at ${new Date().toISOString()}`); }
      catch (e: any) { console.log(`APPROVER refused ${r.email} "${r.company}" (request ${r.id}): ${e?.message ?? e}`); }
    }
    if (done.size < want.length) await sleep(everyMs);
  }
  console.log(`APPROVER done: ${done.size} of ${want.length} approved ${JSON.stringify([...done])}`);
  return done;
}
