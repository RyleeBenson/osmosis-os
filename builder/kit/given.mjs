// Gets one file the owner picked ready for the test pages: node /kit/given.mjs picture1 picture
// The original is in /work/in. This browser can't play a phone's MP4 or M4A, so each becomes a small copy it can, in
// /work/out/given, with a picture of it for the maker and the facts that matter. The finished video uses the original.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
const W = process.env.WORK_DIR || '/work'; if (!process.env.KIT_DIR) process.env.PLAYWRIGHT_BROWSERS_PATH = '/opt/browsers';
const [name, kind] = process.argv.slice(2), from = `${W}/in/${name}`, D = `${W}/out/given`, end = o => { console.log('\n' + JSON.stringify(o)); process.exit(0); };
if (!/^[a-z]+\d+$/.test(name ?? '') || !fs.existsSync(from)) end({ error: 'It is not there.' }); fs.mkdirSync(D, { recursive: true });
const ff = (args, ms = 150_000) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file,pipe', ...args], { timeout: ms, killSignal: 'SIGINT', maxBuffer: 1e9 });
const probe = f => { try { return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'stream=codec_type,width,height,duration:format=duration', '-of', 'json', f]).toString()); } catch { return { streams: [] }; } };
const long = p => Math.round(Number(p.format?.duration ?? p.streams.map(s => s.duration).find(Boolean) ?? 0) * 100) / 100;
/** Loudest point of each second, in dB, so the maker knows where the sound is. */
const levels = f => { const b = ff(['-i', f, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']).stdout ?? Buffer.alloc(0), out = []; for (let i = 0; i + 1 < b.length && out.length < 300; i += 16000) { let m = 1; for (let j = i; j + 1 < Math.min(b.length, i + 16000); j += 2) m = Math.max(m, Math.abs(b.readInt16LE(j))); out.push(Math.round(20 * Math.log10(m / 32768))); } return out; };
const list = f => { const p = `${D}/list.json`, x = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {}; x[name] = f; fs.writeFileSync(p, JSON.stringify(x)); };
if (kind === 'picture') {
  const { chromium } = await import('playwright'), b = await chromium.launch({ executablePath: process.env.BROWSER_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] }), p = await b.newPage();
  const h = fs.readFileSync(from), mime = h[0] === 0x89 ? 'image/png' : h[0] === 0xff ? 'image/jpeg' : h[0] === 0x47 ? 'image/gif' : 'image/webp';
  const r = await p.evaluate(async src => {
    const i = new Image(); i.src = src; try { await i.decode(); } catch { return null; } const w = i.naturalWidth, h = i.naturalHeight, draw = (most, type, q, back) => { const k = Math.min(1, most / Math.max(w, h)), c = document.createElement('canvas'), g = c.getContext('2d'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); if (back) { g.fillStyle = back; g.fillRect(0, 0, c.width, c.height); } g.drawImage(i, 0, 0, c.width, c.height); return c; };
    const small = draw(64), d = small.getContext('2d').getImageData(0, 0, small.width, small.height).data; let clear = false; for (let n = 3; n < d.length; n += 4) if (d[n] < 200) { clear = true; break; }
    // A screen, a document or a sheet: mostly runs of exactly one colour, with words in it that must not be cut through.
    const mid = draw(1200), m = mid.getContext('2d').getImageData(0, 0, mid.width, mid.height).data; let same = 0, all = 0; for (let y = 0; y < mid.height; y += 3) for (let x = 1; x < mid.width; x++) { const a = (y * mid.width + x) * 4; all++; if (Math.abs(m[a] - m[a - 4]) + Math.abs(m[a + 1] - m[a - 3]) + Math.abs(m[a + 2] - m[a - 2]) < 4) same++; }
    return { w, h, clear, screen: same / all > .72, copy: draw(2000).toDataURL('image/webp', .9).split(',')[1], small: Math.max(w, h) > 900 ? draw(900).toDataURL('image/webp', .82).split(',')[1] : '', sheet: draw(900, '', 0, '#8a8a8a').toDataURL('image/jpeg', .82).split(',')[1] };
  }, `data:${mime};base64,${h.toString('base64')}`).catch(() => null); await b.close();
  if (!r) end({ error: 'The picture is damaged or in a form a browser can’t draw.' });
  fs.writeFileSync(`${D}/${name}.webp`, Buffer.from(r.copy, 'base64')); fs.writeFileSync(`${D}/${name}.jpg`, Buffer.from(r.sheet, 'base64')); if (r.small) fs.writeFileSync(`${D}/${name}-s.webp`, Buffer.from(r.small, 'base64')); { const k = Math.min(1, 2000 / Math.max(r.w, r.h)); list({ kind, file: `${name}.webp`, ...(r.small ? { small: `${name}-s.webp` } : {}), wide: Math.round(r.w * k), high: Math.round(r.h * k), type: 'image/webp', w: r.w, h: r.h, screen: r.screen }); }
  end({ sheet: true, facts: { width: r.w, height: r.h, ...(r.screen ? { looks_like: 'a screen or a document: it has words that must not be cut through' } : {}), ...(r.clear ? { see_through: true } : {}) } });
}
if (kind === 'video') {
  const p = probe(from), secs = long(p), to = `${D}/${name}.webm`, even = (a, b) => `trunc(if(gt(${a},${b}),min(854,${a}),min(854,${b})*${a}/${b})/2)*2`;
  ff(['-i', from, '-t', '300', '-map', '0:v:0', '-map', '0:a:0?', '-vf', `scale=w='${even('iw', 'ih')}':h='${even('ih', 'iw')}'`, '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '900k', '-g', '30', '-c:a', 'libopus', '-ac', '2', '-b:a', '96k', to], 120_000);
  const s = probe(to), v = s.streams.find(x => x.codec_type === 'video'), got = long(s); if (!v || !(got > 0)) end({ error: 'The video is damaged or in a form that can’t be read.' });
  const n = 8, times = Array.from({ length: n }, (_, i) => Math.round((i + .3) * got / n * 100) / 100); times.forEach((t, i) => ff(['-ss', String(t), '-i', to, '-frames:v', '1', '-vf', 'scale=300:-2', `${D}/${name}-${i}.png`]));
  ff(['-framerate', '1', '-i', `${D}/${name}-%d.png`, '-frames:v', '1', '-vf', 'tile=4x2:padding=6:color=gray', `${D}/${name}.jpg`]); times.forEach((_, i) => fs.rmSync(`${D}/${name}-${i}.png`, { force: true }));
  const sound = s.streams.some(x => x.codec_type === 'audio'); list({ kind, file: `${name}.webm`, type: 'video/webm', seconds: secs || got, sound });
  end({ sheet: fs.existsSync(`${D}/${name}.jpg`), facts: { seconds: secs || got, shape: v.width > v.height ? 'wide' : v.width < v.height ? 'tall' : 'square', aspect: Math.round(v.width / v.height * 1000) / 1000, picture_shows_seconds: times, ...(sound ? { sound_by_second_db: levels(to) } : { sound: 'none' }), ...(secs && got < secs - 1 ? { note: `Only the first ${got} seconds could be got ready to watch here. Use that part.` } : {}) } });
}
const to = `${D}/${name}.ogg`; ff(['-i', from, '-map', '0:a:0', '-c:a', 'libopus', '-ac', '2', '-b:a', '128k', to]); const secs = long(probe(to)); if (!(secs > 0)) end({ error: 'The sound is damaged or in a form that can’t be read.' });
list({ kind, file: `${name}.ogg`, type: 'audio/ogg', seconds: secs, sound: true }); end({ sheet: false, facts: { seconds: secs, loudest_by_second_db: levels(to) } });
