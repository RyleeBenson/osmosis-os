// The sealed computer a build runs in: an Azure Container Apps sandbox in Canada that can reach nothing.
// Azure's own deny rules still answer name lookups (tested 2026-12-16), so every command here also goes through `jail`
// (builder/jail.sh), which has no network card, no privileges and an ordinary user. A computer is handed over only after
// its rules are read back from Azure and the jail is checked from inside; otherwise it is deleted and the build stops.
// It never gets a key, a sign-in, a database address or a customer's records. No SDK: the one Microsoft ships is a beta
// whose shape changes, and these are six plain web calls.
export interface ComputerEnv { BUILDER_GROUP?: string; BUILDER_IMAGE?: string; BUILDER_REGION?: string; BUILDER_TOKEN?: string; BUILDER_CLIENT_ID?: string; IDENTITY_ENDPOINT?: string; IDENTITY_HEADER?: string; BUILDER_RUNNER?: string; BUILDER_DOCKER_IMAGE?: string; BUILDER_DOCKER_BIN?: string }
export interface Ran { code: number; out: string; ms: number }
export const CORES = 2, GB = 4, LIVES_SECONDS = 4200;   // deleted by Azure after 70 minutes even if Ops dies (a build stops at 60)

const API = '2026-09-01-preview';
const deny = { defaultAction: 'Deny', credentials: [], rules: [] };
export const SEAL = { http: { defaultAction: 'Deny', hostRules: [], rules: [], trafficInspection: 'Full', enforcementMode: 'Enforced' }, postgres: deny, tds: deny, transportRules: { defaultAction: 'Deny', rules: [] } };
/** The rules as Azure reports them back: every kind must be there, refuse by default, be enforced and have no exceptions. */
export function sealed(p: any): boolean {
  const none = (x: any) => x === undefined || x === null || (Array.isArray(x) && x.length === 0);
  return !!p && p.http?.enforcementMode === 'Enforced' && none(p.http.hostRules)
    && ['http', 'postgres', 'tds', 'transportRules'].every(k => p[k]?.defaultAction === 'Deny' && none(p[k].rules) && none(p[k].credentials));
}
/** Never asleep during a build, since one that sleeps answers nothing until it is resumed and a long AI reply outlasts any
 *  short timer; and deleted by Azure on its own clock, so nothing keeps costing if Ops dies. The names are the ones in Azure's
 *  spec (azure-rest-api-specs, sandboxes.tsp, 2026-09-01-preview). Azure ignores a wrong name without a word: until 2026-12-22
 *  both settings were misnamed and neither applied, so what Azure reports back is checked, as with the seal. */
export const LIFE = { autoSuspendPolicy: { enabled: false }, autoDeletePolicy: { enabled: true, deleteIntervalInSeconds: LIVES_SECONDS, trigger: 'AfterCreation' } };
export const lives = (l: any): boolean => l?.autoSuspendPolicy?.enabled === false && l.autoDeletePolicy?.enabled === true
  && Number(l.autoDeletePolicy.deleteIntervalInSeconds) === LIVES_SECONDS && l.autoDeletePolicy.trigger === 'AfterCreation';
// ---------------- the looking browser's computer (ops/looker.ts)
/** Open to the web, unlike a build's: it exists to look at public pages. It holds nothing worth taking (no key, no sign-in, no
 *  record, and the group has no identity, checked 2026-12-23), looks once and is deleted. Databases stay refused. */
export const LOOKS_SECONDS = 300;
export const LOOK_OPEN = { http: { defaultAction: 'Allow', hostRules: [], rules: [], trafficInspection: 'None', enforcementMode: 'Enforced' }, postgres: deny, tds: deny, transportRules: { defaultAction: 'Allow', rules: [] } };
export const LIVE_SECONDS = 1800;   // the browser a person watches and can take over (ops/livebrowser.ts)
export interface Looker { id: string; started: number; serve(file: string, port: number): Promise<string>; run(file: string, seconds: number): Promise<Ran>; write(name: string, text: string): Promise<void>; bytes(name: string): Promise<string>; stop(): Promise<void> }
/** Deletes one. False when Azure did not say it is gone: it deletes it by itself on its own clock. */
export async function dropLooker(env: ComputerEnv, id: string): Promise<boolean> { for (let i = 0; i < 3; i++) { try { await call(env, 'DELETE', `sandboxes/${encodeURIComponent(id)}`); return true; } catch (e: any) { if (e.status === 404) return true; await new Promise(r => setTimeout(r, 1000 * (i + 1))); } } console.error('looking browser not deleted yet; Azure deletes it by itself', id); return false; }
// An ordinary user with an empty environment, so nothing of the machine's own is in reach of a page.
const AS_NOBODY = 'setpriv --reuid=1001 --regid=1001 --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/look/out LANG=C.UTF-8 PLAYWRIGHT_BROWSERS_PATH=/opt/browsers node /look/look.mjs';
const PLAIN = /^[a-z0-9-]{1,40}\.(mjs|json|jpg)$/;
export async function startLooker(env: ComputerEnv, label: string, seconds = LOOKS_SECONDS): Promise<Looker> {
  if (!azureReady(env)) throw new Error('The open-web browser needs a cloud browser sandbox (BUILDER_GROUP and BUILDER_IMAGE).');
  const started = Date.now();
  let b = await call(env, 'POST', 'sandboxes', { labels: { app: 'ops-looker', build: label }, sourcesRef: { diskImage: { id: env.BUILDER_IMAGE, isPublic: false } }, resources: { cpu: `${CORES * 1000}m`, memory: `${GB * 1024}Mi` },
    lifecycle: { autoSuspendPolicy: { enabled: false }, autoDeletePolicy: { enabled: true, deleteIntervalInSeconds: seconds, trigger: 'AfterCreation' } }, egressPolicy: LOOK_OPEN });
  const id = String(b.id), at = `sandboxes/${encodeURIComponent(id)}`;
  const stop = async () => { await dropLooker(env, id); };
  const bare = async (command: string) => { const r = await call(env, 'POST', `${at}/executeShellCommand`, { command }); return { code: r.exitCode as number, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, ms: r.executionTimeMs as number }; };
  const plain = (n: string) => { if (!PLAIN.test(n)) throw new Error('That is not a file here.'); return n; };
  try {
    for (let i = 0; i < 60 && b.state !== 'Running'; i++) { await new Promise(r => setTimeout(r, 400)); b = await call(env, 'GET', at); }
    if (b.state !== 'Running') throw new Error('The browser did not start.');
    const l = b.lifecycle; if (l?.autoDeletePolicy?.enabled !== true || Number(l.autoDeletePolicy.deleteIntervalInSeconds) !== seconds) throw new Error('The browser came up without its time limit, so it was stopped.');
    const r = await bare('mkdir -p /look/out && chown 1001:1001 /look/out && chmod 755 /look'); if (r.code !== 0) throw new Error('The browser did not start.');
  } catch (e) { await stop(); throw e; }
  return {
    id, started, stop,
    // The command is only ever a plain file name.
    run: (file, seconds) => bare(`cd /look && timeout -k 3 ${Math.min(120, Math.max(5, Math.round(seconds)))} ${AS_NOBODY} /look/${plain(file)}`),
    // Runs until the computer is gone, with nothing it says kept anywhere, and answers at the address returned. That address is on the
    // open internet (the app has too many of its own to list), so what runs there must refuse anyone without its key.
    async serve(file, port) {
      const r = await bare(`cd /look && (setsid ${AS_NOBODY} /look/${plain(file)} </dev/null >/dev/null 2>&1 &) ; sleep 2; rm -f /look/${plain(file)}`); if (r.code !== 0) throw new Error('The browser did not start.');
      const p = await call(env, 'POST', `${at}/ports/add`, { name: 'live', port, auth: { anonymous: true }, activationMode: 'Manual', protocol: 'Http' }), url = String((p.ports ?? []).find((x: any) => x.port === port)?.url ?? '').replace(/\/$/, '');
      if (!/^https:\/\/[a-z0-9.-]+\.adcproxy\.io$/.test(url)) throw new Error('The browser gave no address.'); return url;
    },
    async write(name, text) { await call(env, 'POST', `${at}/files`, new TextEncoder().encode(text), `&createDirs=true&path=${encodeURIComponent(`/look/${plain(name)}`)}`); },
    async bytes(name) {
      const f = `/look/out/${plain(name)}`, n = await bare(`wc -c < ${f}`), size = Number(n.out.trim()); if (n.code !== 0 || !Number.isInteger(size) || size > 8_000_000) throw new Error('That picture is not there.'); let out = '';
      for (let i = 0; i < size; i += PIECE) { const r = await bare(`tail -c +${i + 1} ${f} | head -c ${PIECE} | base64 -w0`), got = r.out.trim(); if (r.code !== 0 || got.length !== Math.ceil(Math.min(PIECE, size - i) / 3) * 4) throw new Error('A picture did not come back whole.'); out += got; }
      return out;
    },
  };
}
/** What the jail must say about itself before any code from the AI runs in it. */
export function locked(r: Ran) {
  const [who, cards = '', routes, caps] = r.out.trim().split('\n').map(x => x.trim()), names = cards.split(' ');
  return r.code === 0 && who === '1001' && names.includes('lo') && names.every(n => n === 'lo' || n === 'sit0') && routes === '0' && caps === 'CapEff:0000000000000000CapBnd:0000000000000000NoNewPrivs:1';
}
/** Docker Desktop and Linux hosts with kernel tunnel modules expose idle down interfaces (gre0, tunl0, erspan0, etc.)
 *  even under --network=none. Require lo present, zero non-lo interfaces with IFF_UP (0x1) set, zero IPv4 routes,
 *  zero non-lo IPv6 routes, zero capabilities, no-new-privs, and uid 1001. */
export function dockerLocked(r: Ran) {
  const lines = r.out.trim().split('\n').map(x => x.trim());
  const [who, cards = '', routes, caps, upNonLo = ''] = lines;
  const names = cards.split(/\s+/).filter(Boolean);
  return r.code === 0 && who === '1001' && names.includes('lo') && routes === '0'
    && caps === 'CapEff:0000000000000000CapBnd:0000000000000000NoNewPrivs:1'
    && upNonLo === '0';
}
export function dockerInspectSealed(raw: string): boolean {
  try {
    const hc = JSON.parse(raw)?.[0]?.HostConfig;
    if (!hc) return false;
    const capDrop = Array.isArray(hc.CapDrop) ? hc.CapDrop.map((x: any) => String(x).toUpperCase()) : [];
    const secOpt = Array.isArray(hc.SecurityOpt) ? hc.SecurityOpt.map((x: any) => String(x).toLowerCase()) : [];
    return hc.NetworkMode === 'none'
      && capDrop.includes('ALL')
      && secOpt.some((x: string) => x === 'no-new-privileges' || x === 'no-new-privileges:true')
      && Number(hc.PidsLimit) > 0;
  } catch { return false; }
}
export const azureReady = (env: ComputerEnv) => !!(env.BUILDER_GROUP && env.BUILDER_IMAGE && (env.BUILDER_TOKEN || (env.IDENTITY_ENDPOINT && env.IDENTITY_HEADER)));
export const dockerReady = (env: ComputerEnv) => !!env.BUILDER_DOCKER_IMAGE?.trim();
export const useDockerRunner = (env: ComputerEnv) => env.BUILDER_RUNNER === 'docker' ? dockerReady(env) : env.BUILDER_RUNNER === 'azure' ? false : !azureReady(env) && dockerReady(env);
export const computerReady = (env: ComputerEnv) => azureReady(env) || dockerReady(env);

let cached: { token: string; until: number } | null = null;
async function token(env: ComputerEnv) {
  if (env.BUILDER_TOKEN) return env.BUILDER_TOKEN;      // a short-lived one, for running this from a Mac
  if (cached && cached.until > Date.now() + 300_000) return cached.token;
  const u = `${env.IDENTITY_ENDPOINT}?resource=${encodeURIComponent('https://management.azuredevcompute.io')}&api-version=2019-08-01${env.BUILDER_CLIENT_ID ? `&client_id=${env.BUILDER_CLIENT_ID}` : ''}`;
  const r = await fetch(u, { headers: { 'X-IDENTITY-HEADER': env.IDENTITY_HEADER! } }), j = await r.json().catch(() => ({})) as any;
  if (!r.ok || !j.access_token) throw new Error(`The builder could not sign in to its computer (${r.status}).`);
  cached = { token: j.access_token, until: Number(j.expires_on) * 1000 };
  return cached.token;
}
/** The computer service wants the group's path without the provider part Azure's own tools print; with it, every call is a 404. */
export const groupPath = (id = '') => id.replace(/\/providers\/Microsoft\.App\//i, '/');
async function call(env: ComputerEnv, method: string, path: string, body?: unknown, q = '') {
  const raw = body instanceof Uint8Array, url = `https://management.${env.BUILDER_REGION ?? 'canadacentral'}.azuredevcompute.io${groupPath(env.BUILDER_GROUP)}/${path}?api-version=${API}${q}`;
  const r = await fetch(url, { method, signal: AbortSignal.timeout(240_000), headers: { authorization: `Bearer ${await token(env)}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }) }, body: body === undefined ? undefined : raw ? body as any : JSON.stringify(body) });
  const text = await r.text(); let j: any = null; try { j = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!r.ok) throw Object.assign(new Error(`The builder's computer answered ${r.status}: ${(j?.error?.message ?? j?.detail ?? text).slice(0, 200)}`), { status: r.status });
  return j;
}
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const PATH = /^src\/[A-Za-z0-9_][A-Za-z0-9_./-]{0,80}$/;
/** What a file handed in may be called: the owner's own (picture, video, sound), what they like the look of (example), what was drawn for
 *  the tool (drawn), and what was made for a website: a scene, a covered or lifted photo, a recording found on the web (scene, clean, cut, found). */
export const okGiven = (name: string) => /^(picture|video|sound|example|drawn|scene|clean|cut|found)\d{1,3}$/.test(name);
/** Bytes read back at a time. */
export const PIECE = 600_000;
export const okPath = (p: string) => PATH.test(p) && !p.includes('..') && !p.includes('//') && !p.endsWith('/');

export interface Computer { id: string; started: number; run(command: string, seconds?: number): Promise<Ran>; write(path: string, text: string): Promise<void>; /** One file the owner picked, in pieces. It lands outside src/, where only the test pages look. */ give(name: string, parts: AsyncIterable<Uint8Array>): Promise<void>; bytes(path: string): Promise<string>; /** A whole file from out/, in one go: for the big ones. */ take(name: string, most: number): Promise<Uint8Array>; stop(): Promise<void> }

/** Run a sealed local Docker container built from builder/Dockerfile: --network=none, --cap-drop=ALL, no-new-privileges,
 *  memory/cpu/pids caps, and auto-deleted on stop. Lets self-hosted and BYOK users build custom apps on their own hardware
 *  without any Azure dependency. */
async function startDockerComputer(env: ComputerEnv, label: string, size = { cores: CORES, gb: GB }): Promise<Computer> {
  const { spawn } = await import('node:child_process');
  const bin = env.BUILDER_DOCKER_BIN?.trim() || 'docker';
  const image = env.BUILDER_DOCKER_IMAGE!.trim();
  const safeLabel = label.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'build';
  const id = `ops-builder-${safeLabel}-${crypto.randomUUID().slice(0, 8)}`;
  const started = Date.now();

  const execDocker = (args: string[], input?: Uint8Array, ms = 120_000): Promise<{ code: number; stdout: Buffer; stderr: Buffer }> =>
    new Promise((resolve, reject) => {
      const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [], err: Buffer[] = [];
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; child.kill('SIGKILL'); reject(new Error(`Docker command timed out after ${Math.round(ms / 1000)}s.`)); } }, ms);
      // Avoid uncaught EPIPE crashes when docker exec exits before consuming a large stdin buffer.
      child.stdin.on('error', () => {});
      child.stdout.on('data', (c: Buffer) => out.push(c));
      child.stderr.on('data', (c: Buffer) => err.push(c));
      child.on('error', e => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
      child.on('close', code => { if (!done) { done = true; clearTimeout(timer); resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }); } });
      if (input && input.length) child.stdin.end(Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength));
      else child.stdin.end();
    });

  let cpus = Math.max(1, Number(size.cores) || CORES);
  let memGb = Math.max(1, Number(size.gb) || GB);
  const infoRes = await execDocker(['info', '--format', '{{.NCPU}} {{.MemTotal}}'], undefined, 15_000).catch(() => null);
  if (infoRes?.code === 0) {
    const [rawCpu, rawMem] = infoRes.stdout.toString('utf8').trim().split(/\s+/);
    const hostCpu = Number(rawCpu), hostGb = Math.floor(Number(rawMem) / (1024 ** 3));
    if (Number.isFinite(hostCpu) && hostCpu >= 1) cpus = Math.min(cpus, hostCpu);
    if (Number.isFinite(hostGb) && hostGb >= 1) memGb = Math.min(memGb, hostGb);
  }

  const stop = async () => { await execDocker(['rm', '-f', id], undefined, 30_000).catch(() => {}); };
  const startedRes = await execDocker([
    'run', '-d', '--rm',
    '--name', id,
    '--network=none',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--pids-limit=256',
    `--cpus=${cpus}`,
    `--memory=${memGb}g`,
    image, 'sleep', String(LIVES_SECONDS),
  ], undefined, 60_000);
  if (startedRes.code !== 0) {
    await stop();
    throw new Error(`Could not start local Docker builder container (${startedRes.stderr.toString('utf8').trim().slice(0, 200) || `exit ${startedRes.code}`}).`);
  }

  const run = async (command: string, seconds = 60): Promise<Ran> => {
    const t0 = Date.now(), lim = Math.min(180, Math.max(1, Math.round(seconds)));
    const r = await execDocker(['exec', '-u', '1001:1001', '-w', '/work', '-e', 'PATH=/usr/local/bin:/usr/bin:/bin', '-e', 'HOME=/work/out', '-e', 'LANG=C.UTF-8', id, 'timeout', '-k', '5', String(lim), 'sh', '-c', command], undefined, (lim + 15) * 1000);
    return { code: r.code, out: `${r.stdout.toString('utf8')}${r.stderr.toString('utf8')}`, ms: Date.now() - t0 };
  };

  try {
    // Check HostConfig from docker inspect first, then verify inside the container from / (before assuming /work exists).
    const insp = await execDocker(['inspect', id], undefined, 15_000);
    if (insp.code !== 0 || !dockerInspectSealed(insp.stdout.toString('utf8'))) {
      throw new Error('The local Docker builder container failed its isolation check, so the build was stopped.');
    }
    const probe = await execDocker([
      'exec', '-u', '1001:1001', '-w', '/', '-e', 'PATH=/usr/local/bin:/usr/bin:/bin', id,
      'timeout', '-k', '5', '20', 'sh', '-c',
      'id -u; tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " " | sort | tr "\\n" " "; echo; tail -n +2 /proc/net/route | wc -l; grep -E "^(CapEff|CapBnd|NoNewPrivs)" /proc/self/status | tr -d "[:space:]"; echo; up=0; for p in /sys/class/net/*; do n=$(basename "$p"); [ "$n" = "lo" ] && continue; f=$(cat "$p/flags" 2>/dev/null || echo 0); [ $((f & 1)) -ne 0 ] && up=$((up + 1)); done; echo "$up"',
    ], undefined, 30_000);
    if (!dockerLocked({ code: probe.code, out: `${probe.stdout.toString('utf8')}${probe.stderr.toString('utf8')}`, ms: 0 })) {
      throw new Error('The local Docker builder container failed its isolation check, so the build was stopped.');
    }
    const mk = await execDocker(['exec', '-u', '0:0', id, 'mkdir', '-p', '/work/src', '/work/in', '/work/out'], undefined, 15_000);
    if (mk.code !== 0) throw new Error('Could not prepare workspace directories inside the local Docker builder container.');
    const wr = await run('test -d /work/out && test -w /work/out', 10);
    if (wr.code !== 0) throw new Error('The local Docker builder container /work/out directory is not writable by uid 1001. Rebuild the image from builder/Dockerfile.');
  } catch (e) { await stop(); throw e; }

  return {
    id, started, run, stop,
    async write(path, text) {
      if (!okPath(path)) throw new Error('Files go under src/, with plain names.');
      const dest = `/work/${path}`, dir = dest.slice(0, dest.lastIndexOf('/'));
      const r = await execDocker(['exec', '-i', '-u', '0:0', id, 'sh', '-c', `mkdir -p ${quote(dir)} && cat > ${quote(dest)} && chmod 644 ${quote(dest)}`], new TextEncoder().encode(text), 60_000);
      if (r.code !== 0) throw new Error('Could not write file into the local Docker builder container.');
    },
    async give(name, parts) {
      if (!okGiven(name)) throw new Error('That is not a name for a file.');
      const chunks: Buffer[] = [];
      for await (const p of parts) chunks.push(Buffer.from(p));
      const r = await execDocker(['exec', '-i', '-u', '0:0', id, 'sh', '-c', `mkdir -p /work/in && cat > ${quote(`/work/in/${name}`)} && chmod 755 /work/in && chmod 644 ${quote(`/work/in/${name}`)}`], Buffer.concat(chunks), 180_000);
      if (r.code !== 0) throw new Error('A file could not be put on the local Docker builder container.');
    },
    async take(name, most) {
      if (!/^[a-z0-9-]{1,40}\.(blend|png|jpg)$/.test(name)) throw new Error('That is not a file here.');
      const n = await run(`[ -f out/${name} ] && [ ! -L out/${name} ] && wc -c < out/${name}`, 30), size = Number(n.out.trim());
      if (n.code !== 0 || !Number.isInteger(size) || size < 1) throw new Error('That file is not there.');
      if (size > most) throw new Error('That file is too big to keep.');
      const r = await execDocker(['exec', '-u', '1001:1001', '-w', '/work', id, 'cat', `out/${name}`], undefined, 180_000);
      if (r.code !== 0 || r.stdout.length !== size) throw new Error('A file could not be read back whole from the local Docker builder container.');
      return new Uint8Array(r.stdout);
    },
    async bytes(path) {
      const n = await run(`wc -c < ${quote(path)}`, 30), size = Number(n.out.trim());
      if (n.code !== 0 || !Number.isInteger(size) || size < 0) throw new Error('That file is not there.');
      if (size === 0) return '';
      const r = await execDocker(['exec', '-u', '1001:1001', '-w', '/work', id, 'base64', '-w0', path], undefined, 180_000);
      const got = r.stdout.toString('utf8').trim();
      if (r.code !== 0 || got.length !== Math.ceil(size / 3) * 4) throw new Error('A file could not be read back whole from the local Docker builder container.');
      return got;
    },
  };
}

/** Start one, prove it is sealed, or delete it and throw. Uses local Docker when BUILDER_RUNNER=docker (or when Azure isn't configured
 *  and BUILDER_DOCKER_IMAGE is set); otherwise uses Azure Dev Compute sandboxes. */
export async function startComputer(env: ComputerEnv, label: string, size = { cores: CORES, gb: GB }): Promise<Computer> {
  if (useDockerRunner(env)) return startDockerComputer(env, label, size);
  if (!azureReady(env)) throw new Error('The builder has no computer to work in here. Set BUILDER_DOCKER_IMAGE for a local Docker runner or BUILDER_GROUP and BUILDER_IMAGE for Azure.');
  const started = Date.now();
  let b = await call(env, 'POST', 'sandboxes', {
    labels: { app: 'ops-builder', build: label }, sourcesRef: { diskImage: { id: env.BUILDER_IMAGE, isPublic: false } }, resources: { cpu: `${size.cores * 1000}m`, memory: `${size.gb * 1024}Mi` },
    lifecycle: LIFE, egressPolicy: SEAL,
  });
  const id = String(b.id), at = `sandboxes/${encodeURIComponent(id)}`;
  const stop = async () => { for (let i = 0; i < 3; i++) { try { await call(env, 'DELETE', at); return; } catch (e: any) { if (e.status === 404) return; await new Promise(r => setTimeout(r, 1000 * (i + 1))); } } console.error('builder computer not deleted yet; Azure deletes it by itself', id); };
  // Only this file runs anything outside the jail, and never with words from the AI, a file or a person in the command.
  const bare = async (command: string) => { const r = await call(env, 'POST', `${at}/executeShellCommand`, { command }); return { code: r.exitCode as number, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, ms: r.executionTimeMs as number }; };
  const run = (command: string, seconds = 60) => bare(`cd /work && timeout -k 5 ${Math.min(180, Math.max(1, Math.round(seconds)))} jail sh -c ${quote(command)}`);
  try {
    for (let i = 0; i < 90 && b.state !== 'Running'; i++) { await new Promise(r => setTimeout(r, 700)); b = await call(env, 'GET', at); }
    if (b.state !== 'Running') throw new Error('The builder’s computer did not start.');
    if (!sealed(b.egressPolicy)) throw new Error('The builder’s computer came up without its seal, so the build was stopped.');
    if (!lives(b.lifecycle)) throw new Error('The builder’s computer came up without its time limit, so the build was stopped.');
    // Its own network space: only itself ("sit0" is an idle stub the kernel puts in every one), and no route to anywhere.
    const me = await run('id -u; tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " " | sort | tr "\\n" " "; echo; tail -n +2 /proc/net/route | wc -l; grep -E "^(CapEff|CapBnd|NoNewPrivs)" /proc/self/status | tr -d "[:space:]"', 20);
    if (!locked(me)) throw new Error('The builder’s computer failed its own lock check, so the build was stopped.');
  } catch (e) { await stop(); throw e; }
  return {
    id, started, run, stop,
    // /work/src belongs to root, so code running in the jail can't swap a file for a link to somewhere else.
    async write(path, text) { if (!okPath(path)) throw new Error('Files go under src/, with plain names.'); await call(env, 'POST', `${at}/files`, new TextEncoder().encode(text), `&createDirs=true&path=${encodeURIComponent(`/work/${path}`)}`); },
    async give(name, parts) {
      if (!okGiven(name)) throw new Error('That is not a name for a file.'); let n = 0;
      for await (const p of parts) await call(env, 'POST', `${at}/files`, p, `&createDirs=true&path=${encodeURIComponent(`/work/in/${name}.${String(n++).padStart(4, '0')}`)}`);
      const r = await bare(`cd /work/in && cat ${name}.???? > ${name} && rm ${name}.???? && chmod 755 /work/in && chmod 644 ${name}`); if (r.code !== 0) throw new Error('A file could not be put on the builder’s computer.');
    },
    // Azure reads the file as root and follows links, so the jail looks first that it is a plain file (nothing runs in there between the two).
    async take(name, most) {
      if (!/^[a-z0-9-]{1,40}\.(blend|png|jpg)$/.test(name)) throw new Error('That is not a file here.');
      const n = await run(`[ -f out/${name} ] && [ ! -L out/${name} ] && wc -c < out/${name}`, 30), size = Number(n.out.trim()); if (n.code !== 0 || !Number.isInteger(size) || size < 1) throw new Error('That file is not there.'); if (size > most) throw new Error('That file is too big to keep.');
      const r = await fetch(`https://management.${env.BUILDER_REGION ?? 'canadacentral'}.azuredevcompute.io${groupPath(env.BUILDER_GROUP)}/${at}/files?api-version=${API}&path=${encodeURIComponent(`/work/out/${name}`)}`, { signal: AbortSignal.timeout(300_000), headers: { authorization: `Bearer ${await token(env)}` } });
      const b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null; if (b?.length !== size) throw new Error('A file could not be read back whole from the builder’s computer.'); return b;
    },
    // In pieces: Azure gives back at most 1 MiB of what a command prints (measured 2026-12-22), so a file over 786,432 bytes came
    // back as an error, and a finished film a little bigger than that could never be handed over. Each piece is a multiple of 3
    // bytes, so the base64 joins up.
    async bytes(path) {
      const n = await run(`wc -c < ${quote(path)}`, 30), size = Number(n.out.trim()); if (n.code !== 0 || !Number.isInteger(size)) throw new Error('That file is not there.'); let out = '';
      for (let at = 0; at < size; at += PIECE) { const r = await run(`tail -c +${at + 1} ${quote(path)} | head -c ${PIECE} | base64 -w0`, 30), got = r.out.trim(); if (r.code !== 0 || got.length !== Math.ceil(Math.min(PIECE, size - at) / 3) * 4) throw new Error('A file could not be read back whole from the builder’s computer.'); out += got; }
      return out;
    },
  };
}
