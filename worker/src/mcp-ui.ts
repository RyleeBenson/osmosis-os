// MCP Apps (SEP-1865) interactive HTML widgets served as ui:// resources (Rylee, 2026-12-29).
// Uses MIME type `text/html;profile=mcp-app` and the standard JSON-RPC over postMessage bridge:
//   ui/initialize -> ui/notifications/initialized -> ui/notifications/tool-result -> tools/call.
// Zero external dependencies or remote scripts so every widget renders cleanly inside double-sandboxed iframes.

export const MCP_APP_MIME = 'text/html;profile=mcp-app';

export const UI_URIS = {
  review: 'ui://osmosis/review.html',
  table: 'ui://osmosis/table.html',
  upload: 'ui://osmosis/upload.html',
  view: 'ui://osmosis/view.html',
} as const;

const SHARED_CSS = `
:root{color-scheme:light dark;--bg:#ffffff;--fg:#14171a;--mut:#5b6470;--line:#e2e6eb;--card:#f6f8fa;--acc:#0f62fe;--acc-fg:#fff;--ok:#0f7b3a;--ok-bg:#e7f6ec;--bad:#b42318;--bad-bg:#fef3f2;--warn:#9a5b00;--warn-bg:#fff8e6}
@media(prefers-color-scheme:dark){:root{--bg:#15181c;--fg:#f1f3f5;--mut:#9aa4b2;--line:#2a3038;--card:#1d2228;--acc:#4d8dff;--acc-fg:#0b1220;--ok:#56d388;--ok-bg:#12291c;--bad:#ff8078;--bad-bg:#2e1615;--warn:#f7c966;--warn-bg:#2c2210}}
*{box-sizing:border-box}
html,body{margin:0;padding:0;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,system-ui,sans-serif;background:var(--bg);color:var(--fg)}
.wrap{padding:14px;display:grid;gap:12px}
.head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.title{font-size:15px;font-weight:650;margin:0}
.sub{font-size:12px;color:var(--mut);margin:2px 0 0}
.badge{display:inline-block;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:600;border:1px solid var(--line);background:var(--card);white-space:nowrap}
.badge.ok{color:var(--ok);background:var(--ok-bg);border-color:transparent}
.badge.warn{color:var(--warn);background:var(--warn-bg);border-color:transparent}
.badge.bad{color:var(--bad);background:var(--bad-bg);border-color:transparent}
.card{border:1px solid var(--line);border-radius:10px;background:var(--card);padding:10px 12px;display:grid;gap:6px}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.diff{display:grid;grid-template-columns:120px 1fr;gap:4px 10px;font-size:12.5px}
.diff dt{color:var(--mut);font-weight:500}
.diff dd{margin:0;word-break:break-word}
.from{text-decoration:line-through;color:var(--mut);margin-right:6px}
.btn{appearance:none;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:8px;padding:7px 12px;font:600 13px/1 inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.btn.primary{background:var(--acc);color:var(--acc-fg);border-color:var(--acc)}
.btn.danger{background:var(--bad);color:#fff;border-color:var(--bad)}
.btn:disabled{opacity:.55;cursor:not-allowed}
.note{font-size:12px;color:var(--mut)}
.err{font-size:12.5px;color:var(--bad);background:var(--bad-bg);padding:8px 10px;border-radius:8px}
.okbox{font-size:12.5px;color:var(--ok);background:var(--ok-bg);padding:8px 10px;border-radius:8px}
.tbl-wrap{overflow:auto;border:1px solid var(--line);border-radius:10px;max-height:360px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top;max-width:260px;overflow-wrap:anywhere}
th{position:sticky;top:0;background:var(--card);font-weight:600;color:var(--mut);white-space:nowrap}
input[type=search],input[type=number],input[type=text]{width:100%;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit}
.drop{border:2px dashed var(--line);border-radius:12px;padding:24px 16px;text-align:center;background:var(--card);cursor:pointer;display:grid;gap:6px;justify-items:center}
.drop.over{border-color:var(--acc)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}
.kpi{border:1px solid var(--line);border-radius:10px;background:var(--card);padding:10px}
.kpi .v{font-size:18px;font-weight:700}
.kpi .l{font-size:11.5px;color:var(--mut)}
`;

const BRIDGE_JS = `
const pending = new Map();
let seq = 1;
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
  });
}
function notify(method, params) {
  window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
}
function esc(v) {
  return String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function parsePayload(msg) {
  const res = msg && msg.params;
  if (!res) return null;
  if (res.structuredContent && typeof res.structuredContent === 'object') return res.structuredContent;
  const txt = (res.content || []).filter(x => x && x.type === 'text').map(x => x.text).join('\\n');
  if (!txt) return null;
  try { return JSON.parse(txt.split('\\n\\nOpen in')[0]); } catch { return { raw: txt }; }
}
function resize() {
  try { notify('ui/notifications/size-changed', { height: Math.min(document.documentElement.scrollHeight + 8, 720) }); } catch {}
}
window.addEventListener('message', (ev) => {
  const d = ev.data;
  if (!d || typeof d !== 'object') return;
  if (d.id && pending.has(d.id)) {
    const p = pending.get(d.id); pending.delete(d.id);
    if (d.error) p.reject(new Error(d.error.message || 'Request failed')); else p.resolve(d.result);
    return;
  }
  if (d.method === 'ui/notifications/tool-result' && window.onToolResult) {
    window.onToolResult(parsePayload(d));
    setTimeout(resize, 20);
  }
  if (d.method === 'ui/notifications/tool-input' && window.onToolInput) {
    window.onToolInput(d.params && d.params.arguments);
  }
});
rpc('ui/initialize', {
  protocolVersion: '2026-01-26',
  appInfo: { name: 'OSMOSIS', version: '2.0.0' },
  appCapabilities: {}
}).then(() => notify('ui/notifications/initialized', {})).catch(() => {});
`;

const page = (title: string, body: string, script: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${SHARED_CSS}</style></head><body><div class="wrap" id="app">${body}</div><script>${BRIDGE_JS}\n${script}</script></body></html>`;

export const REVIEW_HTML = page(
  'OSMOSIS Approval',
  `<div class="card"><div class="sub">Loading approval details...</div></div>`,
  `
let state = null;
function render(d) {
  state = d;
  const app = document.getElementById('app');
  if (!d || d.raw) { app.innerHTML = '<div class="card"><p class="note">' + esc((d && d.raw) || 'No details provided.') + '</p></div>'; return; }
  const items = Array.isArray(d.items) ? d.items : (d.change_id ? [{ id: d.change_id, title: d.prepared || d.title, lines: d.would_change || d.lines || [], needs: d.needs || '' }] : []);
  const saved = d.saved === true || d.status === 'done';
  const badge = saved ? '<span class="badge ok">Saved</span>' : d.status === 'dropped' ? '<span class="badge">Not saved</span>' : d.risk === 'high' ? '<span class="badge bad">Needs your Approve</span>' : '<span class="badge warn">Waiting for Approve</span>';
  const cost = d.cost_note ? '<div class="note"><b>Cost:</b> ' + esc(d.cost_note) + '</div>' : '';
  const body = items.map(it => {
    const lines = (it.lines || []).map(l => '<dt>' + esc(l.label) + '</dt><dd>' + (l.from ? '<span class="from">' + esc(l.from) + '</span>' : '') + esc(l.to) + '</dd>').join('');
    return '<div class="card"><div class="head"><h3 class="title">' + esc(it.title || 'Change') + '</h3>' + (it.needs ? '<span class="badge">' + esc(it.needs) + '</span>' : '') + '</div>' + (lines ? '<dl class="diff">' + lines + '</dl>' : '') + '</div>';
  }).join('');
  const link = d.confirm_batch || d.confirm || d.allow_link || '';
  const canInline = !saved && d.status !== 'dropped' && d.inline_token && items.length > 0 && d.inline_allowed !== false;
  const actions = saved
    ? '<div class="okbox">Confirmed and saved.' + (d.result_note ? ' ' + esc(d.result_note) : '') + (d.batch_id ? ' Undo is available if needed.' : '') + '</div>'
    : d.status === 'dropped'
      ? '<div class="note">Not saved. Nothing changed in OSMOSIS.</div>'
      : '<div class="row">' +
        (canInline ? '<button class="btn ' + (d.risk === 'high' ? 'danger' : 'primary') + '" id="goBtn">Approve' + (items.length > 1 ? ' all (' + items.length + ')' : '') + '</button><button class="btn" id="noBtn">Not now</button>' : '') +
        (link ? '<a class="btn" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open in OSMOSIS</a>' : '') +
      '</div><div id="msg"></div>';
  app.innerHTML = '<div class="head"><div><h2 class="title">' + esc(d.prepared || d.title || 'Review change') + '</h2><p class="sub">' + esc(d.company || 'OSMOSIS') + (items.length > 1 ? ' · ' + items.length + ' items' : '') + '</p></div>' + badge + '</div>' + cost + body + actions;
  const go = document.getElementById('goBtn'), no = document.getElementById('noBtn'), msg = document.getElementById('msg');
  async function decide(ok) {
    if (go) go.disabled = true; if (no) no.disabled = true;
    msg.innerHTML = '<div class="note">' + (ok ? 'Saving...' : 'Cancelling...') + '</div>';
    try {
      const r = await rpc('tools/call', { name: 'osmosis_apply_decision', arguments: { token: d.inline_token, batch_id: d.batch_id || '', change_id: d.change_id || '', approve: ok } });
      const out = parsePayload({ params: r });
      if (r && r.isError) throw new Error((out && out.raw) || (r.content && r.content[0] && r.content[0].text) || 'Could not save.');
      render(Object.assign({}, d, out || {}, { saved: ok, status: ok ? 'done' : 'dropped' }));
    } catch (e) {
      msg.innerHTML = '<div class="err">' + esc(e.message) + (link ? ' You can also use Open in OSMOSIS.' : '') + '</div>';
      if (go) go.disabled = false; if (no) no.disabled = false;
    }
    resize();
  }
  if (go) go.onclick = () => decide(true);
  if (no) no.onclick = () => decide(false);
}
window.onToolResult = render;
`,
);

export const TABLE_HTML = page(
  'OSMOSIS List',
  `<div class="card"><div class="sub">Loading records...</div></div>`,
  `
let cur = null;
function render(d) {
  cur = d;
  const app = document.getElementById('app');
  const rows = (d && (d.records || d.rows)) || [];
  const cols = (d && d.fields) || (rows[0] ? Object.keys(rows[0].values || rows[0]).slice(0, 10) : []);
  const total = d && (d.total != null ? d.total : d.how_many != null ? d.how_many : rows.length);
  const offset = Number((d && d.offset) || 0), limit = Number((d && d.limit) || rows.length || 50);
  const head = cols.map(c => '<th>' + esc(typeof c === 'object' ? (c.label || c.key) : c) + '</th>').join('');
  const body = rows.map(r => {
    const v = r.values || r;
    return '<tr>' + cols.map(c => { const k = typeof c === 'object' ? (c.label || c.key) : c; return '<td>' + esc(v[k] != null ? (typeof v[k] === 'object' ? JSON.stringify(v[k]) : v[k]) : '') + '</td>'; }).join('') + '</tr>';
  }).join('') || '<tr><td colspan="' + Math.max(1, cols.length) + '" class="note">No matching records.</td></tr>';
  const open = (d && d.open_in_osmosis) || '';
  app.innerHTML =
    '<div class="head"><div><h2 class="title">' + esc((d && d.list) || 'Records') + '</h2><p class="sub">Showing ' + (rows.length ? (offset + 1) + '-' + (offset + rows.length) : '0') + ' of ' + esc(total) + '</p></div>' +
    (open ? '<a class="btn" href="' + esc(open) + '" target="_blank" rel="noopener noreferrer">Open in OSMOSIS</a>' : '') + '</div>' +
    '<div class="row"><input type="search" id="q" placeholder="Filter records..." value="' + esc((d && d.q) || '') + '" style="flex:1;min-width:160px"><button class="btn" id="find">Search</button></div>' +
    '<div class="tbl-wrap"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
    '<div class="row"><button class="btn" id="prev"' + (offset <= 0 ? ' disabled' : '') + '>Previous</button><button class="btn" id="next"' + (!(d && d.has_more) ? ' disabled' : '') + '>Next</button><span class="note" id="st"></span></div>';
  async function load(newOffset, q) {
    document.getElementById('st').textContent = 'Loading...';
    try {
      const r = await rpc('tools/call', { name: 'query_company_list', arguments: { list: d.list, q, offset: newOffset, limit } });
      const out = parsePayload({ params: r });
      if (out && !r.isError) render(out);
      else document.getElementById('st').textContent = 'Could not load.';
    } catch (e) { document.getElementById('st').textContent = e.message; }
  }
  document.getElementById('find').onclick = () => load(0, document.getElementById('q').value);
  document.getElementById('prev').onclick = () => load(Math.max(0, offset - limit), document.getElementById('q').value);
  document.getElementById('next').onclick = () => load(offset + limit, document.getElementById('q').value);
}
window.onToolResult = render;
`,
);

export const UPLOAD_HTML = page(
  'Upload to OSMOSIS',
  `<div class="card"><div class="sub">Preparing upload...</div></div>`,
  `
function render(d) {
  const app = document.getElementById('app');
  if (!d || !d.upload_url) { app.innerHTML = '<div class="card"><p class="note">Upload ticket not ready.</p></div>'; return; }
  app.innerHTML =
    '<div class="head"><div><h2 class="title">Upload file to OSMOSIS</h2><p class="sub">' + esc(d.name || 'Any file up to 500 MB') + (d.target_label ? ' · ' + esc(d.target_label) : '') + '</p></div><span class="badge">Secure ticket</span></div>' +
    '<label class="drop" id="drop"><input type="file" id="f" style="display:none"><b>Drop a file here or click to choose</b><span class="note">Streams directly to your workspace storage</span></label>' +
    '<div id="msg"></div>' +
    (d.browser_upload_url ? '<div class="row"><a class="btn" href="' + esc(d.browser_upload_url) + '" target="_blank" rel="noopener noreferrer">Open upload page in browser</a><span class="note">Use this if your browser blocks direct uploads inside the chat window.</span></div>' : '');
  const f = document.getElementById('f'), drop = document.getElementById('drop'), msg = document.getElementById('msg');
  async function send(file) {
    if (!file) return;
    msg.innerHTML = '<div class="note">Uploading ' + esc(file.name) + '...</div>';
    try {
      const r = await fetch(d.upload_url, { method: 'PUT', body: file, headers: { 'content-type': file.type || 'application/octet-stream' } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('Upload failed (' + r.status + ')'));
      msg.innerHTML = '<div class="okbox">Uploaded ' + esc(j.name || file.name) + '. ' + (j.attached ? 'Attached.' : 'Ready to attach.') + '</div>';
    } catch (e) {
      msg.innerHTML = '<div class="err">' + esc(e.message) + ' Use "Open upload page in browser" above to finish uploading.</div>';
    }
    resize();
  }
  f.onchange = () => send(f.files[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); send(e.dataTransfer.files[0]); };
}
window.onToolResult = render;
`,
);

export const VIEW_HTML = page(
  'OSMOSIS Preview',
  `<div class="card"><div class="sub">Loading preview...</div></div>`,
  `
function render(d) {
  const app = document.getElementById('app');
  if (!d) return;
  const open = d.open_in_osmosis ? '<a class="btn" href="' + esc(d.open_in_osmosis) + '" target="_blank" rel="noopener noreferrer">Open in OSMOSIS</a>' : '';
  const kpis = Array.isArray(d.preview_kpis) ? '<div class="kpis">' + d.preview_kpis.map(k => '<div class="kpi"><div class="v">' + esc(k.value) + '</div><div class="l">' + esc(k.label) + '</div></div>').join('') + '</div>' : '';
  const details = Object.entries(d).filter(([k, v]) => !['open_in_osmosis', 'preview_kpis', 'title', 'saved'].includes(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')).map(([k, v]) => '<dt>' + esc(k.replace(/_/g, ' ')) + '</dt><dd>' + esc(v) + '</dd>').join('');
  app.innerHTML =
    '<div class="head"><div><h2 class="title">' + esc(d.title || d.name || 'OSMOSIS') + '</h2><p class="sub">' + (d.saved ? 'Saved in workspace' : 'Draft / preview') + '</p></div>' + open + '</div>' +
    kpis +
    (details ? '<div class="card"><dl class="diff">' + details + '</dl></div>' : '');
}
window.onToolResult = render;
`,
);

export const UI_RESOURCES = [
  { name: 'osmosis_review', uri: UI_URIS.review, title: 'OSMOSIS Approval Card', description: 'Inline Approve / Reject card for changes, batches, and credit-gated actions.', html: REVIEW_HTML },
  { name: 'osmosis_table', uri: UI_URIS.table, title: 'OSMOSIS List Explorer', description: 'Paginated interactive table for large custom lists.', html: TABLE_HTML },
  { name: 'osmosis_upload', uri: UI_URIS.upload, title: 'OSMOSIS File Upload', description: 'Drag-and-drop file uploader backed by a single-use ticket.', html: UPLOAD_HTML },
  { name: 'osmosis_view', uri: UI_URIS.view, title: 'OSMOSIS Preview Card', description: 'Interactive preview for saved views, calculators, pages, and alerts.', html: VIEW_HTML },
] as const;
