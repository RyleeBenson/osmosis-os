// Every edit keeps the earlier version (Rylee, 2026-12-07). EditedMark shows "Edited" beside a record that has older
// versions and opens them. Owner and office only: for anyone else the history call is refused and nothing shows.
import { useEffect, useState } from 'react';
import { api } from './api';
import { useMeta } from './ops';
import { toast, toastErr } from './ui';

// Older versions of these can be seen but not put back from here (their lines or staff live in other rows).
const NO_RESTORE = new Set(['dispatch_offers', 'load_checks', 'tickets']);
const ACTION: Record<string, string> = { edit: 'edited', takeback: 'taken back', remove: 'removed', restore: 'restored' };

// Lists ask once for all their rows: rows on screen within one tick are batched per table.
const waiting = new Map<string, { ids: Set<string>; done: ((s: Set<string>) => void)[] }>();
function hasVersions(tbl: string, id: string, bump: string) {
  const key = tbl; void bump;
  return new Promise<boolean>(res => {
    let w = waiting.get(key);
    if (!w) {
      w = { ids: new Set(), done: [] }; waiting.set(key, w); const ww = w;
      setTimeout(() => { waiting.delete(key); api(`/api/ops/history/edited/${tbl}?ids=${[...ww.ids].map(encodeURIComponent).join(',')}`).then((r: any) => new Set<string>(r.ids)).catch(() => new Set<string>()).then(got => ww.done.forEach(f => f(got))); }, 0);
    }
    w.ids.add(id); w.done.push(got => res(got.has(id)));
  });
}

/** Put back a kept version. The version it replaces is kept too. */
export async function restore(vid: string, what = 'this version') {
  if (!confirm(`Put back ${what}? The way it is now is kept in its history.`)) return false;
  try { const r: any = await api(`/api/ops/history/restore/${vid}`, { method: 'POST' }); toast(r?.warnings?.length ? `Restored. Check: ${r.warnings.join(' ')}` : 'Restored. The earlier version is kept.'); return true; } catch (e: any) { toastErr(e.message); return false; }
}

const SKIP = new Set(['id', 'company_id', 'sample', 'signature', 'photo', 'created_at', 'approval_token', 'signed', 'after_sign', 'on_sign', 'options']);
const when = (s: string) => new Date(s).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** Restore entries keep the restored version's time in UTC (the audit's own wording); show it in local time like the list. */
const localNote = (n: string) => n.replace(/(\d{4}-\d\d-\d\d \d\d:\d\d) UTC/g, (_, t) => when(t.replace(' ', 'T') + ':00Z'));
const show = (v: unknown) => v === null || v === '' || v === undefined ? '(blank)' : typeof v === 'object' ? JSON.stringify(v) : String(v);

export function EditedMark({ tbl, id, bump = '', current, label, onRestore, list, read }: { list?: boolean; /** What a kept row says in the reader's words, when its columns don't (a company's own list keeps its fields as one JSON column). `current` is then in the same words. */ read?: (row: Record<string, any>) => Record<string, any>; tbl: string; id: string; bump?: string; current?: Record<string, any>; label?: (vs: any[]) => string; onRestore?: () => void }) {
  const [vs, setVs] = useState<any[] | null>(null);
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  const { meta } = useMeta();
  // Owner and office only: anyone else would only get a refusal, so nothing is asked. In lists, ask in one batch first.
  const may = !!meta && ['owner', 'office'].includes(meta.role) && !meta.viewing;
  useEffect(() => {
    if (!may) { setVs(null); return; }
    let live = true;
    const full = () => api(`/api/ops/history/${tbl}/${id}`).then((r: any) => live && setVs(r.versions ?? [])).catch(() => live && setVs(null));
    if (list && !n) hasVersions(tbl, id, bump).then(yes => { if (live) yes ? full() : setVs([]); }); else full();
    return () => { live = false; };
  }, [tbl, id, bump, n, may]);
  if (!vs?.length) return null;
  // What each kept version changed: compare it with the version after it (or the record as it is now).
  const told = (row: Record<string, any>) => read ? read(row) : row;
  const diffs = vs.map((v0, i) => {
    const v = { ...v0, data: told(v0.data) }, next = i === 0 ? current : told(vs[i - 1].data);
    const keys = Object.keys(v.data).filter(k => !SKIP.has(k) && !k.endsWith('_at') && next && show(v.data[k]) !== show(next[k]));
    return { v, keys, next };
  });
  return (
    <>
      <button className="pill ghost" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={`Edited, ${vs.length} older version${vs.length === 1 ? '' : 's'}`}>{label ? label(vs) : 'Edited'}</button>
      {open && <div className="card edited-list" role="region" aria-label="Older versions">
        <b>Older versions</b>
        <ol>
          {diffs.map(({ v, keys, next }) => (
            <li key={v.id}>
              <span className="small">{when(v.at)} · {v.actor || 'someone'} · {ACTION[v.action] ?? v.action}{v.note ? ` · ${localNote(v.note)}` : ''}</span>{v.action === 'edit' && !NO_RESTORE.has(tbl) && <> <button className="linkish tiny" aria-label={`Restore the version from ${when(v.at)}`} onClick={async () => { if (await restore(v.id, `the version from ${when(v.at)}`)) { setN(x => x + 1); if (onRestore) onRestore(); else location.reload(); } }}>Restore</button></>}
              {keys.length > 0 && next && <ul className="tiny">{keys.slice(0, 12).map(k => <li key={k}><span className="mute">{k.replace(/_/g, ' ')}:</span> {show(v.data[k])} <span className="mute">then</span> {show(next[k])}</li>)}</ul>}
              {Array.isArray(v.extra?.tickets) && <details className="tiny"><summary>{v.extra.sent ? 'The invoice as sent' : 'The invoice before this edit'}</summary><ul>{v.extra.tickets.map((tk: any) => <li key={tk.id}><b>{tk.number}</b> · {tk.work_date}<ul>{tk.lines.map((l: any, n: number) => <li key={n}>{l.label} · {l.qty} {l.uom} × {l.rate} = {l.amount}</li>)}</ul></li>)}</ul><div>Issued {v.data.issue_date} · due {v.data.due_date}{v.data.po ? ` · PO ${v.data.po}` : ''} · total {v.data.total}</div></details>}
              {Array.isArray(v.extra?.lines) && <details className="tiny"><summary>Lines before this edit</summary><ul>{v.extra.lines.map((l: any, n: number) => <li key={n}>{l.description ?? l.name ?? ''} · {l.qty} × {l.rate}</li>)}</ul></details>}
            </li>))}
        </ol>
      </div>}
    </>
  );
}
