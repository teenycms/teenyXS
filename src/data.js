// Database tables, the three built-in collections, and the sample content used by demo mode.

import { now, uid, hashPassword, parse, noTags } from './util.js';

export const SCHEMA_VERSION = '3';

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE, pass TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT, csrf TEXT, expires_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, hash TEXT UNIQUE, kind TEXT, name TEXT, scope TEXT, collection TEXT, slug TEXT, expires_at TEXT, created_at TEXT, entry_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS collections (slug TEXT PRIMARY KEY, name TEXT, url TEXT, fields TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, collection TEXT, slug TEXT, title TEXT, status TEXT, data TEXT, seo TEXT, published_at TEXT, created_at TEXT, updated_at TEXT, UNIQUE (collection, slug))`,
  `CREATE TABLE IF NOT EXISTS suggestions (id TEXT PRIMARY KEY, entry_id TEXT, patch TEXT, author TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS revisions (id TEXT PRIMARY KEY, entry_id TEXT, title TEXT, data TEXT, author TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS forms (slug TEXT PRIMARY KEY, name TEXT, fields TEXT, message TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS submissions (id TEXT PRIMARY KEY, form TEXT, data TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS redirects (path TEXT PRIMARY KEY, target TEXT, code INTEGER)`,
  `CREATE TABLE IF NOT EXISTS media (key TEXT PRIMARY KEY, name TEXT, type TEXT, size INTEGER, body BLOB, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, count INTEGER, reset_at INTEGER)`,
];

// These three always exist and cannot be deleted. "blocks" holds the small pieces adopted from an existing site.
export const BUILTIN = [
  { slug: 'pages', name: 'Pages', url: '/{slug}', fields: [{ key: 'body', label: 'Content', type: 'richtext' }] },
  { slug: 'posts', name: 'Posts', url: '/blog/{slug}', fields: [
    { key: 'excerpt', label: 'Short summary', type: 'textarea' },
    { key: 'image', label: 'Image', type: 'image' },
    { key: 'body', label: 'Content', type: 'richtext' },
  ] },
  { slug: 'blocks', name: 'Blocks', url: '', fields: [
    { key: 'body', label: 'Content', type: 'richtext' },
    { key: 'image', label: 'Image', type: 'image' },
    { key: 'alt', label: 'Image description', type: 'text' },
    { key: 'path', label: 'Page path (set when adopted)', type: 'text' },
    { key: 'selector', label: 'Selector (set when adopted)', type: 'text' },
  ] },
];

export const DEMO_LOGIN = { email: 'demo@example.com', password: 'demo1234' };

// One statement for db.batch(): [sql, ...values].
const collectionRow = (c, created = now()) => ['INSERT OR IGNORE INTO collections (slug, name, url, fields, created_at) VALUES (?, ?, ?, ?, ?)', c.slug, c.name, c.url, JSON.stringify(c.fields), created];
export const builtinRows = () => BUILTIN.map((c, i) => collectionRow(c, `2000-01-0${i + 1}`)); // dated so they always list first, in this order

export const seedBuiltin = (db) => db.batch(builtinRows());

// Wipes all content and puts the sample site back. Sessions are kept, so open demo tabs keep working.
export async function seedDemo(db, media, resetAt) {
  for (const m of await db.all('SELECT key FROM media')) await media.del(m.key);
  // Everything below is collected first and sent as one batch, which keeps the number of database calls small.
  const todo = ['entries', 'suggestions', 'revisions', 'forms', 'submissions', 'redirects', 'tokens', 'media', 'collections', 'users'].map((t) => [`DELETE FROM ${t}`]);
  todo.push(...builtinRows(), collectionRow({ slug: 'team', name: 'Team', url: '', fields: [
    { key: 'role', label: 'Role', type: 'text' },
    { key: 'bio', label: 'Bio', type: 'textarea' },
  ] }));

  const t = now();
  const ids = {};
  const entry = (collection, slug, title, fields, status = 'published') => {
    ids[slug] = uid();
    todo.push(['INSERT INTO entries (id, collection, slug, title, status, data, seo, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ids[slug], collection, slug, title, status, JSON.stringify(fields), '{}', t, t, t]);
  };
  entry('pages', 'about', 'About us', { body: '<p>We are a small bakery on Mill Lane. We open at seven and close when the bread runs out.</p>' });
  entry('pages', 'visit', 'Visit', { body: '<p>12 Mill Lane. Tuesday to Sunday, 7 am to 2 pm.</p>' });
  entry('posts', 'sourdough-saturdays', 'Sourdough Saturdays are back', { excerpt: 'Fresh loaves every Saturday from 7 am.', body: '<p>After a long summer break, the big oven is on again. Come early, they go fast.</p>' });
  entry('posts', 'new-oat-loaf', 'Try the new oat loaf', { excerpt: 'Soft, a little sweet, and good for toast.', body: '<p>We have been testing this one for weeks. It is ready.</p>' });
  entry('posts', 'holiday-hours', 'Holiday opening hours', { excerpt: 'A draft that is not public yet.', body: '<p>To be confirmed.</p>' }, 'draft');
  entry('blocks', 'tagline', 'Front page tagline', { body: 'Bread worth getting up early for' });
  entry('team', 'mira', 'Mira', { role: 'Head baker', bio: 'Starts the ovens at four.' });
  entry('team', 'joe', 'Joe', { role: 'Front of shop', bio: 'Knows your order before you do.' });

  todo.push(['INSERT INTO suggestions (id, entry_id, patch, author, created_at) VALUES (?, ?, ?, ?, ?)', uid(), ids.visit,
    JSON.stringify({ fields: { body: '<p>12 Mill Lane. Tuesday to Sunday, 7 am to 3 pm.</p>' } }), 'Joe (share link)', t]);
  todo.push(['INSERT INTO forms (slug, name, fields, message, created_at) VALUES (?, ?, ?, ?, ?)', 'contact', 'Contact', JSON.stringify([
    { key: 'name', label: 'Your name', type: 'text', required: true },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'message', label: 'Message', type: 'textarea', required: true },
  ]), 'Thanks. We will get back to you soon.', t]);
  todo.push(['INSERT INTO redirects (path, target, code) VALUES (?, ?, ?)', '/old-about', '/try/', 301]);
  todo.push(['INSERT INTO users (id, email, pass, created_at) VALUES (?, ?, ?, ?)', 'demo', DEMO_LOGIN.email, await hashPassword(DEMO_LOGIN.password), t]);
  todo.push([`INSERT OR REPLACE INTO settings (key, value) VALUES ('site', ?)`, JSON.stringify({ name: 'Mill Lane Bakery', description: 'A sample site for trying TeenyXS.', mcp: true })]);
  todo.push([`INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_reset', ?)`, String(resetAt)]);
  await db.batch(todo);
}

// Version 3 stops helpers from storing a tag in plain text or in a title. This applies the same rule once to what an
// older version already stored: entries, their earlier versions and suggestions still waiting.
export async function tidyStored(db) {
  const rich = Object.fromEntries((await db.all('SELECT slug, fields FROM collections')).map((c) => [c.slug, [parse(c.fields, [])].flat().filter((f) => f?.type === 'richtext').map((f) => f.key)]));
  const tidy = (fields, collection) => { for (const k of Object.keys(fields || {})) if (typeof fields[k] === 'string' && !rich[collection]?.includes(k)) fields[k] = noTags(fields[k]); };
  const todo = [];
  for (const table of ['entries', 'revisions']) {
    const from = table === 'entries' ? 'entries t' : 'revisions t JOIN entries e ON e.id = t.entry_id';
    for (const r of await db.all(`SELECT t.id, t.title, t.data, ${table === 'entries' ? 't' : 'e'}.collection FROM ${from}`)) {
      const fields = parse(r.data, {});
      tidy(fields, r.collection);
      const next = [noTags(r.title), JSON.stringify(fields)];
      if (next[0] !== r.title || next[1] !== r.data) todo.push([`UPDATE ${table} SET title = ?, data = ? WHERE id = ?`, ...next, r.id]);
    }
  }
  for (const r of await db.all('SELECT t.id, t.patch, e.collection FROM suggestions t JOIN entries e ON e.id = t.entry_id')) {
    const patch = parse(r.patch, {});
    if (typeof patch.title === 'string') patch.title = noTags(patch.title);
    tidy(patch.fields, r.collection);
    if (JSON.stringify(patch) !== r.patch) todo.push(['UPDATE suggestions SET patch = ? WHERE id = ?', JSON.stringify(patch), r.id]);
  }
  if (todo.length) await db.batch(todo);
}
