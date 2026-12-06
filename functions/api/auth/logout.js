import { json, cookieValue, sha256, sessionCookie } from '../../_lib/util.js';

// POST /api/auth/logout — ends this session.
export async function onRequestPost({ request, env }) {
  const token = cookieValue(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
}
