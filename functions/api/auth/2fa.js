import { json, fail, readJson, clean, requireUser, verifyPassword, sha256, count, note } from '../../_lib/util.js';
import { newSecret, otpauthUri, checkCode, recoveryCodes, recoveryHash, useSecondFactor } from '../../_lib/totp.js';

// POST /api/auth/2fa — two-step verification for the signed-in user. Optional for every account.
//   {action: 'start'}                  new key; 2FA stays off until confirmed
//   {action: 'enable', code}           confirms the key with a code from the app; returns 10 recovery codes once
//   {action: 'disable', password, code} needs the password and a code or a recovery code
export async function onRequestPost(context) {
  const me = await requireUser(context);
  const db = context.env.DB, b = await readJson(context.request);
  const u = await db.prepare('SELECT id, email, pw, totp_on, totp_secret, totp_step FROM users WHERE id = ?').bind(me.id).first();
  const key = '2fa:' + (await sha256(String(u.id)));
  if ((await count(db, key, 900)) >= 5) return fail(429, 'Too many attempts. Wait 15 minutes and try again.');

  if (b.action === 'start') {
    if (u.totp_on) return fail(409, 'Two-step verification is already on.');
    const secret = newSecret();
    await db.prepare('UPDATE users SET totp_secret = ?, totp_step = 0 WHERE id = ?').bind(secret, u.id).run();
    return json({ secret, uri: otpauthUri(secret, u.email) });
  }

  if (b.action === 'enable') {
    if (u.totp_on) return fail(409, 'Two-step verification is already on.');
    if (!u.totp_secret) return fail(400, 'Start again: press Turn on.');
    const step = await checkCode(u.totp_secret, clean(b.code, 10).replace(/\s/g, ''), 0);
    if (!step) { await note(db, key); return fail(400, 'The code is not correct. Check the time on your phone and use the newest code.'); }
    const codes = recoveryCodes();
    await db.batch([
      db.prepare('UPDATE users SET totp_on = 1, totp_step = ? WHERE id = ?').bind(step, u.id),
      db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(u.id),
      ...(await Promise.all(codes.map(async (c) => db.prepare('INSERT INTO recovery_codes (user_id, hash) VALUES (?, ?)').bind(u.id, await recoveryHash(c))))),
    ]);
    return json({ ok: true, codes });
  }

  if (b.action === 'disable') {
    if (!u.totp_on) return json({ ok: true });
    const pwOk = await verifyPassword(typeof b.password === 'string' ? b.password.slice(0, 128) : '', u.pw);
    if (!pwOk || !(await useSecondFactor(db, u, clean(b.code, 20)))) { await note(db, key); return fail(400, 'The password or the code is not correct.'); }
    await db.batch([
      db.prepare('UPDATE users SET totp_on = 0, totp_secret = NULL, totp_step = 0 WHERE id = ?').bind(u.id),
      db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(u.id),
    ]);
    return json({ ok: true });
  }
  return fail(400, 'Choose start, enable or disable.');
}
