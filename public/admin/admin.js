// The TeenyXS dashboard. Plain JavaScript, no build step. It only talks to /api/v1, the same API everyone else uses.

const app = document.getElementById('app');
const origin = location.origin;
let me = {};
let cols = [];
let pending = [];

// --- Tiny helpers ---

// h('a', { href: '#' }, 'text') builds an element. "on..." attributes are event handlers.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  const { value, checked, ...rest } = attrs || {};
  for (const [k, v] of Object.entries(rest)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  if (value != null) el.value = value; // after the children, so a <select> can find its option
  if (checked != null) el.checked = checked;
  return el;
}

async function api(path, method = 'GET', data) {
  const opt = { method, headers: { 'x-csrf': me.csrf || '' } };
  if (data instanceof File) { opt.body = data; opt.headers['content-type'] = data.type; }
  else if (data !== undefined) { opt.body = JSON.stringify(data); opt.headers['content-type'] = 'application/json'; }
  const res = await fetch(`/api/v1${path}`, opt);
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && me.admin) { location.reload(); }
  if (!res.ok) throw Object.assign(new Error(out.error || (res.status === 413 ? 'That file is too large for this host.' : 'That did not work. Please try again.')), { data: out });
  return out;
}

function toast(message, bad) {
  const t = h('div', { class: `toast${bad ? ' bad' : ''}`, role: 'status' }, message);
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
}

// Wraps a click or submit handler so errors show up as a message.
const run = (fn) => async (ev) => {
  ev?.preventDefault();
  try { await fn(ev); } catch (e) { toast(e.message, true); }
};

const copy = (value) => navigator.clipboard.writeText(value).then(() => toast('Copied.'), () => prompt('Copy this:', value));
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const plain = (html) => new DOMParser().parseFromString(String(html ?? ''), 'text/html').body.textContent;
const enc = encodeURIComponent;
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

const input = (value, attrs = {}) => h('input', { type: 'text', value: value ?? '', ...attrs });
const area = (value, rows = 3) => h('textarea', { rows, value: value ?? '' });
const select = (options, value) => h('select', { value }, options.map((o) => (Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : h('option', { value: o }, o))));
const button = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick: run(onclick) }, label);
const head = (title, ...right) => h('div', { class: 'head' }, h('h1', {}, title), h('div', { class: 'actions', style: 'margin:0' }, right));
const snippet = (code) => h('div', {}, h('pre', {}, code), button('Copy', () => copy(code), 'quiet'));
// Code for the owner's own pages, with the script line that makes it work.
const onSite = (code) => [h('p', { class: 'muted' }, 'Paste this into a page of your site. The script line goes in once per page, just before </body>.'), snippet(`${code}\n<script src="${origin}/embed.js"></script>`)];

function field(label, control, hint) {
  const simple = ['INPUT', 'TEXTAREA', 'SELECT'].includes(control.tagName);
  return h(simple ? 'label' : 'div', { class: 'field' }, h('span', {}, label), control, hint && h('small', {}, hint));
}

function table(headers, rows, empty) {
  if (!rows.length) return h('p', { class: 'muted' }, empty);
  return h('table', {}, h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((cell) => h('td', {}, cell))))));
}

// --- Field controls for the entry editor. Each returns { el, get }. ---

const upload = (file) => api(`/media?name=${enc(file.name)}`, 'POST', file);

function picker(onUrl, accept = 'image/*', label = 'Upload') {
  const file = h('input', { type: 'file', accept, hidden: true, onchange: run(async () => { if (file.files[0]) onUrl((await upload(file.files[0])).url); file.value = ''; }) });
  return [h('button', { type: 'button', onclick: () => file.click() }, label), file];
}

// Content can be written through the API by a token holder, so it is parsed inertly and stripped of
// anything that could run here in the dashboard before it goes into the editor.
function inert(html) {
  const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  doc.querySelectorAll('script, object, embed').forEach((el) => el.remove());
  for (const el of doc.body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      if (/^on|^srcdoc$/i.test(a.name) || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
    }
  }
  return [...doc.body.childNodes];
}

function rich(value) {
  const box = h('div', { class: 'rich', contenteditable: 'true' }, inert(value));
  const cmd = (label, name, arg) => h('button', { type: 'button', title: label, onclick: () => { box.focus(); document.execCommand(name, false, arg); } }, label);
  const bar = h('div', { class: 'richbar' },
    cmd('Bold', 'bold'), cmd('Italic', 'italic'), cmd('Heading', 'formatBlock', 'h2'), cmd('Small heading', 'formatBlock', 'h3'), cmd('Text', 'formatBlock', 'p'),
    cmd('List', 'insertUnorderedList'), cmd('Numbers', 'insertOrderedList'),
    h('button', { type: 'button', onclick: () => { const url = prompt('Link address:', 'https://'); if (url) { box.focus(); document.execCommand('createLink', false, url); } } }, 'Link'),
    picker((url) => { box.focus(); document.execCommand('insertImage', false, url); }, 'image/*', 'Image'));
  // Click a picture in the text and these appear, to set how wide it is.
  let img = null;
  const sizes = h('span', { class: 'sizes' }, 'Picture size:', [['Small', '33%'], ['Medium', '66%'], ['Full width', '100%']]
    .map(([label, width]) => h('button', { type: 'button', onclick: () => { if (img) img.style.width = width; } }, label)));
  sizes.hidden = true;
  bar.append(sizes);
  box.addEventListener('click', (ev) => { img = ev.target.tagName === 'IMG' ? ev.target : null; sizes.hidden = !img; });
  return { el: h('div', {}, bar, box), get: () => box.innerHTML };
}

function control(f, v) {
  if (f.type === 'richtext') return rich(v);
  if (f.type === 'boolean') { const el = h('input', { type: 'checkbox', checked: !!v }); return { el, get: () => el.checked }; }
  if (f.type === 'select') { const el = select(['', ...String(f.options || '').split(',').map((s) => s.trim()).filter(Boolean)], v ?? ''); return { el, get: () => el.value }; }
  if (f.type === 'image') {
    const url = input(v, { placeholder: 'Paste an image address, or upload' });
    return { el: h('div', { class: 'row' }, url, picker((u) => { url.value = u; })), get: () => url.value };
  }
  const el = f.type === 'textarea' ? area(v, 4) : input(v, { type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text', step: 'any' });
  return { el, get: () => el.value };
}

// An editable list of fields, used for collections and forms.
function rowsEditor(rows, types, isForm) {
  const list = h('div', {});
  const add = (r = {}) => {
    const label = input(r.label, { placeholder: 'Label, e.g. Price' });
    const key = input(r.key, { placeholder: 'key (made from the label)' });
    const type = select(types, r.type || types[0]);
    const extra = isForm ? h('input', { type: 'checkbox', checked: !!r.required }) : input(r.options, { placeholder: 'Choices: a, b, c' });
    const row = h('div', { class: 'row' }, label, key, type, isForm ? h('label', { class: 'check' }, extra, 'Required') : extra,
      h('button', { type: 'button', class: 'quiet', onclick: () => row.remove() }, 'Remove'));
    row.get = () => ({ label: label.value, key: key.value, type: type.value, ...(isForm ? { required: extra.checked } : { options: extra.value }) });
    list.append(row);
  };
  rows.forEach(add);
  return { el: h('div', {}, list, h('button', { type: 'button', onclick: () => add() }, 'Add a field')), get: () => [...list.children].map((r) => r.get()).filter((r) => r.label || r.key) };
}

// --- Login and first-run setup ---

// The way back in after a forgotten password. The key comes from the hosting settings, so only the owner has it.
function resetView() {
  const email = input('', { type: 'email', required: true, autocomplete: 'username' });
  const key = input('', { required: true });
  const pass = input('', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  app.replaceChildren(h('form', { class: 'card auth', onsubmit: run(async () => {
    await api('/auth/reset', 'POST', { email: email.value, key: key.value, password: pass.value });
    await start();
  }) },
  h('h1', {}, 'Reset your password'),
  h('p', { class: 'muted' }, 'Add a setting called RESET_KEY in your hosting settings, with any long value you make up. Restart or deploy again, then type the same value here. Remove the setting when you are done.'),
  field('Email', email), field('Reset key', key), field('New password', pass, 'At least 8 characters.'),
  h('div', { class: 'actions' }, h('button', { class: 'primary' }, 'Set new password'), button('Back to log in', authView, 'quiet'))));
}

function authView() {
  const setup = me.setup;
  const email = input(me.demo?.email, { type: 'email', required: true, autocomplete: 'username' });
  const pass = input(me.demo?.password, { type: 'password', required: true, minlength: setup ? 8 : 1, autocomplete: setup ? 'new-password' : 'current-password' });
  const key = setup && me.needsKey ? input('', { required: true }) : null;
  const code = input('', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7 });
  const codeRow = field('Code from your authenticator app', code, 'Lost your phone? Use "Forgot your password?". It also switches two-factor login off.');
  codeRow.hidden = true;
  const intro = setup ? 'Welcome. Create the owner account to get started.'
    : me.demo ? 'This is a demo. The login is filled in for you, and everything resets every hour.' : 'Log in to manage your content.';
  app.replaceChildren(h('form', { class: 'card auth', onsubmit: run(async () => {
    try {
      await api(`/auth/${setup ? 'setup' : 'login'}`, 'POST', { email: email.value, password: pass.value, key: key?.value, code: code.value });
    } catch (e) {
      if (e.data?.twoFactor) { codeRow.hidden = false; code.required = true; code.value = ''; code.focus(); }
      throw e;
    }
    await start();
  }) },
  h('h1', {}, 'TeenyXS'), h('p', { class: 'muted' }, intro),
  field('Email', email), field('Password', pass, setup && 'At least 8 characters.'),
  key && field('Setup key', key, 'The SETUP_KEY value from your hosting settings.'), codeRow,
  h('div', { class: 'actions' }, h('button', { class: 'primary' }, setup ? 'Create account' : 'Log in'), !setup && !me.demo && button('Forgot your password?', resetView, 'quiet'))));
}

// --- Page frame ---

function shell(main) {
  const link = (hash, label, badge) => h('a', { href: `#/${hash}`, class: `${location.hash}/`.startsWith(`#/${hash}/`) ? 'on' : '' }, label, badge ? h('b', {}, badge) : null);
  app.replaceChildren(h('div', { class: 'shell' },
    h('nav', {}, h('strong', { class: 'logo' }, 'TeenyXS'),
      h('em', {}, 'Content'), cols.map((c) => link(`content/${c.slug}`, c.name)),
      h('em', {}, 'Site'), link('suggestions', 'Suggestions', pending.length), link('forms', 'Forms'), link('media', 'Media'), link('links', 'Share links'), link('redirects', 'Redirects'),
      h('em', {}, 'Setup'), link('collections', 'Collections'), link('settings', 'Settings'),
      h('span', { class: 'spacer' }),
      button('Edit on your site', editOnSite, 'primary'),
      button('Log out', async () => { await api('/auth/logout', 'POST'); location.reload(); }, 'quiet')),
    h('main', {}, me.demo && h('p', { class: 'note' }, 'Demo mode: play freely. Everything resets every hour.'),
      !me.demo && !me.site.url && h('p', { class: 'note' }, 'Links to your pages and posts point at TeenyXS itself until you fill in "Address of your real site" in ', h('a', { href: '#/settings' }, 'Settings'), '.'),
      main)));
}

// Opens the owner's real site with a short-lived pass, so the embed script switches to edit mode there.
async function editOnSite() {
  const { link } = await api('/tokens', 'POST', { kind: 'edit' });
  if (!window.open(link, '_blank')) location.href = link;
}

const views = { content, collections: collectionsView, forms: formsView, media: mediaView, suggestions: suggestionsView, links: linksView, redirects: redirectsView, settings: settingsView };

async function render() {
  const [view, a, b] = location.hash.slice(2).split('/').map(decodeURIComponent);
  if (!views[view]) { location.hash = '#/content/pages'; return; }
  try {
    [cols, pending] = (await Promise.all([api('/collections'), api('/suggestions').catch(() => ({ items: [] }))])).map((r) => r.items);
    shell(await views[view](a, b));
  } catch (e) {
    toast(e.message, true);
  }
}

async function start() {
  me = await api('/me');
  if (!me.admin) { authView(); return; }
  window.onhashchange = render;
  await render();
}

// --- Content ---

const PER_PAGE = 50;
let list = { slug: '', q: '', offset: 0 }; // where you are in a content list: the search words and the page

async function content(slug, entry) {
  const col = cols.find((c) => c.slug === slug);
  if (!col) return h('p', {}, 'That collection does not exist.');
  if (entry) return entryForm(col, entry === '~new' ? null : await api(`/${enc(slug)}/${enc(entry)}`));
  if (list.slug !== slug) list = { slug, q: '', offset: 0 };
  const { items, total } = await api(`/${enc(slug)}?status=all&limit=${PER_PAGE}&offset=${list.offset}&sort=-updated_at&fields=_&q=${enc(list.q)}`);
  const find = input(list.q, { type: 'search', placeholder: `Search ${col.name.toLowerCase()}`, 'aria-label': `Search ${col.name}` });
  const turn = (by) => () => { list.offset += by; return render(); };
  return [
    head(col.name, h('a', { class: 'button primary', href: `#/content/${slug}/~new` }, 'New')),
    slug === 'blocks' && h('p', { class: 'muted' }, 'Blocks are small pieces of your site, like a tagline or a phone number. The easy way to make one is "Edit on your site", then "Adopt".'),
    (total > 8 || list.q) && h('form', { class: 'row', role: 'search', onsubmit: run(() => { list.q = find.value.trim(); list.offset = 0; return render(); }) },
      find, h('button', {}, 'Search'), list.q && button('Show all', () => { list.q = ''; list.offset = 0; return render(); }, 'quiet')),
    table(['Title', 'Slug', 'Status', 'Updated'], items.map((e) => [h('a', { href: `#/content/${slug}/${e.slug}` }, e.title), e.slug, h('span', { class: `tag ${e.status}` }, e.status), when(e.updated_at)]),
      list.q ? `Nothing matches "${list.q}".` : 'Nothing here yet.'),
    slug !== 'blocks' && h('details', {}, h('summary', {}, `Show ${col.name.toLowerCase()} on your site`),
      h('h3', {}, 'A list'), onSite(`<div data-teeny-list="${slug}" data-limit="5" data-more="More"></div>`),
      h('h3', {}, 'A page that shows one of them'), h('p', { class: 'muted' }, `Make one page, for example /${slug}-item, and set this collection's "Address on your site" to /${slug}-item?slug={slug}.`),
      onSite(`<div data-teeny-entry="${slug}">\n  <h1 data-field="title"></h1>${col.fields.filter((f) => f.type === 'richtext').map((f) => `\n  <div data-field="${f.key}"></div>`).join('')}\n</div>`),
      h('h3', {}, 'A search box'), onSite(`<div data-teeny-search="${slug}"></div>`)),
    total > PER_PAGE && h('div', { class: 'actions' },
      list.offset > 0 && button('Newer', turn(-PER_PAGE)),
      list.offset + PER_PAGE < total && button('Older', turn(PER_PAGE)),
      h('span', { class: 'muted' }, `${list.offset + 1} to ${list.offset + items.length} of ${total}`)),
  ];
}

// The last 10 saved versions of an entry, loaded when the section is opened.
function history(col, e) {
  const box = h('div', {}, h('p', { class: 'muted' }, 'Loading…'));
  const path = `/${enc(col.slug)}/${enc(e.slug)}/revisions`;
  const restore = (r) => async () => {
    if (!confirm(`Put back the version from ${when(r.created_at)}? The current version stays in this list, so you can undo it.`)) return;
    await api(`${path}/${r.id}`, 'POST');
    toast('Restored.');
    render();
  };
  const load = run(async (ev) => {
    if (!ev.target.open) return;
    const { items } = await api(path);
    box.replaceChildren(table(['Replaced on', 'Replaced by', 'What it said', ''], items.map((r) => [when(r.created_at), r.author || '', `${r.title}: ${r.preview}`, button('Restore', restore(r), 'quiet')]),
      'No earlier versions yet. One is kept each time the title or content changes.'));
  });
  return h('details', { ontoggle: load }, h('summary', {}, 'Earlier versions'), box);
}

function entryForm(col, e) {
  const title = input(e?.title, { required: true });
  const slug = input(e?.slug, { placeholder: 'made from the title' });
  const status = select([['draft', 'Draft (hidden)'], ['published', 'Published']], e?.status || 'draft');
  const local = e ? new Date(new Date(e.published_at) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  const date = input(local, { type: 'datetime-local' });
  const fields = col.fields.map((f) => ({ f, c: control(f, e?.fields[f.key]) }));
  const seo = e?.seo || {};
  const seoTitle = input(seo.title);
  const seoText = area(seo.description, 2);
  const seoImage = input(seo.image);
  const noindex = h('input', { type: 'checkbox', checked: !!seo.noindex });
  const ref = e && `${col.slug}/${e.slug}`;

  const save = run(async () => {
    const data = {
      title: title.value, slug: slug.value, status: status.value, published_at: date.value ? new Date(date.value).toISOString() : undefined,
      fields: Object.fromEntries(fields.map(({ f, c }) => [f.key, c.get()])),
      seo: { title: seoTitle.value, description: seoText.value, image: seoImage.value, noindex: noindex.checked },
    };
    const out = e ? await api(`/${enc(col.slug)}/${enc(e.slug)}`, 'PATCH', data) : await api(`/${enc(col.slug)}`, 'POST', data);
    toast('Saved.');
    go(`#/content/${col.slug}/${out.slug}`);
  });
  const remove = async () => {
    if (!confirm(`Delete "${e.title}"? This cannot be undone.`)) return;
    await api(`/${enc(col.slug)}/${enc(e.slug)}`, 'DELETE');
    go(`#/content/${col.slug}`);
  };

  return h('form', { onsubmit: save },
    head(e ? e.title : `New in ${col.name}`, h('a', { class: 'button', href: `#/content/${col.slug}` }, 'Back')),
    field('Title', title),
    h('div', { class: 'two' }, field('Slug', slug, 'The short name used in addresses.'), field('Status', status)),
    field('Publish date', date, 'Set a future date to publish later.'),
    fields.map(({ f, c }) => field(f.label, c.el)),
    h('details', {}, h('summary', {}, 'Search engines and sharing'),
      field('Search title', seoTitle, 'Leave empty to use the title.'), field('Description', seoText, 'One or two sentences. Leave empty to use the start of the content.'),
      field('Sharing image', seoImage), h('label', { class: 'check' }, noindex, 'Hide from search engines and the sitemap')),
    h('div', { class: 'actions' }, h('button', { class: 'primary' }, 'Save'), e && button('Delete', remove, 'danger')),
    e && history(col, e),
    e && h('details', {}, h('summary', {}, 'Use it on your site'),
      onSite(`<div data-teeny="${ref}"></div>`),
      h('p', { class: 'muted' }, 'Or read it as JSON:'), snippet(`${origin}/api/v1/${ref}`)));
}

// --- Collections ---

const FIELD_TYPES = [['text', 'Short text'], ['textarea', 'Long text'], ['richtext', 'Formatted text'], ['number', 'Number'], ['boolean', 'Yes / no'], ['date', 'Date'], ['image', 'Image'], ['select', 'Choice']];
const BUILTIN = ['pages', 'posts', 'blocks'];

async function collectionsView(slug) {
  if (!slug) {
    return [head('Collections', h('a', { class: 'button primary', href: '#/collections/~new' }, 'New')),
      h('p', { class: 'muted' }, 'A collection is one kind of content, like products, events or team members. Each has its own fields.'),
      table(['Name', 'Slug', 'Fields'], cols.map((c) => [h('a', { href: `#/collections/${c.slug}` }, c.name), c.slug, c.fields.map((f) => f.label).join(', ')]), '')];
  }
  const col = cols.find((c) => c.slug === slug);
  if (!col && slug !== '~new') return h('p', {}, 'That collection does not exist.');
  const name = input(col?.name, { required: true });
  const id = input('', { placeholder: 'made from the name' });
  const url = input(col?.url, { placeholder: '/events/{slug}' });
  const rows = rowsEditor(col?.fields || [], FIELD_TYPES);
  const save = run(async () => {
    const data = { name: name.value, slug: id.value, url: url.value, fields: rows.get() };
    const out = col ? await api(`/collections/${enc(slug)}`, 'PUT', data) : await api('/collections', 'POST', data);
    toast('Saved.');
    go(`#/collections/${out.slug}`);
  });
  const remove = async () => {
    if (!confirm(`Delete "${col.name}" and everything in it? This cannot be undone.`)) return;
    await api(`/collections/${enc(slug)}`, 'DELETE');
    go('#/collections');
  };
  return h('form', { onsubmit: save },
    head(col ? col.name : 'New collection', h('a', { class: 'button', href: '#/collections' }, 'Back')),
    field('Name', name), !col && field('Slug', id, 'Used in the API address. It cannot be changed later.'),
    field('Address on your site', url, 'Optional. Where one entry lives on your real site, with {slug} as the placeholder. Needed for the sitemap.'),
    h('h2', {}, 'Fields'), h('p', { class: 'muted' }, 'Every entry already has a title, slug and status. Changing a key later hides what was saved under the old key.'), rows.el,
    h('div', { class: 'actions' }, h('button', { class: 'primary' }, 'Save'), col && !BUILTIN.includes(slug) && button('Delete', remove, 'danger')));
}

// --- Forms ---

const FORM_TYPES = [['text', 'Short text'], ['email', 'Email'], ['tel', 'Phone'], ['textarea', 'Long text'], ['checkbox', 'Checkbox']];

async function formsView(slug) {
  if (!slug) {
    const { items } = await api('/forms');
    return [head('Forms', h('a', { class: 'button primary', href: '#/forms/~new' }, 'New')),
      table(['Name', 'Slug', 'Messages'], items.map((f) => [h('a', { href: `#/forms/${f.slug}` }, f.name), f.slug, String(f.count)]), 'No forms yet. Make one, then drop it into any page with one line.')];
  }
  const form = slug === '~new' ? null : await api(`/forms/${enc(slug)}`);
  const subs = form ? (await api(`/forms/${enc(slug)}/submissions`)).items : [];
  const name = input(form?.name, { required: true });
  const message = input(form?.message, { placeholder: 'Thanks. Your message was sent.' });
  const rows = rowsEditor(form?.fields || [{ label: 'Your name', type: 'text', required: true }, { label: 'Email', type: 'email', required: true }, { label: 'Message', type: 'textarea', required: true }], FORM_TYPES, true);
  const save = run(async () => {
    const data = { name: name.value, message: message.value, fields: rows.get() };
    const out = form ? await api(`/forms/${enc(slug)}`, 'PUT', data) : await api('/forms', 'POST', data);
    toast('Saved.');
    go(`#/forms/${out.slug}`);
  });
  const remove = async () => {
    if (!confirm(`Delete "${form.name}" and its ${subs.length} messages?`)) return;
    await api(`/forms/${enc(slug)}`, 'DELETE');
    go('#/forms');
  };
  const dropSub = (id) => async () => { await api(`/forms/${enc(slug)}/submissions/${id}`, 'DELETE'); render(); };
  return [h('form', { onsubmit: save },
    head(form ? form.name : 'New form', h('a', { class: 'button', href: '#/forms' }, 'Back')),
    field('Name', name), field('Message after sending', message), h('h2', {}, 'Fields'), rows.el,
    h('div', { class: 'actions' }, h('button', { class: 'primary' }, 'Save'), form && button('Delete', remove, 'danger'))),
  form && [h('h2', {}, 'Put it on your site'), onSite(`<div data-teeny-form="${slug}"></div>`),
    h('h2', {}, `Messages (${subs.length})`),
    table(['Received', 'Message', ''], subs.map((s) => [when(s.created_at), Object.entries(s.data).map(([k, v]) => h('div', {}, h('b', {}, `${k}: `), v)), button('Delete', dropSub(s.id), 'quiet')]), 'Nothing has come in yet.')]];
}

// --- Media ---

async function mediaView() {
  const { items } = await api('/media');
  const drop = (m) => async () => { if (confirm(`Delete ${m.name}?`)) { await api(`/media/${enc(m.key)}`, 'DELETE'); render(); } };
  return [head('Media', picker(() => render(), 'image/*,application/pdf,audio/mpeg,video/mp4')),
    items.length ? h('div', { class: 'grid' }, items.map((m) => h('div', { class: 'card' },
      m.type.startsWith('image/') ? h('img', { src: m.url, alt: '', loading: 'lazy' }) : h('div', { class: 'file' }, m.type.split('/')[1].toUpperCase()),
      h('div', {}, m.name), h('small', {}, `${Math.ceil(m.size / 1024)} KB`),
      h('div', {}, button('Copy address', () => copy(m.url), 'quiet'), button('Delete', drop(m), 'quiet')))))
      : h('p', { class: 'muted' }, 'No files yet. Upload images, PDFs, MP3s or MP4s.')];
}

// --- Suggestions ---

function suggestionsView() {
  const act = (id, action) => async () => { await api(`/suggestions/${id}`, 'POST', { action }); toast(action === 'approve' ? 'Approved and live.' : 'Rejected.'); render(); };
  return [head('Suggestions'),
    h('p', { class: 'muted' }, 'Changes proposed through share links and by AI tools wait here. Nothing goes live until you approve it.'),
    pending.length ? pending.map((s) => h('div', { class: 'card' },
      h('div', {}, h('b', {}, s.author), ' suggested a change to ', h('a', { href: `#/content/${s.collection}/${s.slug}` }, s.title), h('small', {}, ` · ${when(s.created_at)}`)),
      s.changes.map((ch) => h('div', { class: 'diff' }, h('div', {}, h('small', {}, `${ch.label}, now`), plain(ch.before) || '(empty)'), h('div', {}, h('small', {}, `${ch.label}, suggested`), plain(ch.after) || '(empty)'))),
      h('div', { class: 'actions', style: 'margin-top:.6rem' }, button('Approve', act(s.id, 'approve'), 'primary'), button('Reject', act(s.id, 'reject')))))
      : h('p', {}, 'Nothing is waiting.')];
}

// --- Share links ---

async function linksView() {
  const links = (await api('/tokens')).items.filter((t) => t.kind === 'share');
  const name = input('', { required: true, placeholder: 'Who is it for? e.g. Joe' });
  const col = select(cols.map((c) => [c.slug, c.name]), 'pages');
  const slug = input('', { placeholder: 'Entry slug, or empty for the whole collection' });
  const mode = select([['suggest', 'Suggest changes, I approve them'], ['write', 'Edit directly']], 'suggest');
  const days = input('7', { type: 'number', min: 1, max: 365 });
  const page = input(me.site.url || `${origin}/try/`, { type: 'url', required: true });
  const result = h('div', {});
  const create = run(async () => {
    const out = await api('/tokens', 'POST', { kind: 'share', name: name.value, collection: col.value, slug: slug.value, scope: mode.value, days: days.value, page: page.value });
    result.replaceChildren(h('div', { class: 'card' }, h('b', {}, 'Send this link. It is shown only once.'), snippet(out.link)));
  });
  const revoke = (t) => async () => { if (confirm(`Turn off the link for ${t.name}?`)) { await api(`/tokens/${t.id}`, 'DELETE'); render(); } };
  return [head('Share links'),
    h('p', { class: 'muted' }, 'Give someone a link that lets them edit one page or one collection, right on your site. No account or password needed.'),
    table(['For', 'Can change', 'How', 'Ends', ''], links.map((t) => [t.name, t.slug ? `${t.collection}/${t.slug}` : `all of ${t.collection}`, t.scope === 'write' ? 'Edits directly' : 'Suggests', when(t.expires_at), button('Turn off', revoke(t), 'quiet')]), 'No active links.'),
    h('h2', {}, 'New link'),
    h('form', { onsubmit: create }, field('Name', name),
      h('div', { class: 'two' }, field('Collection', col), field('Entry', slug)),
      h('div', { class: 'two' }, field('What they can do', mode), field('Days until it stops working', days)),
      field('Page to open', page, 'A page on your site that loads the embed script and shows this content.'),
      h('button', { class: 'primary' }, 'Create link')), result];
}

// --- Redirects ---

async function redirectsView() {
  const { items } = await api('/redirects');
  const from = input('', { placeholder: '/old-page', required: true });
  const to = input('', { placeholder: '/new-page or https://…', required: true });
  const code = select([['301', 'Permanent'], ['302', 'Temporary']], '301');
  const add = run(async () => { await api('/redirects', 'POST', { path: from.value, target: to.value, code: code.value }); render(); });
  const drop = (r) => async () => { await api(`/redirects?path=${enc(r.path)}`, 'DELETE'); render(); };
  return [head('Redirects'),
    h('p', { class: 'muted' }, `These work on this address (${origin}). Your own site can read the same list from ${origin}/api/v1/redirects.`),
    table(['From', 'To', 'Kind', ''], items.map((r) => [r.path, r.target, r.code === 302 ? 'Temporary' : 'Permanent', button('Remove', drop(r), 'quiet')]), 'No redirects yet.'),
    h('h2', {}, 'Add one'), h('form', { class: 'row', onsubmit: add }, from, to, code, h('button', { class: 'primary' }, 'Add'))];
}

// --- Settings ---

async function settingsView() {
  const s = await api('/settings');
  const tokens = (await api('/tokens')).items.filter((t) => t.kind === 'api');
  const name = input(s.name, { required: true });
  const about = area(s.description, 2);
  const url = input(s.url, { type: 'url', placeholder: 'https://www.example.com' });
  const hook = input(s.webhook_url, { type: 'url', placeholder: 'https://…' });
  const secret = input(s.webhook_secret);
  const mcp = h('input', { type: 'checkbox', checked: s.mcp });
  const save = run(async () => {
    await api('/settings', 'PUT', { name: name.value, description: about.value, url: url.value, webhook_url: hook.value, webhook_secret: secret.value, mcp: mcp.checked });
    toast('Saved.');
    me.site = { name: name.value, url: url.value.replace(/\/+$/, '') };
  });

  const tokenName = input('', { required: true, placeholder: 'What is it for? e.g. My website' });
  const scope = select([['read', 'Read, including drafts'], ['suggest', 'Suggest: makes drafts, changes need my approval'], ['write', 'Write: full access to content']], 'suggest');
  const shown = h('div', {});
  const addToken = run(async () => {
    const out = await api('/tokens', 'POST', { name: tokenName.value, scope: scope.value });
    shown.replaceChildren(h('div', { class: 'card' }, h('b', {}, 'Copy this token now. It is shown only once.'), snippet(out.token)));
  });
  const revoke = (t) => async () => { if (confirm(`Delete the token "${t.name}"? Anything using it stops working.`)) { await api(`/tokens/${t.id}`, 'DELETE'); render(); } };

  const current = input('', { type: 'password', required: true, autocomplete: 'current-password' });
  const next = input('', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  const setPassword = run(async () => { await api('/auth/password', 'POST', { current: current.value, next: next.value }); toast('Password changed.'); current.value = ''; next.value = ''; });

  // Two-factor login: the password, plus a code from an authenticator app on the owner's phone.
  const tfPass = input('', { type: 'password', required: true, autocomplete: 'current-password', 'aria-label': 'Your password' , placeholder: 'Your password' });
  const tfCode = input('', { required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, placeholder: '6-digit code', 'aria-label': '6-digit code' });
  const tfBox = h('div', {});
  const tfDone = (on, message) => { me.twoFactor = on; toast(message); render(); };
  const tfStart = run(async () => {
    const out = await api('/auth/twofactor', 'POST', { step: 'start', password: tfPass.value });
    tfBox.replaceChildren(h('div', { class: 'card' },
      h('p', {}, '1. Open an authenticator app on your phone (Google Authenticator, Authy, 1Password and others work) and add an account by typing in this key:'), snippet(out.secret),
      h('p', { class: 'muted' }, 'On your phone right now? ', h('a', { href: out.link }, 'Open it in the app'), '.'),
      h('p', {}, '2. Type the 6-digit code the app shows:'),
      h('form', { class: 'row', onsubmit: run(async () => { await api('/auth/twofactor', 'POST', { step: 'confirm', code: tfCode.value }); tfDone(true, 'Two-factor login is on.'); }) }, tfCode, h('button', { class: 'primary' }, 'Turn on'))));
    tfCode.focus();
  });
  const tfOff = run(async () => { await api('/auth/twofactor', 'POST', { step: 'off', password: tfPass.value }); tfDone(false, 'Two-factor login is off.'); });

  const download = async () => {
    const data = await api('/backup');
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), download: `teenyxs-backup-${data.exported_at.slice(0, 10)}.json` });
    a.click();
    URL.revokeObjectURL(a.href);
    if (data.skipped.length) toast(`Saved, but ${data.skipped.length} large files did not fit. Keep copies of those yourself.`, true);
  };
  const backupFile = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: run(async () => {
    const file = backupFile.files[0];
    backupFile.value = '';
    if (!file || !confirm(`Restore from ${file.name}? This replaces ALL content and files here with what is in the backup. It cannot be undone.`)) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('That file is not a TeenyXS backup.'); }
    const out = await api('/backup', 'POST', data);
    toast(`Restored ${out.entries} entries and ${out.files} files.`);
    render();
  }) });

  return [head('Settings'),
    h('form', { onsubmit: save },
      field('Site name', name), field('Short description', about),
      field('Address of your real site', url, 'Where visitors go. Used for links, the sitemap and "Edit on your site". Leave empty to use the built-in test page.'),
      h('h2', {}, 'AI tools'),
      h('label', { class: 'check' }, mcp, 'Let AI tools connect through MCP'),
      h('p', { class: 'muted' }, `Endpoint: ${origin}/mcp. They also need a token from below. With a "Suggest" token an AI can draft and propose, and you approve.`),
      h('h2', {}, 'Tell your site when content changes'),
      h('div', { class: 'two' }, field('Webhook address', hook, 'Optional. Gets a signed POST on every change, handy for rebuilding a static site.'), field('Signing secret', secret)),
      h('div', { class: 'actions' }, h('button', { class: 'primary' }, 'Save settings'))),

    h('h2', {}, 'Connect your site'),
    h('p', { class: 'muted' }, 'Add this line to your pages, just before </body>. Then use "Edit on your site" to click and adopt what is already there.'),
    snippet(`<script src="${origin}/embed.js"></script>`),

    h('h2', {}, 'API tokens'),
    table(['Name', 'Access', 'Made', ''], tokens.map((t) => [t.name, t.scope, when(t.created_at), button('Delete', revoke(t), 'quiet')]), 'No tokens yet. Public content needs none.'),
    h('form', { class: 'row', style: 'margin-top:.8rem', onsubmit: addToken }, tokenName, scope, h('button', { class: 'primary' }, 'Create token')), shown,

    h('h2', {}, 'Backup'),
    h('p', { class: 'muted' }, 'One file with all your content, forms, messages, redirects and uploaded files. Use it as a safety copy, or to move to another host. Your login, tokens and share links are not in it.'),
    h('div', { class: 'actions' }, button('Download backup', download), h('button', { type: 'button', onclick: () => backupFile.click() }, 'Restore from a backup'), backupFile),

    h('h2', {}, 'Password'),
    h('form', { onsubmit: setPassword }, h('div', { class: 'two' }, field('Current password', current), field('New password', next)), h('button', {}, 'Change password')),
    h('h2', {}, 'Two-factor login'),
    h('p', { class: 'muted' }, me.twoFactor ? 'On. Logging in takes your password and a code from your authenticator app.'
      : 'Off. Turn it on and logging in also asks for a code from an app on your phone, so a stolen password is not enough.'),
    !me.demo && h('form', { class: 'row', onsubmit: me.twoFactor ? tfOff : tfStart }, tfPass, h('button', {}, me.twoFactor ? 'Turn off' : 'Set up')), tfBox,
    h('p', { class: 'muted' }, `TeenyXS ${me.version}`)];
}

start().catch((e) => app.replaceChildren(h('p', { class: 'loading' }, `Could not load the dashboard: ${e.message}`)));
