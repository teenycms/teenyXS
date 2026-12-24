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
  const stmt = ([sql, args = []]) => ({ sql, args: args.map(toArg) });
  // One round trip. A database that does not answer in 20 seconds is given up on, so the request does not hang.
  async function send(requests) {
    const res = await fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ requests: [...requests, { type: 'close' }] }) });
    if (!res.ok) throw new Error(`The database answered with status ${res.status}. Check TURSO_URL and TURSO_TOKEN.`);
    return (await res.json()).results.map((r) => {
      if (r?.type !== 'ok') throw new Error(r?.error?.message || 'The database rejected a query.');
      return r.response;
    });
  }
  // Sends one or more statements and returns one list of rows per statement.
  async function pipeline(statements) {
    const results = await send(statements.map((s) => ({ type: 'execute', stmt: stmt(s) })));
    return statements.map((_, i) => {
      const { cols, rows } = results[i].result;
      return rows.map((row) => Object.fromEntries(row.map((cell, j) => [cols[j].name, fromCell(cell)])));
    });
  }
  // A transaction in one round trip. Each step only runs if the one before it worked, and a failure undoes everything.
  async function batch(list) {
    const steps = [['BEGIN'], ...list.map(([sql, ...p]) => [sql, p]), ['COMMIT']].map((s, i) => ({ stmt: stmt(s), ...(i ? { condition: { type: 'ok', step: i - 1 } } : {}) }));
    steps.push({ stmt: { sql: 'ROLLBACK' }, condition: { type: 'not', cond: { type: 'ok', step: steps.length - 1 } } });
    const failed = (await send([{ type: 'batch', batch: { steps } }]))[0].result.step_errors.slice(0, -1).find(Boolean);
    if (failed) throw new Error(failed.message || 'The database rejected a query.');
  }
  const all = async (sql, ...p) => (await pipeline([[sql, p]]))[0];
  return {
    all,
    get: async (sql, ...p) => (await all(sql, ...p))[0] ?? null,
    run: async (sql, ...p) => { await all(sql, ...p); },
    init: (list) => pipeline(list.map((sql) => [sql])),
    batch,
  };
}

// Shared by the Netlify and Vercel entry files. Returns a ready "env", or a clear message when the settings are missing.
export function hostedEnv(ip, defer) {
  const { TURSO_URL, TURSO_TOKEN, DEMO, SETUP_KEY, RESET_KEY } = process.env;
  if (!TURSO_URL || !TURSO_TOKEN) {
    return { error: json({ error: 'TeenyXS needs a database. Set TURSO_URL and TURSO_TOKEN in this site\'s environment variables, then deploy again.' }, 500) };
  }
  // These hosts refuse answers and uploads over about 4.5 MB, so a backup carries fewer files here.
  return { db: turso(TURSO_URL, TURSO_TOKEN), backupRoom: 2500000, demo: DEMO === '1', setupKey: SETUP_KEY, resetKey: RESET_KEY, ip, defer };
}
