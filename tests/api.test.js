// Runs the Pages Functions against a local SQLite copy of the schema. No network, no Cloudflare account.
//   node tests/api.test.js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as mw from '../functions/api/_middleware.js';
import * as apply from '../functions/api/apply.js';
import * as contact from '../functions/api/contact.js';
import * as login from '../functions/api/auth/login.js';
import * as logout from '../functions/api/auth/logout.js';
import * as me from '../functions/api/auth/me.js';
import * as password from '../functions/api/auth/password.js';
import * as setup from '../functions/api/admin/setup.js';
import * as apps from '../functions/api/admin/applications.js';
import * as msgs from '../functions/api/admin/messages.js';
import * as users from '../functions/api/admin/users.js';

// Minimal D1 on top of node:sqlite: prepare/bind/first/all/run and batch.
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => { db.exec('BEGIN'); try { for (const s of list) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

const ORIGIN = 'https://eitnyventures.com';
const env = { DB: d1(), SETUP_TOKEN: 'test-setup-token-0123456789abcdef' };
const routes = { '/api/apply': apply, '/api/contact': contact, '/api/auth/login': login, '/api/auth/logout': logout, '/api/auth/me': me,
  '/api/auth/password': password, '/api/admin/setup': setup, '/api/admin/applications': apps, '/api/admin/messages': msgs, '/api/admin/users': users };

// Calls a route through the middleware, like Pages does.
async function call(method, path, body, { cookie = '', origin = ORIGIN, ip = '203.0.113.7', type = 'application/json' } = {}) {
  const headers = { 'cf-connecting-ip': ip };
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  if (body !== undefined) headers['content-type'] = type;
  const request = new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const mod = routes[path], h = mod['onRequest' + method[0] + method.slice(1).toLowerCase()];
  const context = { request, env, next: async () => (h ? h(context) : new Response(null, { status: 405 })) };
  const res = await mw.onRequest(context);
  const sc = res.headers.get('set-cookie');
  return { status: res.status, data: await res.json().catch(() => null), cookie: sc ? sc.split(';')[0] : '', setCookie: sc };
}

let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('ok', name); };

const application = { firstName: 'Ann', lastName: 'Lee', email: 'Ann@Example.com', country: 'Cyprus', type: 'Individual',
  interests: ['ETN account', 'Bogus'], wallets: '0x' + '1'.repeat(40), message: '<script>x</script>', consent: true };

await t('rejects cross-site and non-JSON posts', async () => {
  assert.equal((await call('POST', '/api/contact', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', '/api/contact', {}, { origin: '' })).status, 403);
  assert.equal((await call('POST', '/api/contact', {}, { type: 'text/plain' })).status, 415);
});

await t('application: validates and stores', async () => {
  assert.equal((await call('POST', '/api/apply', { ...application, wallets: '0x12' })).status, 400);
  assert.equal((await call('POST', '/api/apply', { ...application, consent: false })).status, 400);
  const r = await call('POST', '/api/apply', application);
  assert.equal(r.status, 201);
  const row = env.DB.raw.prepare('SELECT * FROM applications').get();
  assert.equal(row.email, 'ann@example.com');
  assert.equal(row.interests, 'ETN account');
  assert.equal(row.message, '<script>x</script>'); // stored as text; the page shows it with textContent
});

await t('honeypot is accepted silently and not stored', async () => {
  assert.equal((await call('POST', '/api/apply', { ...application, website: 'spam' })).status, 200);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM applications').get().n, 1);
});

await t('forms are rate limited per connection', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/contact', { name: 'B', email: 'b@example.com', topic: 'OTC trading', message: 'hi' }, { ip: '198.51.100.9' })).status, 201);
  assert.equal((await call('POST', '/api/contact', { name: 'B', email: 'b@example.com', topic: 'OTC trading', message: 'hi' }, { ip: '198.51.100.9' })).status, 429);
});

let adminCookie;
await t('setup: needs the token, creates one admin only', async () => {
  assert.equal((await call('POST', '/api/admin/setup', { token: 'wrong', email: 'admin@eitnyventures.com', password: 'Correct-horse-42!' })).status, 403);
  assert.equal((await call('POST', '/api/admin/setup', { token: env.SETUP_TOKEN, email: 'admin@eitnyventures.com', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/admin/setup', { token: env.SETUP_TOKEN, email: 'admin@eitnyventures.com', name: 'Admin', password: 'Correct-horse-42!' })).status, 201);
  assert.equal((await call('POST', '/api/admin/setup', { token: env.SETUP_TOKEN, email: 'x@eitnyventures.com', password: 'Correct-horse-42!' })).status, 409);
  const pw = env.DB.raw.prepare('SELECT pw FROM users').get().pw;
  assert.ok(pw.startsWith('pbkdf2$100000$') && !pw.includes('Correct'));
});

await t('login: wrong password fails, right one sets a secure cookie', async () => {
  assert.equal((await call('POST', '/api/auth/login', { email: 'admin@eitnyventures.com', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'nope-nope-nope' })).status, 401);
  const r = await call('POST', '/api/auth/login', { email: 'ADMIN@eitnyventures.com', password: 'Correct-horse-42!' });
  assert.equal(r.status, 200);
  assert.match(r.setCookie, /^__Host-ev_session=[\w-]{40,}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800$/);
  adminCookie = r.cookie;
  const stored = env.DB.raw.prepare('SELECT id_hash FROM sessions').get().id_hash;
  assert.ok(!r.cookie.includes(stored), 'only a hash of the session is stored');
});

await t('admin routes need an admin', async () => {
  assert.equal((await call('GET', '/api/admin/applications')).status, 401);
  const r = await call('GET', '/api/admin/applications', undefined, { cookie: adminCookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.applications.length, 1);
});

let investorTemp, investorCookie;
await t('approving an application creates an investor with a temporary password', async () => {
  const id = env.DB.raw.prepare('SELECT id FROM applications').get().id;
  const r = await call('POST', '/api/admin/applications', { id, action: 'approve' }, { cookie: adminCookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.tempPassword.length, 16);
  investorTemp = r.data.tempPassword;
  assert.equal((await call('POST', '/api/admin/applications', { id, action: 'approve' }, { cookie: adminCookie })).status, 409);
});

await t('investor must change the temporary password before anything else', async () => {
  const r = await call('POST', '/api/auth/login', { email: 'ann@example.com', password: investorTemp });
  assert.equal(r.status, 200); assert.equal(r.data.mustChange, true);
  investorCookie = r.cookie;
  assert.equal((await call('GET', '/api/admin/users', undefined, { cookie: investorCookie })).status, 403);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: investorCookie })).data.mustChange, true);
});

await t('password change: checks current, length, and ends other sessions', async () => {
  const other = (await call('POST', '/api/auth/login', { email: 'ann@example.com', password: investorTemp }, { ip: '192.0.2.1' })).cookie;
  assert.equal((await call('POST', '/api/auth/password', { current: 'wrong', next: 'A-new-long-password-1' }, { cookie: investorCookie })).status, 400);
  assert.equal((await call('POST', '/api/auth/password', { current: investorTemp, next: 'short' }, { cookie: investorCookie })).status, 400);
  const r = await call('POST', '/api/auth/password', { current: investorTemp, next: 'A-new-long-password-1' }, { cookie: investorCookie });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: other })).status, 401, 'other session ended');
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: investorCookie })).status, 401, 'old cookie of this browser ended');
  investorCookie = r.cookie;
  const m = await call('GET', '/api/auth/me', undefined, { cookie: investorCookie });
  assert.equal(m.status, 200); assert.equal(m.data.mustChange, false); assert.equal(m.data.role, 'investor');
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: investorTemp })).status, 401, 'temporary password no longer works');
});

await t('login locks after 5 failures for that email', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'bad-guess-' + i }, { ip: '192.0.2.' + (10 + i) });
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: 'A-new-long-password-1' }, { ip: '192.0.2.99' })).status, 429);
  env.DB.raw.exec('DELETE FROM attempts');
});

await t('admin can reset and disable an investor', async () => {
  const id = env.DB.raw.prepare("SELECT id FROM users WHERE role='investor'").get().id;
  const r = await call('POST', '/api/admin/users', { id, action: 'reset' }, { cookie: adminCookie });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: investorCookie })).status, 401, 'reset ends sessions');
  assert.equal((await call('POST', '/api/admin/users', { id, action: 'disable' }, { cookie: adminCookie })).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { email: 'ann@example.com', password: r.data.tempPassword })).status, 401, 'disabled user cannot log in');
  const self = env.DB.raw.prepare("SELECT id FROM users WHERE role='admin'").get().id;
  assert.equal((await call('POST', '/api/admin/users', { id: self, action: 'disable' }, { cookie: adminCookie })).status, 400);
});

await t('messages are listed and closed by the admin', async () => {
  const l = await call('GET', '/api/admin/messages', undefined, { cookie: adminCookie });
  assert.equal(l.data.messages.length, 5);
  assert.equal((await call('POST', '/api/admin/messages', { id: l.data.messages[0].id, status: 'done' }, { cookie: adminCookie })).status, 200);
});

await t('logout ends the session', async () => {
  assert.equal((await call('POST', '/api/auth/logout', {}, { cookie: adminCookie })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', undefined, { cookie: adminCookie })).status, 401);
});

console.log(`\n${passed} checks passed`);
