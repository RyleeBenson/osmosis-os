// Help inside the app, so a new company can set itself up with no one to ask. The articles are sales' help drafts,
// copied into web/src/help by scripts/sync-help.sh (sales owns the words; never edit them here).
import type { ReactNode } from 'react';
import { Link } from '../ui';
import { PRODUCT } from '../../../worker/src/brand';

const RAW = import.meta.glob('../help/[0-9][0-9]-*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
interface Article { slug: string; title: string; body: string }
const ARTICLES: Article[] = Object.entries(RAW)
  .map(([path, text]) => {
    const slug = path.split('/').pop()!.replace(/\.md$/, '');
    const lines = text.split('\n');
    const h = lines.findIndex(l => /^#\s/.test(l));
    return { slug, title: h >= 0 ? lines[h].replace(/^#\s+/, '') : slug, body: lines.slice(h + 1).join('\n').trim() };
  })
  .sort((a, b) => a.slug.localeCompare(b.slug));

/** Bold, inline code and links. Links to another article (05-….md) open it here; web links open a new tab. */
function inline(s: string, k: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g).map((p, i) => {
    const key = `${k}-${i}`;
    if (/^\*\*[^*]+\*\*$/.test(p)) return <b key={key}>{p.slice(2, -2)}</b>;
    if (/^`[^`]+`$/.test(p)) return <code key={key}>{p.slice(1, -1)}</code>;
    const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
    if (m) {
      const art = /^(\d\d-[\w-]+)\.md(#.*)?$/.exec(m[2]);
      if (art) return <Link key={key} to={`/help/${art[1]}`}>{m[1]}</Link>;
      if (/^https?:\/\//.test(m[2])) return <a key={key} href={m[2]} target="_blank" rel="noreferrer">{m[1]}</a>;
      return m[1];
    }
    return p;
  });
}

function render(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[]; start: number } | null = null;
  // Steps keep counting across a few bullets placed under one of them (1, 2, bullets, 3, 4).
  let olEnd = 0, bulletsAfterOl = false;
  const flush = () => {
    if (!list) return;
    if (list.ordered) { out.push(<ol key={`l${out.length}`} className="help-list" start={list.start}>{list.items}</ol>); olEnd = list.start + list.items.length - 1; bulletsAfterOl = false; }
    else { out.push(<ul key={`l${out.length}`} className="help-list">{list.items}</ul>); bulletsAfterOl = olEnd > 0; }
    list = null;
  };
  text.split('\n').forEach((line, i) => {
    const k = String(i);
    const ol = /^\s*\d+\.\s+(.*)$/.exec(line), ul = /^\s*[-*]\s+(.*)$/.exec(line);
    if (ol || ul) {
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [], start: ordered && bulletsAfterOl ? olEnd + 1 : 1 }; }
      list.items.push(<li key={k}>{inline((ol ?? ul)![1], k)}</li>);
      return;
    }
    if (/^\s{2,}\S/.test(line) && list) return;   // continuation lines are rare; keep the list tidy
    if (!line.trim()) return;   // blank lines don't end a numbered run
    flush(); olEnd = 0; bulletsAfterOl = false;
    if (/^###\s/.test(line)) out.push(<h4 key={k}>{inline(line.replace(/^###\s+/, ''), k)}</h4>);
    else if (/^##\s/.test(line)) out.push(<h3 key={k}>{inline(line.replace(/^##\s+/, ''), k)}</h3>);
    else if (/^>\s?/.test(line)) out.push(<p key={k} className="help-note">{inline(line.replace(/^>\s?/, ''), k)}</p>);
    else out.push(<p key={k}>{inline(line, k)}</p>);
  });
  flush();
  return out;
}

export default function Help({ slug }: { slug?: string }) {
  const a = slug ? ARTICLES.find(x => x.slug === slug) : null;
  if (slug && !a) return <div className="empty">That help page isn't here. <Link to="/help">All help</Link></div>;
  if (a) {
    const i = ARTICLES.indexOf(a), next = ARTICLES[i + 1];
    return (
      <>
        <div className="crumbs"><Link to="/help">Help</Link> / {a.title}</div>
        <div className="sheet help-article"><div className="sheet-b">
          <h1>{a.title}</h1>
          {render(a.body)}
        </div></div>
        <div className="row help-nav" style={{ marginTop: 12, maxWidth: 760 }}>
          <Link to="/help" className="btn ghost sm">All help</Link><span className="sp" />
          {next && <Link to={`/help/${next.slug}`} className="btn sm help-next">Next: {next.title}</Link>}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="head"><div><h1>Help</h1><p>Setting up and running your company on {PRODUCT}, step by step. Stuck? <a href="https://serviceroad.ca/#contact" target="_blank" rel="noreferrer">Ask us at serviceroad.ca</a>.</p></div></div>
      <div className="sheet help-index">
        <ol>{ARTICLES.map(x => <li key={x.slug}><Link to={`/help/${x.slug}`}>{x.title}</Link></li>)}</ol>
      </div>
    </>
  );
}
