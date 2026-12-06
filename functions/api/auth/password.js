import { json, fail, readJson, requireUser, verifyPassword, hashPassword, passwordProblem, createSession, now, sha256, count, note } from '../../_lib/util.js';

// POST /api/auth/password — change the password. Needs the current one.
// Every other session of this user ends; this browser gets a fresh session.
export async function onRequestPost(context) {
  const { request, env } = context, db = env.DB;
  const u = await requireUser(context, { allowMustChange: true });
  const b = await readJson(request);
  const key = 'pwchange:' + (await sha256(String(u.id)));
  if ((await count(db, key, 900)) >= 5) return fail(429, 'Too many failed attempts. Wait 15 minutes and try again.');

  const row = await db.prepare('SELECT pw FROM users WHERE id = ?').bind(u.id).first();
  if (!(await verifyPassword(String(b.current ?? '').slice(0, 128), row.pw))) {
    await note(db, key);
    return fail(400, 'Your current password is not correct.');
  }
  const next = typeof b.next === 'string' ? b.next : '';
  const problem = passwordProblem(next);
  if (problem) return fail(400, problem);
  if (next === b.current) return fail(400, 'Choose a password different from the current one.');
  if (next.toLowerCase().includes(u.email.split('@')[0].toLowerCase()) && u.email.split('@')[0].length >= 4)
    return fail(400, 'Do not use your email name in the password.');

  await db.batch([
    db.prepare('UPDATE users SET pw = ?, must_change = 0, password_changed_at = ? WHERE id = ?').bind(await hashPassword(next), now(), u.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': await createSession(db, u.id) });
}
