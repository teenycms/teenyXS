/* TeenyXS embed script. Add it to any page:

     <script src="https://YOUR-CMS/embed.js"></script>

   Then mark where content goes:
     <h1 data-teeny="blocks/tagline">Shown until the content loads</h1>
     <div data-teeny="pages/about"></div>               the "body" field of an entry
     <span data-teeny="team/mira" data-field="role"></span>
     <img data-teeny="blocks/logo">                     the "image" field
     <div data-teeny-list="posts" data-limit="5"></div> a list, with an optional <template> inside
     <div data-teeny-form="contact"></div>              a form
     <div data-teeny-entry="posts"></div>               one entry, picked by the address: /post?slug=my-post
     <div data-teeny-search="posts"></div>              a search box with its results
   Add data-more="More" to a list for a button that loads the next lot.

   Add data-page="pages/about" to the script tag to also set the page title, description and JSON-LD.
   Whatever is already in the HTML stays visible if the CMS cannot be reached. */
(() => {
  const script = document.currentScript;
  const base = new URL(script.src).origin;
  const api = (path, opt) => fetch(`${base}/api/v1${path}`, { cache: state.fresh ? 'reload' : 'default', ...opt }).then((r) => (r.ok ? r.json() : Promise.reject(r)));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  // "items" remembers every filled element, so the on-page editor knows what can be edited.
  // "missing" holds tagged elements whose entry does not exist yet, so the owner can create it with a click.
  const state = { base, token: null, items: [], missing: [], html: {} };

  // A share or edit link carries a pass after the #. Keep it for this tab only and clean the address bar.
  try {
    const pass = location.hash.match(/teeny=([\w-]+)/);
    if (pass) {
      sessionStorage.setItem('teenyxs', pass[1]);
      history.replaceState(null, '', location.pathname + location.search);
    }
    state.token = sessionStorage.getItem('teenyxs');
    state.fresh = sessionStorage.getItem('teenyxs-fresh'); // set after an edit in this tab, so the editor never sees a stale copy
  } catch { /* storage is blocked: the page still works, just without editing */ }

  function fill(el, ref, entry, htmlFields) {
    const field = el.dataset.field || (el.tagName === 'IMG' ? 'image' : 'body');
    const value = field === 'title' ? entry.title : entry.fields[field];
    const html = (htmlFields[ref.split('/')[0]] || []).includes(field);
    if (value != null && value !== '') {
      if (el.tagName === 'IMG') { el.src = value; if (entry.fields.alt) el.alt = entry.fields.alt; }
      else if (html) el.innerHTML = value;
      else el.textContent = value;
    }
    el.setAttribute('data-txs', '');
    state.items.push({ el, ref, field, html });
  }

  // {{name}} is escaped, {{{name}}} is inserted as HTML. Names are looked up on the entry, then in its fields.
  function template(tpl, item) {
    const val = (k) => item[k] ?? item.fields[k] ?? '';
    return tpl.replace(/\{\{\{(\w+)\}\}\}/g, (_, k) => val(k)).replace(/\{\{(\w+)\}\}/g, (_, k) => esc(val(k)));
  }

  const rowsOf = (el) => el.querySelector('template')?.innerHTML || '<article><h3><a href="{{url}}">{{title}}</a></h3><p>{{excerpt}}</p></article>';

  // Puts entries into "box". With a "more" label, a button loads the next lot for as long as there is one.
  // "empty" is what to say when nothing comes back. Without it, the box keeps what it already shows.
  function show(box, collection, tpl, query, more, empty) {
    const page = (offset) => api(`/${collection}?${new URLSearchParams({ ...query, offset })}`).then(({ items, total }) => {
      if (!offset && !items.length) { if (empty) box.textContent = empty; return; }
      box.querySelector('.teenyxs-more')?.remove();
      if (!offset) box.innerHTML = '';
      box.insertAdjacentHTML('beforeend', items.map((item) => template(tpl, item)).join(''));
      box.setAttribute('data-txs', '');
      const next = offset + items.length;
      if (more && next < total) box.append(Object.assign(document.createElement('button'), { type: 'button', className: 'teenyxs-more', textContent: more, onclick: () => page(next) }));
    }).catch(() => {});
    page(0);
  }

  function list(el) {
    show(el, el.dataset.teenyList, rowsOf(el), { limit: el.dataset.limit || 10, sort: el.dataset.sort || '-published_at' }, el.dataset.more);
  }

  function search(el) {
    const tpl = rowsOf(el);
    const label = esc(el.dataset.label || 'Search');
    el.innerHTML = `<form role="search" class="teenyxs-search"><input type="search" name="q" required aria-label="${label}" placeholder="${label}"> <button type="submit">${label}</button></form><div aria-live="polite"></div>`;
    el.firstChild.addEventListener('submit', (ev) => {
      ev.preventDefault();
      show(el.lastChild, el.dataset.teenySearch, tpl, { limit: el.dataset.limit || 10, q: ev.target.q.value }, el.dataset.more || 'More', el.dataset.empty || 'Nothing found.');
    });
  }

  function form(el, def) {
    const started = Date.now();
    const rows = def.fields.map((f) => {
      const attrs = `id="txs-${def.slug}-${f.key}" name="${f.key}"${f.required ? ' required' : ''}`;
      const label = `<label for="txs-${def.slug}-${f.key}">${esc(f.label)}</label>`;
      if (f.type === 'checkbox') return `<p><input type="checkbox" value="yes" ${attrs}> ${label}</p>`;
      return `<p>${label}<br>${f.type === 'textarea' ? `<textarea rows="5" ${attrs}></textarea>` : `<input type="${f.type}" ${attrs}>`}</p>`;
    });
    // The "website" box is hidden from people. Bots fill it in, and the server quietly drops those.
    el.innerHTML = `<form class="teenyxs-form">${rows.join('')}
      <p style="position:absolute;left:-9999px" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></p>
      <p><button type="submit">${esc(el.dataset.button || 'Send')}</button></p><p class="teenyxs-note" role="status"></p></form>`;
    const node = el.querySelector('form');
    const note = node.querySelector('.teenyxs-note');
    node.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const data = { ...Object.fromEntries(new FormData(node)), _elapsed: Date.now() - started };
      try {
        const out = await api(`/forms/${def.slug}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
        node.reset();
        note.textContent = out.message;
      } catch (res) {
        note.textContent = (await res.json?.().catch(() => null))?.error || 'Could not send. Please try again.';
      }
    });
  }

  function seo(entry) {
    const meta = (attr, name, content) => {
      if (!content) return;
      let el = document.head.querySelector(`meta[${attr}="${name}"]`);
      if (!el) { el = document.createElement('meta'); el.setAttribute(attr, name); document.head.append(el); }
      el.content = content;
    };
    document.title = entry.meta.title;
    meta('name', 'description', entry.meta.description);
    meta('property', 'og:title', entry.meta.title);
    meta('property', 'og:description', entry.meta.description);
    meta('property', 'og:image', entry.meta.image);
    const ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.textContent = JSON.stringify(entry.jsonld);
    document.head.append(ld);
  }

  async function load() {
    // Pictures never spill out of the part they sit in. :where() keeps this weaker than any rule the site has of its own.
    document.head.append(Object.assign(document.createElement('style'), { textContent: ':where([data-txs] img,img[data-txs]){max-width:100%;height:auto}' }));
    // A one-entry page takes the entry's name from the address: /post?slug=my-post, or the last part of /blog/my-post.
    const slug = new URLSearchParams(location.search).get('slug') || location.pathname.split('/').filter(Boolean).pop()?.replace(/\.html?$/, '') || '';
    if (/^[\w-]+$/.test(slug)) {
      for (const el of document.querySelectorAll('[data-teeny-entry]')) {
        const ref = `${el.dataset.teenyEntry}/${slug}`;
        const parts = el.querySelectorAll('[data-field]'); // fill the marked parts inside, or the element itself
        for (const part of parts.length ? parts : [el]) part.dataset.teeny = ref;
        script.dataset.page ||= ref; // the page title and description follow the entry
      }
    }
    document.querySelectorAll('[data-teeny-list]').forEach(list);
    document.querySelectorAll('[data-teeny-search]').forEach(search);
    document.querySelectorAll('[data-teeny-form]').forEach((el) => api(`/forms/${el.dataset.teenyForm}`).then((def) => form(el, def)).catch(() => {}));
    if (script.dataset.page) api(`/${script.dataset.page}`).then(seo).catch(() => {});

    // One request brings every tagged entry plus the blocks adopted on this page.
    const tagged = [...document.querySelectorAll('[data-teeny]')];
    const refs = [...new Set(tagged.map((el) => el.dataset.teeny))];
    try {
      const data = await api(`/embed?path=${encodeURIComponent(location.pathname)}&refs=${encodeURIComponent(refs.join(','))}`);
      state.html = data.html;
      for (const el of tagged) {
        if (data.entries[el.dataset.teeny]) fill(el, el.dataset.teeny, data.entries[el.dataset.teeny], data.html);
        else state.missing.push(el);
      }
      for (const { ref, selector } of data.adopted) {
        let el = null;
        try { el = document.querySelector(selector); } catch { /* the page changed and the selector no longer parses */ }
        if (el && !el.dataset.teeny) fill(el, ref, data.entries[ref], data.html);
      }
    } catch { /* CMS unreachable: the page keeps what it already shows */ }

    if (state.token) {
      window.TeenyXS = state;
      document.head.append(Object.assign(document.createElement('script'), { src: `${base}/edit.js` }));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
