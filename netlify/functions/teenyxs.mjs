// Netlify entry. Files in public/ are served first. Everything else comes here.

import { handle } from '../../src/app.js';
import { hostedEnv } from '../../src/turso.js';

export default (request, context) => {
  const env = hostedEnv(context.ip || '', (p) => context.waitUntil?.(p));
  return env.error || handle(request, env);
};

export const config = { path: '/*', preferStatic: true };
