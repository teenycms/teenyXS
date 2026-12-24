// The whole server is this one function: handle(request, env) -> Response.
// Each host (Node, Cloudflare, Netlify, Vercel) has a tiny entry file that builds "env" and calls it.
//
// env = {
//   db:     { all, get, run, init, batch }  the same five calls on every database
//   media:  { max, put, get, del }   optional file store; without one, small files go in the database
//   demo, setupKey, ip, defer(promise)
// }

import { json, fail, HttpError, CORS } from './util.js';
import { SCHEMA, SCHEMA_VERSION, seedBuiltin, seedDemo, tidyStored } from './data.js';
import { authenticate, loadSite, collection } from './core.js';
import { listEntries, getEntry, createEntry, updateEntry, deleteEntry, revisionsRoute, embed } from './entries.js';
import { authRoute, me, collectionsRoute, formsRoute, redirectsRoute, mediaRoute, serveMedia, suggestionsRoute, tokensRoute, settingsRoute, backupRoute } from './manage.js';
import { sitemap, robots, feed, llms, apiIndex } from './site.js';
import { mcp } from './mcp.js';

// Fallback file store for hosts without a disk or bucket. Capped at 1 MB because of database row limits.
const dbMedia = (db) => ({
  max: 1000000, inDb: true,
  put: (key, bytes) => db.run('UPDATE media SET body = ? WHERE key = ?', bytes, key),
  get: async (key) => { const r = await db.get('SELECT body FROM media WHERE key = ?', key); return r?.body ? new Uint8Array(r.body) : null; },
  del: async () => {},
});

let ready;
let nextReset = 0;

async function init({ db, demo }) {
  let version;
  try { version = (await db.get(`SELECT value FROM settings WHERE key = 'schema'`))?.value; } catch { /* first run, no tables yet */ }
  if (version !== SCHEMA_VERSION) {
    await db.init(SCHEMA);
    // Version 3: a share link for one page remembers the page itself, not its name. Older tables get the column,
    // links are matched to their page once, and a link whose page is gone is removed.
    await db.get('SELECT entry_id FROM tokens LIMIT 1').catch(() => db.run('ALTER TABLE tokens ADD COLUMN entry_id TEXT'));
    await db.batch([
      ['UPDATE tokens SET entry_id = (SELECT id FROM entries WHERE entries.collection = tokens.collection AND entries.slug = tokens.slug) WHERE slug IS NOT NULL AND entry_id IS NULL'],
      ['DELETE FROM tokens WHERE slug IS NOT NULL AND entry_id IS NULL'],
    ]);
    if (version) await tidyStored(db);
    await seedBuiltin(db);
    await db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('schema', ?)`, SCHEMA_VERSION);
  }
  // The demo login is public knowledge, so it must not survive when demo mode is switched off.
  if (!demo) {
    // Tokens and share links made while it was on go with it: any visitor could have made one. The demo's own
    // marker is what shows it was on, also on a database where an older version already removed the login.
    if (await db.get(`SELECT key FROM settings WHERE key = 'demo_reset'`)) {
      await db.batch([[`DELETE FROM sessions WHERE user_id = 'demo'`], ['DELETE FROM tokens'], [`DELETE FROM users WHERE id = 'demo'`], [`DELETE FROM settings WHERE key = 'demo_reset'`]]);
    }
  }
}

// Demo mode puts the sample site back every hour.
async function demoReset({ db, media }) {
  if (Date.now() < nextReset) return;
  // Resetting wipes all content, so refuse to do it to a database that holds a real site.
  if (await db.get(`SELECT id FROM users WHERE id != 'demo' LIMIT 1`)) fail(500, 'Demo mode is on, but this database holds a real site. Turn DEMO off or use an empty database.');
  const saved = Number((await db.get(`SELECT value FROM settings WHERE key = 'demo_reset'`))?.value) || 0;
  if (saved > Date.now()) { nextReset = saved; return; }
  const next = Date.now() + 3600e3;
  // On hosts that run several copies at once, only the copy that moves the saved time forward does the reset.
  const claim = (to, from) => db.get(`UPDATE settings SET value = ? WHERE key = 'demo_reset' AND value = ? RETURNING key`, String(to), String(from));
  if (saved && !(await claim(next, saved))) return;
  try {
    await seedDemo(db, media, next);
    nextReset = next;
  } catch (e) {
    // A reset that failed is tried again on the next visit, not an hour later.
    if (saved) await claim(saved, next).catch(() => {});
    throw e;
  }
}

export async function handle(request, env) {
  try {
    env.media ??= dbMedia(env.db);
    ready ??= init(env).catch((e) => { ready = undefined; throw e; });
    await ready;
    if (env.demo) await demoReset(env);
    return await route(request, env);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, e.status === 401 ? { 'www-authenticate': 'Bearer' } : {});
    console.error(request.method, new URL(request.url).pathname, e);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}

async function route(req, env) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/(?<!\/)\/+$/, '') || '/';
  const c = { req, env, db: env.db, url, m: req.method, origin: url.origin };
  if (c.m === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  c.site = await loadSite(c.db);

  if (path === '/api/v1' || path.startsWith('/api/v1/')) return api(c);
  if (path === '/mcp') {
    if (!c.site.mcp) fail(404, 'MCP is switched off. Turn it on in the dashboard under Settings.');
    if (c.m !== 'POST') return json({ error: 'Use POST.' }, 405, { allow: 'POST' });
    if ((await authenticate(c)).kind !== 'api') fail(401, 'Send an API token: "Authorization: Bearer txs_...". Tokens are made in the dashboard under Settings.');
    const authorization = req.headers.get('authorization');
    // Tools run through the same API as everyone else, with the caller's own token.
    return mcp(c, async (method, p, data) => {
      const inner = new Request(`${c.origin}/api/v1${p}`, { method, headers: { authorization, 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
      return (await api({ ...c, req: inner, url: new URL(inner.url), m: method })).json();
    });
  }
  if (c.m === 'GET') {
    if (path.startsWith('/media/')) return serveMedia(c, path.slice(7));
    if (path === '/sitemap.xml') return sitemap(c);
    if (path === '/robots.txt') return robots(c);
    if (path === '/feed.xml' || path === '/feed.json') return feed(c, path.endsWith('.json'));
    if (path === '/llms.txt') return llms(c);
    const r = await c.db.get('SELECT target, code FROM redirects WHERE path = ?', path);
    if (r) return new Response(null, { status: r.code, headers: { location: r.target } });
  }
  // Someone following a link in a browser gets a short explanation. Programs still get the JSON error.
  if (c.m === 'GET' && (req.headers.get('accept') || '').includes('text/html')) {
    return new Response(NOT_HERE, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }
  return fail(404, 'Not found.');
}

const NOT_HERE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Nothing to show here</title>
<body style="font:17px/1.6 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1.2rem;color:#1b1a17">
<h1 style="font-size:1.5rem">Nothing to show here</h1>
<p>This address belongs to TeenyXS, which stores content for a website but does not draw the pages itself. If you followed a link to a page or a post, it lives on the owner's own website.</p>
<p>If this is your site: open the dashboard, go to Settings and fill in "Address of your real site". Links then point there.</p>`;

async function api(c) {
  let seg;
  try { seg = c.url.pathname.split('/').slice(3).filter(Boolean).map(decodeURIComponent); } catch { fail(400, 'That address is not valid.'); }
  if (seg[0] === 'auth') return authRoute(c, seg[1]);
  const auth = await authenticate(c);
  const res = await dispatch(c, auth, seg);
  // Public reads may be reused by the browser for a minute. Anything tied to a login or token is never cached.
  if (c.m === 'GET' && auth.scope === 'none' && res.status === 200 && seg[0] !== 'me') {
    res.headers.set('cache-control', 'public, max-age=60');
    res.headers.set('vary', 'authorization, cookie');
  }
  return res;
}

async function dispatch(c, auth, [a, b, d, e]) {
  const { m } = c;
  if (!a) return apiIndex(c);
  switch (a) {
    case 'me': return me(c, auth);
    case 'embed': return embed(c);
    case 'collections': return collectionsRoute(c, auth, b);
    case 'forms': return formsRoute(c, auth, b, d, e);
    case 'redirects': return redirectsRoute(c, auth);
    case 'media': return mediaRoute(c, auth, b);
    case 'suggestions': return suggestionsRoute(c, auth, b);
    case 'tokens': return tokensRoute(c, auth, b);
    case 'settings': return settingsRoute(c, auth);
    case 'backup': return backupRoute(c, auth);
    default:
  }
  const col = await collection(c, a);
  if (!b) return m === 'GET' ? listEntries(c, col, auth) : m === 'POST' ? createEntry(c, col, auth) : fail(405, 'Use GET or POST here.');
  if (d === 'revisions') return revisionsRoute(c, col, b, auth, e);
  if (m === 'GET') return getEntry(c, col, b, auth);
  if (m === 'PATCH' || m === 'PUT') return updateEntry(c, col, b, auth);
  if (m === 'DELETE') return deleteEntry(c, col, b, auth);
  return fail(405, 'Use GET, PATCH or DELETE here.');
}
