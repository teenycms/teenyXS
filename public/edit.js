/* TeenyXS on-page editor. embed.js loads this only for someone who arrived through an edit or share link.
   - Click an outlined part to edit it in place.
   - Owners also get "Adopt": click anything on the page to make it editable from now on.
   - People with a "suggest" link send changes to the owner for approval.
   Keyboard: Tab to a part and press Enter to edit it, Ctrl+Enter saves, Esc cancels. */
(async () => {
  const X = window.TeenyXS;
  if (!X || X.editing) return;
  X.editing = true;

  async function call(path, method = 'GET', data) {
    const raw = data instanceof File;
    const res = await fetch(`${X.base}/api/v1${path}`, {
      method, body: raw ? data : data && JSON.stringify(data),
      headers: { authorization: `Bearer ${X.token}`, ...(data ? { 'content-type': raw ? data.type : 'application/json' } : {}) },
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || (res.status === 413 ? 'That file is too large for this host.' : 'That did not work. Please try again.'));
    return out;
  }

  let me;
  try { me = await call('/me'); } catch { sessionStorage.removeItem('teenyxs'); return; } // expired or revoked link
  const owner = me.scope === 'write' && me.kind !== 'share';
  const canEdit = ({ ref }) => !me.collection || (ref.startsWith(`${me.collection}/`) && (!me.slug || ref === `${me.collection}/${me.slug}`));

  document.head.append(Object.assign(document.createElement('style'), { textContent: `
    .txs-can { outline: 2px dashed #9a7b4f; outline-offset: 3px; cursor: pointer; }
    .txs-can:focus-visible, .txs-now { outline-style: solid; }
    .txs-now { cursor: text; }
    .txs-adopting *:not(.txs-bar):not(.txs-bar *):hover, .txs-adopting [data-txs-pick]:focus { outline: 2px solid #1971c2; outline-offset: 2px; cursor: crosshair; }
    .txs-bar { position: fixed; z-index: 2147483647; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
      max-width: calc(100vw - 24px); padding: 8px 12px; border-radius: 14px; background: #1b1a17; color: #fff; font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 6px 24px #0005; }
    .txs-bar button { font: inherit; cursor: pointer; border: 0; border-radius: 999px; padding: 6px 14px; background: #fff; color: #1b1a17; }
    .txs-bar button.txs-main { background: #86693f; color: #fff; }
    .txs-bar button:focus-visible { outline: 2px solid #e3cfae; outline-offset: 2px; }
    .txs-bar span { max-width: 60ch; }` }));

  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const say = el('span', { role: 'status' }); // read out by screen readers when it changes
  const buttons = el('span', { style: 'display:flex;gap:8px' });
  const bar = el('div', { className: 'txs-bar', role: 'region', ariaLabel: 'TeenyXS editor' }, say, buttons);
  document.body.append(bar);

  let active = null; // the item being edited right now
  let adopting = false;
  let keys = {}; // what Esc and Ctrl+Enter do in the current mode
  const SIZES = [['Small', '33%'], ['Medium', '66%'], ['Full width', '100%']];

  const btn = (label, fn, main) => el('button', { type: 'button', className: main ? 'txs-main' : '', onclick: fn }, label);
  const idleText = () => {
    if (!X.items.some(canEdit)) return owner ? 'Nothing here is editable yet. Press Adopt, then click something.' : 'Your link does not cover anything on this page.';
    return me.scope === 'write' ? 'Click an outlined part to edit it.' : 'Click an outlined part to suggest a change.';
  };

  function idle(message) {
    active = null;
    adopting = false;
    keys = {};
    document.documentElement.classList.remove('txs-adopting');
    for (const n of document.querySelectorAll('[data-txs-pick]')) { n.removeAttribute('tabindex'); n.removeAttribute('data-txs-pick'); }
    X.items.forEach(mark); // a part adopted a moment ago gets its Tab stop back
    say.textContent = message || idleText();
    buttons.replaceChildren(...(owner ? [btn('Adopt', startAdopt, true)] : []), btn('Exit', () => { sessionStorage.removeItem('teenyxs'); location.reload(); }));
  }

  const mark = (item) => {
    if (!canEdit(item)) return;
    item.el.classList.add('txs-can');
    item.el.tabIndex = 0; // reachable with the Tab key
    item.el.title ||= 'Press Enter to edit';
  };
  // After a change, this tab skips the browser's one-minute copy of the content.
  const fresh = () => { try { sessionStorage.setItem('teenyxs-fresh', '1'); } catch { /* storage is blocked */ } };

  async function save(item, body) {
    const out = await call(`/${item.ref}`, 'PATCH', body);
    fresh();
    return out.suggested ? 'Sent to the site owner for approval.' : 'Saved.';
  }

  function editText(item) {
    const node = item.el;
    const before = node.innerHTML;
    active = item;
    node.contentEditable = item.html ? 'true' : 'plaintext-only';
    node.classList.add('txs-now');
    node.focus();
    // Click a picture inside the text to pick how wide it is.
    const resize = (ev) => {
      const img = ev.target;
      if (img.tagName !== 'IMG' || !item.html) return;
      say.textContent = 'Picture size:';
      buttons.replaceChildren(...SIZES.map(([label, width]) => btn(label, () => { img.style.width = width; })), btn('Save', submit, true), btn('Cancel', keys.cancel));
    };
    node.addEventListener('click', resize);
    const stop = (message, revert) => {
      node.removeEventListener('click', resize);
      node.removeAttribute('contenteditable');
      node.classList.remove('txs-now');
      if (revert) node.innerHTML = before;
      idle(message);
      node.focus();
    };
    const submit = async () => {
      const value = item.html ? node.innerHTML : node.textContent.trim();
      try {
        const message = await save(item, item.field === 'title' ? { title: value } : { fields: { [item.field]: value } });
        stop(message, message !== 'Saved.'); // a suggestion is not live yet, so show the current text again
      } catch (e) { say.textContent = e.message; }
    };
    keys = { submit, cancel: () => stop('', true) };
    say.textContent = 'Editing. Save when you are done (Ctrl+Enter). Esc cancels.';
    buttons.replaceChildren(btn('Save', submit, true), btn('Cancel', keys.cancel));
  }

  function editImage(item) {
    active = item;
    const apply = async (url) => {
      try {
        const message = await save(item, { fields: { [item.field]: url } });
        if (message === 'Saved.') item.el.src = url;
        idle(message);
      } catch (e) { say.textContent = e.message; }
    };
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      try { if (file.files[0]) await apply((await call(`/media?name=${encodeURIComponent(file.files[0].name)}`, 'POST', file.files[0])).url); } catch (e) { say.textContent = e.message; }
    } });
    keys = { cancel: () => { idle(); item.el.focus(); } };
    say.textContent = 'Change this image:';
    buttons.replaceChildren(...(owner ? [btn('Upload', () => file.click(), true)] : []),
      btn('Use an address', () => { const url = prompt('Image address:', item.el.src); if (url) apply(url); }), btn('Cancel', keys.cancel), file);
    buttons.firstChild.focus();
  }

  // A tagged part whose entry does not exist yet is created from what the page shows, then opened like any other.
  async function open(item) {
    if (item.missing) {
      const [collection, slug] = item.ref.split('/');
      const shown = item.el.tagName === 'IMG' ? item.el.src : item.html ? item.el.innerHTML : item.el.textContent.trim();
      const title = item.field === 'title' ? shown : slug.replace(/-/g, ' ').replace(/^./, (ch) => ch.toUpperCase());
      try {
        await call(`/${collection}`, 'POST', { title, slug, status: 'published', fields: item.field === 'title' ? {} : { [item.field]: shown } });
        item.missing = false;
        fresh();
      } catch (e) { say.textContent = e.message; return; }
    }
    if (item.el.tagName === 'IMG') editImage(item); else editText(item);
  }

  // Parts the CMS already fills in, and anything inside or around them, cannot be adopted a second time.
  const managed = (n) => n.closest('[data-teeny-list], [data-teeny-form], [data-teeny-search]') || X.items.some((i) => i.el.contains(n) || n.contains(i.el));

  // Builds a selector that finds this element again on the next visit.
  function selectorFor(node) {
    const parts = [];
    for (let n = node; n && n !== document.body; n = n.parentElement) {
      if (n.id) { parts.unshift(`#${CSS.escape(n.id)}`); return parts.join(' > '); }
      const twins = [...n.parentElement.children].filter((s) => s.tagName === n.tagName);
      parts.unshift(n.tagName.toLowerCase() + (twins.length > 1 ? `:nth-of-type(${twins.indexOf(n) + 1})` : ''));
    }
    return `body > ${parts.join(' > ')}`;
  }

  function startAdopt() {
    adopting = true;
    keys = { cancel: () => idle() };
    document.documentElement.classList.add('txs-adopting');
    // Let the Tab key reach every image and every element that holds text of its own.
    for (const n of document.body.querySelectorAll('*')) {
      const holdsText = [...n.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim());
      if (bar.contains(n) || n.hasAttribute('tabindex') || managed(n) || /^(SCRIPT|STYLE|TEMPLATE)$/.test(n.tagName) || !(n.tagName === 'IMG' || holdsText)) continue;
      n.tabIndex = 0;
      n.setAttribute('data-txs-pick', '');
    }
    say.textContent = 'Click any text or image on the page to make it editable. Or Tab to it and press Enter.';
    buttons.replaceChildren(btn('Done', () => idle()));
  }

  async function adopt(node) {
    if (node === document.body || node === document.documentElement) return;
    if (managed(node)) { say.textContent = 'That part is already managed here. Pick another, or press Done.'; return; }
    const isImage = node.tagName === 'IMG';
    const guess = (isImage ? node.alt : node.textContent).trim().split(/\s+/).slice(0, 4).join(' ');
    const title = prompt('Give this part a name, so you can find it in the dashboard:', guess || 'Untitled');
    if (!title) return;
    const fields = { path: location.pathname, selector: selectorFor(node), ...(isImage ? { image: node.src, alt: node.alt } : { body: node.innerHTML }) };
    try {
      const entry = await call('/blocks', 'POST', { title, status: 'published', fields });
      const item = { el: node, ref: `blocks/${entry.slug}`, field: isImage ? 'image' : 'body', html: !isImage };
      X.items.push(item);
      fresh();
      mark(item);
      idle(`Adopted. Tip: add data-teeny="${item.ref}" to this element in your HTML so it survives layout changes.`);
    } catch (e) { say.textContent = e.message; }
  }

  // One listener for the whole page, in the capture phase, so links and buttons on the site do not fire while editing.
  document.addEventListener('click', (ev) => {
    if (bar.contains(ev.target)) return;
    if (adopting) { ev.preventDefault(); ev.stopPropagation(); adopt(ev.target); return; }
    if (active) { if (active.el.contains(ev.target) && ev.target.closest('a')) ev.preventDefault(); return; }
    let item;
    for (let n = ev.target; n && !item; n = n.parentElement) item = X.items.find((i) => i.el === n);
    if (!item || !canEdit(item)) return;
    ev.preventDefault();
    ev.stopPropagation();
    open(item);
  }, true);

  // The same things by keyboard.
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && keys.cancel) { ev.preventDefault(); keys.cancel(); return; }
    if (active) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && keys.submit) { ev.preventDefault(); keys.submit(); } return; }
    if ((ev.key !== 'Enter' && ev.key !== ' ') || bar.contains(ev.target)) return;
    if (adopting) { if (ev.target.hasAttribute('data-txs-pick')) { ev.preventDefault(); adopt(ev.target); } return; }
    const item = X.items.find((i) => i.el === ev.target);
    if (!item || !canEdit(item)) return;
    ev.preventDefault();
    open(item);
  }, true);

  // The owner can start managing a tagged part that has no entry yet.
  if (owner) {
    for (const node of X.missing) {
      const field = node.dataset.field || (node.tagName === 'IMG' ? 'image' : 'body');
      X.items.push({ el: node, ref: node.dataset.teeny, field, html: (X.html[node.dataset.teeny.split('/')[0]] || []).includes(field), missing: true });
    }
  }
  idle();
})();
