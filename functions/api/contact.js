import { json, fail, readJson, clean, EMAIL, now, ipOf, sha256, count, note } from '../_lib/util.js';

const TOPICS = ['OTC trading', 'Liquidity for a token', 'Node access', 'Governance and delegation', 'Ventures', 'Investing in the algo portfolio', 'Careers'];

// POST /api/contact — stores a message for the team.
export async function onRequestPost({ request, env }) {
  const db = env.DB, b = await readJson(request);
  if (clean(b.website)) return json({ ok: true }); // honeypot
  const ipKey = 'contact:' + (await sha256(ipOf(request)));
  if ((await count(db, ipKey, 3600)) >= 5) return fail(429, 'Too many messages from this connection. Try again in an hour.');

  const m = { name: clean(b.name, 120), email: clean(b.email, 254).toLowerCase(), topic: clean(b.topic, 60), message: clean(b.message, 5000) };
  if (!m.name || !m.message) return fail(400, 'Fill in your name and message.');
  if (!EMAIL.test(m.email)) return fail(400, 'Enter a valid email address.');
  if (!TOPICS.includes(m.topic)) return fail(400, 'Choose a topic.');

  await note(db, ipKey);
  await db.prepare('INSERT INTO messages (created_at, name, email, topic, message) VALUES (?, ?, ?, ?, ?)')
    .bind(now(), m.name, m.email, m.topic, m.message).run();
  return json({ ok: true }, 201);
}
