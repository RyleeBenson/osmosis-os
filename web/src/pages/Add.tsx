// Add: every screen that is not on the company's menu yet, in the menu's own sections, then Create your own (Rylee,
// 2026-12-16: a new company's menu starts short, with the options here instead of down the side). An owner puts a screen on
// the menu for everyone; other people can open what their role allows. Lists: worker/src/ops/screens.ts.
import { useMemo, useState } from 'react';
import { api } from '../api';
import { Icon, Link, toast, toastErr } from '../ui';
import { can, isCrew, useMeta } from '../ops';
import { addable, menuHides, shortMenu } from '../menu';
import { CreateYourOwn } from './Custom';
import { PRODUCT } from '../../../worker/src/brand';

const ICONS: Record<string, keyof typeof Icon> = { '/home': 'today', '/fleet': 'truck', '/people': 'people', '/customers': 'building', '/calendar': 'today', '/team': 'chat', '/alerts': 'bell', '/pages': 'reports', '/sitemap': 'map', '/capture': 'camera', '/records': 'reports', '/safety': 'shield', '/scan': 'camera', '/stock': 'truck', '/calculators': 'reports', '/agents': 'spark', '/rentals': 'jobs', '/tickets': 'ticket', '/sheets': 'reports', '/timesheets': 'clock', '/renewals': 'shield', '/live': 'map', '/calls': 'chat', '/inbox': 'send', '/invoices': 'invoice', '/finance': 'reports', '/spend': 'ops', '/scheduled': 'send', '/dash': 'board', '/connections': 'plug', '/tasks': 'clock', '/quotes': 'invoice', '/sales/pipeline': 'jobs', '/ads': 'send', '/roads': 'road', '/sales': 'today' };

export default function Add() {
  const { meta, reload } = useMeta();
  const [q, setQ] = useState(''), [open, setOpen] = useState<string[] | null>(null), [busy, setBusy] = useState('');
  const [fresh, setFresh] = useState<string[]>([]);   // added on this visit: the row stays where it was, with a way back
  const admin = can(meta, 'admin'), menu = meta?.settings.menu;
  const groups = useMemo(() => meta ? addable(meta, admin) : [], [meta, admin]);
  if (!meta) return null;
  if (isCrew(meta.role) || !shortMenu(menu)) return <div className="sheet"><div className="empty"><h2 style={{ marginBottom: 6 }}>Nothing to add here</h2><p>{isCrew(meta.role) ? 'An owner decides which screens are on the menu.' : 'This company’s menu already shows every screen.'}</p><Link to="/" className="btn">Back to your start screen</Link></div></div>;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = groups.map(([name, list]) => {
    const on = list.filter(x => !menuHides(menu, x.to) && !fresh.includes(x.to));
    const off = list.filter(x => !on.includes(x) && words.every(w => `${x.label} ${x.d} ${name}`.toLowerCase().includes(w)));
    return { name, on, off, left: off.filter(x => menuHides(menu, x.to)).length };
  }).filter(g => words.length ? g.off.length : g.off.length || g.on.length);
  const first = rows.find(g => g.off.length)?.name, isOpen = (n: string) => words.length > 0 || (open ?? [first]).includes(n);
  const flip = (n: string) => setOpen(o => { const now = o ?? [first ?? '']; return now.includes(n) ? now.filter(x => x !== n) : [...now, n]; });
  async function set(to: string, label: string, add: boolean) {
    setBusy(to);
    try {
      await api('/api/ops/settings', { method: 'PATCH', json: add ? { menuAdd: to } : { menuRemove: to } });
      setFresh(f => add ? [...new Set([...f, to])] : f);
      // The market screens' own switch is read once when the app opens.
      if (to === '/sales') { location.reload(); return; }
      await reload(); toast(add ? `${label} is on the menu for everyone who can use it` : `${label} is off the menu. Its records are kept.`);
    } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  return (
    <div className="addp">
      <div className="head"><div><h1>Add</h1><p>{admin ? 'Your menu starts with what most companies need. Add the rest when you want it, for everyone in the company.' : 'Screens that aren’t on your company’s menu. Open any of these now, or ask an owner to put one on the menu.'}</p></div></div>
      <input className="input addp-find" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a screen: quotes, safety, rentals" aria-label="Find a screen to add" />
      {rows.map(g => { const id = `add-${g.name.replace(/\W+/g, '-').toLowerCase()}`, up = isOpen(g.name); return (
        <section key={g.name} className="sheet addp-sec">
          <h2><button type="button" className="addp-h" aria-expanded={up} aria-controls={id} onClick={() => flip(g.name)} disabled={words.length > 0}>
            <span>{g.name}</span><span className="tiny mute">{g.left ? `${g.left} to add` : 'All on your menu'}</span>
            <svg className="addp-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></button></h2>
          {up && <div id={id}>
            {g.off.map(x => { const added = !menuHides(menu, x.to), shut = !!x.area && !!meta.settings.areasOff?.includes(x.area); return (
              <div key={x.to} className="addp-row">
                <span className="addp-i" aria-hidden="true">{Icon[ICONS[x.to] ?? 'reports']}</span>
                <div className="addp-t"><b>{x.label}</b><span className="small mute">{x.d}</span></div>
                <div className="addp-b">
                  {added ? <><Link to={x.to} className="btn ghost sm" aria-label={`Open ${x.label}`}>Open</Link><button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => set(x.to, x.label, false)} aria-label={`Take ${x.label} off the menu`}>Undo</button></>
                    : <>{!shut && x.to !== '/sales' && <Link to={x.to} className="btn ghost sm" aria-label={`Open ${x.label} without adding it`}>Look</Link>}{admin && <button type="button" className="btn ghost sm addp-add" disabled={!!busy} onClick={() => set(x.to, x.label, true)} aria-label={`Add ${x.label} to the menu`}>{busy === x.to ? 'Adding…' : 'Add'}</button>}</>}
                </div>
              </div>); })}
            {!words.length && g.on.length > 0 && <p className="tiny mute addp-on">On your menu: {g.on.map(x => x.label).join(', ')}.{admin && <> <Link to="/settings#menu">Change the order or take one off</Link></>}</p>}
          </div>}
        </section>); })}
      {words.length > 0 && !rows.length && <p className="small mute" style={{ margin: '4px 2px 16px' }}>No screen called that. Describe it below and {PRODUCT} will tell you if it can make it.</p>}
      {can(meta, 'custom') && <CreateYourOwn />}
    </div>
  );
}
