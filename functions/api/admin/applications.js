import { json, fail, readJson, requireUser, hashPassword, randomToken, now } from '../../_lib/util.js';
import { sendMail, issueLink, inviteText } from '../../_lib/mail.js';

// GET /api/admin/applications — the latest 500 applications.
export async function onRequestGet(context) {
  await requireUser(context, { admin: true });
  const { results } = await context.env.DB.prepare(
    'SELECT id, created_at, first_name, last_name, email, telegram, country, applicant_type, interests, wallets, message, status FROM applications ORDER BY id DESC LIMIT 500').all();
  return json({ applications: results });
}

// POST /api/admin/applications {id, action: 'approve' | 'reject'}
// Approve creates an investor account and emails a one-time link to choose a password.
// If the email cannot be sent, the link is returned so the admin can send it another way.
export async function onRequestPost(context) {
  const admin = await requireUser(context, { admin: true });
  const { env, request } = context, db = env.DB, b = await readJson(request);
  const id = Number(b.id);
  const app = Number.isInteger(id) ? await db.prepare('SELECT * FROM applications WHERE id = ?').bind(id).first() : null;
  if (!app) return fail(404, 'Application not found.');
  if (app.status !== 'new') return fail(409, `This application is already ${app.status}.`);

  if (b.action === 'reject') {
    await db.prepare("UPDATE applications SET status = 'rejected', reviewed_at = ?, reviewed_by = ? WHERE id = ?").bind(now(), admin.id, id).run();
    return json({ ok: true });
  }
  if (b.action !== 'approve') return fail(400, 'Choose approve or reject.');
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(app.email).first()) return fail(409, 'An account with this email already exists.');

  const name = `${app.first_name} ${app.last_name}`;
  // The account starts with a random password nobody knows; the invitation link sets the real one.
  await db.batch([
    db.prepare("INSERT INTO users (email, name, role, pw, must_change, application_id, created_at) VALUES (?, ?, 'investor', ?, 0, ?, ?)")
      .bind(app.email, name, await hashPassword(randomToken(24)), id, now()),
    db.prepare("UPDATE applications SET status = 'approved', reviewed_at = ?, reviewed_by = ? WHERE id = ?").bind(now(), admin.id, id),
  ]);
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(app.email).first();
  const link = await issueLink(db, env, request, user.id, 'invite');
  const sent = await sendMail(env, { to: app.email, subject: 'Your Eitny Ventures account', text: inviteText(app.first_name, link) });
  return json(sent.ok ? { ok: true, email: app.email, emailed: true } : { ok: true, email: app.email, emailed: false, link });
}
