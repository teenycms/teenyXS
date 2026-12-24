// A small MCP server so AI tools can read and write content. One JSON answer per POST, no sessions, no streaming.
// It speaks the 2026-07-28 revision (no handshake) and still answers "initialize" for older clients.
// Each tool calls the normal JSON API with the caller's own token, so the permission rules live in one place.

import { VERSION, json, HttpError } from './util.js';
import { body } from './core.js';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const INFO = { name: 'teenyxs', title: 'TeenyXS', version: VERSION };
const HELP = 'TeenyXS is a small headless CMS. Call get_site first to see the collections and their fields. With a "suggest" token, new entries are saved as drafts and changes to published entries wait for the site owner to approve them.';

const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties, required, run) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, run });
const COLLECTION = str('Collection slug, for example "pages", "posts" or "blocks".');

const TOOLS = [
  tool('get_site', 'Describe this site: its name, every collection with its fields, and the API endpoints.', {}, [],
    (call) => call('GET', '')),
  tool('list_entries', 'List or search entries in a collection.', {
    collection: COLLECTION, q: str('Search text.'), status: { type: 'string', enum: ['published', 'draft', 'all'] },
    limit: { type: 'integer', minimum: 1, maximum: 100 }, offset: { type: 'integer', minimum: 0 },
  }, ['collection'], (call, { collection, ...query }) => call('GET', `/${encodeURIComponent(collection)}?${new URLSearchParams(Object.entries(query).filter(([, v]) => v != null))}`)),
  tool('get_entry', 'Read one entry with all its fields.', { collection: COLLECTION, slug: str('Entry slug.') }, ['collection', 'slug'],
    (call, a) => call('GET', `/${encodeURIComponent(a.collection)}/${encodeURIComponent(a.slug)}`)),
  tool('create_entry', 'Create an entry. It is saved as a draft unless the token has write access and status is "published".', {
    collection: COLLECTION, title: str('Title.'), slug: str('Optional. Made from the title when left out.'),
    fields: { type: 'object', description: 'Field values, keyed by the field keys from get_site.' }, status: { type: 'string', enum: ['draft', 'published'] },
  }, ['collection', 'title'], (call, { collection, ...data }) => call('POST', `/${encodeURIComponent(collection)}`, data)),
  tool('update_entry', 'Change an entry. Send only the parts that change. Without write access the change becomes a suggestion for the owner.', {
    collection: COLLECTION, slug: str('Entry slug.'), title: str('New title.'), fields: { type: 'object', description: 'Only the fields to change.' },
  }, ['collection', 'slug'], (call, { collection, slug, ...data }) => call('PATCH', `/${encodeURIComponent(collection)}/${encodeURIComponent(slug)}`, data)),
];

export async function mcp(c, call) {
  const head = (name) => c.req.headers.get(name);
  const msg = await body(c);
  if (!('id' in msg)) return new Response(null, { status: 202 });
  const params = msg.params || {};
  const version = params._meta?.['io.modelcontextprotocol/protocolVersion'] || head('mcp-protocol-version');
  const rpc = (payload, status = 200) => json({ jsonrpc: '2.0', id: msg.id, ...payload }, status);
  // The newer revision wants real HTTP error codes. Older clients expect 200 with the error inside.
  const error = (status, code, message, data) => rpc({ error: { code, message, data } }, version === MODERN ? status : 200);
  const done = (result) => rpc({ result: { resultType: 'complete', ...result } });

  if (msg.method === 'initialize') {
    return rpc({ result: { protocolVersion: LEGACY.find((v) => v === params.protocolVersion) || LEGACY[0], capabilities: { tools: {} }, serverInfo: INFO, instructions: HELP } });
  }
  if (version && version !== MODERN && !LEGACY.includes(version)) {
    return rpc({ error: { code: -32022, message: 'Unsupported protocol version', data: { supported: [MODERN, ...LEGACY], requested: version } } }, 400);
  }
  const named = head('mcp-name');
  if ((head('mcp-method') && head('mcp-method') !== msg.method) || (named && !named.startsWith('=?') && named !== params.name)) {
    return error(400, -32020, 'Header mismatch: the Mcp-Method or Mcp-Name header does not match the request body.');
  }

  switch (msg.method) {
    case 'ping': return done({});
    case 'server/discover': return done({ supportedVersions: [MODERN], capabilities: { tools: {} }, instructions: HELP, ttlMs: 3600000, cacheScope: 'public', _meta: { 'io.modelcontextprotocol/serverInfo': INFO } });
    case 'tools/list': return done({ tools: TOOLS.map(({ run, ...t }) => t), ttlMs: 3600000, cacheScope: 'public' });
    case 'tools/call': {
      const found = TOOLS.find((t) => t.name === params.name);
      if (!found) return error(400, -32602, `Unknown tool: ${params.name}`);
      try {
        const out = await found.run(call, params.arguments || {});
        return done({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false });
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        return done({ content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    default: return error(404, -32601, `Method not found: ${msg.method}`);
  }
}
