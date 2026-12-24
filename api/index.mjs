// Vercel entry. vercel.json sends every path that is not a file in public/ to this function.

import { handle } from '../src/app.js';
import { hostedEnv } from '../src/turso.js';

// Lets a webhook finish after the response is sent, without installing Vercel's helper package.
const defer = (p) => globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil?.(p);

export default {
  fetch(request) {
    const h = request.headers;
    const env = hostedEnv(h.get('x-real-ip') || (h.get('x-forwarded-for') || '').split(',')[0].trim(), defer);
    if (env.error) return env.error;
    // The rewrite keeps the original path, but make sure the address is absolute before handing it on.
    const url = new URL(request.url, `https://${h.get('host')}`);
    return handle(url.href === request.url ? request : new Request(url, request), env);
  },
};
