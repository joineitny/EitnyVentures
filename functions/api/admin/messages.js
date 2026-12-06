import { json, fail, readJson, requireUser } from '../../_lib/util.js';

// GET /api/admin/messages — the latest 500 contact messages.
export async function onRequestGet(context) {
  await requireUser(context, { admin: true });
  const { results } = await context.env.DB.prepare('SELECT id, created_at, name, email, topic, message, status FROM messages ORDER BY id DESC LIMIT 500').all();
  return json({ messages: results });
}

// POST /api/admin/messages {id, status: 'new' | 'done'}
export async function onRequestPost(context) {
  await requireUser(context, { admin: true });
  const b = await readJson(context.request);
  if (!['new', 'done'].includes(b.status)) return fail(400, 'Status must be new or done.');
  const r = await context.env.DB.prepare('UPDATE messages SET status = ? WHERE id = ?').bind(b.status, Number(b.id)).run();
  if (!r.meta.changes) return fail(404, 'Message not found.');
  return json({ ok: true });
}
