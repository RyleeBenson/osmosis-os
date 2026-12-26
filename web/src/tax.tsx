// The tax a company charges (worker/src/ops/tax.ts): the question an owner is asked before their first quote, work order or invoice, the
// same form in Settings, and the tax lines on a document. A saved document always shows the tax it was made with, never today's.
import { amountsIn } from '../../worker/src/ops/currency';
import { useState } from 'react';
import { api } from './api';
import { toast, toastErr } from './ui';
import { can, isCrew, useMeta } from './ops';
import { readTax, taxLabel, TAX_NOT_IN, type CompanyTax, type Tax } from '../../worker/src/ops/tax';

const pct = (t: Tax) => t.rate ? String(t.rate) : '';
/** "Subtotal, tax" rows inside a totals box. `gap` fills the middle column where the box has three. No tax, no row. */
export const TaxRow = ({ tax, amount, gap, of = '' }: { tax: Tax; amount: string; gap?: boolean; of?: string }) => tax.rate ? <div><span>{taxLabel(tax)}{of}</span>{gap && <span />}<b>{amount}</b></div> : null;
/** Said under a total when the company hasn't told us which tax it charges, so nobody reads the price as the final one. */
export const NotIn = ({ tax }: { tax: Tax }) => <>{tax.rate == null && <p className="tiny mute tax-not">{TAX_NOT_IN}</p>}<AmountsIn /></>;
/** Which money the figures are in. Nothing for a company in Canadian dollars, whose documents stay as they were. */
export const AmountsIn = () => amountsIn() ? <p className="tiny mute tax-not">{amountsIn()}</p> : null;

export function TaxForm({ now, onSaved, code = false }: { now: CompanyTax; onSaved: () => void; code?: boolean }) {
  const [none, setNone] = useState(now.rate === 0), [name, setName] = useState(now.name), [rate, setRate] = useState(pct(now)), [claim, setClaim] = useState(now.claim), [acct, setAcct] = useState(now.code), [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api('/api/ops/settings', { method: 'PATCH', json: { tax: none ? { none: true } : { name, rate, claim, code: code ? acct : now.code } } }); toast(none ? 'Saved. No tax is added.' : `Saved. New quotes, work orders and invoices add ${taxLabel(readTax({ name, rate }))}.`); onSaved(); }
    catch (x: any) { toastErr(x.message); } finally { setBusy(false); }
  }
  return <form className="stack small" style={{ gap: 12, maxWidth: 620 }} onSubmit={save}>
    <div className="seg" role="group" aria-label="Tax you charge" style={{ alignSelf: 'start' }}><button type="button" className={none ? '' : 'on'} aria-pressed={!none} onClick={() => setNone(false)}>We charge tax</button><button type="button" className={none ? 'on' : ''} aria-pressed={none} onClick={() => setNone(true)}>We don't</button></div>
    {!none && <>
      <div className="two"><label className="field"><span>Name on the invoice</span><input className="input" maxLength={24} placeholder="HST, VAT, Sales tax" value={name} onChange={e => setName(e.target.value)} required /></label>
        <label className="field"><span>Rate, in percent</span><input className="input" inputMode="decimal" maxLength={8} placeholder="13" value={rate} onChange={e => setRate(e.target.value)} required /></label></div>
      <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={claim} onChange={e => setClaim(e.target.checked)} style={{ margin: '3px 0 0' }} /><span>We get back the tax we pay on purchases<span className="tiny mute" style={{ display: 'block' }}>Usual with GST, HST and VAT once you're registered. Costs are then counted without it.</span></span></label>
      {code && <label className="field"><span>What your accounting software calls it (optional)</span><input className="input" maxLength={40} placeholder={name || 'Sales tax'} value={acct} onChange={e => setAcct(e.target.value)} /></label>}
    </>}
    <div><button className="btn sm" disabled={busy || !none && (!name.trim() || !rate.trim())}>{busy ? 'Saving…' : 'Save'}</button></div>
  </form>;
}

/** Asked where the answer first matters, until an owner has said. Everyone else is told why no tax is on the page. */
export function TaxAsk({ onSaved }: { onSaved?: () => void }) {
  const { meta, reload } = useMeta();
  if (!meta || meta.tax.rate != null || isCrew(meta.role)) return null;
  if (!can(meta, 'admin')) return <div className="cf warn noprint" style={{ marginBottom: 14 }}><i>!</i><span>No tax is added yet. An owner sets the tax you charge in Settings.</span></div>;
  return <div className="sheet tax-ask noprint" style={{ marginBottom: 14 }}><div className="sheet-h"><h2>Which tax do you charge?</h2></div><div className="sheet-b stack" style={{ gap: 12 }}>
    <p className="small mute" style={{ margin: 0 }}>It's added to your quotes, work orders and invoices. Until you say, none is added, and customers see that tax isn't included.</p><TaxForm now={meta.tax} onSaved={() => { reload(); onSaved?.(); }} /></div></div>;
}

/** Settings, Company. */
export function TaxCard() {
  const { meta, reload } = useMeta();
  if (!meta || !can(meta, 'admin')) return null;
  return <div className="sheet" id="tax" style={{ scrollMarginTop: 64 }}><div className="sheet-h"><h2>Tax you charge</h2><span className="tiny mute">on quotes, work orders and invoices</span></div><div className="sheet-b stack" style={{ gap: 12 }}>
    {meta.settings.presentation ? <p className="small mute" style={{ margin: 0 }}>The demo company charges {taxLabel(meta.tax)}.</p> : <>
      <TaxForm key={`${meta.tax.name}|${meta.tax.rate}|${meta.tax.claim}|${meta.tax.code}`} now={meta.tax} onSaved={reload} code />
      <p className="tiny mute" style={{ margin: 0 }}>A change applies to what you make from now on. Anything already made keeps its tax.</p></>}</div></div>;
}

/** On a draft made with another tax than the company charges now. */
export const TaxMoved = ({ was, now, onUse }: { was: Tax; now: Tax; onUse: () => void }) => <div className="row wrap small" style={{ gap: 8 }}><span className="mute">{was.rate == null ? 'This was made before you said which tax you charge.' : `This was made with ${was.rate ? taxLabel(was) : 'no tax'}.`}</span><button type="button" className="btn ghost sm" onClick={onUse}>{now.rate ? `Use ${taxLabel(now)}` : 'Take the tax off'}</button></div>;
