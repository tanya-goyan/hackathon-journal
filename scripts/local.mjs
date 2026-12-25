/**
 * Serves the built site on one port, using the same security headers as production
 * (read from firebase.json).
 *
 *   node scripts/local.mjs --live          use the real Firebase project from connect.mjs
 *
 * Without --live it also starts Firebase emulators with made-up accounts, for tests and
 * offline work. Emulator traffic is proxied, so only port 5173 needs to be reachable.
 *
 *   node scripts/local.mjs                 run until Ctrl+C
 *   node scripts/local.mjs --exec "cmd"    run a command against it, then stop
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { extname, join, normalize } from 'node:path';

const PORT = 5173;
const PROJECT = 'demo-haven';
const DATA = '.emulator-data';
const live = process.argv.includes('--live');
const SITE = live ? 'dist-live' : 'dist';
const cfg = JSON.parse(await readFile('firebase.json', 'utf8'));
const execAt = process.argv.indexOf('--exec');
const command = execAt > 0 ? process.argv[execAt + 1] : null;

// The Firestore emulator does not start on Java 24 or newer, so prefer Java 21 when present.
const JAVA = process.env.HAVEN_JAVA_HOME ?? '/usr/lib/jvm/java-21-openjdk-amd64';
const env = existsSync(`${JAVA}/bin/java`)
  ? { ...process.env, JAVA_HOME: JAVA, PATH: `${JAVA}/bin:${process.env.PATH}` }
  : process.env;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

const upstream = (path) =>
  /^\/(identitytoolkit|securetoken)\.googleapis\.com\//.test(path) || path.startsWith('/emulator/')
    ? 9099
    : path.startsWith('/google.firestore.') || path.startsWith('/v1/projects/')
      ? 8080
      : path.startsWith('/v0/b/') || path === '/v0/b'
        ? 9199
        : path.startsWith(`/${PROJECT}/`)
          ? 5001
          : null;

const matches = (source, path) =>
  source === '**' || source === path || (source.endsWith('/**') && path.startsWith(source.slice(0, -2)));

function headersFor(path) {
  const out = {};
  for (const h of cfg.hosting.headers) if (matches(h.source, path)) for (const { key, value } of h.headers) out[key] = value;
  delete out['Strict-Transport-Security']; // Local traffic is plain http.
  return out;
}

const local = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

const handle = async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const port = live ? null : upstream(path);
  if (port) {
    const p = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    p.on('error', () => res.headersSent || res.writeHead(502).end());
    res.on('close', () => p.destroy());
    req.pipe(p);
    return;
  }
  // Local stand-in for the owner adding someone to the allowlist.
  if (!live && req.method === 'POST' && path === '/__local/allow') {
    const uid = new URL(req.url, 'http://x').searchParams.get('uid') ?? '';
    if (!local(req) || !/^[A-Za-z0-9]{10,64}$/.test(uid)) return res.writeHead(400).end();
    const r = await fetch(
      `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/allowedUsers/${uid}`,
      { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: '{"fields":{}}' },
    );
    return res.writeHead(r.status).end();
  }
  const clean = path === '/' ? '/index' : path;
  const file = normalize(join(SITE, extname(clean) ? clean : `${clean}.html`));
  try {
    if (!file.startsWith(SITE + '/')) throw new Error();
    const body = await readFile(file);
    res.writeHead(200, { ...headersFor(path), 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
};
const server = http.createServer(handle);
// "localhost" can also mean ::1. Holding both stops a stray local tunnel from taking over the address.
const server6 = http.createServer(handle);
server6.on('error', () => console.warn(`  Something else is using [::1]:${PORT}. Close any "ssh -L ${PORT}" running on this machine.`));

if (live) {
  server6.listen(PORT, '::1');
  server.on('error', () => {
    console.error(`Port ${PORT} is already in use. Stop the other copy of Haven first.`);
    process.exit(1);
  });
  await new Promise((ok) => server.listen(PORT, '127.0.0.1', ok));
  console.log(`\n  Haven is running:  http://localhost:${PORT}\n  Stop with Ctrl+C.\n`);
  await new Promise(() => {});
}

const args = ['firebase', 'emulators:start', '--project', PROJECT, '--only', 'auth,firestore,storage,functions'];
// Keep the journal between runs, but give automated tests a clean slate.
if (!command) args.push(...(existsSync(DATA) ? ['--import', DATA] : []), '--export-on-exit', DATA);
const emulators = spawn('npx', args, { stdio: ['ignore', 'pipe', 'inherit'], detached: true, env });
let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  if (server6.listening) server6.close();
  server6.closeAllConnections();
  emulators.once('exit', () => process.exit(code));
  process.kill(-emulators.pid, 'SIGINT');
  setTimeout(() => process.exit(code), 20000).unref();
};
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
emulators.on('exit', (code) => stopping || process.exit(code ?? 1));

let ready = false;
emulators.stdout.on('data', (d) => {
  const text = String(d);
  if (!command || /error|warn/i.test(text)) process.stdout.write(text);
  if (ready || !text.includes('All emulators ready')) return;
  ready = true;
  server6.listen(PORT, '::1');
  server.listen(PORT, '127.0.0.1', () => {
    if (!command) return console.log(`\n  Haven is running:  http://localhost:${PORT}\n  Stop with Ctrl+C. Your test journal is kept in ${DATA}/\n`);
    spawn(command, { shell: true, stdio: 'inherit' }).on('exit', (code) => stop(code ?? 1));
  });
});
