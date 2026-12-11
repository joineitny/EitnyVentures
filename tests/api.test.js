// Runs the Pages Functions and the mail Worker against a local SQLite copy of the schema.
// No network, no Cloudflare account. Node 22.5+:   node tests/api.test.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as mw from '../functions/api/_middleware.js';
import mailer from '../mailer/src/index.js';

import { codeAt } from '../functions/_lib/totp.js';

const ROUTES = ['apply', 'contact', 'auth/login', 'auth/logout', 'auth/me', 'auth/password', 'auth/forgot', 'auth/set-password', 'auth/2fa',
  'admin/setup', 'admin/applications', 'admin/messages', 'admin/users'];
const routes = {};
for (const p of ROUTES) routes['/api/' + p] = await import('../functions/api/' + p + '.js');

// Minimal D1 on top of node:sqlite: prepare/bind/first/all/run and batch.
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_tokens.sql', '0003_two_factor.sql']) db.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => { db.exec('BEGIN'); try { for (const s of list) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

// The real mail Worker, with a fake send_email binding that records messages.
const outbox = [];
let mailDown = false;
const workerEnv = { EMAIL: { send: async (m) => { if (mailDown) { const e = new Error('down'); e.code = 'E_INTERNAL_SERVER_ERROR'; throw e; } outbox.push(m); return { messageId: 'm' + outbox.length }; } } };
const MAILER = { fetch: (url, init) => mailer.fetch(new Request(url, init), workerEnv) };

const ORIGIN = 'https://eitnyventures.com';
const env = { DB: d1(), SETUP_TOKEN: 'test-setup-token-0123456789abcdef', MAILER, ADMIN_EMAIL: 'hello@eitnyventures.com' };
let pending = [];

async function call(method, path, body, { cookie = '', origin = ORIGIN, ip = '203.0.113.7', type = 'application/json' } = {}) {
  const headers = { 'cf-connecting-ip': ip };
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  if (body !== undefined) headers['content-type'] = type;
  const request = new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const mod = routes[path], h = mod['onRequest' + method[0] + method.slice(1).toLowerCase()];
  const context = { request, env, waitUntil: (p) => pending.push(p), next: async () => (h ? h(context) : new Response(null, { status: 405 })) };
  const res = await mw.onRequest(context);
  await Promise.all(pending); pending = [];
  const sc = res.headers.get('set-cookie');
  return { status: res.status, data: await res.json().catch(() => null), cookie: sc ? sc.split(';')[0] : '', setCookie: sc };
}
const linkToken = (text) => (text.match(/\?t=([A-Za-z0-9_-]+)#set-password/) || [])[1];

let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('ok', name); };

const application = { firstName: 'Ann', lastName: 'Lee', email: 'Ann@Example.com', country: 'Cyprus', type: 'Individual',
  interests: ['ETN account', 'Bogus'], wallets: '0x' + '1'.repeat(40), message: '<b>hi</b>', consent: true };

await t('rejects cross-site and non-JSON posts', async () => {
  assert.equal((await call('POST', '/api/contact', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', '/api/contact', {}, { origin: '' })).status, 403);
  assert.equal((await call('POST', '/api/contact', {}, { type: 'text/plain' })).status, 415);
});

await t('application: validates, stores, emails the team and the applicant', async () => {
  assert.equal((await call('POST', '/api/apply', { ...application, wallets: '0x12' })).status, 400);
  assert.equal((await call('POST', '/api/apply', { ...application, consent: false })).status, 400);
  assert.equal((await call('POST', '/api/apply', application)).status, 201);
  const row = env.DB.raw.prepare('SELECT * FROM applications').get();
  assert.equal(row.email, 'ann@example.com'); assert.equal(row.interests, 'ETN account');
  assert.equal(outbox.length, 2);
  const team = outbox.find((m) => m.to === 'hello@eitnyventures.com'), you = outbox.find((m) => m.to === 'ann@example.com');
  assert.match(team.subject, /New application: Ann Lee/); assert.equal(team.replyTo, 'ann@example.com');
  assert.deepEqual(team.from, { email: 'no-reply@eitnyventures.com', name: 'Eitny Ventures' });
  assert.ok(team.html.includes('&lt;b&gt;hi&lt;/b&gt;') && !team.html.includes('<b>hi'), 'user text is escaped in HTML email');
  assert.match(you.subject, /received your application/);
  outbox.length = 0;
});

await t('honeypot is accepted silently, nothing stored or sent', async () => {
  assert.equal((await call('POST', '/api/apply', { ...application, website: 'spam' })).status, 200);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM applications').get().n, 1);
  assert.equal(outbox.length, 0);
});

await t('contact: stored, forwarded to the team with reply-to, rate limited', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/contact', { name: 'Bob', email: 'bob@example.com', topic: 'OTC trading', message: 'hi' }, { ip: '198.51.100.9' })).status, 201);
  assert.equal((await call('POST', '/api/contact', { name: 'Bob', email: 'bob@example.com', topic: 'OTC trading', message: 'hi' }, { ip: '198.51.100.9' })).status, 429);
  assert.equal(outbox.length, 5); assert.equal(outbox[0].replyTo, 'bob@example.com'); assert.equal(outbox[0].to, 'hello@eitnyventures.com');
  outbox.length = 0;
});

await t('a form still saves when email is down', async () => {
  mailDown = true;
  assert.equal((await call('POST', '/api/contact', { name: 'Cy', email: 'cy@example.com', topic: 'Careers', message: 'hello' }, { ip: '198.51.100.10' })).status, 201);
  mailDown = false;
});

let adminCookie;
await t('setup: needs the token, creates one admin only', async () => {
  assert.equal((await call('POST', '/api/admin/setup', { token: 'wrong', email: 'admin@eitnyventures.com', password: 'Correct-horse-42!' })).status, 403);
  assert.equal((await call('POST', '/api/admin/setup', { token: env.SETUP_TOKEN, email: 'admin@eitnyventures.com', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/admin/setup', { token: env.SETUP_TOKEN, email: 'admin@eitnyventures.com', name: 'Admin', password: 'Correct-horse-42!' })).status, 201);
  assert.equal((await call('POST', '/api/admin/setup', { token: env.SETUP_TOKEN, email: 'x@eitnyventures.com', password: 'Correct-horse-42!' })).status, 409);
});

await t('login: wrong password fails, right one sets a secure cookie', async () => {
  assert.equal((await call('POST', '/api/auth/login', { email: 'admin@eitnyventures.com', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'nope-nope-nope' })).status, 401);
  const r = await call('POST', '/api/auth/login', { email: 'ADMIN@eitnyventures.com', password: 'Correct-horse-42!' });
  assert.equal(r.status, 200);
  assert.match(r.setCookie, /^__Host-ev_session=[\w-]{40,}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800$/);
  adminCookie = r.cookie;
});

await t('admin routes need an admin', async () => {
  assert.equal((await call('GET', '/api/admin/applications')).status, 401);
  assert.equal((await call('GET', '/api/admin/applications', undefined, { cookie: adminCookie })).data.applications.length, 1);
});

let inviteToken;
await t('approve: creates the account and emails a one-time link', async () => {
  const id = env.DB.raw.prepare('SELECT id FROM applications').get().id;
  const r = await call('POST', '/api/admin/applications', { id, action: 'approve' }, { cookie: adminCookie });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true); assert.equal(r.data.link, undefined);
  assert.equal(outbox.length, 1); assert.equal(outbox[0].to, 'ann@example.com');
  inviteToken = linkToken(outbox[0].text);
  assert.ok(inviteToken, 'link in email');
  assert.ok(!env.DB.raw.prepare('SELECT hash FROM tokens').get().hash.includes(inviteToken), 'only a hash of the link is stored');
  assert.equal((await call('POST', '/api/admin/applications', { id, action: 'approve' }, { cookie: adminCookie })).status, 409);
  outbox.length = 0;
});

let annCookie;
await t('invitation link: sets the password once and signs in', async () => {
  assert.equal((await call('POST', '/api/auth/set-password', { token: inviteToken, password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/auth/set-password', { token: 'x'.repeat(43), password: 'Ann-new-password-7' })).status, 400);
  const r = await call('POST', '/api/auth/set-password', { token: inviteToken, password: 'Ann-new-password-7' });
  assert.equal(r.status, 200); annCookie = r.cookie;
  const me = await call('GET', '/api/auth/me', undefined, { cookie: annCookie });
  assert.equal(me.data.email, 'ann@example.com'); assert.equal(me.data.mustChange, false);
  assert.equal((await call('POST', '/api/auth/set-password', { token: inviteToken, password: 'Another-password-8' })).status, 400, 'link works once');
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'Ann-new-password-7' })).status, 200);
});

await t('password change in the panel: checks current, ends other sessions', async () => {
  const other = (await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'Ann-new-password-7' }, { ip: '192.0.2.1' })).cookie;
  assert.equal((await call('POST', '/api/auth/password', { current: 'wrong', next: 'Ann-newer-password-9' }, { cookie: annCookie })).status, 400);
  const r = await call('POST', '/api/auth/password', { current: 'Ann-new-password-7', next: 'Ann-newer-password-9' }, { cookie: annCookie });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: other })).status, 401);
  annCookie = r.cookie;
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: annCookie })).status, 200);
});

await t('forgot password: same answer for unknown emails, link only to real accounts', async () => {
  const a = await call('POST', '/api/auth/forgot', { email: 'nobody@example.com' });
  assert.equal(a.status, 200); assert.equal(outbox.length, 0);
  const b = await call('POST', '/api/auth/forgot', { email: 'ANN@example.com' });
  assert.deepEqual(b.data, a.data); assert.equal(outbox.length, 1);
  const tok = linkToken(outbox[0].text); outbox.length = 0;
  assert.equal((await call('POST', '/api/auth/set-password', { token: tok, password: 'Ann-reset-password-10' })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: annCookie })).status, 401, 'old sessions end');
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'Ann-reset-password-10' })).status, 200);
  for (let i = 0; i < 2; i++) await call('POST', '/api/auth/forgot', { email: 'ann@example.com' });
  assert.equal((await call('POST', '/api/auth/forgot', { email: 'ann@example.com' })).status, 429);
  outbox.length = 0; env.DB.raw.exec('DELETE FROM attempts');
});

await t('login locks after 5 failures for that email', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'bad-guess-' + i }, { ip: '192.0.2.' + (10 + i) });
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'Ann-reset-password-10' }, { ip: '192.0.2.99' })).status, 429);
  env.DB.raw.exec('DELETE FROM attempts');
});

await t('TOTP matches the RFC 6238 test vector', async () => {
  // Key "12345678901234567890" in base32; at 59 s the 8-digit code is 94287082, so 6 digits are 287082.
  assert.equal(await codeAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082');
});

await t('two-step verification: turn on, log in with a code once, recovery code, reset link, turn off', async () => {
  const login = (extra = {}, ip = '192.0.2.50') => call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'Ann-reset-password-10', ...extra }, { ip });
  const cookie = (await login()).cookie;
  const s = await call('POST', '/api/auth/2fa', { action: 'start' }, { cookie });
  assert.equal(s.status, 200); assert.match(s.data.secret, /^[A-Z2-7]{32}$/); assert.match(s.data.uri, /^otpauth:\/\/totp\/Eitny%20Ventures%3Aann%40example\.com\?secret=/);
  assert.equal((await call('POST', '/api/auth/2fa', { action: 'enable', code: '000000' }, { cookie })).status, 400);
  const step = Math.floor(Date.now() / 30000);
  const on = await call('POST', '/api/auth/2fa', { action: 'enable', code: await codeAt(s.data.secret, step) }, { cookie });
  assert.equal(on.status, 200); assert.equal(on.data.codes.length, 10);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie })).data.twoFactor, true);
  assert.ok(!env.DB.raw.prepare('SELECT hash FROM recovery_codes').get().hash.includes(on.data.codes[0].replace('-', '')), 'only hashes stored');

  const noCode = await login();
  assert.equal(noCode.status, 401); assert.equal(noCode.data.twoFactor, true); assert.equal(noCode.cookie, '');
  assert.equal((await login({ code: await codeAt(s.data.secret, step) })).status, 401, 'the code used to turn on cannot log in');
  const next = await codeAt(s.data.secret, step + 1);
  assert.equal((await login({ code: next })).status, 200);
  assert.equal((await login({ code: next })).status, 401, 'a code works once');
  assert.equal((await login({ code: on.data.codes[0].toUpperCase() })).status, 200, 'recovery code works');
  assert.equal((await login({ code: on.data.codes[0] })).status, 401, 'recovery code works once');
  env.DB.raw.exec('DELETE FROM attempts');

  await call('POST', '/api/auth/forgot', { email: 'ann@example.com' });
  const tok = linkToken(outbox.at(-1).text); outbox.length = 0;
  const reset = await call('POST', '/api/auth/set-password', { token: tok, password: 'Ann-reset-password-10' });
  assert.equal(reset.status, 200); assert.equal(reset.data.login, true); assert.equal(reset.cookie, '', 'a reset link does not skip the code');

  const c2 = (await login({ code: on.data.codes[1] })).cookie;
  assert.equal((await call('POST', '/api/auth/2fa', { action: 'disable', password: 'wrong', code: on.data.codes[2] }, { cookie: c2 })).status, 400);
  assert.equal((await call('POST', '/api/auth/2fa', { action: 'disable', password: 'Ann-reset-password-10', code: on.data.codes[2] }, { cookie: c2 })).status, 200);
  assert.equal((await login()).status, 200, 'off again: password alone');
  env.DB.raw.exec('DELETE FROM attempts');
});

await t('admin can turn off 2FA for someone who lost their phone', async () => {
  const id = env.DB.raw.prepare("SELECT id FROM users WHERE role='investor'").get().id;
  env.DB.raw.prepare('UPDATE users SET totp_on = 1, totp_secret = ? WHERE id = ?').run('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', id);
  assert.equal((await call('GET', '/api/admin/users', undefined, { cookie: adminCookie })).data.users.find((u) => u.id === id).totp_on, 1);
  assert.equal((await call('POST', '/api/admin/users', { id, action: 'reset2fa' }, { cookie: adminCookie })).status, 200);
  assert.equal(env.DB.raw.prepare('SELECT totp_on, totp_secret FROM users WHERE id = ?').get(id).totp_secret, null);
});

await t('admin reset: emails a link, or returns it when email is down', async () => {
  const id = env.DB.raw.prepare("SELECT id FROM users WHERE role='investor'").get().id;
  const r = await call('POST', '/api/admin/users', { id, action: 'reset' }, { cookie: adminCookie });
  assert.equal(r.data.emailed, true); assert.equal(outbox.length, 1); outbox.length = 0;
  mailDown = true;
  const r2 = await call('POST', '/api/admin/users', { id, action: 'reset' }, { cookie: adminCookie });
  mailDown = false;
  assert.equal(r2.data.emailed, false); assert.ok(linkToken(r2.data.link));
  assert.equal((await call('POST', '/api/admin/users', { id, action: 'disable' }, { cookie: adminCookie })).status, 200);
  assert.equal((await call('POST', '/api/auth/set-password', { token: linkToken(r2.data.link), password: 'Ann-final-password-11' })).status, 400, 'disabling voids links');
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'Ann-reset-password-10' })).status, 401);
  const self = env.DB.raw.prepare("SELECT id FROM users WHERE role='admin'").get().id;
  assert.equal((await call('POST', '/api/admin/users', { id: self, action: 'disable' }, { cookie: adminCookie })).status, 400);
});

await t('mail worker refuses bad requests', async () => {
  assert.equal((await MAILER.fetch('https://mailer/other', { method: 'POST', body: '{}' })).status, 404);
  assert.equal((await MAILER.fetch('https://mailer/send', { method: 'POST', body: JSON.stringify({ to: 'not-an-email', subject: 's', text: 't' }) })).status, 400);
  const r = await (await MAILER.fetch('https://mailer/send', { method: 'POST', body: JSON.stringify({ to: 'a@example.com', subject: 'a\r\nBcc: x@evil.example', text: 't' }) })).json();
  assert.equal(r.ok, true); assert.ok(!/[\r\n]/.test(outbox.at(-1).subject), 'no header injection through the subject');
});

await t('logout ends the session', async () => {
  assert.equal((await call('POST', '/api/auth/logout', {}, { cookie: adminCookie })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: adminCookie })).status, 401);
});

console.log(`\n${passed} checks passed`);
