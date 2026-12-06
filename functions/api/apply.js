import { json, fail, readJson, clean, EMAIL, ADDR, now, ipOf, sha256, count, note } from '../_lib/util.js';
import { sendMail, later, ADMIN_EMAIL, siteUrl } from '../_lib/mail.js';

const TYPES = ['Individual', 'Company', 'Fund', 'Family office', 'Token project'];
const INTERESTS = ['ETN account', 'OTC', 'Liquidity', 'Node', 'Ventures'];

// POST /api/apply — stores an account application for review and tells the team by email.
export async function onRequestPost(context) {
  const { request, env } = context, db = env.DB, b = await readJson(request);
  if (clean(b.website)) return json({ ok: true }); // honeypot: bots fill hidden fields
  const ipKey = 'apply:' + (await sha256(ipOf(request)));
  if ((await count(db, ipKey, 3600)) >= 5) return fail(429, 'Too many applications from this connection. Try again in an hour.');

  const a = {
    first: clean(b.firstName, 80), last: clean(b.lastName, 80), email: clean(b.email, 254).toLowerCase(),
    telegram: clean(b.telegram, 64), country: clean(b.country, 80), type: clean(b.type, 40), message: clean(b.message, 2000),
  };
  const interests = (Array.isArray(b.interests) ? b.interests : []).filter((x) => INTERESTS.includes(x));
  const wallets = clean(b.wallets, 2000).split(/[\s,;]+/).filter(Boolean);
  if (!a.first || !a.last || !a.country) return fail(400, 'Fill in your name and country.');
  if (!EMAIL.test(a.email)) return fail(400, 'Enter a valid email address.');
  if (!TYPES.includes(a.type)) return fail(400, 'Choose how you are applying.');
  const bad = wallets.find((w) => !ADDR.test(w));
  if (bad) return fail(400, `This does not look like a wallet address: ${bad.slice(0, 50)}`);
  if (wallets.length > 20) return fail(400, 'List at most 20 wallet addresses.');
  if (b.consent !== true) return fail(400, 'Confirm the three statements at the end of the form.');

  await note(db, ipKey);
  await db.prepare(
    `INSERT INTO applications (created_at, first_name, last_name, email, telegram, country, applicant_type, interests, wallets, message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(now(), a.first, a.last, a.email, a.telegram, a.country, a.type, interests.join(', '), wallets.join('\n'), a.message).run();

  later(context, Promise.all([
    sendMail(env, {
      to: ADMIN_EMAIL(env), replyTo: a.email, subject: `New application: ${a.first} ${a.last}`,
      text: `New account application\n\nName: ${a.first} ${a.last}\nEmail: ${a.email}\nTelegram: ${a.telegram || '-'}\nCountry: ${a.country}\nApplying as: ${a.type}\nInterested in: ${interests.join(', ') || '-'}\nWallets: ${wallets.length}\n\nMessage:\n${a.message || '-'}\n\nReview it in the admin area: ${siteUrl(env, request)}/#admin`,
    }),
    sendMail(env, {
      to: a.email, subject: 'We received your application',
      text: `Hello ${a.first},\n\nThank you for applying for an Eitny Ventures account. We review every application and will write to you at this address.\n\nIf you did not send this application, ignore this email.\n\nEitny Ventures\nhello@eitnyventures.com`,
    }),
  ]));
  return json({ ok: true }, 201);
}
