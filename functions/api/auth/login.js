import { json, fail, readJson, clean, verifyPassword, DUMMY_HASH, createSession, ipOf, sha256, count, note } from '../../_lib/util.js';
import { useSecondFactor } from '../../_lib/totp.js';

// POST /api/auth/login {email, password, code?} — locks an email for 15 minutes after 5 failures.
// With two-step verification on, a correct password without a code answers {twoFactor: true} and no session.
export async function onRequestPost({ request, env }) {
  const db = env.DB, b = await readJson(request);
  const email = clean(b.email, 254).toLowerCase(), password = typeof b.password === 'string' ? b.password.slice(0, 128) : '';
  const emailKey = 'login:' + (await sha256(email)), ipKey = 'loginip:' + (await sha256(ipOf(request)));
  if ((await count(db, emailKey, 900)) >= 5 || (await count(db, ipKey, 900)) >= 30)
    return fail(429, 'Too many failed attempts. Wait 15 minutes and try again.');

  const u = email ? await db.prepare('SELECT id, pw, role, name, must_change, disabled, totp_on, totp_secret, totp_step FROM users WHERE email = ?').bind(email).first() : null;
  const ok = await verifyPassword(password, u ? u.pw : DUMMY_HASH);
  if (!u || !ok || u.disabled) {
    await note(db, emailKey); await note(db, ipKey);
    return fail(401, 'The email or password is not correct.');
  }
  if (u.totp_on) {
    const code = clean(b.code, 20);
    if (!code) return json({ error: 'Enter the 6-digit code from your authenticator app.', twoFactor: true }, 401);
    if (!(await useSecondFactor(db, u, code))) {
      await note(db, emailKey); await note(db, ipKey);
      return json({ error: 'The code is not correct. Use the newest code in the app, or a recovery code.', twoFactor: true }, 401);
    }
  }
  await db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(u.id, Date.now()).run();
  const cookie = await createSession(db, u.id);
  return json({ ok: true, role: u.role, name: u.name, mustChange: !!u.must_change }, 200, { 'set-cookie': cookie });
}
