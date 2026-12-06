import { json, fail, readJson, requireUser, hashPassword, tempPassword } from '../../_lib/util.js';

// GET /api/admin/users — accounts, without password hashes.
export async function onRequestGet(context) {
  await requireUser(context, { admin: true });
  const { results } = await context.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.must_change, u.disabled, u.created_at, u.password_changed_at,
            (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS sessions
     FROM users u ORDER BY u.id`).bind(Date.now()).all();
  return json({ users: results });
}

// POST /api/admin/users {id, action: 'reset' | 'disable' | 'enable'}
// reset: new temporary password, returned once; the user must change it at the next log-in.
// All three end the user's open sessions except 'enable'. An admin cannot disable or reset themselves here.
export async function onRequestPost(context) {
  const admin = await requireUser(context, { admin: true });
  const db = context.env.DB, b = await readJson(context.request), id = Number(b.id);
  const u = Number.isInteger(id) ? await db.prepare('SELECT id, email FROM users WHERE id = ?').bind(id).first() : null;
  if (!u) return fail(404, 'User not found.');
  if (u.id === admin.id) return fail(400, 'Change your own password in the Account tab.');
  const end = db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id);
  if (b.action === 'reset') {
    const temp = tempPassword();
    await db.batch([db.prepare('UPDATE users SET pw = ?, must_change = 1 WHERE id = ?').bind(await hashPassword(temp), id), end]);
    return json({ ok: true, email: u.email, tempPassword: temp });
  }
  if (b.action === 'disable') { await db.batch([db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').bind(id), end]); return json({ ok: true }); }
  if (b.action === 'enable') { await db.prepare('UPDATE users SET disabled = 0 WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  return fail(400, 'Choose reset, disable or enable.');
}
