import { fail, HttpError } from '../_lib/util.js';

// Runs before every /api route.
// - Requests that change something must come from this site (Origin check) and send JSON.
// - Responses are never cached.
// - Errors become short JSON messages; details stay in the Cloudflare logs.
export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return fail(503, 'The database is not connected yet.');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const origin = request.headers.get('origin');
    if (!origin || origin !== new URL(request.url).origin) return fail(403, 'Requests must come from this site.');
    if (!(request.headers.get('content-type') || '').startsWith('application/json')) return fail(415, 'Send JSON.');
  }
  let res;
  try {
    res = await context.next();
  } catch (e) {
    if (e instanceof HttpError) res = fail(e.status, e.message);
    else { console.error(e); res = fail(500, 'Something went wrong. Please try again.'); }
  }
  res = new Response(res.body, res);
  res.headers.set('cache-control', 'no-store');
  res.headers.set('x-content-type-options', 'nosniff');
  return res;
}
