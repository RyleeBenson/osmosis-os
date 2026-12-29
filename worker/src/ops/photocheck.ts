// Pure-SQL subset of photo mark lookups for the website/tool builder (zero sharp / native image dependency in OSS edition).
import { best, PROBLEMS, type Mark } from './photomarks';

export { best, PROBLEMS, type Mark };

const markOf = (r: any): Mark => ({
  file: r.file_id, file_id: r.file_id, name: r.name ?? '', record_id: r.record_id, title: r.title ?? '',
  sure: r.sure, because: r.because, shows: r.shows, shot: r.shot, score: Number(r.score) || 1,
  problems: (() => { try { return JSON.parse(r.problems || '[]'); } catch { return []; } })(),
  fix: r.fix, plate: !!Number(r.plate), face: !!Number(r.face), filed: !!Number(r.filed),
});

export async function marksOf(db: D1Database, fileIds: string[]): Promise<Mark[]> {
  const out: Mark[] = [];
  for (let i = 0; i < fileIds.length; i += 100) {
    const x = fileIds.slice(i, i + 100);
    const res = await db.prepare(`SELECT p.*, v.name, r.title FROM photo_marks p LEFT JOIN vault_files v ON v.id=p.vault_id LEFT JOIN custom_records r ON r.id=p.record_id WHERE p.file_id IN (${x.map(() => '?').join(',')})`).bind(...x).all<any>();
    out.push(...res.results.map(markOf));
  }
  return out;
}

const BEHIND: Record<string, string> = { people: 'people in it', others: 'other things like it behind', cut_off: 'part of it is outside the photo' };
export async function placedPhotos(db: D1Database, given: { name: string; ref: string; file?: string }[]): Promise<string> {
  const marks = given.length ? (await marksOf(db, given.map(g => g.ref))).filter(m => m.filed && m.title).sort(best) : [];
  const by = new Map<string, string[]>();
  for (const m of marks) {
    const g = given.find(x => x.ref === m.file_id);
    if (!g) continue;
    by.set(m.title, [...(by.get(m.title) ?? []), `${g.name} (${[m.shot !== 'other' ? m.shot : m.shows, m.score < 3 ? 'poor: small or not at all' : '', m.plate ? 'number plate shows' : '', m.face ? 'a face shows' : '', ...m.problems.filter(k => k in BEHIND).map(k => BEHIND[k])].filter(Boolean).join(', ')})`]);
  }
  const seen = new Set(marks.map(m => m.file_id)), bare = given.filter(g => g.file?.startsWith('record:') && !seen.has(g.ref));
  for (let i = 0; i < bare.length; i += 100) {
    const x = bare.slice(i, i + 100);
    const res = await db.prepare(`SELECT a.id, r.title FROM attachments a JOIN custom_records r ON r.id=a.owner_id WHERE a.owner='record' AND a.id IN (${x.map(() => '?').join(',')}) ORDER BY a.created_at, a.id`).bind(...x.map(g => g.file!.slice(7))).all<any>();
    for (const r of res.results) {
      const g = x.find(y => y.file === `record:${r.id}`);
      if (g) by.set(r.title, [...(by.get(r.title) ?? []), g.name]);
    }
  }
  return [...by].map(([k, v]) => `- ${k}: ${v.join('; ')}`).join('\n');
}
