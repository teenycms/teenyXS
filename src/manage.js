// Everything the dashboard manages besides entries: login, collections, forms, media, suggestions, tokens, redirects, settings.

import { VERSION, now, uid, slugify, parse, json, fail, isEmail, isUrl, sha256, randomToken, hashPassword, checkPassword, toBase64, fromBase64, totpSecret, totpStep } from './util.js';
import { authenticate, requireAdmin, body, collections, collection, cookie, throttle, forgive, notify, taken, addIfRoom, demoMax, demoFull } from './core.js';
import { applyPatch } from './entries.js';
import { BUILTIN, DEMO_LOGIN, builtinRows } from './data.js';

const HOUR = 3600e3;
const later = (ms) => new Date(Date.now() + ms).toISOString();
const noMethod = () => fail(405, 'That method is not supported here.');

// --- Login and sessions ---

const sessionCookie = (c, value, age) => `txs_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${c.url.protocol === 'https:' ? '; Secure' : ''}`;

async function startSession(c, userId) {
  const token = randomToken();
  const csrf = randomToken(16);
  await c.db.run('DELETE FROM sessions WHERE expires_at < ?', now());
  await c.db.run('INSERT INTO sessions (hash, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)', await sha256(token), userId, csrf, later(7 * 24 * HOUR));
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(c, token, 7 * 24 * 3600) });
}

// Two-factor login is kept under one settings key: { secret, on, step }. "step" is the last code used.
const twoFactor = async (db) => parse((await db.get(`SELECT value FROM settings WHERE key = 'totp'`))?.value, {});
const saveTwoFactor = (db, value) => db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('totp', ?)`, JSON.stringify(value));
const typedCode = (b) => String(b.code ?? '').replace(/\D/g, '');

export async function authRoute(c, action) {
  const { db, env } = c;
  if (c.m !== 'POST') noMethod();
  if (action === 'logout') {
    const sid = cookie(c.req, 'txs_session');
    if (sid) await db.run('DELETE FROM sessions WHERE hash = ?', await sha256(sid));
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(c, '', 0) });
  }
  const b = await body(c);
  const email = String(b.email ?? '').trim().toLowerCase();
  const password = String(b.password ?? '');

  if (action === 'setup') {
    if (env.demo) fail(403, 'Setup is switched off in demo mode.');
    const done = () => fail(409, 'Setup is already done. Log in instead.');
    if (await db.get(`SELECT id FROM users WHERE id != 'demo' LIMIT 1`)) done();
    if (env.setupKey && (await sha256(String(b.key ?? ''))) !== (await sha256(env.setupKey))) fail(403, 'The setup key is wrong.');
    if (!isEmail(email)) fail(400, 'Enter a valid email address.');
    if (password.length < 8) fail(400, 'Use a password with at least 8 characters.');
    const id = uid();
    // Checked again inside the insert itself, so two setups sent at the same moment cannot both make an owner.
    if (!(await db.get('INSERT INTO users (id, email, pass, created_at) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE id != \'demo\') RETURNING id', id, email, await hashPassword(password), now()))) done();
    return startSession(c, id);
  }
  if (action === 'login') {
    if (await throttle(c, 'login', 8, 900)) fail(429, 'Too many tries. Wait 15 minutes and try again.');
    const user = await db.get(`SELECT * FROM users WHERE email = ? AND (id != 'demo' OR ?)`, email, env.demo ? 1 : 0);
    if (!(await checkPassword(password, user?.pass)) || !user) fail(401, 'Wrong email or password.');
    // The code is only asked for once the password is right, so a stranger cannot tell whether two-factor is on.
    const saved = (await db.get(`SELECT value FROM settings WHERE key = 'totp'`))?.value;
    const tf = parse(saved, {});
    if (tf.on) {
      const code = typedCode(b);
      const step = code && await totpStep(tf.secret, code, tf.step);
      // The used code is written down only if no other login did so first. Otherwise one code could open two sessions.
      if (!step || !(await db.get(`UPDATE settings SET value = ? WHERE key = 'totp' AND value = ? RETURNING key`, JSON.stringify({ ...tf, step }), saved))) {
        return json({ error: code ? 'That code is wrong or was already used. Wait for the next one and try again.' : 'Enter the 6-digit code from your authenticator app.', twoFactor: true }, 401);
      }
    }
    await forgive(c, 'login');
    return startSession(c, user.id);
  }
  // The way back in after a forgotten password: the owner sets RESET_KEY in the hosting settings and types it here.
  if (action === 'reset') {
    if (await throttle(c, 'reset', 8, 900)) fail(429, 'Too many tries. Wait 15 minutes and try again.');
    if (!env.resetKey) fail(403, 'To reset the password, first set RESET_KEY in your hosting settings and restart. Then come back here.');
    const user = await db.get(`SELECT * FROM users WHERE email = ? AND (id != 'demo' OR ?)`, email, env.demo ? 1 : 0);
    if ((await sha256(String(b.key ?? ''))) !== (await sha256(env.resetKey)) || !user || env.demo) fail(403, 'The reset key or the email is wrong.');
    if (password.length < 8) fail(400, 'Use a password with at least 8 characters.');
    await db.batch([
      ['UPDATE users SET pass = ? WHERE id = ?', await hashPassword(password), user.id],
      ['DELETE FROM sessions WHERE user_id = ?', user.id],
      [`DELETE FROM settings WHERE key = 'totp'`], // a lost phone is fixed the same way as a lost password
    ]);
    return startSession(c, user.id);
  }
  if (action === 'password') {
    const auth = await authenticate(c);
    requireAdmin(auth);
    if (env.demo) fail(403, 'The password cannot be changed in demo mode.');
    const user = await db.get('SELECT * FROM users WHERE id = ?', auth.user);
    if (!(await checkPassword(String(b.current ?? ''), user.pass))) fail(403, 'The current password is wrong.');
    if (String(b.next ?? '').length < 8) fail(400, 'Use a password with at least 8 characters.');
    await db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(String(b.next)), user.id);
    await db.run('DELETE FROM sessions WHERE user_id = ? AND csrf != ?', user.id, auth.csrf);
    return json({ ok: true });
  }
  // step "start" makes a new secret, "confirm" switches it on once a code proves the app has it, "off" removes it.
  if (action === 'twofactor') {
    const auth = await authenticate(c);
    requireAdmin(auth);
    if (env.demo) fail(403, 'Two-factor login cannot be changed in demo mode.');
    const user = await db.get('SELECT * FROM users WHERE id = ?', auth.user);
    const tf = await twoFactor(db);
    if (b.step === 'confirm') {
      if (await throttle(c, 'login', 8, 900)) fail(429, 'Too many tries. Wait 15 minutes and try again.');
      const step = tf.secret && !tf.on && await totpStep(tf.secret, typedCode(b));
      if (!step) fail(400, 'That code is wrong. Check the key in your app and try the next code.');
      await saveTwoFactor(db, { secret: tf.secret, on: true, step });
      await db.run('DELETE FROM sessions WHERE user_id = ? AND csrf != ?', user.id, auth.csrf);
      return json({ ok: true });
    }
    if (!(await checkPassword(password, user.pass))) fail(403, 'The password is wrong.');
    if (b.step === 'off') {
      await db.run(`DELETE FROM settings WHERE key = 'totp'`);
      return json({ ok: true });
    }
    if (tf.on) fail(409, 'Two-factor login is already on.');
    const secret = totpSecret();
    await saveTwoFactor(db, { secret, on: false });
    return json({ secret, link: `otpauth://totp/TeenyXS:${encodeURIComponent(user.email)}?secret=${secret}&issuer=TeenyXS` });
  }
  return fail(404, 'Not found.');
}

export async function me(c, auth) {
  return json({
    version: VERSION, setup: !(await c.db.get(`SELECT id FROM users WHERE id != 'demo' OR ? LIMIT 1`, c.env.demo ? 1 : 0)), needsKey: !!c.env.setupKey, demo: c.env.demo ? DEMO_LOGIN : null,
    scope: auth.scope, kind: auth.kind, admin: !!auth.admin, csrf: auth.csrf, collection: auth.collection, slug: auth.slug,
    site: { name: c.site.name, url: c.site.url }, ...(auth.admin ? { twoFactor: !!(await twoFactor(c.db)).on } : {}),
  });
}

// --- Collections and forms share the same "list of fields" shape ---

const FIELD_TYPES = ['text', 'textarea', 'richtext', 'number', 'boolean', 'date', 'image', 'select'];
const FORM_TYPES = ['text', 'email', 'tel', 'textarea', 'checkbox'];
const RESERVED = ['auth', 'me', 'collections', 'embed', 'forms', 'redirects', 'media', 'suggestions', 'tokens', 'settings', 'backup'];

function fieldList(input, types) {
  return (Array.isArray(input) ? input : []).filter((f) => f && typeof f === 'object').slice(0, 40).map((f) => ({
    key: slugify(f.key || f.label).replace(/-/g, '_'), label: String(f.label || f.key || '').slice(0, 80),
    type: types.includes(f.type) ? f.type : 'text',
    ...(f.options ? { options: String(f.options).slice(0, 500) } : {}), ...(f.required ? { required: true } : {}),
  })).filter((f, i, all) => f.key && all.findIndex((x) => x.key === f.key) === i);
}

function named(b) {
  const name = String(b.name ?? '').trim().slice(0, 80);
  if (!name) fail(400, 'Give it a name.');
  return name;
}

export async function collectionsRoute(c, auth, slug) {
  const { db, m } = c;
  if (m === 'GET' && !slug) return json({ items: await collections(c) });
  requireAdmin(auth);
  if (m === 'DELETE' && slug) {
    if (BUILTIN.some((x) => x.slug === slug)) fail(400, 'Pages, Posts and Blocks are built in and cannot be deleted.');
    await db.batch([
      ...['suggestions', 'revisions'].map((t) => [`DELETE FROM ${t} WHERE entry_id IN (SELECT id FROM entries WHERE collection = ?)`, slug]),
      ['DELETE FROM entries WHERE collection = ?', slug], ['DELETE FROM collections WHERE slug = ?', slug], ['DELETE FROM tokens WHERE collection = ?', slug],
    ]);
    return json({ ok: true });
  }
  const b = await body(c);
  const url = String(b.url ?? '').trim().slice(0, 200);
  if (url && !url.startsWith('/')) fail(400, 'The address pattern must start with a slash, like /blog/{slug}.');
  const fields = JSON.stringify(fieldList(b.fields, FIELD_TYPES));
  if (m === 'POST' && !slug) {
    const id = slugify(b.slug || b.name);
    if (!id || RESERVED.includes(id)) fail(400, `"${id}" cannot be used as a collection slug. Pick another.`);
    const exists = `A collection called "${id}" already exists.`;
    if (await db.get('SELECT slug FROM collections WHERE slug = ?', id)) fail(409, exists);
    if (!(await addIfRoom(db, 'collections', { slug: id, name: named(b), url, fields, created_at: now() }, demoMax(c, 20)).catch(taken(exists)))) demoFull('20 collections');
    return json({ slug: id }, 201);
  }
  if (m === 'PUT' && slug) {
    await collection(c, slug);
    await db.run('UPDATE collections SET name = ?, url = ?, fields = ? WHERE slug = ?', named(b), url, fields, slug);
    return json({ slug });
  }
  return noMethod();
}

export async function formsRoute(c, auth, slug, sub, id) {
  const { db, m } = c;
  if (!slug && m === 'GET') {
    requireAdmin(auth);
    return json({ items: await db.all('SELECT f.slug, f.name, (SELECT COUNT(*) FROM submissions s WHERE s.form = f.slug) AS count FROM forms f ORDER BY f.name') });
  }
  const form = slug ? await db.get('SELECT * FROM forms WHERE slug = ?', slug) : null;
  if (slug && !form) fail(404, `There is no form called "${slug}".`);
  const fields = parse(form?.fields, []);
  if (slug && !sub && m === 'GET') return json({ slug, name: form.name, fields, message: form.message });
  if (slug && !sub && m === 'POST') return submit(c, form, fields);

  requireAdmin(auth);
  if (sub === 'submissions') {
    if (m === 'DELETE' && id) { await db.run('DELETE FROM submissions WHERE id = ? AND form = ?', id, slug); return json({ ok: true }); }
    const rows = await db.all('SELECT * FROM submissions WHERE form = ? ORDER BY created_at DESC LIMIT 200', slug);
    return json({ items: rows.map((r) => ({ id: r.id, created_at: r.created_at, data: parse(r.data, {}) })) });
  }
  if (m === 'DELETE' && slug) {
    await db.batch([['DELETE FROM submissions WHERE form = ?', slug], ['DELETE FROM forms WHERE slug = ?', slug]]);
    return json({ ok: true });
  }
  const b = await body(c);
  const list = JSON.stringify(fieldList(b.fields, FORM_TYPES));
  const message = String(b.message ?? '').slice(0, 300);
  if (m === 'POST') {
    const newSlug = slugify(b.slug || b.name);
    if (!newSlug) fail(400, 'Give it a name.');
    const exists = `A form called "${newSlug}" already exists.`;
    if (await db.get('SELECT slug FROM forms WHERE slug = ?', newSlug)) fail(409, exists);
    if (!(await addIfRoom(db, 'forms', { slug: newSlug, name: named(b), fields: list, message, created_at: now() }, demoMax(c, 20)).catch(taken(exists)))) demoFull('20 forms');
    return json({ slug: newSlug }, 201);
  }
  if (m === 'PUT' && slug) {
    await db.run('UPDATE forms SET name = ?, fields = ?, message = ? WHERE slug = ?', named(b), list, message, slug);
    return json({ slug });
  }
  return noMethod();
}

async function submit(c, form, fields) {
  const b = await body(c);
  const done = { ok: true, message: form.message || 'Thanks. Your message was sent.' };
  // Bots fill the hidden "website" box or send within a second. They get a normal answer and nothing is saved.
  if (b.website || Number(b._elapsed) < 1500) return json(done);
  if (await throttle(c, 'form', 10, 600)) fail(429, 'Too many messages. Please try again later.');
  const data = {};
  for (const f of fields) {
    const v = String(b[f.key] ?? '').trim().slice(0, 5000);
    if (f.required && !v) fail(400, `Please fill in "${f.label}".`);
    if (f.type === 'email' && v && !isEmail(v)) fail(400, 'Enter a valid email address.');
    data[f.key] = v;
  }
  await c.db.run('INSERT INTO submissions (id, form, data, created_at) VALUES (?, ?, ?, ?)', uid(), form.slug, JSON.stringify(data), now());
  notify(c, 'form.submitted', { form: form.slug, data });
  return json(done, 201);
}

// --- Redirects ---

// Addresses TeenyXS answers itself. A redirect from one of them would never run.
const OWN_PATHS = /^\/(admin|api|media|try|mcp|embed\.js|edit\.js|sitemap\.xml|robots\.txt|feed\.xml|feed\.json|llms\.txt)?(\/|$)/;
// Addresses are read the way a browser reads them. That catches tricks like "/\other.site", which a browser takes
// for another site, and it encodes letters that a redirect cannot carry as typed. Both give null for a bad address.
const local = (s) => { try { const u = new URL(s, 'http://x'); return s.startsWith('/') && u.origin === 'http://x' ? u : null; } catch { return null; } };
const fits = (s) => (s && s.length <= 2000 ? s : null);
function cleanPath(s) {
  const path = local(s)?.pathname.replace(/(?<!\/)\/+$/, '');
  return path && !path.startsWith('//') && !OWN_PATHS.test(path) ? fits(path) : null;
}
function cleanTarget(s) {
  // Tidying can itself leave two slashes at the front ("/.//other.site"), which a browser also takes for another site.
  if (!isUrl(s)) { const u = local(s); return u && !u.pathname.startsWith('//') ? fits(u.pathname + u.search + u.hash) : null; }
  try { return fits(new URL(s).href); } catch { return null; }
}

export async function redirectsRoute(c, auth) {
  const { db, m } = c;
  if (m === 'GET') return json({ items: await db.all('SELECT * FROM redirects ORDER BY path') });
  requireAdmin(auth);
  if (m === 'DELETE') { await db.run('DELETE FROM redirects WHERE path = ?', c.url.searchParams.get('path')); return json({ ok: true }); }
  if (m !== 'POST') noMethod();
  const b = await body(c);
  const path = cleanPath(String(b.path ?? '').trim());
  const target = cleanTarget(String(b.target ?? '').trim());
  if (!path) fail(400, 'The old address must start with a slash, like /old-page, and cannot be one TeenyXS uses itself, like /admin.');
  if (!target) fail(400, 'The new address must start with a slash or with https://, and be shorter than 2,000 characters.');
  if (path === target) fail(400, 'A redirect cannot point to itself.');
  if (c.env.demo && isUrl(target)) fail(403, 'In demo mode a redirect can only lead to another address on this site.');
  // Changing a redirect that exists always fits. A new one must find room, counted in the same statement.
  if (!(await db.get('INSERT OR REPLACE INTO redirects (path, target, code) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM redirects WHERE path != ?) < ? RETURNING 1 AS ok',
    path, target, Number(b.code) === 302 ? 302 : 301, path, demoMax(c, 20)))) demoFull('20 redirects');
  return json({ path }, 201);
}

// --- Media ---

const MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml', 'application/pdf', 'audio/mpeg', 'video/mp4'];

export async function mediaRoute(c, auth, key) {
  const { db, m, env } = c;
  if (m === 'POST' && !key) {
    if (!auth.trusted) fail(auth.scope === 'none' ? 401 : 403, 'Uploading needs the dashboard or a write token.');
    const type = (c.req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!MEDIA_TYPES.includes(type)) fail(415, 'That file type is not allowed. Use an image, PDF, MP3 or MP4.');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const max = env.demo ? Math.min(env.media.max, 256000) : env.media.max;
    if (!bytes.length || bytes.length > max) fail(413, `The file must be smaller than ${Math.round(max / 1000)} KB.`);
    const name = String(c.url.searchParams.get('name') || 'file').slice(0, 120);
    const dot = name.lastIndexOf('.');
    const newKey = `${randomToken(4)}-${slugify(dot > 0 ? name.slice(0, dot) : name) || 'file'}${dot > 0 ? `.${slugify(name.slice(dot + 1))}` : ''}`;
    if (!(await addIfRoom(db, 'media', { key: newKey, name, type, size: bytes.length, created_at: now() }, demoMax(c, 20)))) demoFull('20 files');
    // If the file cannot be stored, its row goes too, so the library never lists a file that is not there.
    try { await env.media.put(newKey, bytes, type); } catch (e) { await db.run('DELETE FROM media WHERE key = ?', newKey); throw e; }
    return json({ key: newKey, name, type, size: bytes.length, url: `${c.origin}/media/${newKey}` }, 201);
  }
  requireAdmin(auth);
  if (m === 'GET') {
    const rows = await db.all('SELECT key, name, type, size, created_at FROM media ORDER BY created_at DESC LIMIT 500');
    return json({ items: rows.map((r) => ({ ...r, url: `${c.origin}/media/${r.key}` })) });
  }
  if (m === 'DELETE' && key) {
    await env.media.del(key);
    await db.run('DELETE FROM media WHERE key = ?', key);
    return json({ ok: true });
  }
  return noMethod();
}

export async function serveMedia(c, key) {
  const row = await c.db.get('SELECT type FROM media WHERE key = ?', key);
  const file = row && (await c.env.media.get(key));
  if (!file) fail(404, 'Not found.');
  return new Response(file, { headers: {
    'content-type': row.type, 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*',
    // Uploaded files are never allowed to run scripts on this address, where the dashboard also lives.
    'x-content-type-options': 'nosniff', 'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; sandbox`,
    ...(row.type === 'application/pdf' ? { 'content-disposition': 'attachment' } : {}),
  } });
}

// --- Suggestions waiting for the owner ---

// The list shows the start of each change. The whole text is only read when a suggestion is approved.
const short = (v) => String(v ?? '').slice(0, 3000);

export async function suggestionsRoute(c, auth, id) {
  const { db, m } = c;
  requireAdmin(auth);
  if (m === 'GET') {
    const cols = await collections(c);
    const rows = await db.all('SELECT s.*, e.collection, e.slug, e.title, e.data FROM suggestions s JOIN entries e ON e.id = s.entry_id ORDER BY s.created_at DESC LIMIT 200');
    return json({ items: rows.map((r) => {
      const patch = parse(r.patch, {});
      const data = parse(r.data, {});
      const labels = cols.find((x) => x.slug === r.collection)?.fields || [];
      const changes = Object.entries(patch.fields || {}).map(([k, after]) => ({ label: labels.find((f) => f.key === k)?.label || k, before: short(data[k]), after: short(after) }));
      if (patch.title) changes.unshift({ label: 'Title', before: r.title, after: patch.title });
      return { id: r.id, author: r.author, created_at: r.created_at, collection: r.collection, slug: r.slug, title: r.title, changes };
    }) });
  }
  if (m !== 'POST' || !id) noMethod();
  const s = await db.get('SELECT * FROM suggestions WHERE id = ?', id);
  if (!s) fail(404, 'That suggestion is gone. Someone may have handled it already.');
  if ((await body(c)).action === 'approve') {
    const row = await db.get('SELECT * FROM entries WHERE id = ?', s.entry_id);
    const next = await applyPatch(c, row, parse(s.patch, {}), s.author);
    notify(c, 'entry.updated', { collection: next.collection, slug: next.slug });
  }
  await db.run('DELETE FROM suggestions WHERE id = ?', id);
  return json({ ok: true });
}

// --- Tokens: API keys, share links and the owner's own on-page editing pass ---

export async function tokensRoute(c, auth, id) {
  const { db, m } = c;
  requireAdmin(auth);
  await db.run('DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at < ?', now());
  if (m === 'GET') return json({ items: await db.all(`SELECT id, kind, name, scope, collection, COALESCE((SELECT slug FROM entries WHERE entries.id = tokens.entry_id), slug) AS slug, expires_at, created_at FROM tokens WHERE kind != 'edit' ORDER BY created_at DESC`) });
  if (m === 'DELETE' && id) { await db.run('DELETE FROM tokens WHERE id = ?', id); return json({ ok: true }); }
  if (m !== 'POST') noMethod();

  const b = await body(c);
  const t = { id: uid(), kind: 'api', name: String(b.name ?? '').trim().slice(0, 80), scope: ['read', 'suggest', 'write'].find((s) => s === b.scope) || 'suggest', collection: null, slug: null, expires: null };
  if (b.kind === 'edit') Object.assign(t, { kind: 'edit', name: 'On-page editing', scope: 'write', expires: later(8 * HOUR) });
  if (b.kind === 'share') {
    const col = await collection(c, String(b.collection ?? ''));
    const slug = slugify(b.slug);
    const entry = slug && ((await db.get('SELECT id FROM entries WHERE collection = ? AND slug = ?', col.slug, slug)) || fail(404, `There is no "${slug}" in ${col.name}.`));
    Object.assign(t, { entry: entry?.id || null, kind: 'share', scope: b.scope === 'write' ? 'write' : 'suggest', collection: col.slug, slug: slug || null, expires: later(Math.min(Math.max(Number(b.days) || 7, 1), 365) * 24 * HOUR) });
  }
  if (!t.name) fail(400, 'Give it a name so you can recognise it later.');
  const page = String(b.page || c.site.url || `${c.origin}/try/`).split('#')[0];
  if (!isUrl(page)) fail(400, 'The page address must start with http:// or https://.');
  const token = `txs_${randomToken(24)}`;
  // Room for many visitors trying "Edit on your site" within one hour of the demo.
  if (!(await addIfRoom(db, 'tokens', { id: t.id, hash: await sha256(token), kind: t.kind, name: t.name, scope: t.scope, collection: t.collection, slug: t.slug, expires_at: t.expires, created_at: now(), entry_id: t.entry || null }, demoMax(c, 300)))) demoFull('300 tokens and links');
  return json({ id: t.id, token, link: t.kind === 'api' ? null : `${page}#teeny=${token}` }, 201);
}

// --- Backup: the whole site as one JSON file, which also moves a site from one host to another ---

const BACKUP = {
  collections: ['slug', 'name', 'url', 'fields', 'created_at'],
  entries: ['id', 'collection', 'slug', 'title', 'status', 'data', 'seo', 'published_at', 'created_at', 'updated_at'],
  forms: ['slug', 'name', 'fields', 'message', 'created_at'],
  submissions: ['id', 'form', 'data', 'created_at'],
  redirects: ['path', 'target', 'code'],
  media: ['key', 'name', 'type', 'size', 'created_at'],
  revisions: ['id', 'entry_id', 'title', 'data', 'author', 'created_at'],
};
const SITE_KEYS = ['name', 'description', 'url', 'webhook_url', 'webhook_secret'];

export async function backupRoute(c, auth) {
  const { db, env } = c;
  requireAdmin(auth);
  if (c.m === 'GET') {
    const out = { teenyxs: VERSION, exported_at: now(), origin: c.origin, site: c.site };
    for (const [table, cols] of Object.entries(BACKUP)) out[table] = await db.all(`SELECT ${cols.join(', ')} FROM ${table}`);
    // Uploaded files travel inside the backup: up to about 25 MB on a server with a disk and less elsewhere,
    // where the whole file has to fit in a small amount of memory. Anything past that is listed in "skipped".
    out.files = {};
    out.skipped = [];
    const room = env.backupRoom || (env.media.disk ? 25000000 : 8000000);
    let total = 0;
    for (const m of out.media) {
      total += m.size;
      const file = total <= room ? await env.media.get(m.key) : null;
      if (file) out.files[m.key] = toBase64(new Uint8Array(await new Response(file).arrayBuffer()));
      else out.skipped.push(m.key);
    }
    return json(out, 200, { 'content-disposition': `attachment; filename="teenyxs-backup-${out.exported_at.slice(0, 10)}.json"` });
  }
  if (c.m !== 'POST') noMethod();
  if (env.demo) fail(403, 'Restoring a backup is switched off in demo mode.');
  const b = await body(c);
  b.revisions ??= []; // backups made before 0.1.1 do not carry earlier versions
  // The whole file is checked before anything is touched: every table must be a list of rows that each carry their key.
  const isRow = (r) => r && typeof r === 'object' && !Array.isArray(r);
  const sound = b.teenyxs && Object.entries(BACKUP).every(([table, cols]) => Array.isArray(b[table]) && b[table].every((r) => isRow(r) && r[cols[0]] && typeof r[cols[0]] === 'string'));
  if (!sound) fail(400, 'That file is not a TeenyXS backup, or it is damaged. Nothing was changed.');

  // Restoring replaces all content. The owner account, API tokens and share links stay as they are.
  // Every change is collected into one batch, so the old content is only gone once the new content is in.
  const todo = [];
  const before = new Set((await db.all('SELECT key FROM media')).map((m) => m.key));
  const keep = []; // files the backup names but was too small to carry: they stay if they are still here
  const files = isRow(b.files) ? b.files : {};
  const uploads = [];
  const t = now();
  let fileCount = 0;
  // File addresses inside the content point at the old host, so they are rewritten to this one.
  const value = (v) => {
    if (v == null) return null;
    if (typeof v === 'object') return JSON.stringify(v);
    if (typeof v === 'boolean') return Number(v);
    return typeof v === 'string' && isUrl(String(b.origin)) ? v.replaceAll(`${b.origin}/media/`, `${c.origin}/media/`) : v;
  };
  for (const [table, cols] of Object.entries(BACKUP)) {
    for (const row of b[table]) {
      const names = [...cols];
      const values = [];
      // A file edited by hand may miss its dates. The sitemap and the feeds need them.
      if (table === 'entries') for (const k of ['published_at', 'created_at', 'updated_at']) if (typeof row[k] !== 'string') row[k] = t;
      // The dashboard and the public API both expect a clean list of fields, whatever a hand-edited file holds.
      if (table === 'collections') row.url = String(row.url ?? '').slice(0, 200);
      if (table === 'collections' || table === 'forms') row.fields = JSON.stringify(fieldList(typeof row.fields === 'string' ? parse(row.fields, []) : row.fields, table === 'forms' ? FORM_TYPES : FIELD_TYPES));
      if (table === 'redirects') {
        // The same rules as adding a redirect by hand.
        row.path = cleanPath(row.path);
        row.target = cleanTarget(String(row.target));
        if (!row.path || !row.target || row.path === row.target) continue;
        row.code = Number(row.code) === 302 ? 302 : 301;
      }
      if (table === 'media') {
        // A file comes back only if the backup holds it, with a plain name and a type uploads allow.
        if (typeof files[row.key] !== 'string') { if (before.has(row.key)) keep.push(row.key); continue; }
        if (!/^[\w-]+(\.[\w-]+)?$/.test(row.key) || !MEDIA_TYPES.includes(row.type)) continue;
        let bytes;
        try { bytes = fromBase64(files[row.key]); } catch { continue; }
        if (!bytes.length || bytes.length > env.media.max) continue;
        row.size = bytes.length;
        fileCount++;
        // Where files live in the database they ride along in the batch. Otherwise they are written after it.
        if (env.media.inDb) { names.push('body'); values.push(bytes); } else uploads.push([row.key, bytes, row.type]);
      }
      todo.push([`INSERT OR REPLACE INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...cols.map((k) => value(row[k])), ...values]);
    }
  }
  const site = { ...c.site };
  for (const k of SITE_KEYS) {
    const v = b.site?.[k];
    if (typeof v === 'string' && (!k.endsWith('url') || !v || isUrl(v))) site[k] = v.slice(0, 500);
  }
  todo.push([`INSERT OR REPLACE INTO settings (key, value) VALUES ('site', ?)`, JSON.stringify(site)]);

  const wipe = ['suggestions', ...Object.keys(BACKUP)].map((table) => (table === 'media'
    ? ['DELETE FROM media WHERE key NOT IN (SELECT value FROM json_each(?))', JSON.stringify(keep)] : [`DELETE FROM ${table}`]));
  // Pages, Posts and Blocks always exist, whatever the file says. A share link stays only if its page or collection came back.
  await db.batch([...wipe, ...todo, ...builtinRows(),
    ['DELETE FROM tokens WHERE (entry_id IS NOT NULL AND entry_id NOT IN (SELECT id FROM entries WHERE entries.collection = tokens.collection)) OR (collection IS NOT NULL AND collection NOT IN (SELECT slug FROM collections))']]);
  const kept = new Set([...keep, ...uploads.map(([key]) => key)]);
  for (const key of before) if (!kept.has(key)) await env.media.del(key);
  for (const [key, bytes, type] of uploads) await env.media.put(key, bytes, type);
  return json({ ok: true, entries: b.entries.length, files: fileCount });
}

// --- Settings ---

export async function settingsRoute(c, auth) {
  requireAdmin(auth);
  if (c.m === 'GET') return json(c.site);
  if (c.m !== 'PUT') noMethod();
  const b = await body(c);
  const next = { ...c.site };
  for (const k of SITE_KEYS) if (typeof b[k] === 'string') next[k] = b[k].trim().slice(0, 500);
  if ('mcp' in b) next.mcp = !!b.mcp;
  next.url = next.url.replace(/(?<!\/)\/+$/, '');
  for (const k of ['url', 'webhook_url']) if (next[k] && !isUrl(next[k])) fail(400, 'Addresses must start with http:// or https://.');
  // The demo login is public, so a visitor must not be able to point the site or its webhook somewhere else.
  if (c.env.demo) Object.assign(next, { url: c.site.url, webhook_url: c.site.webhook_url });
  await c.db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('site', ?)`, JSON.stringify(next));
  return json(next);
}
