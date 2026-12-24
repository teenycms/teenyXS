// Things every request handler needs: who is asking, what they may do, site settings and collections.
// "c" is the request context built in app.js: { req, env, db, url, m, origin, site }.

import { now, parse, sha256, hmac, fail } from './util.js';

const RANK = { read: 1, suggest: 2, write: 3 };
const ANONYMOUS = { scope: 'none' };

export const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find((p) => p.startsWith(`${name}=`))?.slice(name.length + 1);

// Works out who sent the request. A Bearer token wins over the dashboard cookie.
// "trusted" means the HTML they send is stored as written. Everyone else gets it cleaned first.
export async function authenticate(c) {
  const bearer = (c.req.headers.get('authorization') || '').match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) {
    const t = await c.db.get('SELECT * FROM tokens WHERE hash = ?', await sha256(bearer));
    if (!t || (t.expires_at && t.expires_at < now())) fail(401, 'This token is not valid or has expired.');
    return { scope: t.scope, kind: t.kind, name: t.kind === 'share' ? `${t.name} (share link)` : t.name, collection: t.collection, slug: t.slug, trusted: t.scope === 'write' && t.kind !== 'share' };
  }
  const sid = cookie(c.req, 'txs_session');
  if (!sid) return ANONYMOUS;
  const s = await c.db.get('SELECT * FROM sessions WHERE hash = ? AND expires_at > ?', await sha256(sid), now());
  // A cookie without the matching CSRF header is treated as "not logged in" for anything that changes data.
  if (!s || (c.m !== 'GET' && c.req.headers.get('x-csrf') !== s.csrf)) return ANONYMOUS;
  return { scope: 'write', kind: 'session', name: 'Owner', admin: true, trusted: true, user: s.user_id, csrf: s.csrf };
}

// 0 = public, 1 = may read drafts, 2 = may suggest, 3 = may write. Share links only count inside their own page or collection.
export function level(auth, collection, slug) {
  if (auth.collection && (auth.collection !== collection || (auth.slug && auth.slug !== slug))) return 0;
  return RANK[auth.scope] || 0;
}

export const requireAdmin = (auth) => auth.admin || fail(auth.scope === 'none' ? 401 : 403, 'Log in to the dashboard to do this.');

export async function body(c) {
  if (!(c.req.headers.get('content-type') || '').includes('application/json')) fail(415, 'Send JSON with the header Content-Type: application/json.');
  const data = await c.req.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'The request body is not a JSON object.');
  return data;
}

export async function loadSite(db) {
  const saved = parse((await db.get(`SELECT value FROM settings WHERE key = 'site'`))?.value, {});
  return { name: 'My site', description: '', url: '', webhook_url: '', webhook_secret: '', mcp: false, ...saved };
}

export async function collections(c) {
  c.cols ??= (await c.db.all('SELECT * FROM collections ORDER BY created_at, name')).map((r) => ({ ...r, fields: parse(r.fields, []) }));
  return c.cols;
}

export async function collection(c, slug) {
  return (await collections(c)).find((x) => x.slug === slug) || fail(404, `There is no collection called "${slug}".`);
}

export const entryUrl = (c, col, slug) => (col.url ? (c.site.url || c.origin) + col.url.replace('{slug}', slug) : null);

// Counts hits per key inside a time window. Returns true once the caller is over the limit.
export async function limited(db, key, max, seconds) {
  const t = Math.floor(Date.now() / 1000);
  const r = await db.get('SELECT count, reset_at FROM rate WHERE key = ?', key);
  if (!r || r.reset_at < t) {
    await db.run('DELETE FROM rate WHERE reset_at < ?', t);
    await db.run('INSERT OR REPLACE INTO rate (key, count, reset_at) VALUES (?, 1, ?)', key, t + seconds);
    return false;
  }
  if (r.count >= max) return true;
  await db.run('UPDATE rate SET count = count + 1 WHERE key = ?', key);
  return false;
}

// The usual limit is per visitor address. Some hosts do not pass one on, and then everybody shares a single counter,
// so that counter gets more room. Otherwise one visitor could lock everyone else out.
export const throttle = (c, name, max, seconds) => limited(c.db, `${name}:${c.env.ip || 'everyone'}`, c.env.ip ? max : max * 10, seconds);

// Tells the owner's own site that something changed. Signed so the receiver can check it came from here.
export function notify(c, event, data) {
  const { webhook_url: url, webhook_secret: secret } = c.site;
  if (!url) return;
  const payload = JSON.stringify({ event, at: now(), data });
  c.env.defer((async () => {
    try {
      // Without a signing secret the webhook still goes out, just unsigned.
      await fetch(url, { method: 'POST', body: payload, headers: {
        'content-type': 'application/json', 'x-teenyxs-event': event, ...(secret ? { 'x-teenyxs-signature': `sha256=${await hmac(secret, payload)}` } : {}),
      } });
    } catch (e) {
      console.error(`Webhook to ${url} failed: ${e.message}`);
    }
  })());
}
