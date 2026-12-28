// What a company that charges GST 5% sees and sends, start to finish: quotes, the emails, the signing page, tickets, invoices, the
// deposit, the payment page, both accounting files and the finance totals. tests/tax.test.mjs compares it with what the server
// did before owners could set their own tax (tests/fixtures/gst-before.json, written on 2026-12-25 by the build just before the change; on 2026-12-26 the made-up customer and "work order" for "field ticket" were put in, no figure changed).
//   SR_SERVER_BUNDLE=/path/to/old/server.cjs node tests/gst-company.mjs out.json
import fs from 'node:fs';
import http from 'node:http';
import { fixture, sql, as } from './harness.mjs';

export async function gstCompany() {
  const mail = []; const post = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { if (q.url.startsWith('/emails')) mail.push(JSON.parse(b)); r.writeHead(202, { 'content-type': 'application/json' }); r.end('{"id":"m"}'); }); });
  await new Promise(r => post.listen(0, '127.0.0.1', r));
  const F = await fixture('gstco', { ACS_ENDPOINT: `http://127.0.0.1:${post.address().port}`, ACS_KEY: Buffer.from('k').toString('base64') });
  const PAY = `acme~${'a'.repeat(40)}`, out = {}, keep = (k, r) => { out[k] = r?.headers ? { status: r.status, body: r.json ?? r.text } : r; return r; };
  try {
    const O = F.roles.owner, C = F.roles.customer, anon = as(F.server.base, 'nobody'), q = (s, v) => sql(F.url, s, v), now = new Date().toISOString();
    await q(`UPDATE companies SET settings=(settings::jsonb - 'tax')::text WHERE id='acme'`);   // nobody has picked a tax here: its old invoice says it charges GST
    // The saved record is this customer's. Which one the sample's customer sign-in belongs to moves with the calendar (it was another one on 2026-12-28).
    const cust = 'cu-bluestem-grain-co-op'; await q(`UPDATE memberships SET customer_id=$1 WHERE role='customer'`, [cust]);
    // An invoice this company really made before the change, which is what says it has been charging GST. No tax columns are named.
    await q(`INSERT INTO invoices (id,number,customer_id,status,issue_date,due_date,po,afe,subtotal,gst,total,created_by,created_at,updated_at) VALUES ('inv-old','INV-4999',$1,'sent','2026-11-02','2026-12-02','PO-OLD','',1000,50,1050,'x',$2,$2)`, [cust, now]);
    await q(`DELETE FROM price_items WHERE customer_id=$1`, [cust]);
    const line = (label, qty, rate, kind = 'equipment') => ({ code: label.toUpperCase(), label, kind, uom: 'hr', qty, rate });
    const L = [line('Truck', 7.25, 187.35), line('Helper', 3, 61.11, 'labour')], day = '2026-12-01';
    // quotes: one price, and three options
    const mk = async b => (await O.post('/api/ops/quotes', { customer_id: cust, title: 'Tank clean', scope: 'All of it.', est_date: '2027-03-01', valid_until: '2099-01-01', ...b })).json.id;
    const one = await mk({ lines: L }), many = await mk({ title: 'Options', options: [{ name: 'Good', blurb: 'One', hours: 10, lines: [line('Truck', 1, 99.99)] }, { name: 'Better', best: true, hours: 10, lines: [line('Truck', 2, 99.99)] }, { name: 'Best', hours: 10, lines: [line('Truck', 3, 99.99)] }], on_sign: { job: true, deposit_pct: 25 } });
    { const r = await O.get(`/api/ops/quotes/${one}`); keep('quote', { ...r.json, book: undefined }); } keep('quote edited', await O.patch(`/api/ops/quotes/${one}`, { lines: [...L, line('Extra', 1, 0.33)] }));
    const links = []; for (const id of [one, many]) { const r = keep(`send ${links.length}`, await O.post(`/api/ops/quotes/${id}/send`, { to: 'buyer@customer.internal' })); links.push('/api/quote/' + r.json.link.split('/q/')[1]); }
    keep('signing page', await anon.get(links[0])); keep('signing page with options', await anon.get(links[1])); keep('portal quotes', { quotes: (await C.get('/api/ops/portal/quotes')).json.quotes.filter(x => /Tank clean|Options/.test(x.title)) });
    const p0 = (await anon.get(links[0])).json.quote, p1 = (await anon.get(links[1])).json.quote;
    keep('signed', await anon.post(links[0], { decision: 'accept', name: 'Pat', seal: p0.seal, agree: true })); keep('signed option', await anon.post(links[1], { decision: 'accept', name: 'Pat', option: p1.options[2].id, seal: p1.seal, agree: true }));
    const g = (await O.get(`/api/ops/quotes/${many}`)).json; keep('quote after signing', { ...g, history: undefined });
    // the deposit, the work and its invoice
    keep('deposit sent', await O.post(`/api/ops/invoices/${g.deposit.id}/status`, { status: 'sent' })); keep('deposit invoice', await O.get(`/api/ops/invoices/${g.deposit.id}`));
    const tk = async (n, b) => { const r = await O.post('/api/ops/tickets', { customer_id: cust, work_date: day, start_at: `${day}T08:00`, end_at: `${day}T16:00`, po: 'PO-7', description: 'Work', lines: L, ...b }); if (r.status !== 200) throw new Error(r.text); const id = r.json.id; await O.put(`/api/ops/tickets/${id}`, { lines: b.lines ?? L }); return id; };
    const t1 = await tk(1, {}), t2 = await tk(2, { lines: [line('Truck', 5, 100)] }); await q('UPDATE field_tickets SET job_id=$1 WHERE id=$2', [g.job_id, t2]);
    keep('ticket edited', await O.put(`/api/ops/tickets/${t1}`, { lines: [...L, line('More', 2, 10.01)] })); { const r = await O.get(`/api/ops/tickets/${t1}`); keep('ticket', { ...r.json, prices: undefined }); }
    keep('ticket sent', await O.post(`/api/ops/tickets/${t1}/submit`, { email: 'boss@customer.internal' })); { const [x] = await q('SELECT approval_token FROM field_tickets WHERE id=$1', [t1]); keep('approval page', await anon.get(`/api/approve/${x.approval_token}`)); }
    for (const id of [t1, t2]) { await O.post(`/api/ops/tickets/${id}/sign`, { name: 'Pat', data: 'data:image/png;base64,AAAA' }); await O.post(`/api/ops/tickets/${id}/approve`); }
    const inv = keep('invoices made', await O.post('/api/ops/invoices', { ticket_ids: [t1, t2] })).json.invoices ?? [];
    for (const [n, i] of inv.entries()) { keep(`invoice ${n}`, await O.get(`/api/ops/invoices/${i.id}`)); await O.post(`/api/ops/invoices/${i.id}/status`, { status: 'sent' }); }
    await q(`UPDATE invoices SET pay_token=$2 WHERE id=$1`, [inv[0]?.id, PAY]); keep('payment page', await anon.get(`/api/pay/${PAY}`));
    await q(`INSERT INTO projects (id,number,name,customer_id,start_date,end_date,po,created_at,updated_at) VALUES ('pr-x','P-9001','Shutdown',$2,'2026-12-01','2026-12-31','PO-8',$1,$1)`, [now, cust]);
    await q(`INSERT INTO master_tickets (id,number,project_id,work_date,shift,status,subtotal,created_at,updated_at) VALUES ('mt-x','MT-90001','pr-x','2026-12-01','day','approved',333.33,$1,$1)`, [now]); await q(`INSERT INTO master_ticket_lines (id,master_id,section,label,qty,uom,rate,amount,created_at) VALUES ('ml-x','mt-x','units','Truck',1,'day',333.33,333.33,$1)`, [now]);
    keep('master waiting', ((await O.get('/api/ops/invoices')).json.masters ?? []).filter(x => x.id === 'mt-x')); keep('master invoice', await O.post('/api/ops/invoices/masters', { master_ids: ['mt-x'] }));
    const ids = ['inv-old', g.deposit.id, ...inv.map(i => i.id), ...(out['master invoice'].body.invoices ?? []).map(i => i.id)]; keep('invoice list', (await O.get('/api/ops/invoices')).json.invoices.filter(x => !x.sample)); 
    keep('QuickBooks file', await O.get(`/api/ops/invoices/export.csv?ids=${ids.join(',')}`)); keep('tickets file', (await O.get('/api/ops/tickets/export.csv')).text.split('\n').filter(l => /PO-7|^"?Ticket|^"?Number/i.test(l)));
    // Sage Intacct
    await q(`UPDATE customers SET acct_id='C-1'`); keep('Intacct settings', await O.put('/api/ops/accounting/settings', { revenue: Object.fromEntries(['equipment', 'labour', 'mileage', 'standby', 'material', 'fee', 'rentals', 'deposit', 'other'].map(k => [k, '4000'])), gst: '2200', labourCost: '5000', wagesAccrual: '2300', burdenAccrual: '2310', journal: 'PRJ' }));
    const today = (await q(`SELECT issue_date d FROM invoices WHERE id=$1`, [inv[0]?.id]))[0]?.d; await q(`UPDATE invoices SET issue_date='2020-01-01' WHERE sample=1`);
    const ax = keep('Intacct export', await O.post('/api/ops/accounting/export', { kind: 'ar_invoices', from: today, to: today })); if (ax.json?.id) keep('Intacct file', await O.get(`/api/ops/accounting/batch/${ax.json.id}`));
    await q(`UPDATE invoices SET status='void', paid_at='' WHERE sample=1`);   // the sample decides at random which of its invoices are paid
    // money screens, on this company's own records and the sample
    for (const p of ['finance/summary', 'finance/profit?by=unit', 'finance/profit?by=customer', 'finance/forecast', 'portal/tickets', 'reports', 'catchup']) keep(p, await (p.startsWith('portal') ? C : O).get(`/api/ops/${p}`));
    keep('emails', mail.map(m => ({ to: m.recipients.to, subject: m.content.subject, html: m.content.html, text: m.content.plainText })));
    keep('events', (await q(`SELECT title, body FROM events WHERE title ~ 'Q-|INV-' ORDER BY title, body`)).filter(e => !/sample/i.test(e.title)));
    keep('rows', { quotes: await q(`SELECT number,subtotal,gst,total FROM quotes WHERE sample=0 ORDER BY number`), tickets: await q(`SELECT number,subtotal,gst,total FROM field_tickets WHERE po='PO-7' ORDER BY number`), invoices: await q(`SELECT number,kind,subtotal,gst,total,notes FROM invoices WHERE sample=0 ORDER BY number`) });
  } finally { await F.close(); post.close(); }
  return out;
}
/** Leaves out what is different every time: ids, links, times and fingerprints of them. */
export function steady(x) {
  const seen = new Map(), nth = (k, s) => { if (!seen.has(s)) seen.set(s, `${k}${seen.size}`); return seen.get(s); };
  return JSON.parse(JSON.stringify(x).replace(/\b[a-z]{1,3}-[0-9a-f]{6,}(-[0-9a-f]+)*\b/g, s => nth('#', s)).replace(/\bo[0-9a-f]{6}\b/g, s => nth('o', s)).replace(/acme(~|%7E)[0-9a-f]{32}/g, 'link').replace(/localhost:\d+/g, 'host')
    .replace(/\b[0-9a-f]{64}\b/g, 'hash').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, 'time').replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/g, 'uuid'));
}
/** The parts that don't depend on the day it is run or on what the sample holds that day, for tests/fixtures/gst-before.json. */
export function lasting(x) {
  const keep = ['quote', 'signing page', 'signing page with options', 'signed', 'signed option', 'deposit invoice', 'ticket', 'approval page', 'invoice 0', 'payment page', 'QuickBooks file', 'Intacct file', 'emails', 'rows'], out = {};
  const added = o => { if (Array.isArray(o)) return o.map(added); if (!o || typeof o !== 'object') return o; return Object.fromEntries(Object.entries(o).filter(([k]) => !['tax', 'tax_now', 'no_deposit', 'tax_name', 'tax_rate', 'log', 'history', 'checks'].includes(k)).map(([k, v]) => [k, added(v)])); };
  for (const k of keep) out[k] = JSON.parse(JSON.stringify(added(x[k])).replace(/\d{4}-\d\d-\d\d|\b\d\d\/\d\d\/\d{4}\b/g, 'day').replace(/\b(FT|INV|Q|J|MT)-\d+/g, '$1').replace(/#\d+/g, '#').replace(/"day":\d+/g, '"day":0'));
  return out;
}
if (process.argv[1]?.endsWith('gst-company.mjs')) { const x = steady(await gstCompany()); fs.writeFileSync(process.argv[2], JSON.stringify(process.argv[3] === 'lasting' ? lasting(x) : x, null, 1)); process.exit(0); }
