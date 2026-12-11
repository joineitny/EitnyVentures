import { json, fail, readJson, requireUser } from '../../_lib/util.js';
import { sendMail, issueLink, resetText } from '../../_lib/mail.js';

// GET /api/admin/users — accounts, without password hashes or 2FA keys.
export async function onRequestGet(context) {
  await requireUser(context, { admin: true });
  const { results } = await context.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.must_change, u.disabled, u.created_at, u.password_changed_at, u.totp_on,
            (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS sessions
     FROM users u ORDER BY u.id`).bind(Date.now()).all();
  return json({ users: results });
}

// POST /api/admin/users {id, action: 'reset' | 'disable' | 'enable' | 'reset2fa'}
// reset: emails a one-time link (1 hour) to choose a new password and ends open sessions.
//        If the email cannot be sent, the link is returned instead.
// disable: blocks log-in and ends open sessions. An admin cannot reset or disable themselves here.
// reset2fa: turns two-step verification off for someone who lost their phone and recovery codes; ends sessions.
export async function onRequestPost(context) {
  const admin = await requireUser(context, { admin: true });
  const { env, request } = context, db = env.DB, b = await readJson(request), id = Number(b.id);
  const u = Number.isInteger(id) ? await db.prepare('SELECT id, email FROM users WHERE id = ?').bind(id).first() : null;
  if (!u) return fail(404, 'User not found.');
  if (u.id === admin.id) return fail(400, 'Change your own password in the Account tab.');
  const end = db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id);
  if (b.action === 'reset') {
    await end.run();
    const link = await issueLink(db, env, request, id, 'reset');
    const sent = await sendMail(env, { to: u.email, subject: 'Set a new password', text: resetText(link) });
    return json(sent.ok ? { ok: true, email: u.email, emailed: true } : { ok: true, email: u.email, emailed: false, link });
  }
  if (b.action === 'disable') {
    await db.batch([db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').bind(id), end, db.prepare('DELETE FROM tokens WHERE user_id = ?').bind(id)]);
    return json({ ok: true });
  }
  if (b.action === 'enable') { await db.prepare('UPDATE users SET disabled = 0 WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  if (b.action === 'reset2fa') {
    await db.batch([
      db.prepare('UPDATE users SET totp_on = 0, totp_secret = NULL, totp_step = 0 WHERE id = ?').bind(id),
      db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(id), end,
    ]);
    return json({ ok: true });
  }
  return fail(400, 'Choose reset, disable, enable or reset2fa.');
}
