import { json, fail, readJson, hashPassword, passwordProblem, createSession, now, sha256, ipOf, count, note } from '../../_lib/util.js';

// POST /api/auth/set-password {token, password} — uses an invitation or reset link.
// The link works once. All of the user's links and sessions end; this browser is signed in,
// unless two-step verification is on: then the answer is {login: true} and the user logs in with a code.
export async function onRequestPost({ request, env }) {
  const db = env.DB, b = await readJson(request);
  const ipKey = 'setpw:' + (await sha256(ipOf(request)));
  if ((await count(db, ipKey, 900)) >= 10) return fail(429, 'Too many attempts. Wait 15 minutes and try again.');
  const token = typeof b.token === 'string' ? b.token : '';
  const t = /^[A-Za-z0-9_-]{40,60}$/.test(token)
    ? await db.prepare('SELECT t.user_id, u.email, u.disabled, u.totp_on FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ? AND t.expires_at > ?')
      .bind(await sha256(token), Date.now()).first()
    : null;
  if (!t || t.disabled) { await note(db, ipKey); return fail(400, 'This link is not valid any more. Ask for a new one.'); }
  const problem = passwordProblem(b.password);
  if (problem) return fail(400, problem);
  const local = t.email.split('@')[0].toLowerCase();
  if (local.length >= 4 && b.password.toLowerCase().includes(local)) return fail(400, 'Do not use your email name in the password.');

  await db.batch([
    db.prepare('UPDATE users SET pw = ?, must_change = 0, password_changed_at = ? WHERE id = ?').bind(await hashPassword(b.password), now(), t.user_id),
    db.prepare('DELETE FROM tokens WHERE user_id = ?').bind(t.user_id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(t.user_id),
  ]);
  if (t.totp_on) return json({ ok: true, login: true });
  return json({ ok: true }, 200, { 'set-cookie': await createSession(db, t.user_id) });
}
