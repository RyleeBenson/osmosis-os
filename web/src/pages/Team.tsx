// The shared space: team channels with threads, photos and @mentions, and comment threads on every record.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Link, useRoute, toast, Skeleton, toastErr } from '../ui';
import { useMeta } from '../ops';
import { useAttachments, AttachButton, AttachChips, AttachmentList, useDropPaste, toWire } from '../attach';

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', dispatcher: 'Schedulers', office: 'Office', field: 'Staff', sales: 'Sales', customer: 'Customer' };
const ago = (iso: string) => { const m = (Date.now() - Date.parse(iso)) / 60000; return m < 1 ? 'now' : m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${Math.round(m / 60)} h` : new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }); };
const initials = (n: string) => n.split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase();
function shrink(file: File): Promise<string> {
  return new Promise((res, rej) => { const img = new Image(); const url = URL.createObjectURL(file); img.onload = () => { const k = Math.min(1, 1400 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.7)); }; img.onerror = rej; img.src = url; });
}
/** Body text with @mentions highlighted and record links ("J-24202", "V-105", "FT-10012") made clickable. */
function Body({ text }: { text: string }) {
  const { go } = useRoute();
  const parts = text.split(/(@[A-Z][a-z]+(?: [A-Z][a-z]+)?|\bFT-\d{5}\b|\bJ-\d{5}\b|\bINV-\d{4}\b)/g);
  return <>{parts.map((p, i) => p.startsWith('@') ? <b key={i} className="mention">{p}</b> : /^(FT|J|INV)-\d+$/.test(p) ? <a key={i} href="#" onClick={e => { e.preventDefault(); go(p.startsWith('FT') ? `/tickets/${p}` : p.startsWith('J') ? `/jobs/${p}` : `/invoices/${p}`); }}>{p}</a> : <span key={i}>{p}</span>)}</>;
}

function Composer({ onSend, placeholder, members, children, records = true }: { onSend: (body: string, attachments: any[]) => Promise<boolean>; placeholder: string; members: string[]; children?: React.ReactNode; records?: boolean }) {
  const [body, setBody] = useState(''); const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null); const at = useAttachments(); const drop = useDropPaste(at);
  const mention = /@([A-Za-z]*)$/.exec(body.slice(0, ta.current?.selectionStart ?? body.length));
  const sugg = mention ? members.filter(m => m.toLowerCase().startsWith(mention[1].toLowerCase())).slice(0, 5) : [];
  const empty = !body.trim() && !at.list.length;
  async function send() { if (empty || busy) return; setBusy(true); try { if (await onSend(body.trim(), await toWire(at.list))) { setBody(''); at.clear(); } } catch { /* the file that failed has said why and come off */ } setBusy(false); }
  return (
    <div className={`composer ${drop.over ? 'dropping' : ''}`} {...drop.props}>
      {drop.over && <div className="at-drop">Drop to attach</div>}
      {sugg.length > 0 && <div className="mention-list">{sugg.map(m => <button key={m} onMouseDown={e => { e.preventDefault(); setBody(body.replace(/@([A-Za-z]*)$/, `@${m} `)); ta.current?.focus(); }}>{m}</button>)}</div>}
      <AttachChips at={at} />
      <textarea ref={ta} className="input" rows={2} value={body} placeholder={placeholder} onChange={e => setBody(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !sugg.length && !matchMedia('(max-width: 860px)').matches) { e.preventDefault(); send(); } }} />
      <div className="row"><AttachButton at={at} records={records} hotkeyRef={ta} />{children}<span className="sp" /><span className="tiny mute hide-m">Enter to send · @ to mention</span><button className="btn sm" disabled={busy || empty} onClick={send}>{busy ? 'Sending…' : 'Send'}</button></div>
    </div>
  );
}

function Post({ p, onThread, onDelete, me }: { p: any; onThread?: () => void; onDelete?: () => void; me: string }) {
  return (
    <div className="post">
      <div className="avatar">{initials(p.author)}</div>
      <div className="post-b">
        <div className="row" style={{ gap: 6 }}><b className="small">{p.author}</b><span className="tiny mute">{ROLE_LABEL[p.author_role] ?? ''} · {ago(p.created_at)}</span>{(p.user_id === me) && onDelete && <button className="linkbtn tiny" onClick={onDelete}>Remove</button>}</div>
        {p.body && <div className="post-t"><Body text={p.body} /></div>}
        {p.photo && <a href={p.photo} target="_blank" rel="noreferrer"><img className="post-img" src={p.photo} alt="" loading="lazy" /></a>}
        <AttachmentList items={p.attachments} />
        {p.link && <PostLink link={p.link} />}
        {onThread && <button className="linkbtn small" onClick={onThread}>{p.replies ? `${p.replies} repl${p.replies > 1 ? 'ies' : 'y'} · last ${ago(p.last_reply)}` : 'Reply'}</button>}
      </div>
    </div>
  );
}
function PostLink({ link }: { link: string }) { const [k, id] = link.split(':'); const to = k === 'job' ? `/jobs/${id}` : k === 'unit' ? `/fleet/${id}` : k === 'ticket' ? `/tickets/${id}` : ''; return to ? <Link to={to} className="pill" >{k === 'job' ? 'Job' : k === 'unit' ? 'Vehicle' : 'Work order'} →</Link> : null; }

export default function Team({ channel }: { channel?: string }) {
  const { meta } = useMeta(); const { go } = useRoute();
  const [chs, setChs] = useState<any>(null); const [d, setD] = useState<any>(null); const [thread, setThread] = useState<any>(null); const [ff, setFf] = useState<{ q: string; res: any[] | null } | null>(null); const [tsum, setTsum] = useState<{ busy: boolean; text: string; id: string } | null>(null);
  const [members, setMembers] = useState<string[]>([]); const [others, setOthers] = useState<any[]>([]); const [canInvite, setCanInvite] = useState(false); const [adding, setAdding] = useState<any>(null);
  const [people, setPeople] = useState<any[]>([]); const [me, setMe] = useState(''); const [dm, setDm] = useState<{ ids: string[]; name: string; q: string } | null>(null); const [sum, setSum] = useState<{ busy: boolean; text: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const cur = channel ?? chs?.channels[0]?.id;
  const loadChs = () => api('/api/ops/space/channels').then(setChs).catch(e => toastErr(e.message));
  const load = () => cur && api(`/api/ops/space/channels/${cur}/posts`).then(x => { setD(x); setTimeout(() => end.current?.scrollIntoView({ block: 'end' }), 30); loadChs(); }).catch(e => toastErr(e.message));
  const loadThread = (id: string) => api(`/api/ops/space/posts/${id}/thread`).then(setThread).catch(e => toastErr(e.message));
  useEffect(() => { loadChs(); api('/api/ops/space/members').then(x => { setMembers(x.members.map((m: any) => m.name)); setPeople(x.members); setOthers(x.others ?? []); setCanInvite(!!x.canInvite); setMe(x.me ?? ''); }).catch(() => {}); }, []);
  useEffect(() => { setD(null); setThread(null); setSum(null); load(); const q = new URLSearchParams(location.search).get('thread'); if (q) loadThread(q); }, [cur]);
  useEffect(() => { const iv = setInterval(() => { if (document.visibilityState === 'visible') { load(); if (thread) loadThread(thread.post.id); } }, 15000); return () => clearInterval(iv); }, [cur, thread?.post.id]);
  if (!meta) return null;
  const ch = chs?.channels.find((c: any) => c.id === cur);
  const post = async (body: string, attachments: any[], parent_id?: string) => { try { const r = await api(`/api/ops/space/channels/${cur}/posts`, { method: 'POST', json: { body, attachments, parent_id } }); if (r.told?.length) toast(`Told ${r.told.join(', ')}.`); parent_id ? loadThread(parent_id) : null; load(); return true; } catch (e: any) { toastErr(e.message); return false; } };
  const direct = ch && ch.kind !== 'channel'; const label = ch ? (direct ? ch.title : `# ${ch.name}`) : '';
  const startDm = async () => { if (!dm?.ids.length) return; try { const r = await api('/api/ops/space/direct', { method: 'POST', json: { user_ids: dm.ids, name: dm.name } }); setDm(null); await loadChs(); go(`/team/${r.id}`); } catch (e: any) { toastErr(e.message); } };
  // The server reads the messages this person can see and returns a short rundown. Nothing is posted.
  const sumUp = async (threadId?: string) => { setSum({ busy: true, text: '' }); try { const r = await api(`/api/ops/space/channels/${cur}/rundown`, { method: 'POST', json: { thread: threadId } }); setSum({ busy: false, text: r.answer ?? '' }); } catch (e: any) { setSum(null); toastErr(e.message); } };
  // Find a file: looks only through what this person can already open. Waits for a pause in typing.
  useEffect(() => { if (!ff) return; const q = ff.q.trim(); const h = setTimeout(() => api(`/api/ops/space/find-files?q=${encodeURIComponent(q)}`).then(r => setFf(cur => cur && cur.q.trim() === q ? { ...cur, res: r.files } : cur)).catch(e => toastErr(e.message)), 250); return () => clearTimeout(h); }, [ff?.q, !!ff]);
  // The same rundown for one thread: the first message and its replies, nothing else.
  const sumThread = async (id: string) => { setTsum({ busy: true, text: '', id }); try { const r = await api(`/api/ops/space/channels/${cur}/rundown`, { method: 'POST', json: { thread: id } }); setTsum({ busy: false, text: r.answer ?? '', id }); } catch (e: any) { setTsum(null); toastErr(e.message); } };
  const del = async (id: string) => { if (!confirm('Remove this post?')) return; await api(`/api/ops/space/posts/${id}`, { method: 'DELETE' }); setThread(null); load(); };
  return (
    <div className="team">
      <aside className={`team-side ${channel ? 'hide-m' : ''}`}>
        <div className="row" style={{ padding: '4px 4px 10px' }}><h1 style={{ fontSize: 20 }}>Team</h1><span className="sp" /><button className="btn ghost sm" onClick={() => setFf({ q: '', res: null })}>Find a file</button>{chs?.can_manage && <button className="btn ghost sm" onClick={() => setAdding({ name: '', description: '', roles: ['owner', 'dispatcher', 'office', 'field'] })}>+ Channel</button>}</div>
        {!chs ? <Skeleton rows={6} /> : <>
          {chs.channels.filter((c: any) => c.kind === 'channel').map((c: any) => <button key={c.id} className={`ch ${c.id === cur ? 'on' : ''}`} onClick={() => go(`/team/${c.id}`)}><span className="ch-n"># {c.name}</span>{c.unread > 0 && <span className="ch-u">{c.unread}</span>}<span className="ch-l tiny mute">{c.last ? `${c.last.author.split(' ')[0]}: ${c.last.body}` : c.description}</span></button>)}
          <div className="row team-dm-h"><span className="eyebrow">Messages</span><span className="sp" /><button className="btn ghost sm" onClick={() => setDm({ ids: [], name: '', q: '' })}>+ Message</button></div>
          {chs.channels.filter((c: any) => c.kind !== 'channel').length === 0 && <div className="tiny mute" style={{ padding: '2px 8px 8px' }}>Message one person or start a group. Only the people in it can read it.</div>}
          {chs.channels.filter((c: any) => c.kind !== 'channel').map((c: any) => <button key={c.id} className={`ch ${c.id === cur ? 'on' : ''}`} onClick={() => go(`/team/${c.id}`)}><span className="ch-n">{c.title}</span>{c.unread > 0 && <span className="ch-u">{c.unread}</span>}<span className="ch-l tiny mute">{c.last ? `${c.last.author.split(' ')[0]}: ${c.last.body || 'Attachment'}` : c.kind === 'group' ? `${c.people.length} people` : 'No messages yet'}</span></button>)}
        </>}
      </aside>
      <section className={`team-main ${!channel ? 'hide-m' : ''}`}>
        {ch && <div className="team-h"><button className="linkbtn show-m" onClick={() => go('/team')}>‹ Channels</button><div><b>{label}</b><div className="tiny mute">{direct ? `Only ${ch.people.join(', ')} can read this` : `${ch.description} · seen by ${ch.roles.map((r: string) => ROLE_LABEL[r]).join(', ')}`}</div></div><span className="sp" />{d?.posts.length > 1 && <button className="btn ghost sm" disabled={sum?.busy} onClick={() => sumUp()}>{sum?.busy ? 'Reading…' : 'Catch me up'}</button>}{!direct && chs?.can_manage && <button className="btn ghost sm" onClick={() => setAdding({ ...ch })}>Edit</button>}</div>}
        {sum && !sum.busy && <div className="team-sum"><div className="row"><span className="eyebrow">Rundown by the AI · check it against the messages</span><span className="sp" /><button className="x" aria-label="Close the rundown" onClick={() => setSum(null)}>×</button></div><ul className="team-sum-lines small">{sum.text.split('\n').filter(Boolean).map((l: string, i: number) => <li key={i}>{l}</li>)}</ul></div>}
        <div className="team-posts">{!d ? <Skeleton rows={6} /> : d.posts.length === 0 ? <div className="empty small">No posts yet. Say something.</div> : d.posts.map((p: any) => <Post key={p.id} p={p} me={d.me} onThread={() => loadThread(p.id)} onDelete={() => del(p.id)} />)}<div ref={end} /></div>
        {ch && <Composer members={members} placeholder={direct ? `Message ${ch.title}` : ch.name === 'announcements' && !['owner', 'office'].includes(meta.role) ? 'Only the owner and office post here. Reply in a thread.' : `Message #${ch.name}`} onSend={(b, ph) => post(b, ph)} />}
      </section>
      {thread && <>
        <div className="panel-back" onClick={() => setThread(null)} />
        <div className="panel" role="dialog" aria-label="Thread">
          <div className="panel-h"><div><div className="eyebrow">Thread in {label}</div><h2>{thread.replies.length} repl{thread.replies.length === 1 ? 'y' : 'ies'}</h2></div><span className="sp" />{thread.replies.length > 1 && <button className="btn ghost sm thread-sum-btn" disabled={tsum?.busy} onClick={() => sumThread(thread.post.id)}>{tsum?.busy ? 'Reading…' : 'Catch me up'}</button>}<button className="x" aria-label="Close the thread" onClick={() => { setThread(null); setTsum(null); }}>×</button></div>
          {tsum && !tsum.busy && tsum.id === thread.post.id && <div className="team-sum thread-sum"><div className="row"><span className="eyebrow">Rundown by the AI · check it against the thread</span><span className="sp" /><button className="x" aria-label="Close the rundown" onClick={() => setTsum(null)}>×</button></div><ul className="team-sum-lines small">{tsum.text.split('\n').filter(Boolean).map((l: string, i: number) => <li key={i}>{l}</li>)}</ul></div>}
          <div className="panel-b"><Post p={thread.post} me={d?.me} onDelete={() => del(thread.post.id)} /><div className="thread-r">{thread.replies.map((p: any) => <Post key={p.id} p={p} me={d?.me} onDelete={() => del(p.id)} />)}</div></div>
          <div className="panel-f" style={{ display: 'block' }}><Composer members={members} placeholder="Reply…" onSend={(b, ph) => post(b, ph, thread.post.id)} /></div>
        </div>
      </>}
      {ff && <>
        <div className="panel-back" onClick={() => setFf(null)} />
        <div className="panel" role="dialog" aria-label="Find a file">
          <div className="panel-h"><div><div className="eyebrow">Team</div><h2>Find a file</h2><div className="tiny mute">Files and photos sent in chat, messages and record comments that you can open.</div></div><span className="sp" /><button className="x" aria-label="Close" onClick={() => setFf(null)}>×</button></div>
          <div className="panel-b">
            <input className="input" autoFocus placeholder="File name, or words sent with it" aria-label="Find a file" value={ff.q} onChange={e => setFf({ ...ff, q: e.target.value })} />
            <div className="ff-list">
              {!ff.res ? <Skeleton rows={3} /> : ff.res.length === 0 ? <div className="empty small">{ff.q.trim() ? `Nothing sent matches “${ff.q.trim()}”.` : 'Nothing has been sent with a file or photo yet.'}</div>
                : ff.res.map((f: any) => <div key={f.open} className="ff-row">
                  <a className="ff-name" href={f.open} target="_blank" rel="noreferrer"><b className="small">{f.name}</b><span className="tiny mute"> · {f.kind === 'photo' ? 'Photo' : f.detail || 'File'}</span></a>
                  <div className="tiny mute">{f.sent_by} · {new Date(f.sent_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })} · {f.link ? <Link to={f.link} onClick={() => setFf(null)}>{f.where}</Link> : f.where}</div>
                  {f.with_words && <div className="tiny ff-words">{f.with_words}</div>}
                </div>)}
            </div>
          </div>
        </div>
      </>}
      {dm && <>
        <div className="panel-back" onClick={() => setDm(null)} />
        <div className="panel" role="dialog" aria-label="New message">
          <div className="panel-h"><div><div className="eyebrow">New message</div><h2>{dm.ids.length > 1 ? 'Group' : 'Who to?'}</h2><div className="tiny mute">Pick one person, or several for a group. Only the people in it can read it.</div></div><button className="x" onClick={() => setDm(null)}>×</button></div>
          <div className="panel-b">
            <input className="input" autoFocus placeholder="Search people" aria-label="Search people" value={dm.q} onChange={e => setDm({ ...dm, q: e.target.value })} />
            <div className="dm-list">{(() => {
              const q = dm.q.trim().toLowerCase(); const can = people.filter(m => m.id !== me && m.name.toLowerCase().includes(q)); const cant = others.filter(o => o.name.toLowerCase().includes(q));
              return <>
                {can.map(m => <label key={m.id} className="row dm-pick"><input type="checkbox" checked={dm.ids.includes(m.id)} onChange={e => setDm({ ...dm, ids: e.target.checked ? [...dm.ids, m.id] : dm.ids.filter(x => x !== m.id) })} /><span className="avatar">{initials(m.name)}</span><span><b className="small">{m.name}</b><span className="tiny mute"> · {ROLE_LABEL[m.role] ?? m.role}</span></span></label>)}
                {can.length === 0 && cant.length === 0 && <div className="empty small">{q ? `No one matches “${dm.q}”.` : 'Nobody else is in this workspace yet. Add people under People, then invite them to sign in.'}</div>}
                {cant.length > 0 && <>
                  <div className="dm-note tiny mute">{can.length === 0 && !q ? 'Nobody else has a sign-in yet, so there is no one to message. ' : ''}No sign-in yet, so they can’t get messages{canInvite ? <>. <Link to="/settings">Invite them under Settings, Team and roles</Link></> : '. Ask the owner or office to invite them'}:</div>
                  {cant.slice(0, 40).map(o => <div key={o.id} className="row dm-pick off" aria-disabled="true"><span className="avatar">{initials(o.name)}</span><span><b className="small">{o.name}</b><span className="tiny mute"> · {o.position || 'crew'} · no sign-in</span></span></div>)}
                </>}
              </>; })()}</div>
            {dm.ids.length > 1 && <div className="field"><label htmlFor="dm-name">Group name (optional)</label><input id="dm-name" className="input" value={dm.name} onChange={e => setDm({ ...dm, name: e.target.value })} placeholder="e.g. Kestrel turnaround" /></div>}
          </div>
          <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={() => setDm(null)}>Cancel</button><button className="btn" disabled={!dm.ids.length} onClick={startDm}>{dm.ids.length > 1 ? `Start group of ${dm.ids.length + 1}` : 'Open conversation'}</button></div>
        </div>
      </>}
      {adding && <>
        <div className="panel-back" onClick={() => setAdding(null)} />
        <div className="panel" role="dialog" aria-label="Channel">
          <div className="panel-h"><div><div className="eyebrow">Channel</div><h2>{adding.id ? `# ${adding.name}` : 'New channel'}</h2></div><button className="x" onClick={() => setAdding(null)}>×</button></div>
          <div className="panel-b">
            <div className="field"><label>Name</label><input className="input" value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} placeholder="e.g. north-yard" /></div>
            <div className="field"><label>What it’s for</label><input className="input" value={adding.description} onChange={e => setAdding({ ...adding, description: e.target.value })} /></div>
            <div className="field"><label>Who can see and post</label>{['dispatcher', 'office', 'field', 'sales'].map(r => <label key={r} className="row small" style={{ gap: 8 }}><input type="checkbox" checked={adding.roles.includes(r)} onChange={e => setAdding({ ...adding, roles: e.target.checked ? [...adding.roles, r] : adding.roles.filter((x: string) => x !== r) })} />{ROLE_LABEL[r]}</label>)}<div className="tiny mute">The owner always sees every channel.</div></div>
          </div>
          <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={() => setAdding(null)}>Cancel</button><button className="btn" onClick={async () => { try { const r = await api('/api/ops/space/channels', { method: 'POST', json: adding }); setAdding(null); loadChs(); go(`/team/${r.id}`); } catch (e: any) { toastErr(e.message); } }}>Save</button></div>
        </div>
      </>}
    </div>
  );
}

/** Comment thread for one record. Each comment chooses who can read it; "Customer" shows it in their portal. */
export function Comments({ entity, id, title = 'Comments', onCount }: { entity: string; id: string; title?: string; onCount?: () => void }) {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null); const [members, setMembers] = useState<string[]>([]); const [others, setOthers] = useState<any[]>([]); const [canInvite, setCanInvite] = useState(false);
  const customer = meta?.role === 'customer';
  const base = customer ? '/api/ops/portal/comments' : '/api/ops/comments';
  const [vis, setVis] = useState<string[]>(['dispatcher', 'office', 'field', 'sales']);
  const load = () => api(`${base}/${entity}/${id}`).then(setD).catch(() => setD({ comments: [], customerCan: false }));
  useEffect(() => { load(); if (!customer) api('/api/ops/space/members').then(x => setMembers(x.members.map((m: any) => m.name))).catch(() => {}); }, [entity, id]);
  if (!d) return null;
  const send = async (body: string, attachments: any[]) => { try { const r = await api(`${base}/${entity}/${id}`, { method: 'POST', json: { body, attachments, visibility: ['owner', ...vis] } }); if (r.told?.length || r.missed?.length) toast([r.told?.length ? `Told ${r.told.join(', ')}.` : '', r.missed?.length ? `${r.missed.join(', ')} can't open this, so they were not told. Change who sees it first.` : ''].filter(Boolean).join(' ')); load(); onCount?.(); return true; } catch (e: any) { toastErr(e.message); return false; } };
  const roles = ['dispatcher', 'office', 'field', 'sales', ...(d.customerCan ? ['customer'] : [])];
  return (
    <div className="sheet comments noprint">
      <div className="sheet-h"><h2>{title}</h2><span className="tiny mute">{d.comments.length || ''}</span></div>
      <div className="comments-b">
        {d.comments.length === 0 && <div className="small mute" style={{ padding: '4px 0 8px' }}>{customer ? 'Questions or notes for the team and office.' : d.listOnly ? 'Notes, photos, questions. Anyone who can open this can read them.' : 'Notes, gate codes, photos, questions. Choose who sees each one.'}</div>}
        {d.comments.map((x: any) => (
          <div key={x.id} className="post">
            <div className="avatar">{initials(x.author)}</div>
            <div className="post-b">
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b className="small">{x.author}</b><span className="tiny mute">{ROLE_LABEL[x.author_role] ?? ''} · {ago(x.created_at)}</span>{!customer && !d.listOnly && <span className={`vis ${x.visibility.includes('customer') ? 'cust' : ''}`}>{x.visibility.includes('customer') ? 'Customer can see' : x.visibility.filter((r: string) => r !== 'owner').length < 4 ? `Only ${x.visibility.filter((r: string) => r !== 'owner').map((r: string) => ROLE_LABEL[r]).join(', ') || 'owner'}` : 'Team'}</span>}{x.mine && <button className="linkbtn tiny" onClick={async () => { await api(`${base}/${x.id}`, { method: 'DELETE' }); load(); onCount?.(); }}>Remove</button>}</div>
              {x.body && <div className="post-t"><Body text={x.body} /></div>}
              {x.photo && <a href={x.photo} target="_blank" rel="noreferrer"><img className="post-img" src={x.photo} alt="" loading="lazy" /></a>}
              <AttachmentList items={x.attachments} />
            </div>
          </div>
        ))}
      </div>
      <Composer members={members} records={!customer} placeholder={customer ? 'Write to the team and office…' : 'Add a comment… @ to mention'} onSend={send}>
        {!customer && !d.listOnly && <details className="vis-pick"><summary className="btn ghost sm">Seen by: {vis.includes('customer') ? 'team + customer' : vis.length >= 4 ? 'team' : vis.map(r => ROLE_LABEL[r]).join(', ')}</summary><div className="vis-menu">{roles.map(r => <label key={r} className="row small" style={{ gap: 8 }}><input type="checkbox" checked={vis.includes(r)} onChange={e => setVis(e.target.checked ? [...vis, r] : vis.filter(x => x !== r))} />{ROLE_LABEL[r]}</label>)}<div className="tiny mute">The owner sees everything.</div></div></details>}
      </Composer>
    </div>
  );
}
