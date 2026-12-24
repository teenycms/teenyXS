// Public, read-only outputs: sitemap, robots.txt, feeds, llms.txt and the API index that describes everything else.

import { VERSION, now, esc, parse, json, text } from './util.js';
import { collections, entryUrl } from './core.js';

// "what" names the columns. Lists of addresses leave the content itself in the database.
async function liveRows(c, cols, limit, what = 'collection, slug, title, seo, updated_at') {
  if (!cols.length) return [];
  return c.db.all(`SELECT ${what} FROM entries WHERE status = 'published' AND published_at <= ? AND collection IN (${cols.map(() => '?').join(',')}) ORDER BY published_at DESC LIMIT ?`,
    now(), ...cols.map((x) => x.slug), limit);
}

// Collections with an address pattern are the ones that have real pages on the owner's site.
const withPages = async (c) => (await collections(c)).filter((x) => x.url);

export async function sitemap(c) {
  const cols = await withPages(c);
  const urls = (await liveRows(c, cols, 5000)).filter((r) => !parse(r.seo, {}).noindex)
    .map((r) => `<url><loc>${esc(entryUrl(c, cols.find((x) => x.slug === r.collection), r.slug))}</loc><lastmod>${String(r.updated_at).slice(0, 10)}</lastmod></url>`);
  return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`, 'application/xml');
}

export const robots = (c) => text(`User-agent: *\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${c.origin}/sitemap.xml\n`, 'text/plain');

export async function feed(c, asJson) {
  const col = (await collections(c)).find((x) => x.slug === 'posts');
  const home = c.site.url || c.origin;
  const posts = (await liveRows(c, [col], 20, '*')).map((r) => ({ ...r, fields: parse(r.data, {}), link: entryUrl(c, col, r.slug) || home }));
  if (asJson) {
    return json({
      version: 'https://jsonfeed.org/version/1.1', title: c.site.name, description: c.site.description, home_page_url: home, feed_url: `${c.origin}/feed.json`,
      items: posts.map((p) => ({ id: p.link, url: p.link, title: p.title, summary: p.fields.excerpt || undefined, content_html: p.fields.body || '', image: p.fields.image || undefined, date_published: p.published_at, date_modified: p.updated_at })),
    }, 200, { 'content-type': 'application/feed+json; charset=utf-8' });
  }
  const items = posts.map((p) => `<item><title>${esc(p.title)}</title><link>${esc(p.link)}</link><guid>${esc(p.link)}</guid><pubDate>${new Date(p.published_at).toUTCString()}</pubDate><description>${esc(p.fields.excerpt || '')}</description></item>`);
  return text(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(c.site.name)}</title><link>${esc(home)}</link><description>${esc(c.site.description)}</description>\n${items.join('\n')}\n</channel></rss>\n`, 'application/rss+xml');
}

export async function llms(c) {
  const cols = await withPages(c);
  const rows = await liveRows(c, cols, 200);
  const lines = [`# ${c.site.name}`, '', c.site.description ? `> ${c.site.description}\n` : '', "This site's content is managed with TeenyXS, a small headless CMS. Everything public is also available as JSON.", ''];
  for (const col of cols) {
    const mine = rows.filter((r) => r.collection === col.slug);
    if (mine.length) lines.push(`## ${col.name}`, '', ...mine.map((r) => `- [${r.title}](${entryUrl(c, col, r.slug)})`), '');
  }
  lines.push('## For tools and agents', '', `- [JSON API index](${c.origin}/api/v1): lists every endpoint and collection`, `- [RSS feed](${c.origin}/feed.xml) and [JSON Feed](${c.origin}/feed.json)`, `- [Sitemap](${c.origin}/sitemap.xml)`);
  if (c.site.mcp) lines.push(`- MCP endpoint: ${c.origin}/mcp (needs an API token)`);
  return text(`${lines.join('\n')}\n`, 'text/markdown');
}

// GET /api/v1 answers "what can I do here?" for people and for agents.
export async function apiIndex(c) {
  const base = `${c.origin}/api/v1`;
  return json({
    name: 'TeenyXS', version: VERSION, site: { name: c.site.name, description: c.site.description, url: c.site.url },
    collections: (await collections(c)).map((x) => ({ slug: x.slug, name: x.name, list: `${base}/${x.slug}`, fields: x.fields })),
    auth: 'Public reads need nothing. For drafts and writes send "Authorization: Bearer <token>". Tokens are made in the dashboard under Settings. Scope "read" sees drafts, "suggest" creates drafts and proposes changes the owner approves, "write" changes content directly.',
    endpoints: [
      ['GET', '/{collection}', 'List entries. Query: limit, offset, sort (-published_at, title, created_at, updated_at), q, fields=a,b, filter[field]=value, status (with a token: draft, published, all).'],
      ['GET', '/{collection}/{slug}', 'One entry, with ready-made "meta" (title, description, image, canonical) and "jsonld".'],
      ['POST', '/{collection}', 'Create an entry: { title, slug?, status?, published_at?, fields: {}, seo?: { title, description, image, noindex } }.'],
      ['PATCH', '/{collection}/{slug}', 'Change an entry. Send only what changes. With a suggest token the answer is 202 and the change waits for approval.'],
      ['DELETE', '/{collection}/{slug}', 'Delete an entry. Needs a write token.'],
      ['GET', '/collections', 'Every collection with its fields.'],
      ['GET', '/forms/{slug}', 'A form definition.'],
      ['POST', '/forms/{slug}', 'Send a form submission as JSON, one key per field.'],
      ['GET', '/redirects', 'All redirects, for sites that want to apply them on their side.'],
      ['POST', '/media?name=photo.jpg', 'Upload a file as the raw request body with its Content-Type. Needs a write token.'],
    ].map(([method, path, about]) => ({ method, path: base + path, about })),
    more: { llms: `${c.origin}/llms.txt`, sitemap: `${c.origin}/sitemap.xml`, rss: `${c.origin}/feed.xml`, jsonfeed: `${c.origin}/feed.json`, embed: `${c.origin}/embed.js`, mcp: c.site.mcp ? `${c.origin}/mcp` : null },
  });
}
