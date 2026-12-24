// Cloudflare Workers entry. Content lives in D1. Files go to R2 when a MEDIA bucket is bound, otherwise small files go in D1.
// The files in public/ are served by Workers static assets before this code runs.

import { handle } from './src/app.js';

const d1 = (DB) => {
  const bind = (sql, p) => DB.prepare(sql).bind(...p.map((v) => (v === undefined ? null : v)));
  return {
    all: async (sql, ...p) => (await bind(sql, p).all()).results,
    get: (sql, ...p) => bind(sql, p).first(),
    run: async (sql, ...p) => { await bind(sql, p).run(); },
    init: (statements) => DB.batch(statements.map((s) => DB.prepare(s))),
    // D1 runs a batch as one transaction and counts it as a single query.
    batch: async (list) => { await DB.batch(list.map(([sql, ...p]) => bind(sql, p))); },
  };
};

const r2 = (bucket) => ({
  max: 10000000,
  put: (key, bytes, type) => bucket.put(key, bytes, { httpMetadata: { contentType: type } }),
  get: async (key) => (await bucket.get(key))?.body ?? null,
  del: (key) => bucket.delete(key),
});

export default {
  fetch: (request, env, ctx) => handle(request, {
    db: d1(env.DB), media: env.MEDIA ? r2(env.MEDIA) : undefined, demo: env.DEMO === '1', setupKey: env.SETUP_KEY, resetKey: env.RESET_KEY,
    ip: request.headers.get('cf-connecting-ip') || '', defer: (p) => ctx.waitUntil(p),
  }),
};
