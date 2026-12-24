// Small helpers shared by every part of the server. Nothing in here touches the database.

export const VERSION = '0.1.0';

export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
export const parse = (s, fallback) => { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const isUrl = (s) => /^https?:\/\/\S+$/.test(s);

export const slugify = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

// --- Responses ---

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-method, mcp-name',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'access-control-max-age': '86400',
};

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...CORS, ...headers },
});

export const text = (body, type) => new Response(body, {
  headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' },
});

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

// --- Crypto (Web Crypto only, so it runs the same on Workers and Node) ---

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export const fromBase64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

export const randomToken = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export async function hmac(secret, body) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
}

// 100,000 rounds is the most Cloudflare Workers allows for PBKDF2.
const ROUNDS = 100000;

async function pbkdf2(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(saltHex.match(/../g), (h) => parseInt(h, 16));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, key, 256));
}

export async function hashPassword(password) {
  const salt = randomToken(16);
  return `pbkdf2$${ROUNDS}$${salt}$${await pbkdf2(password, salt, ROUNDS)}`;
}

// A missing user still gets a full hash run, so the response time does not reveal which emails exist.
export async function checkPassword(password, stored) {
  const [, rounds, salt, hash] = String(stored || `pbkdf2$${ROUNDS}$${'0'.repeat(32)}$`).split('$');
  const got = await pbkdf2(password, salt, Math.min(+rounds || ROUNDS, ROUNDS));
  let diff = got.length ^ hash.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i % (hash.length || 1));
  return diff === 0;
}

// --- HTML from people we do not fully trust (share links, suggest tokens) ---
// Everything is escaped first, then a short list of plain tags is let back in without attributes.

const PLAIN = 'p|br|b|i|em|strong|u|s|ul|ol|li|h1|h2|h3|h4|h5|h6|blockquote|code|pre|span|div|hr';
const SAFE_URL = '(?:https?:\\/\\/|mailto:|\\/|#)[^"<>\\s]*';

export function safeHtml(html) {
  return String(html ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(new RegExp(`&lt;(\\/?)(${PLAIN})(?:\\s(?:(?!&gt;)[^<>])*)?\\/?&gt;`, 'gi'), '<$1$2>')
    .replace(new RegExp(`&lt;a\\s(?:(?!&gt;)[^<>])*?href="(${SAFE_URL})"(?:(?!&gt;)[^<>])*&gt;`, 'gi'), '<a href="$1" rel="nofollow noopener">')
    .replace(/&lt;\/a&gt;/gi, '</a>')
    .replace(new RegExp(`&lt;img\\s(?:(?!&gt;)[^<>])*?src="(${SAFE_URL})"(?:(?!&gt;)[^<>])*&gt;`, 'gi'), '<img src="$1" alt="">');
}
