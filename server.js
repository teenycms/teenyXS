// Node.js entry: `node server.js`. Uses the SQLite built into Node, a folder for uploads, and nothing from npm.
// Settings (all optional): PORT, DATA_DIR, DEMO=1 (or the --demo flag), SETUP_KEY, RESET_KEY, TRUST_PROXY=1.

import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile, writeFile, unlink, stat } from 'node:fs/promises';
import { join, resolve, relative, basename, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from './src/app.js';

let DatabaseSync;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  console.error('TeenyXS needs Node.js 22.13 or newer, because it uses the SQLite that ships with Node.');
  process.exit(1);
}

const { PORT = 8787, DATA_DIR = 'data', SETUP_KEY, RESET_KEY, TRUST_PROXY } = process.env;
const demo = process.env.DEMO === '1' || process.argv.includes('--demo');
const here = fileURLToPath(new URL('.', import.meta.url));
const pub = join(here, 'public');
const dataDir = resolve(here, DATA_DIR); // next to server.js unless DATA_DIR is a full path
// Demo mode gets its own database and uploads, so trying it never touches a real site.
const uploads = join(dataDir, demo ? 'demo-uploads' : 'uploads');
mkdirSync(uploads, { recursive: true });

const sqlite = new DatabaseSync(join(dataDir, demo ? 'demo.db' : 'teenyxs.db'));
sqlite.exec('PRAGMA journal_mode = WAL');
const fix = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
const db = {
  all: async (sql, ...p) => sqlite.prepare(sql).all(...fix(p)),
  get: async (sql, ...p) => sqlite.prepare(sql).get(...fix(p)) ?? null,
  run: async (sql, ...p) => { sqlite.prepare(sql).run(...fix(p)); },
  init: async (statements) => statements.forEach((s) => sqlite.exec(s)),
  // Many statements as one transaction: either all of them happen or none.
  batch: async (list) => {
    sqlite.exec('BEGIN');
    try {
      for (const [sql, ...p] of list) sqlite.prepare(sql).run(...fix(p));
      sqlite.exec('COMMIT');
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  },
};

// Keys are made by the server from letters, digits, dots and dashes. basename() is a second guard against odd paths.
const file = (key) => join(uploads, basename(key));
const media = {
  max: 10000000, disk: true,
  put: (key, bytes) => writeFile(file(key), bytes),
  get: (key) => readFile(file(key)).catch(() => null),
  del: (key) => unlink(file(key)).catch(() => {}),
};

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', txt: 'text/plain', json: 'application/json' };

// Serves public/ the way static hosts do: folders answer with their index.html, and /admin becomes /admin/.
async function serveStatic(pathname, res) {
  let target;
  try { target = join(pub, decodeURIComponent(pathname)); } catch { return false; }
  if ((target !== pub && !target.startsWith(pub + sep)) || basename(target).startsWith('_')) return false;
  // The address as it resolved. Using what was typed would let "//other.site/../admin" redirect to another site.
  const shown = `/${relative(pub, target).split(sep).join('/')}`;
  const info = await stat(target).catch(() => null);
  if (info?.isDirectory()) {
    if (!pathname.endsWith('/')) { res.writeHead(308, { location: `${shown}/` }).end(); return true; }
    target = join(target, 'index.html');
  }
  const content = await readFile(target).catch(() => null);
  if (!content) return false;
  const type = TYPES[extname(target).slice(1)] || 'application/octet-stream';
  res.writeHead(200, {
    'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff',
    ...(shown.startsWith('/admin') ? { 'x-frame-options': 'DENY' } : {}),
  }).end(content);
  return true;
}

// Too much is read to the end but not kept, so the sender gets a clear answer instead of a cut connection.
async function readBody(req, max) {
  let chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) chunks = null;
    if (size > max + 100000000) break; // far past any honest mistake: hang up
    chunks?.push(chunk);
  }
  return chunks && Buffer.concat(chunks);
}

let warned = false;
createServer(async (req, res) => {
  try {
    const proxied = TRUST_PROXY === '1';
    if (!proxied && req.headers['x-forwarded-for'] && !warned) {
      warned = true;
      console.warn('Requests arrive through a proxy, but TRUST_PROXY is not set. Every visitor looks like one address, so a few wrong logins by anyone lock everyone out. Set TRUST_PROXY=1.');
    }
    // A chain of proxies lists several values. For the address, the last one is the one our own proxy added; a visitor can fake the rest.
    const sent = (name) => String(req.headers[name] || '').split(',').map((v) => v.trim());
    const origin = `${(proxied && sent('x-forwarded-proto')[0]) || 'http'}://${req.headers.host || 'localhost'}`;
    const url = new URL(origin + req.url);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    if (!hasBody && (await serveStatic(url.pathname, res))) return;

    const env = {
      db, media, demo, setupKey: SETUP_KEY, resetKey: RESET_KEY,
      ip: (proxied && sent('x-forwarded-for').pop()) || req.socket.remoteAddress || '',
      defer: () => {}, // Node keeps running after the response, so background work needs no help.
    };
    // Only a restore or an upload may be large, and only from someone allowed to do it. That is asked with the request's
    // own cookie or token before any of the body is read, so strangers cannot fill the memory.
    const path = url.pathname.replace(/(?<!\/)\/+$/, '');
    let room = 2000000;
    if (hasBody && (path === '/api/v1/backup' || path === '/api/v1/media')) {
      const asked = await handle(new Request(`${origin}/api/v1/me`, { headers: { cookie: req.headers.cookie || '', authorization: req.headers.authorization || '' } }), env);
      const who = await asked.json().catch(() => ({}));
      if (path.endsWith('media') && (who.admin || (who.scope === 'write' && who.kind !== 'share'))) room = media.max + 1000000;
      if (path.endsWith('backup') && who.admin && !demo) room = 40000000;
    }
    const body = hasBody ? await readBody(req, room) : undefined;
    if (body === null) { res.writeHead(413, { 'content-type': 'application/json' }).end('{"error":"That is too large."}'); return; }
    const response = await handle(new Request(url, { method: req.method, headers: req.headers, body }), env);
    const headers = {};
    response.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(response.status, headers).end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{"error":"Something went wrong on the server."}');
  }
}).listen(PORT, () => {
  console.log(`TeenyXS is running. Open http://localhost:${PORT}/admin/`);
  if (demo) console.log('Demo mode is on: sample content, reset every hour.');
});
