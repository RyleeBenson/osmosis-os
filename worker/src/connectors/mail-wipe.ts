// Google's terms for AI agents (in force February 1, 2027): nothing collected through its server may be kept once the owner disconnects it.
// So disconnecting a Gmail mailbox deletes its emails here and everything Ops wrote from them by itself. What a person confirmed (a job, a
// customer, a note they typed) stays: it is the company's own record. The owner reads this before they press (MAILCOPY.gmailKeeps).
const GONE = 'The emails in this report were deleted when the Gmail mailbox was disconnected.';
const ANSWER = 'This answer was deleted when a Gmail mailbox was disconnected.';

export async function wipeMail(db: D1Database, address: string) {
  const of = `SELECT id FROM messages WHERE provider='google' AND LOWER(mailbox)=LOWER(?)`, m = `provider='google' AND LOWER(m.mailbox)=LOWER(?)`;
  const starts = (x: string) => `SUBSTR(events.title,1,LENGTH(${x}))=${x}`, line = (words: string) => starts(`SUBSTR(${words}||m.subject,1,150)`);
  const mail = `EXISTS (SELECT 1 FROM messages m WHERE m.${m} AND m.received_at=events.at AND (${line(`'Email: '`)} OR ${line(`'Forwarded "'`)}))`;
  const run = (q: string) => db.prepare(q).bind(address);
  await db.batch([
    run(`DELETE FROM event_links WHERE event_id IN (SELECT id FROM events WHERE kind='email' AND ${mail})`),
    run(`DELETE FROM events WHERE kind='email' AND ${mail}`),
    // A job draft nobody used goes. One that became a job keeps its line in Capture, without the email's words.
    run(`DELETE FROM captures WHERE status<>'applied' AND id IN (SELECT 'cap-mail-'||id FROM (${of}) x)`),
    run(`UPDATE captures SET input_text='', files='[]', extracted='{}' WHERE id IN (SELECT 'cap-mail-'||id FROM (${of}) x)`),
    run(`DELETE FROM record_versions WHERE tbl IN ('tasks','sales_activities','captures') AND EXISTS (SELECT 1 FROM messages m WHERE m.${m} AND POSITION(m.id IN record_versions.data)>0)`),
    run(`DELETE FROM tasks WHERE source='email' AND message_id IN (${of})`),
    run(`UPDATE tasks SET message_id=NULL WHERE message_id IN (${of})`),
    run(`DELETE FROM sales_activities WHERE auto=1 AND message_id IN (${of})`),
    run(`UPDATE sales_activities SET message_id=NULL WHERE message_id IN (${of})`),
    run(`DELETE FROM mail_replies WHERE message_id IN (${of})`),
    run(`UPDATE report_runs SET text='${GONE}', facts='{}', sources='[]' WHERE type='daily_sales' AND EXISTS (SELECT 1 FROM messages m WHERE m.${m} AND POSITION(m.id IN report_runs.sources)>0)`),
    run(`DELETE FROM messages WHERE provider='google' AND LOWER(mailbox)=LOWER(?)`),
    // Nothing says which of these used an email, so all of them go: the Home briefs (written again on the next press), what timed questions
    // answered, and the words of changes OSMO prepared (a confirmed one is in its own record; one still waiting is closed).
    db.prepare('DELETE FROM briefs'),
    db.prepare(`UPDATE alert_runs SET body=? WHERE url='/alerts' AND body<>''`).bind(ANSWER),
    ...wipePrepared(db, 'A Gmail mailbox was disconnected'),
  ]);
}

/** The words of changes OSMO prepared. Nothing says where they came from, so all of them. Also for an unlinked Google link (ops/link-wipe.ts). */
export const wipePrepared = (db: D1Database, why: string) => [
  db.prepare(`UPDATE agent_changes SET title='A change that was not used', status='dropped', result=? WHERE status='waiting'`).bind(why),
  db.prepare(`UPDATE agent_changes SET lines='[]', body='{}', before='{}' WHERE status<>'saving'`),
];
/** The replies held for a day so a retry never saves twice. The key stays, so a repeat is still told it was already done. */
export const wipeHeld = (main: D1Database, company: string) => main.prepare('UPDATE idempotency_keys SET body=NULL WHERE status<>0 AND user_id IN (SELECT user_id FROM memberships WHERE company_id=?)').bind(company);

/** The same for what the main database keeps for a company: answers sent by text, and the replies held for a day so a retry never saves twice. */
export async function wipeAnswers(main: D1Database, company: string) {
  await main.batch([
    // An alert text from before 2026-12-25 doesn't say whether it was an answer, so it is treated as one.
    main.prepare(`UPDATE sms_messages SET body=? WHERE company_id=? AND direction='out' AND ((context LIKE '%"kind":"line_text"%' AND context LIKE '%"who":"ask"%') OR (context LIKE '%"kind":"alert"%' AND context NOT LIKE '%"answer":false%'))`).bind(ANSWER, company),
    wipeHeld(main, company),
  ]);
}
/** Finish clearing a disconnected Gmail mailbox (safe no-op when mail account is absent). */
export async function wipeDue(env: { DB: D1Database; schemaDb?: (s: string) => D1Database }, id: string) {
  const a = await env.DB.prepare("SELECT company_id, address FROM mail_accounts WHERE id=? AND provider='google' AND wipe='due'").bind(id).first<{ company_id: string; address: string }>();
  if (!a) return;
  const co = await env.DB.prepare('SELECT db_binding FROM companies WHERE id=?').bind(a.company_id).first<{ db_binding: string }>();
  if (!co) return;
  const { companyDb } = await import('../db/companies');
  const db = companyDb(env as any, co.db_binding);
  if (!db) return;
  await wipeMail(db, a.address);
  await wipeAnswers(env.DB, a.company_id);
  await env.DB.prepare("UPDATE mail_accounts SET wipe='' WHERE id=?").bind(id).run();
}
