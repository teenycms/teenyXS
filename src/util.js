// Small helpers shared by every part of the server. Nothing in here touches the database.

export const VERSION = '0.2.0';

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

// --- Two-factor codes (TOTP, RFC 6238): the 6 digits an authenticator app shows, new every 30 seconds ---

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const totpSecret = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => B32[b & 31]).join('');

export async function totpCode(secret, step) {
  const bits = [...secret].map((ch) => B32.indexOf(ch).toString(2).padStart(5, '0')).join('');
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2)), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setUint32(4, step);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const at = mac[19] & 15; // the last byte says where in the result to read four bytes
  return String((((mac[at] & 127) << 24) | (mac[at + 1] << 16) | (mac[at + 2] << 8) | mac[at + 3]) % 1e6).padStart(6, '0');
}

// Returns the 30-second step a code belongs to, or 0 if it is wrong. One step either side is accepted, for clocks that
// are a little off. "after" is the last step already used, so a code that was seen once cannot be used again.
export async function totpStep(secret, code, after = 0) {
  const t = Math.floor(Date.now() / 30000);
  for (const step of [t, t - 1, t + 1]) if (step > after && (await totpCode(secret, step)) === code) return step;
  return 0;
}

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

const PLAIN = 'p br b i em strong u s ul ol li h1 h2 h3 h4 h5 h6 blockquote code pre span div hr table thead tbody tfoot tr th td caption'.split(' ');
const SAFE_URL = '((?:https?:\\/\\/|mailto:|\\/|#)[^"<>\\s]*)';
const HREF = new RegExp(`\\shref="${SAFE_URL}"`, 'i');
const SRC = new RegExp(`\\ssrc="${SAFE_URL}"`, 'i');

// Real "<" and ">" are swapped for two marks nobody can type, so a tag is only ever something that was a tag in the
// text: "&lt;b&gt;" typed as words stays words. The name is read in one go and the look stops at the next mark, so
// each tag is looked at once and no input can make this slow.
const marked = (html) => String(html ?? '').replace(/[\x01\x02]/g, '').replace(/</g, '\x01').replace(/>/g, '\x02');
const TAG = /\x01(\/?)([a-z][a-z0-9]*)(?![a-z0-9])([^\x01\x02]*?)\/?\x02/gi;
const CLASS = /\sclass="([^"&]{1,300})"/i;

// "keep" is the text being replaced. Only class names on its own tags survive, so a helper can fix a typo without
// stripping the owner's styling, and cannot bring in classes of their own.
export function safeHtml(html, keep = '') {
  const known = new Set();
  for (const [, end, name, rest] of marked(keep).matchAll(TAG)) {
    if (!end && /^\s/.test(rest) && PLAIN.includes(name.toLowerCase())) rest.match(CLASS)?.[1].split(' ').forEach((n) => known.add(n));
  }
  return marked(html).replace(TAG, (all, end, name, rest) => {
    const tag = name.toLowerCase();
    if (rest && !/^\s/.test(rest)) return all;
    if (PLAIN.includes(tag)) {
      const names = (!end && rest.match(CLASS)?.[1].split(' ').filter((n) => known.has(n)).join(' ')) || '';
      return `<${end}${tag}${names ? ` class="${names}"` : ''}>`;
    }
    if (tag === 'a') {
      const href = !end && rest.match(HREF);
      return end ? '</a>' : href ? `<a href="${href[1]}" rel="nofollow noopener">` : all;
    }
    // A picture keeps its address and, if it has one, one of the three widths the editors offer.
    const src = tag === 'img' && !end && rest.match(SRC);
    if (!src) return all;
    const width = rest.match(/\sstyle="width:\s?(33|66|100)%;?"/i);
    return `<img src="${src[1]}" alt=""${width ? ` style="width:${width[1]}%"` : ''}>`;
  }).replace(/\x01/g, '&lt;').replace(/\x02/g, '&gt;');
}

// For text that is not formatted: a "<" that would start a tag gets a space after it, so it can never become one,
// wherever that text is shown later. "5 < 6" stays as typed.
export const noTags = (text) => String(text ?? '').replace(/<(?=[a-z\/!?])/gi, '< ');
