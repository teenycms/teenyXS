// End-to-end checks for the whole API. Run with: npm test
// Every test site is a fresh in-memory database, so nothing here touches real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

let count = 0;
const J = { 'content-type': 'application/json' };
const OWNER = { email: 'owner@example.com', password: 'correct-horse' };

// Starts a separate TeenyXS on its own empty database and returns helpers for talking to it.
async function site(extra = {}, origin = 'https://cms.test') {
  const s = { headers: {} };
  const sq = new DatabaseSync(':memory:');
  const db = {
    all: async (sql, ...p) => sq.prepare(sql).all(...p),
    get: async (sql, ...p) => sq.prepare(sql).get(...p) ?? null,
    run: async (sql, ...p) => { sq.prepare(sql).run(...p); },
    init: async (list) => { for (const sql of list) sq.exec(sql); },
    batch: async (list) => {
      sq.exec('BEGIN');
      try { for (const [sql, ...p] of list) sq.prepare(sql).run(...p); sq.exec('COMMIT'); } catch (e) { sq.exec('ROLLBACK'); throw e; }
    },
  };
  s.db = db;
  const { handle } = await import(`../src/app.js?site=${++count}`); // a new copy, so sites do not share state
  const env = { db, ip: `10.0.0.${count}`, defer: (p) => { s.background = p; }, ...extra };
  // call('/api/v1/pages') is a GET; pass a body for POST, or { method, body, headers } for anything else.
  s.raw = (path, opt = {}) => handle(new Request(origin + path, opt), env);
  s.call = async (path, opt = {}) => {
    const body = opt.body === undefined ? undefined : opt.body instanceof Uint8Array ? opt.body : JSON.stringify(opt.body);
    const res = await s.raw(path, { method: opt.method || (body ? 'POST' : 'GET'), body, headers: { ...(body && !(opt.body instanceof Uint8Array) ? J : {}), ...(opt.anon ? {} : s.headers), ...opt.headers } });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.text() };
  };
  s.signIn = async (path, body) => {
    const res = await s.call(path, { body, anon: true });
    if (res.status !== 200) return res;
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const me = await s.call('/api/v1/me', { anon: true, headers: { cookie } });
    s.headers = { cookie, 'x-csrf': me.data.csrf };
    return res;
  };
  s.bearer = (token) => ({ anon: true, headers: { authorization: `Bearer ${token}` } });
  if (!extra.demo && !extra.empty) await s.signIn('/api/v1/auth/setup', OWNER);
  return s;
}

const page = (s, title, fields = { body: `<p>${title}</p>` }, status = 'published') => s.call('/api/v1/pages', { body: { title, status, fields } });

test('setup, login and sessions', async () => {
  const s = await site({ empty: true });
  assert.equal((await s.call('/api/v1/me')).data.setup, true);
  assert.equal((await s.call('/api/v1/auth/setup', { body: { email: 'a@example.com', password: 'short' } })).status, 400);
  assert.equal((await s.signIn('/api/v1/auth/setup', OWNER)).status, 200);
  assert.equal((await s.call('/api/v1/me')).data.admin, true);
  assert.equal((await s.call('/api/v1/auth/setup', { body: OWNER, anon: true })).status, 409, 'setup works only once');
  assert.equal((await s.call('/api/v1/auth/login', { body: { ...OWNER, password: 'nope' }, anon: true })).status, 401);
  // A cookie without the CSRF header must not be able to write.
  assert.equal((await s.call('/api/v1/pages', { body: { title: 'X' }, anon: true, headers: { cookie: s.headers.cookie } })).status, 401);
  for (let i = 0; i < 8; i++) await s.call('/api/v1/auth/login', { body: { ...OWNER, password: 'nope' }, anon: true });
  assert.equal((await s.call('/api/v1/auth/login', { body: OWNER, anon: true })).status, 429, 'login is rate limited');
});

test('setup key', async () => {
  const s = await site({ empty: true, setupKey: 'open-sesame' });
  assert.equal((await s.call('/api/v1/auth/setup', { body: OWNER })).status, 403);
  assert.equal((await s.call('/api/v1/auth/setup', { body: { ...OWNER, key: 'open-sesame' } })).status, 200);
});

test('entries: create, read, search, page, change, delete', async () => {
  const s = await site();
  assert.equal((await page(s, 'About us')).status, 201);
  assert.equal((await page(s, 'About us')).status, 409, 'same slug twice');
  await page(s, 'Secret plans', { body: '<p>soon</p>' }, 'draft');
  for (let i = 1; i <= 5; i++) await page(s, `Bread ${i}`, { body: `<p>loaf number ${i}</p>` });

  assert.equal((await s.call('/api/v1/pages/secret-plans', { anon: true })).status, 404, 'drafts are hidden from the public');
  assert.equal((await s.call('/api/v1/pages/secret-plans')).status, 200);
  const one = (await s.call('/api/v1/pages/about-us', { anon: true })).data;
  assert.equal(one.meta.title, 'About us | My site');
  assert.ok(one.jsonld);

  assert.equal((await s.call('/api/v1/pages', { anon: true })).data.total, 6);
  assert.equal((await s.call('/api/v1/pages?status=all')).data.total, 7);
  assert.equal((await s.call('/api/v1/pages?q=loaf', { anon: true })).data.total, 5);
  const second = (await s.call('/api/v1/pages?q=loaf&limit=2&offset=2&sort=title', { anon: true })).data;
  assert.deepEqual(second.items.map((e) => e.title), ['Bread 3', 'Bread 4']);
  assert.deepEqual((await s.call('/api/v1/pages?fields=_&limit=1', { anon: true })).data.items[0].fields, {});

  const changed = await s.call('/api/v1/pages/about-us', { method: 'PATCH', body: { slug: 'about', fields: { body: '<p>New</p>', nope: 'x' } } });
  assert.equal(changed.data.slug, 'about');
  assert.equal(changed.data.fields.nope, undefined, 'unknown fields are dropped');
  assert.equal((await s.call('/api/v1/pages/about', { method: 'DELETE' })).status, 200);
  assert.equal((await s.call('/api/v1/pages/about', { anon: true })).status, 404);
});

test('public reads are cached for a minute, private ones never', async () => {
  const s = await site();
  await page(s, 'Home');
  const open = await s.call('/api/v1/pages/home', { anon: true });
  assert.equal(open.headers.get('cache-control'), 'public, max-age=60');
  assert.match(open.headers.get('vary'), /authorization/);
  assert.equal((await s.call('/api/v1/pages/home')).headers.get('cache-control'), 'no-store');
  assert.equal((await s.call('/api/v1/me', { anon: true })).headers.get('cache-control'), 'no-store');
  assert.equal((await s.call('/api/v1/pages/missing', { anon: true })).headers.get('cache-control'), 'no-store');
});

test('earlier versions: kept, capped at 10, restored', async () => {
  const s = await site();
  await page(s, 'Hours', { body: 'v0' });
  const edit = (body) => s.call('/api/v1/pages/hours', { method: 'PATCH', body });
  await edit({ fields: { body: 'v1' } });
  await edit({ status: 'draft' }); // not a content change, so no new version
  let list = (await s.call('/api/v1/pages/hours/revisions')).data.items;
  assert.equal(list.length, 1);
  assert.equal(list[0].preview, 'v0');
  assert.equal(list[0].author, 'Owner');

  for (let i = 2; i <= 13; i++) await edit({ fields: { body: `v${i}` } });
  list = (await s.call('/api/v1/pages/hours/revisions')).data.items;
  assert.equal(list.length, 10);

  const oldest = list.at(-1);
  const back = await s.call(`/api/v1/pages/hours/revisions/${oldest.id}`, { method: 'POST' });
  assert.equal(back.data.fields.body, oldest.preview);
  assert.equal((await s.call('/api/v1/pages/hours/revisions')).data.items[0].preview, 'v13', 'the replaced version is kept, so a restore can be undone');
  assert.equal((await s.call('/api/v1/pages/hours/revisions', { anon: true })).status, 401);
  assert.equal((await s.call('/api/v1/pages/hours/revisions/nope', { method: 'POST' })).status, 404);
});

test('tokens, share links and suggestions', async () => {
  const s = await site();
  await page(s, 'Visit', { body: '<p>Open 7 to 2</p>' });
  await page(s, 'Other');
  const suggest = (await s.call('/api/v1/tokens', { body: { name: 'AI', scope: 'suggest' } })).data.token;
  const share = (await s.call('/api/v1/tokens', { body: { kind: 'share', name: 'Joe', collection: 'pages', slug: 'visit', scope: 'suggest', days: 3, page: 'https://www.example.com/visit' } })).data;
  assert.match(share.link, /#teeny=txs_/);
  const joe = s.bearer(share.link.split('teeny=')[1]);

  // Joe's link covers one page, suggests only, and his HTML is cleaned.
  const dirty = '<p onclick="x()">Open 7 to 3 <a href="javascript:x()">bad</a> <a href="https://ok.example">ok</a><script>x()</script></p>';
  const sent = await s.call('/api/v1/pages/visit', { ...joe, method: 'PATCH', body: { fields: { body: dirty } } });
  assert.equal(sent.status, 202);
  assert.equal(sent.data.suggested, true);
  assert.equal((await s.call('/api/v1/pages/other', { ...joe, method: 'PATCH', body: { fields: { body: 'x' } } })).status, 403);
  assert.equal((await s.call('/api/v1/pages', { ...joe, body: { title: 'New' } })).status, 403);
  assert.equal((await s.call('/api/v1/pages/visit', { anon: true })).data.fields.body, '<p>Open 7 to 2</p>', 'nothing is live yet');

  // A suggest token makes drafts, may edit its own draft, and cannot delete or see settings.
  const ai = s.bearer(suggest);
  const draft = await s.call('/api/v1/posts', { ...ai, body: { title: 'Drafted', status: 'published' } });
  assert.equal(draft.data.status, 'draft');
  assert.equal((await s.call('/api/v1/posts/drafted', { ...ai, method: 'PATCH', body: { title: 'Drafted again' } })).status, 200);
  assert.equal((await s.call('/api/v1/posts/drafted', { ...ai, method: 'DELETE' })).status, 403);
  assert.equal((await s.call('/api/v1/settings', ai)).status, 403);
  assert.equal((await s.call('/api/v1/pages', s.bearer('txs_wrong'))).status, 401);

  const waiting = (await s.call('/api/v1/suggestions')).data.items;
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].author, 'Joe (share link)');
  await s.call(`/api/v1/suggestions/${waiting[0].id}`, { body: { action: 'approve' } });
  const live = (await s.call('/api/v1/pages/visit', { anon: true })).data.fields.body;
  assert.ok(live.includes('Open 7 to 3') && live.includes('href="https://ok.example"'));
  assert.ok(!/<[^>]*(onclick|javascript:)|<script/i.test(live), live); // the bad parts survive only as harmless escaped text
  assert.equal((await s.call('/api/v1/pages/visit/revisions')).data.items[0].author, 'Joe (share link)');
});

test('collections and fields', async () => {
  const s = await site();
  const made = await s.call('/api/v1/collections', { body: { name: 'Events', url: '/events/{slug}', fields: [{ label: 'Seats', type: 'number' }, { label: 'Day', type: 'date' }] } });
  assert.equal(made.data.slug, 'events');
  assert.equal((await s.call('/api/v1/collections', { body: { name: 'Settings' } })).status, 400, 'reserved name');
  assert.equal((await s.call('/api/v1/collections', { body: { name: 'Backup' } })).status, 400, 'reserved name');
  const e = await s.call('/api/v1/events', { body: { title: 'Bake day', status: 'published', fields: { seats: '12', day: '2027-01-05' } } });
  assert.equal(e.data.fields.seats, 12);
  assert.equal(e.data.url, 'https://cms.test/events/bake-day');
  assert.equal((await s.call('/api/v1/events?filter[seats]=12', { anon: true })).data.total, 1);
  await s.call('/api/v1/events/bake-day', { method: 'PATCH', body: { fields: { seats: 20 } } });
  assert.equal((await s.call('/api/v1/collections/events', { method: 'DELETE' })).status, 200);
  assert.equal((await s.call('/api/v1/events', { anon: true })).status, 404);
  assert.equal((await s.call('/api/v1/collections/pages', { method: 'DELETE' })).status, 400, 'built-in collections stay');
});

test('forms', async () => {
  const s = await site();
  await s.call('/api/v1/forms', { body: { name: 'Contact', fields: [{ label: 'Email', type: 'email', required: true }, { label: 'Message', type: 'textarea' }] } });
  const send = (body, opt) => s.call('/api/v1/forms/contact', { body, anon: true, ...opt });
  assert.equal((await send({ email: 'not-an-email', _elapsed: 5000 })).status, 400);
  assert.equal((await send({ email: 'a@example.com', message: 'Hi', _elapsed: 5000 })).status, 201);
  assert.equal((await send({ email: 'bot@example.com', website: 'spam', _elapsed: 5000 })).status, 200, 'bots get a fake OK');
  const text = await s.raw('/api/v1/forms/contact', { method: 'POST', body: '{"email":"a@example.com"}', headers: { 'content-type': 'text/plain' } });
  assert.equal(text.status, 415, 'plain HTML forms from other sites are refused');
  const inbox = (await s.call('/api/v1/forms/contact/submissions')).data.items;
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].data.message, 'Hi');
  assert.equal((await s.call('/api/v1/forms/contact/submissions', { anon: true })).status, 401);
});

test('media', async () => {
  const s = await site();
  const up = await s.call('/api/v1/media?name=Logo%20one.png', { body: new Uint8Array([1, 2, 3, 250]), headers: { 'content-type': 'image/png' } });
  assert.equal(up.status, 201);
  const got = await s.raw(`/media/${up.data.key}`);
  assert.deepEqual([...new Uint8Array(await got.arrayBuffer())], [1, 2, 3, 250]);
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await s.call('/api/v1/media?name=x.html', { body: new Uint8Array([60]), headers: { 'content-type': 'text/html' } })).status, 415);
  assert.equal((await s.call('/api/v1/media?name=x.png', { body: new Uint8Array([1]), anon: true, headers: { 'content-type': 'image/png' } })).status, 401);
  assert.equal((await s.call(`/api/v1/media/${up.data.key}`, { method: 'DELETE' })).status, 200);
  assert.equal((await s.raw(`/media/${up.data.key}`)).status, 404);
});

test('backup and restore, also onto another address', async () => {
  const a = await site();
  const file = (await a.call('/api/v1/media?name=pic.png', { body: new Uint8Array([9, 8, 7]), headers: { 'content-type': 'image/png' } })).data;
  await page(a, 'Home', { body: `<p><img src="${file.url}"></p>` });
  await a.call('/api/v1/collections', { body: { name: 'Team', fields: [{ label: 'Role', type: 'text' }] } });
  await a.call('/api/v1/team', { body: { title: 'Mira', status: 'published', fields: { role: 'Baker' } } });
  await a.call('/api/v1/forms', { body: { name: 'Contact', fields: [{ label: 'Email', type: 'email' }] } });
  await a.call('/api/v1/forms/contact', { body: { email: 'a@example.com', _elapsed: 5000 }, anon: true });
  await a.call('/api/v1/redirects', { body: { path: '/old', target: '/new', code: 301 } });
  await a.call('/api/v1/settings', { method: 'PUT', body: { name: 'Mill Lane' } });

  assert.equal((await a.call('/api/v1/backup', { anon: true })).status, 401);
  const backup = (await a.call('/api/v1/backup')).data;
  assert.equal(backup.entries.length, 2);
  assert.deepEqual(backup.skipped, []);
  assert.ok(!JSON.stringify(backup).includes('pbkdf2'), 'no password hashes in a backup');

  const b = await site({}, 'https://other.test');
  await page(b, 'Will be replaced');
  assert.equal((await b.call('/api/v1/backup', { body: { hello: 1 } })).status, 400);
  // A doctored backup must not be able to write files outside the uploads area or of a type uploads refuse.
  const evil = { ...backup, media: [...backup.media, { key: '../../evil.png', name: 'x', type: 'image/png', size: 1 }, { key: 'x.html', name: 'x', type: 'text/html', size: 1 }], files: { ...backup.files, '../../evil.png': 'AA==', 'x.html': 'AA==' } };
  const done = await b.call('/api/v1/backup', { body: evil });
  assert.deepEqual(done.data, { ok: true, entries: 2, files: 1 });

  assert.equal((await b.call('/api/v1/pages/will-be-replaced')).status, 404);
  assert.equal((await b.call('/api/v1/team/mira', { anon: true })).data.fields.role, 'Baker');
  const home = (await b.call('/api/v1/pages/home', { anon: true })).data.fields.body;
  assert.ok(home.includes(`https://other.test/media/${file.key}`), 'file addresses follow the move');
  assert.deepEqual([...new Uint8Array(await (await b.raw(`/media/${file.key}`)).arrayBuffer())], [9, 8, 7]);
  assert.equal((await b.call('/api/v1/forms/contact/submissions')).data.items.length, 1);
  assert.equal((await b.raw('/old')).status, 301);
  assert.equal((await b.call('/api/v1/settings')).data.name, 'Mill Lane');
  assert.equal((await b.call('/api/v1/me')).data.admin, true, 'the owner of the new site stays logged in');
  assert.equal((await b.call('/api/v1/collections')).data.items.filter((c) => ['pages', 'posts', 'blocks'].includes(c.slug)).length, 3);
});

test('a damaged or failing restore changes nothing', async () => {
  const s = await site();
  await page(s, 'Keep me');
  const good = (await s.call('/api/v1/backup')).data;
  const keeps = async () => assert.equal((await s.call('/api/v1/pages/keep-me', { anon: true })).status, 200);

  assert.equal((await s.call('/api/v1/backup', { body: { ...good, entries: [null] } })).status, 400, 'a row that is not a row');
  await keeps();
  assert.equal((await s.call('/api/v1/backup', { body: { ...good, entries: [{ title: 'no id' }] } })).status, 400, 'a row without its key');
  await keeps();
  // If the database refuses a statement halfway, the deletes that came before it are undone.
  await assert.rejects(s.db.batch([['DELETE FROM entries'], ['INSERT INTO no_such_table VALUES (1)']]));
  await keeps();

  // Addresses in a backup get the same checks as in the dashboard.
  const odd = { ...good, redirects: [{ path: '/a', target: '//evil.example', code: 301 }, { path: '/b', target: '/c', code: 999 }], site: { ...good.site, url: 'javascript:alert(1)', name: 'Renamed' } };
  assert.equal((await s.call('/api/v1/backup', { body: odd })).status, 200);
  assert.deepEqual((await s.call('/api/v1/redirects')).data.items, [{ path: '/b', target: '/c', code: 301 }]);
  const settings = (await s.call('/api/v1/settings')).data;
  assert.equal(settings.name, 'Renamed');
  assert.equal(settings.url, '');
});

test('webhook goes out with and without a signing secret', async (t) => {
  const s = await site();
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, opt) => { sent.push({ url, ...opt }); return new Response('ok'); });
  await s.call('/api/v1/settings', { method: 'PUT', body: { webhook_url: 'https://hooks.example/x' } });
  await page(s, 'One');
  await s.background;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].headers['x-teenyxs-event'], 'entry.published');
  assert.equal(sent[0].headers['x-teenyxs-signature'], undefined);

  await s.call('/api/v1/settings', { method: 'PUT', body: { webhook_secret: 'shh' } });
  await page(s, 'Two');
  await s.background;
  assert.match(sent[1].headers['x-teenyxs-signature'], /^sha256=[0-9a-f]{64}$/);
});

test('limits still work when the host passes on no visitor address', async () => {
  const s = await site({ ip: '' });
  const bad = () => s.call('/api/v1/auth/login', { body: { ...OWNER, password: 'nope' }, anon: true });
  for (let i = 0; i < 20; i++) assert.equal((await bad()).status, 401, 'a shared counter gets more room than 8 tries');
  for (let i = 0; i < 60; i++) await bad();
  assert.equal((await bad()).status, 429);
});

test('fixes from the first real deploy', async () => {
  const s = await site();
  // search treats % and _ as plain characters
  await page(s, 'Fifty percent', { body: '<p>50% off</p>' });
  await page(s, 'Plain');
  assert.equal((await s.call('/api/v1/pages?q=%25')).data.total, 1);
  assert.equal((await s.call('/api/v1/pages?q=_')).data.total, 0);
  // tags in a title stay out of the slug
  assert.equal((await page(s, 'Big <b>news</b> today')).data.slug, 'big-news-today');
  // redirects cannot start from an address TeenyXS answers itself
  for (const path of ['/admin', '/admin/x', '/api/v1', '/embed.js', '/', '/try/']) assert.equal((await s.call('/api/v1/redirects', { body: { path, target: '/x' } })).status, 400, path);
  assert.equal((await s.call('/api/v1/redirects', { body: { path: '/administrator', target: '/x' } })).status, 201);
  // a browser gets a readable page for an unknown address, a program still gets JSON
  const html = await s.raw('/blog/nope', { headers: { accept: 'text/html,*/*' } });
  assert.equal(html.status, 404);
  assert.match(html.headers.get('content-type'), /text\/html/);
  assert.match((await s.raw('/blog/nope')).headers.get('content-type'), /json/);

  // untrusted HTML keeps one of the three picture widths and nothing else
  const link = (await s.call('/api/v1/tokens', { body: { kind: 'share', name: 'Sam', collection: 'pages', slug: 'plain', scope: 'write' } })).data.token;
  const sent = '<img src="https://a.example/p.jpg" style="width: 66%;"><img src="/q.jpg" style="width:66%;position:fixed"><img src="/r.jpg" style="width:40%" onerror="x()">';
  const body = (await s.call('/api/v1/pages/plain', { method: 'PATCH', body: { fields: { body: sent } }, ...s.bearer(link) })).data.fields.body;
  assert.equal(body, '<img src="https://a.example/p.jpg" alt="" style="width:66%"><img src="/q.jpg" alt=""><img src="/r.jpg" alt="">');

  // a backup carries earlier versions, and an older backup without them still restores
  await s.call('/api/v1/pages/plain', { method: 'PATCH', body: { fields: { body: '<p>second</p>' } } });
  const before = (await s.call('/api/v1/pages/plain/revisions')).data.items.length;
  assert.ok(before >= 1);
  const backup = (await s.call('/api/v1/backup')).data;
  assert.equal(backup.revisions.length >= before, true);
  assert.equal((await s.call('/api/v1/backup', { body: backup })).status, 200);
  assert.equal((await s.call('/api/v1/pages/plain/revisions')).data.items.length, before);
  const { revisions, ...old } = backup;
  assert.equal((await s.call('/api/v1/backup', { body: old })).status, 200);
  assert.equal((await s.call('/api/v1/pages/plain/revisions')).data.items.length, 0);
});

test('two-factor login', async () => {
  const { totpCode } = await import('../src/util.js');
  assert.equal(await totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082', 'matches the published test value');
  const s = await site();
  const step = () => Math.floor(Date.now() / 30000);
  const login = (extra) => s.call('/api/v1/auth/login', { body: { ...OWNER, ...extra }, anon: true });
  assert.equal((await s.call('/api/v1/me')).data.twoFactor, false);
  assert.equal((await s.call('/api/v1/me', { anon: true })).data.twoFactor, undefined, 'strangers are not told');
  assert.equal((await s.call('/api/v1/auth/twofactor', { body: { step: 'start', password: 'nope' } })).status, 403);
  assert.equal((await s.call('/api/v1/auth/twofactor', { body: { step: 'start', password: OWNER.password }, anon: true })).status, 401);
  const { secret, link } = (await s.call('/api/v1/auth/twofactor', { body: { step: 'start', password: OWNER.password } })).data;
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.ok(link.startsWith('otpauth://totp/TeenyXS:') && link.includes(secret));
  assert.equal((await login()).status, 200, 'not on until it is confirmed');
  assert.equal((await s.call('/api/v1/auth/twofactor', { body: { step: 'confirm', code: '000000' } })).status, 400);
  assert.equal((await s.call('/api/v1/auth/twofactor', { body: { step: 'confirm', code: await totpCode(secret, step() - 1) } })).status, 200);
  assert.equal((await s.call('/api/v1/me')).data.twoFactor, true);

  const noCode = await login();
  assert.equal(noCode.status, 401);
  assert.equal(noCode.data.twoFactor, true);
  assert.equal((await login({ password: 'nope', code: await totpCode(secret, step()) })).data.twoFactor, undefined, 'a wrong password never reveals it');
  assert.equal((await login({ code: '123456' })).status, 401);
  const code = await totpCode(secret, step());
  assert.equal((await login({ code: `${code.slice(0, 3)} ${code.slice(3)}` })).status, 200, 'spaces are fine');
  assert.equal((await login({ code })).status, 401, 'a code works once');
  assert.equal((await s.call('/api/v1/auth/twofactor', { body: { step: 'start', password: OWNER.password } })).status, 409);
  assert.ok(!JSON.stringify((await s.call('/api/v1/backup')).data).includes(secret), 'the key is not in a backup');
  assert.equal((await s.call('/api/v1/auth/twofactor', { body: { step: 'off', password: OWNER.password } })).status, 200);
  assert.equal((await s.call('/api/v1/me')).data.twoFactor, false);
});

test('forgotten password', async () => {
  const off = await site();
  assert.equal((await off.call('/api/v1/auth/reset', { body: { email: OWNER.email, key: 'x', password: 'brand-new-pass' }, anon: true })).status, 403, 'off unless RESET_KEY is set');

  const s = await site({ resetKey: 'long-reset-key' });
  const reset = (body) => s.call('/api/v1/auth/reset', { body: { email: OWNER.email, key: 'long-reset-key', password: 'brand-new-pass', ...body }, anon: true });
  assert.equal((await reset({ key: 'wrong' })).status, 403);
  assert.equal((await reset({ email: 'someone@example.com' })).status, 403);
  assert.equal((await reset({ password: 'short' })).status, 400);
  const old = { ...s.headers };
  assert.equal((await s.signIn('/api/v1/auth/reset', { email: OWNER.email, key: 'long-reset-key', password: 'brand-new-pass' })).status, 200);
  assert.equal((await s.call('/api/v1/me')).data.admin, true);
  assert.equal((await s.call('/api/v1/me', { anon: true, headers: old })).data.admin, false, 'old sessions are closed');
  assert.equal((await s.call('/api/v1/auth/login', { body: OWNER, anon: true })).status, 401);
  assert.equal((await s.call('/api/v1/auth/login', { body: { ...OWNER, password: 'brand-new-pass' }, anon: true })).status, 200);
});

test('sitemap, feeds, redirects, llms.txt', async () => {
  const s = await site();
  await s.call('/api/v1/settings', { method: 'PUT', body: { name: 'Mill Lane', url: 'https://www.example.com/' } });
  await page(s, 'About');
  await s.call('/api/v1/posts', { body: { title: 'First post', status: 'published', fields: { body: '<p>Hello</p>' } } });
  const map = await s.call('/sitemap.xml');
  assert.ok(map.data.includes('<loc>https://www.example.com/about</loc>'));
  assert.match(map.headers.get('cache-control'), /max-age=300/);
  assert.ok((await s.call('/feed.xml')).data.includes('First post'));
  assert.equal((await s.call('/feed.json')).data.items.length, 1);
  assert.ok((await s.call('/llms.txt')).data.includes('Mill Lane'));
  assert.ok((await s.call('/robots.txt')).data.includes('Sitemap:'));
  assert.equal((await s.call('/api/v1/redirects', { body: { path: '/x', target: '//evil.example' } })).status, 400);
  await s.call('/api/v1/redirects', { body: { path: '/x', target: 'https://www.example.com/y', code: 302 } });
  const hop = await s.raw('/x');
  assert.equal(hop.status, 302);
  assert.equal(hop.headers.get('location'), 'https://www.example.com/y');
});

test('MCP', async () => {
  const s = await site();
  await page(s, 'Visit', { body: '<p>old</p>' });
  const token = (await s.call('/api/v1/tokens', { body: { name: 'AI', scope: 'suggest' } })).data.token;
  const rpc = (method, params, headers = {}) => s.call('/mcp', { ...s.bearer(token), body: { jsonrpc: '2.0', id: 1, method, params }, headers: { authorization: `Bearer ${token}`, ...headers } });
  assert.equal((await rpc('tools/list')).status, 404, 'off until the owner switches it on');
  await s.call('/api/v1/settings', { method: 'PUT', body: { mcp: true } });
  assert.equal((await s.call('/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, anon: true })).status, 401);

  const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(hello.data.result.protocolVersion, '2025-06-18');
  const tools = (await rpc('tools/list')).data.result.tools.map((t) => t.name);
  assert.deepEqual(tools.sort(), ['create_entry', 'get_entry', 'get_site', 'list_entries', 'update_entry']);
  const listed = await rpc('tools/call', { name: 'list_entries', arguments: { collection: 'pages' } });
  assert.ok(listed.data.result.content[0].text.includes('Visit'));
  const change = await rpc('tools/call', { name: 'update_entry', arguments: { collection: 'pages', slug: 'visit', fields: { body: '<p>new</p>' } } });
  assert.ok(change.data.result.content[0].text.includes('suggest'), 'an AI change waits for approval');
  assert.equal((await s.call('/api/v1/pages/visit', { anon: true })).data.fields.body, '<p>old</p>');
  assert.equal((await rpc('tools/call', { name: 'get_entry', arguments: { collection: 'pages', slug: 'nope' } })).data.result.isError, true);
  assert.equal((await rpc('tools/list', undefined, { 'mcp-protocol-version': '1999-01-01' })).data.error.code, -32022);
});

test('demo mode', async () => {
  const s = await site({ demo: true });
  const me = (await s.call('/api/v1/me')).data;
  assert.ok(me.demo.email);
  assert.equal((await s.signIn('/api/v1/auth/login', me.demo)).status, 200);
  assert.ok((await s.call('/api/v1/posts', { anon: true })).data.total > 0);
  assert.equal((await s.call('/api/v1/auth/password', { body: { current: me.demo.password, next: 'another-pass' } })).status, 403);
  assert.equal((await s.call('/api/v1/backup', { body: { teenyxs: '0.1.0' } })).status, 403);
  assert.equal((await s.call('/api/v1/auth/reset', { body: { email: me.demo.email, key: 'x', password: 'another-pass' }, anon: true })).status, 403);
  // The login is public, so the demo owner gets no more trust than a share link.
  const page = (await s.call('/api/v1/pages', { body: { title: 'Demo test', status: 'published', fields: { body: '<p>ok</p><script>alert(1)</script><img src="/x.png" onerror="x()">' } } })).data;
  assert.ok(!/<script|onerror/.test(page.fields.body) && page.fields.body.includes('<p>ok</p>'));
  const patched = (await s.call('/api/v1/pages/demo-test', { method: 'PATCH', body: { fields: { body: '<a href="javascript:x">a</a><iframe src="//e"></iframe>' } } })).data;
  assert.ok(!/<a[^>]*javascript|<iframe/.test(patched.fields.body));
  // Plain text cannot carry a tag either, or switching the field to formatted text later would bring it to life.
  const post = (await s.call('/api/v1/posts', { body: { title: 'Demo post', fields: { excerpt: '<img src=x onerror=x()> 1 > 0' } } })).data;
  assert.equal(post.fields.excerpt, '&lt;img src=x onerror=x()> 1 > 0');
  const saved = (await s.call('/api/v1/settings', { method: 'PUT', body: { name: 'New name', url: 'https://evil.example', webhook_url: 'https://evil.example/hook' } })).data;
  assert.deepEqual([saved.name, saved.url, saved.webhook_url], ['New name', '', '']);
  assert.equal((await s.call('/api/v1/redirects', { body: { path: '/old', target: 'https://evil.example' } })).status, 403);
  assert.equal((await s.call('/api/v1/redirects', { body: { path: '/old', target: '/new' } })).status, 201);
});

test('demo mode refuses a database that holds a real site', async () => {
  const sq = new DatabaseSync(':memory:');
  const db = { all: async (q, ...p) => sq.prepare(q).all(...p), get: async (q, ...p) => sq.prepare(q).get(...p) ?? null, run: async (q, ...p) => { sq.prepare(q).run(...p); }, init: async (l) => { for (const q of l) sq.exec(q); }, batch: async (l) => { for (const [q, ...p] of l) sq.prepare(q).run(...p); } };
  const real = (await import(`../src/app.js?site=${++count}`)).handle;
  await real(new Request('https://cms.test/api/v1/auth/setup', { method: 'POST', headers: J, body: JSON.stringify(OWNER) }), { db, ip: '1', defer: () => {} });
  const demo = (await import(`../src/app.js?site=${++count}`)).handle;
  const res = await demo(new Request('https://cms.test/api/v1/pages'), { db, ip: '1', defer: () => {}, demo: true });
  assert.equal(res.status, 500);
  assert.equal(sq.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1, 'the real owner is untouched');
});
