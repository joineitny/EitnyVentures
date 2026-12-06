import { json, fail, readJson, clean, EMAIL, ipOf, sha256, count, note } from '../../_lib/util.js';
import { sendMail, later, issueLink, resetText } from '../../_lib/mail.js';

// POST /api/auth/forgot {email} — emails a one-time reset link if the account exists.
// The answer is the same either way, so the form cannot be used to find out who has an account.
export async function onRequestPost(context) {
  const { request, env } = context, db = env.DB, b = await readJson(request);
  const email = clean(b.email, 254).toLowerCase();
  if (!EMAIL.test(email)) return fail(400, 'Enter a valid email address.');
  const ipKey = 'forgot:' + (await sha256(ipOf(request))), emailKey = 'forgotmail:' + (await sha256(email));
  if ((await count(db, ipKey, 3600)) >= 10 || (await count(db, emailKey, 3600)) >= 3)
    return fail(429, 'Too many requests. Try again in an hour.');
  await note(db, ipKey); await note(db, emailKey);

  const u = await db.prepare('SELECT id, disabled FROM users WHERE email = ?').bind(email).first();
  if (u && !u.disabled) {
    const link = await issueLink(db, env, request, u.id, 'reset');
    later(context, sendMail(env, { to: email, subject: 'Set a new password', text: resetText(link) }));
  }
  return json({ ok: true });
}
