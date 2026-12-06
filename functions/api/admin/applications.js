import { json, fail, readJson, requireUser, hashPassword, tempPassword, now } from '../../_lib/util.js';

// GET /api/admin/applications — the latest 500 applications.
export async function onRequestGet(context) {
  await requireUser(context, { admin: true });
  const { results } = await context.env.DB.prepare(
    'SELECT id, created_at, first_name, last_name, email, telegram, country, applicant_type, interests, wallets, message, status FROM applications ORDER BY id DESC LIMIT 500').all();
  return json({ applications: results });
}

// POST /api/admin/applications {id, action: 'approve' | 'reject'}
// Approve creates an investor account with a temporary password, returned once.
export async function onRequestPost(context) {
  const admin = await requireUser(context, { admin: true });
  const db = context.env.DB, b = await readJson(context.request);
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
  const temp = tempPassword();
  await db.batch([
    db.prepare("INSERT INTO users (email, name, role, pw, must_change, application_id, created_at) VALUES (?, ?, 'investor', ?, 1, ?, ?)")
      .bind(app.email, `${app.first_name} ${app.last_name}`, await hashPassword(temp), id, now()),
    db.prepare("UPDATE applications SET status = 'approved', reviewed_at = ?, reviewed_by = ? WHERE id = ?").bind(now(), admin.id, id),
  ]);
  return json({ ok: true, email: app.email, tempPassword: temp });
}
