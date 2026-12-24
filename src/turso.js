// Database adapter for hosts with no disk (Netlify, Vercel). It talks to a Turso database over plain HTTPS,
// so there is still nothing to install. Needs two settings: TURSO_URL and TURSO_TOKEN.

import { json, toBase64, fromBase64 } from './util.js';

function toArg(v) {
  if (v == null) return { type: 'null' };
  if (v instanceof Uint8Array) return { type: 'blob', base64: toBase64(v) };
  if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
  return { type: 'text', value: String(v) };
}

function fromCell(cell) {
  if (cell.type === 'null') return null;
  if (cell.type === 'integer') return Number(cell.value);
  if (cell.type === 'blob') return fromBase64(cell.base64);
  return cell.value;
}

function turso(url, token) {
  const endpoint = `${url.replace(/^(libsql|turso):\/\//, 'https://').replace(/\/+$/, '')}/v2/pipeline`;
  // Sends one or more statements in a single round trip and returns one list of rows per statement.
  async function pipeline(statements) {
    const requests = [...statements.map(([sql, args = []]) => ({ type: 'execute', stmt: { sql, args: args.map(toArg) } })), { type: 'close' }];
    const res = await fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ requests }) });
    if (!res.ok) throw new Error(`The database answered with status ${res.status}. Check TURSO_URL and TURSO_TOKEN.`);
    const { results } = await res.json();
    return statements.map((_, i) => {
      if (results[i]?.type !== 'ok') throw new Error(results[i]?.error?.message || 'The database rejected a query.');
      const { cols, rows } = results[i].response.result;
      return rows.map((row) => Object.fromEntries(row.map((cell, j) => [cols[j].name, fromCell(cell)])));
    });
  }
  const all = async (sql, ...p) => (await pipeline([[sql, p]]))[0];
  return {
    all,
    get: async (sql, ...p) => (await all(sql, ...p))[0] ?? null,
    run: async (sql, ...p) => { await all(sql, ...p); },
    init: (list) => pipeline(list.map((sql) => [sql])),
    // One round trip inside a transaction. Callers check their data first, because Turso runs every statement even after one fails.
    batch: (list) => pipeline([['BEGIN'], ...list.map(([sql, ...p]) => [sql, p]), ['COMMIT']]),
  };
}

// Shared by the Netlify and Vercel entry files. Returns a ready "env", or a clear message when the settings are missing.
export function hostedEnv(ip, defer) {
  const { TURSO_URL, TURSO_TOKEN, DEMO, SETUP_KEY, RESET_KEY } = process.env;
  if (!TURSO_URL || !TURSO_TOKEN) {
    return { error: json({ error: 'TeenyXS needs a database. Set TURSO_URL and TURSO_TOKEN in this site\'s environment variables, then deploy again.' }, 500) };
  }
  return { db: turso(TURSO_URL, TURSO_TOKEN), demo: DEMO === '1', setupKey: SETUP_KEY, resetKey: RESET_KEY, ip, defer };
}
