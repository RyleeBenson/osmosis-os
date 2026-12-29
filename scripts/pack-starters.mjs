// Builds the ready-made tools (builder/starters/<name>) with the same kit and the same build a tool made by OSMO gets, and
// writes them to worker/src/ops/builder/starters.json, which the server carries. Run it after changing a starter or the kit:
//   npm run pack:starters           (tests/hub.test.mjs fails when the packed copy is older than its source)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), KIT = path.join(ROOT, 'builder/kit'), FROM = path.join(ROOT, 'builder/starters'), OUT = path.join(ROOT, 'worker/src/ops/builder/starters.json');
export const sourceOf = name => { const dir = path.join(FROM, name); return Object.fromEntries(fs.readdirSync(dir).sort().map(f => [`src/${f}`, fs.readFileSync(path.join(dir, f), 'utf8')])); };
export const hashOf = files => createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16);
export const names = () => fs.readdirSync(FROM).filter(x => fs.existsSync(path.join(FROM, x, 'tool.json'))).sort();

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'starters-')), kit = process.env.KIT_DIR ?? path.join(work, 'kit');
  fs.cpSync(KIT, kit, { recursive: true, filter: f => !f.includes('node_modules') });
  if (!fs.existsSync(path.join(kit, 'node_modules'))) execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: kit, stdio: 'inherit' });
  const out = {};
  for (const name of names()) {
    const files = sourceOf(name), at = path.join(work, name); fs.mkdirSync(path.join(at, 'src'), { recursive: true }); fs.mkdirSync(path.join(at, 'out'), { recursive: true });
    for (const [p, t] of Object.entries(files)) if (p !== 'src/sample.json') fs.writeFileSync(path.join(at, p), t);
    execFileSync('node', [path.join(kit, 'build.mjs')], { cwd: at, env: { ...process.env, WORK_DIR: at, KIT_DIR: kit }, stdio: 'inherit' });
    out[name] = { hash: hashOf(files), files, js: fs.readFileSync(path.join(at, 'out/tool.js'), 'utf8'), css: fs.readFileSync(path.join(at, 'out/tool.css'), 'utf8') };
    console.log(name, Math.round(out[name].js.length / 1024), 'KB');
  }
  fs.writeFileSync(OUT, JSON.stringify(out)); fs.rmSync(work, { recursive: true, force: true });
}
