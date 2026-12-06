import { json, fail, readJson, clean, EMAIL, same, hashPassword, passwordProblem, now, ipOf, sha256, count, note } from '../../_lib/util.js';

// POST /api/admin/setup — creates the first administrator.
// Works only while no administrator exists, and only with the SETUP_TOKEN secret
// that you set yourself in Cloudflare (Pages project → Settings → Variables and Secrets).
export async function onRequestPost({ request, env }) {
  const db = env.DB;
  if (!env.SETUP_TOKEN || env.SETUP_TOKEN.length < 24) return fail(403, 'Setup is closed. Set a SETUP_TOKEN secret of 24+ characters to open it.');
  const ipKey = 'setup:' + (await sha256(ipOf(request)));
  if ((await count(db, ipKey, 3600)) >= 5) return fail(429, 'Too many attempts. Try again in an hour.');
  const b = await readJson(request);
  if (!same(String(b.token ?? ''), env.SETUP_TOKEN)) { await note(db, ipKey); return fail(403, 'The setup token is not correct.'); }
  if (await db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").first()) return fail(409, 'An administrator already exists. Setup is closed.');

  const email = clean(b.email, 254).toLowerCase(), name = clean(b.name, 120), problem = passwordProblem(b.password);
  if (!EMAIL.test(email)) return fail(400, 'Enter a valid email address.');
  if (problem) return fail(400, problem);
  await db.prepare("INSERT INTO users (email, name, role, pw, must_change, created_at, password_changed_at) VALUES (?, ?, 'admin', ?, 0, ?, ?)")
    .bind(email, name, await hashPassword(b.password), now(), now()).run();
  return json({ ok: true }, 201);
}
