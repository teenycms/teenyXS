// Reading and writing entries. Pages, posts, blocks and custom collections all go through here.

import { now, uid, slugify, parse, json, fail, safeHtml, noTags } from './util.js';
import { level, body, collections, entryUrl, notify, requireAdmin, taken, limited, addIfRoom, demoMax, demoFull } from './core.js';

const isLive = (r) => r.status === 'published' && r.published_at <= now();
const CODES = { lt: '<', gt: '>', amp: '&', quot: '"', nbsp: ' ' };
const plain = (html) => noTags(String(html ?? '').replace(/<[^<>]*>/g, ' ').replace(/&(lt|gt|amp|quot|nbsp|#\d+);/g, (_, k) => CODES[k] ?? String.fromCharCode(k.slice(1))).replace(/\s+/g, ' ').trim());
const deny = (auth) => fail(auth.scope === 'none' ? 401 : 403, 'You are not allowed to change this.');
const find = (c, col, slug) => c.db.get('SELECT * FROM entries WHERE collection = ? AND slug = ?', col.slug, slug);

function validDate(s) {
  const d = new Date(s);
  return s && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

// Keeps only the fields the collection defines and fixes their types.
// Only the owner and full API tokens are trusted with raw HTML. From anyone else (share links, suggest tokens, and
// everyone in demo mode, where the login is public) formatted text is cleaned and other text cannot hold a tag at all,
// so it stays harmless even if that field is shown as HTML one day.
function clean(c, col, input, trusted, old = {}) {
  const out = {};
  for (const f of col.fields) {
    if (!(f.key in input)) continue;
    // Where an adopted block sits on the page is the owner's call. A share link may change its words, not its place.
    if (!trusted && col.slug === 'blocks' && (f.key === 'path' || f.key === 'selector')) continue;
    const v = input[f.key];
    if (f.type === 'number') out[f.key] = v === '' || v == null ? null : Number(v) || 0;
    else if (f.type === 'boolean') out[f.key] = !!v;
    else {
      const s = String(v ?? '').slice(0, 200000);
      if (trusted && !c.env.demo) out[f.key] = s;
      else out[f.key] = f.type === 'richtext' ? safeHtml(s, old[f.key]) : noTags(s);
    }
  }
  return out;
}

const titled = (c, auth, text) => { const t = String(text ?? '').trim().slice(0, 200); return auth.trusted && !c.env.demo ? t : noTags(t); };

// Suggest tokens and suggest links are handed to helpers and AI tools. Each gets a steady pace, so one cannot flood the site.
async function paced(c, auth) {
  if (auth.id && auth.scope === 'suggest' && await limited(c.db, `suggest:${auth.id}`, 60, 600)) fail(429, 'This token has made 60 changes in 10 minutes. Wait a little and carry on.');
}
// How much one save may hold: little in the demo, a fair amount from helpers, and no extra limit for the owner.
function fits(c, auth, text) {
  const max = c.env.demo ? 50000 : auth.trusted ? Infinity : 300000;
  if (text.length > max) fail(413, `One save can hold about ${max / 1000},000 characters here.`);
}

const cleanSeo = (s) => ({
  title: noTags(s.title).slice(0, 200), description: noTags(s.description).slice(0, 500),
  image: noTags(s.image).slice(0, 500), noindex: !!s.noindex,
});

function shape(c, col, r, pick) {
  let fields = parse(r.data, {});
  if (pick) fields = Object.fromEntries(pick.filter((k) => k in fields).map((k) => [k, fields[k]]));
  return {
    id: r.id, collection: r.collection, slug: r.slug, title: r.title, status: r.status, url: entryUrl(c, col, r.slug),
    published_at: r.published_at, created_at: r.created_at, updated_at: r.updated_at, fields, seo: parse(r.seo, {}),
  };
}

// Ready-made SEO values and JSON-LD, so a frontend can drop them into its <head>.
function withMeta(c, col, e) {
  const description = e.seo.description || plain(e.fields.excerpt || e.fields.body).slice(0, 160);
  const image = e.seo.image || e.fields.image || undefined;
  const meta = { title: e.seo.title || `${e.title} | ${c.site.name}`, description, image, canonical: e.url || undefined, noindex: !!e.seo.noindex };
  const jsonld = {
    '@context': 'https://schema.org', '@type': col.slug === 'posts' ? 'BlogPosting' : 'WebPage',
    [col.slug === 'posts' ? 'headline' : 'name']: e.title, description, image, url: e.url || undefined,
    datePublished: e.published_at, dateModified: e.updated_at, publisher: { '@type': 'Organization', name: c.site.name },
  };
  return { ...e, meta, jsonld };
}

export async function listEntries(c, col, auth) {
  const q = c.url.searchParams;
  const where = ['collection = ?'];
  const args = [col.slug];
  const status = level(auth, col.slug) >= 1 ? q.get('status') || 'published' : 'published';
  if (status === 'published') { where.push(`status = 'published' AND published_at <= ?`); args.push(now()); }
  else if (status !== 'all') { where.push('status = ?'); args.push(status); }
  let filters = 0;
  for (const [k, v] of q) {
    const field = k.match(/^filter\[(\w+)\]$/)?.[1];
    if (field && ++filters > 5) fail(400, 'Use at most 5 filters in one request.');
    if (field) { where.push(`CAST(json_extract(data, '$.' || ?) AS TEXT) = ?`); args.push(field, v); }
  }
  if (q.get('q')) {
    // % and _ mean "anything" to the database, so they are escaped to be searched for as typed.
    const like = `%${q.get('q').replace(/[\\%_]/g, '\\$&')}%`;
    where.push(`(title LIKE ? ESCAPE '\\' OR data LIKE ? ESCAPE '\\')`);
    args.push(like, like);
  }

  const sort = q.get('sort') || '-published_at';
  const key = ['title', 'published_at', 'created_at', 'updated_at'].find((k) => k === sort.replace(/^-/, '')) || 'published_at';
  const limit = Math.min(Math.max(parseInt(q.get('limit'), 10) || 20, 1), 100);
  const offset = Math.max(parseInt(q.get('offset'), 10) || 0, 0);
  const sql = where.join(' AND ');
  const { n: total } = await c.db.get(`SELECT COUNT(*) AS n FROM entries WHERE ${sql}`, ...args);
  const rows = await c.db.all(`SELECT * FROM entries WHERE ${sql} ORDER BY ${key} ${sort.startsWith('-') ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`, ...args, limit, offset);
  const pick = q.get('fields')?.split(',');
  return json({ items: rows.map((r) => shape(c, col, r, pick)), total, limit, offset });
}

export async function getEntry(c, col, slug, auth) {
  const row = await find(c, col, slug);
  if (!row || (!isLive(row) && level(auth, col.slug, slug, row.id) < 1)) fail(404, 'Not found.');
  return json(withMeta(c, col, shape(c, col, row)));
}

export async function createEntry(c, col, auth) {
  const lvl = level(auth, col.slug);
  if (lvl < 2 || auth.kind === 'share') deny(auth);
  const b = await body(c);
  const title = titled(c, auth, b.title);
  const slug = slugify(b.slug || title.replace(/<[^>]*>/g, ' '));
  if (!title || !slug) fail(400, 'Give it a title.');
  if (b.fields != null && (typeof b.fields !== 'object' || Array.isArray(b.fields))) fail(400, 'Send "fields" as an object, like { "body": "..." }.');
  const used = `The slug "${slug}" is already used in ${col.name}. Pick another name.`;
  if (await find(c, col, slug)) fail(409, used);
  await paced(c, auth);
  const t = now();
  const row = {
    id: uid(), collection: col.slug, slug, title,
    // Only full write access can publish. Suggest tokens (the default for AI tools) always create drafts.
    status: lvl === 3 && b.status === 'published' ? 'published' : 'draft',
    data: JSON.stringify(clean(c, col, b.fields || {}, auth.trusted)), seo: JSON.stringify(cleanSeo(b.seo || {})),
    published_at: validDate(b.published_at) || t, created_at: t, updated_at: t,
  };
  fits(c, auth, row.data);
  if (!(await addIfRoom(c.db, 'entries', row, demoMax(c, 200)).catch(taken(used)))) demoFull('200 entries');
  if (isLive(row)) notify(c, 'entry.published', { collection: col.slug, slug });
  return json(shape(c, col, row), 201);
}

// "author" is whoever made the change. When the title or content changes, the old version is kept so it can be restored.
// patch.data replaces every field at once (used by restore). patch.fields changes only the fields it names.
export async function applyPatch(c, row, patch, author) {
  const next = {
    ...row, ...patch, updated_at: now(),
    data: patch.data ?? JSON.stringify({ ...parse(row.data, {}), ...patch.fields }),
    seo: patch.seo ? JSON.stringify(patch.seo) : row.seo,
  };
  fits(c, { trusted: true }, next.data);
  // The save only lands if nobody else changed the entry since it was read. Otherwise one of the two changes would be lost.
  const saved = await c.db.get('UPDATE entries SET slug = ?, title = ?, status = ?, data = ?, seo = ?, published_at = ?, updated_at = ? WHERE id = ? AND updated_at = ? RETURNING id',
    next.slug, next.title, next.status, next.data, next.seo, next.published_at, next.updated_at, row.id, row.updated_at).catch(taken(`The slug "${next.slug}" is already used.`));
  if (!saved) fail(409, 'Someone else changed this at the same moment. Reload it and try again.');
  if (next.title !== row.title || next.data !== row.data) {
    await c.db.batch([
      ['INSERT INTO revisions (id, entry_id, title, data, author, created_at) VALUES (?, ?, ?, ?, ?, ?)', uid(), row.id, row.title, row.data, author, next.updated_at],
      ['DELETE FROM revisions WHERE entry_id = ? AND id NOT IN (SELECT id FROM revisions WHERE entry_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 10)', row.id, row.id],
    ]);
  }
  return next;
}

export async function updateEntry(c, col, slug, auth) {
  const row = await find(c, col, slug);
  const lvl = level(auth, col.slug, slug, row?.id);
  if (!row || (!isLive(row) && lvl < 1)) fail(404, 'Not found.');
  if (lvl < 2) deny(auth);
  const b = await body(c);
  const patch = {};
  if (typeof b.title === 'string' && b.title.trim()) patch.title = titled(c, auth, b.title);
  if (b.fields && typeof b.fields === 'object') patch.fields = clean(c, col, b.fields, auth.trusted, parse(row.data, {}));
  await paced(c, auth);
  fits(c, auth, JSON.stringify(patch));

  // Without write access the change waits for the owner. The one exception: an API token may keep working on a draft.
  if (lvl < 3 && !(row.status === 'draft' && auth.kind === 'api')) {
    if (!patch.title && !Object.keys(patch.fields || {}).length) fail(400, 'There is nothing to change.');
    const waiting = { id: uid(), entry_id: row.id, patch: JSON.stringify(patch), author: auth.name, created_at: now() };
    if (!(await addIfRoom(c.db, 'suggestions', waiting, 20, 'WHERE entry_id = ?', row.id))) fail(429, 'This already has 20 suggestions waiting. The owner needs to go through them first.');
    notify(c, 'suggestion.created', { collection: col.slug, slug, author: auth.name });
    return json({ suggested: true, message: 'Sent to the site owner for approval.' }, 202);
  }
  if (lvl === 3 && auth.kind !== 'share') {
    const newSlug = slugify(b.slug);
    if (newSlug && newSlug !== row.slug) {
      if (await find(c, col, newSlug)) fail(409, `The slug "${newSlug}" is already used in ${col.name}.`);
      patch.slug = newSlug;
    }
    if (['draft', 'published'].includes(b.status)) patch.status = b.status;
    if (validDate(b.published_at)) patch.published_at = validDate(b.published_at);
    if (b.seo && typeof b.seo === 'object') patch.seo = cleanSeo(b.seo);
  }
  const next = await applyPatch(c, row, patch, auth.name);
  // The name kept on a link is only for the list in the dashboard, and for an older copy of the app still running.
  if (next.slug !== row.slug) await c.db.run('UPDATE tokens SET slug = ? WHERE entry_id = ?', next.slug, row.id);
  if (isLive(next)) notify(c, 'entry.updated', { collection: col.slug, slug: next.slug });
  return json(shape(c, col, next));
}

// The last 10 versions of an entry. POST with an id puts that version back (and keeps the current one in the history).
export async function revisionsRoute(c, col, slug, auth, id) {
  requireAdmin(auth);
  const row = await find(c, col, slug);
  if (!row) fail(404, 'Not found.');
  if (c.m === 'GET') {
    const rows = await c.db.all('SELECT id, title, data, author, created_at FROM revisions WHERE entry_id = ? ORDER BY created_at DESC, rowid DESC', row.id);
    return json({ items: rows.map((r) => ({ id: r.id, title: r.title, author: r.author, created_at: r.created_at, preview: plain(Object.values(parse(r.data, {})).join(' ')).slice(0, 200) })) });
  }
  const old = c.m === 'POST' && id ? await c.db.get('SELECT * FROM revisions WHERE id = ? AND entry_id = ?', id, row.id) : null;
  if (!old) fail(404, 'That version no longer exists.');
  const next = await applyPatch(c, row, { title: old.title, data: old.data }, 'Owner (restore)');
  if (isLive(next)) notify(c, 'entry.updated', { collection: col.slug, slug });
  return json(shape(c, col, next));
}

export async function deleteEntry(c, col, slug, auth) {
  if (level(auth, col.slug, slug) < 3 || auth.kind === 'share') deny(auth);
  const row = await find(c, col, slug);
  if (!row) fail(404, 'Not found.');
  await c.db.batch([...['suggestions', 'revisions'].map((t) => [`DELETE FROM ${t} WHERE entry_id = ?`, row.id]), ['DELETE FROM entries WHERE id = ?', row.id], ['DELETE FROM tokens WHERE entry_id = ?', row.id]]);
  notify(c, 'entry.deleted', { collection: col.slug, slug });
  return json({ ok: true });
}

// One call that gives the embed script everything a page needs: the tagged entries plus any blocks adopted on that path.
export async function embed(c) {
  const q = c.url.searchParams;
  const path = q.get('path') || '';
  const refs = (q.get('refs') || '').split(',').map((r) => r.split('/')).filter((r) => r.length === 2).slice(0, 40);
  const where = [...refs.map(() => '(collection = ? AND slug = ?)'), `(collection = 'blocks' AND json_extract(data, '$.path') = ?)`];
  const rows = await c.db.all(`SELECT * FROM entries WHERE status = 'published' AND published_at <= ? AND (${where.join(' OR ')})`, now(), ...refs.flat(), path);
  const entries = {};
  const adopted = [];
  for (const r of rows) {
    const fields = parse(r.data, {});
    const ref = `${r.collection}/${r.slug}`;
    entries[ref] = { title: r.title, fields };
    if (r.collection === 'blocks' && fields.selector && fields.path === path) adopted.push({ ref, selector: fields.selector });
  }
  // Tells the script which fields hold HTML. Everything else is inserted as plain text.
  const html = Object.fromEntries((await collections(c)).map((col) => [col.slug, col.fields.filter((f) => f.type === 'richtext').map((f) => f.key)]));
  return json({ entries, adopted, html });
}
