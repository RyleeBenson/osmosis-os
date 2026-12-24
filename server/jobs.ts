// Runs one scheduled job and exits: `node dist/jobs.mjs <name|cron>` (names in server/cron.ts JOBS).
// Meant for Azure Container Apps scheduled jobs (same image as the web app), one per entry in JOBS.
// Exit code 0 when it succeeded, 1 when it failed, so Azure marks the execution failed and can alert.
import { buildEnv } from './env';
import { runCron, JOBS } from './cron';

const which = process.argv[2];
if (which === 'approve-signups') {
  const { approveSignups } = await import('./approver');
  await approveSignups(buildEnv(), String(process.env.APPROVE_EMAILS ?? '').split(','), Date.parse(String(process.env.APPROVE_UNTIL ?? '')), 'Service Road (approved for the ad shoot)')
    .then(() => process.exit(0), e => { console.error(`APPROVER failed ${e?.message ?? e}`); process.exit(1); });
}
if (which === 'tidy-menus') {
  // Existing companies onto the short menu (worker/src/ops/menu.ts). Reports only; TIDY_APPLY=1 saves. TIDY_ONLY=id,id limits it.
  const { tidyMenus } = await import('../worker/src/ops/menu');
  await tidyMenus(buildEnv() as any, process.env.TIDY_APPLY === '1', String(process.env.TIDY_ONLY ?? '').split(',').map(x => x.trim()).filter(Boolean))
    .then(r => { for (const x of r) console.log(`MENU ${x.id}: ${x.did}${x.keep ? ` · keeps ${x.keep.join(' ') || 'the core only'} · to Add ${x.moved!.join(' ') || 'nothing'}` : ''}`); process.exit(r.some(x => x.did.startsWith('FAILED')) ? 1 : 0); }, e => { console.error(`MENU failed ${e?.message ?? e}`); process.exit(1); });
}
if (which === 'service-demo') {
  // The public demo company (Fairmeasure Instruments, worker/src/ops/service-demo.ts). SERVICE_DEMO_RELOAD=1 reloads its sample.
  await import('../worker/src/index');   // the app first, in its own import order (sample.ts before the seeders)
  const { ensureServiceDemo } = await import('../worker/src/ops/service-demo');
  await ensureServiceDemo(buildEnv() as any, process.env.SERVICE_DEMO_RELOAD === '1')
    .then(r => { console.log(`SERVICE_DEMO ${JSON.stringify(r).slice(0, 1500)}`); process.exit(0); }, e => { console.error(`SERVICE_DEMO failed ${e?.stack ?? e}`); process.exit(1); });
}
if (which === 'remove-companies') {
  // Staff removal of whole companies, the same path as Admin > Leave (worker/src/ops/leave.ts companyLeaves: stops billing,
  // Twilio, stored files, accounts used only there, shared rows, the schema). REMOVE=id=Exact name;id=Exact name, BY=who asked.
  const { companyLeaves } = await import('../worker/src/ops/leave');
  const env = buildEnv() as any; let bad = 0;
  for (const pair of String(process.env.REMOVE ?? '').split(';').map(x => x.trim()).filter(Boolean)) {
    const i = pair.indexOf('='), id = pair.slice(0, i), name = pair.slice(i + 1);
    try { const r = await companyLeaves(env, id, name, String(process.env.BY ?? 'Service Road')); console.log(`REMOVED ${id} ${JSON.stringify({ accountsRemoved: r.accountsRemoved, files: r.files, sharedRows: r.sharedRows, schema: r.schema })}`); }
    catch (e: any) { bad++; console.error(`REMOVE failed ${id}: ${e?.message ?? e}`); }
  }
  process.exit(bad ? 1 : 0);
}
if (which === 'sync-seats') {
  // Every paying company's plan at Stripe made to match its team now, as the 08:00 UTC job does (it also takes off lines that are not seats).
  const { syncAllSeats } = await import('../worker/src/ops/billing');
  await syncAllSeats(buildEnv() as any).then(n => { console.log(`SEATS checked ${n}`); process.exit(0); }, e => { console.error(`SEATS failed ${e?.message ?? e}`); process.exit(1); });
}
if (!which || !JOBS.some(j => j.name === which || j.cron === which)) {
  console.error(`Usage: node dist/jobs.mjs <job>\nJobs: ${JOBS.map(j => j.name).join(', ')}`);
  process.exit(2);
}
const ok = await runCron(buildEnv(), which, process.env.CONTAINER_APP_JOB_NAME ? `job:${process.env.CONTAINER_APP_JOB_NAME}` : 'cli');
console.log(`job ${which} ${ok ? 'finished' : 'failed'}`);
process.exit(ok ? 0 : 1);
