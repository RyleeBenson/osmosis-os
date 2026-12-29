// Turns /work/src into one script and one stylesheet in /work/out. Run inside the jail: node /kit/build.mjs
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const W = process.env.WORK_DIR || '/work', K = process.env.KIT_DIR || '/kit'; process.chdir(W);   // the jail clears both, so these are for a Mac
for (const f of ['tool.js', 'tool.css']) fs.rmSync(`out/${f}`, { force: true });
const tool = JSON.parse(fs.readFileSync('src/tool.json', 'utf8'));
for (const k of ['name', 'reads', 'drawers', 'proposes']) if (!(k in tool)) throw new Error(`tool.json needs "${k}"`);
fs.writeFileSync('out/tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, noEmit: true, jsx: 'react-jsx', module: 'esnext', moduleResolution: 'bundler', target: 'es2022', lib: ['es2022', 'dom', 'dom.iterable'], skipLibCheck: true, types: ['react', 'react-dom'], typeRoots: [`${K}/node_modules/@types`], paths: { ops: [`${K}/ops.ts`], film: [`${K}/film.tsx`], 'film/fonts': [`${K}/fonts.ts`], mediabunny: [`${K}/node_modules/mediabunny`], react: [`${K}/node_modules/@types/react`], 'react/*': [`${K}/node_modules/@types/react/*`], 'react-dom/*': [`${K}/node_modules/@types/react-dom/*`] }, resolveJsonModule: true }, include: [`${W}/src`, `${K}/files.d.ts`] }));
try { execFileSync('node', [`${K}/node_modules/typescript/bin/tsc`, '-p', 'out/tsconfig.json'], { stdio: 'pipe' }); }
catch (e) { console.error(String(e.stdout || e.stderr || e).slice(0, 6000)); process.exit(1); }
const alias = { 'film/fonts': `${K}/fonts.ts`, film: `${K}/film.tsx`, ops: `${K}/ops.ts` };
const r = await build({ stdin: { contents: `import { createRoot } from 'react-dom/client'; import { createElement } from 'react'; import App from './src/App'; import '${K}/base.css'; ${fs.existsSync('src/style.css') ? "import './src/style.css';" : ''} createRoot(document.getElementById('root')).render(createElement(App));`, resolveDir: W, loader: 'tsx' },
  absWorkingDir: W, bundle: true, minify: true, format: 'iife', target: 'es2022', jsx: 'automatic', outfile: 'out/tool.js', alias, nodePaths: [`${K}/node_modules`], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent', loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl' } }).catch(e => { console.error((e.errors ?? []).map(x => `${x.location?.file ?? ''}:${x.location?.line ?? ''} ${x.text}`).join('\n') || e.message); process.exit(1); });
for (const w of r.warnings) console.log('warning:', w.text);
const js = fs.statSync('out/tool.js').size; if (js > 1_500_000) { console.error('The built tool is over 1.5 MB.'); process.exit(1); }
console.log(`built: ${js} bytes`);
