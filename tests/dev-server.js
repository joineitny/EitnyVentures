// Local preview: serves dist/ and runs functions/api and the mail Worker against an in-memory SQLite database.
//   node tests/dev-server.js        → http://localhost:8788
// Emails are not sent: they are printed here and listed at http://localhost:8788/__dev/outbox.
// The setup token below works only here. In Cloudflare you set your own SETUP_TOKEN secret.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import * as mw from '../functions/api/_middleware.js';
import mailer from '../mailer/src/index.js';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const db = new DatabaseSync(':memory:');
for (const f of ['0001_init.sql', '0002_tokens.sql', '0003_two_factor.sql']) db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
});
const outbox = [];
const workerEnv = { EMAIL: { send: async (m) => { outbox.push({ to: m.to, subject: m.subject, text: m.text }); console.log(`\n--- email to ${m.to}: ${m.subject}\n${m.text}\n`); return { messageId: 'dev' + outbox.length }; } } };
const env = {
  SETUP_TOKEN: 'local-dev-setup-token-0123456789', ADMIN_EMAIL: 'hello@eitnyventures.com',
  MAILER: { fetch: (url, init) => mailer.fetch(new Request(url, init), workerEnv) },
  DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec('BEGIN'); try { for (const s of l) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } },
};

const routes = {};
for (const p of ['apply', 'contact', 'auth/login', 'auth/logout', 'auth/me', 'auth/password', 'auth/forgot', 'auth/set-password', 'auth/2fa', 'admin/setup', 'admin/applications', 'admin/messages', 'admin/users'])
  routes['/api/' + p] = await import('../functions/api/' + p + '.js');

const types = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.json': 'application/json; charset=utf-8' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:8788');
  if (url.pathname === '/__dev/outbox') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(outbox)); }
  // Text extraction for translations: the page posts the strings it found, saved to i18n/_extract.json.
  if (url.pathname === '/__dev/save' && req.method === 'POST') {
    const chunks = []; for await (const c of req) chunks.push(c);
    writeFileSync(join(ROOT, 'i18n', '_extract.json'), Buffer.concat(chunks));
    res.writeHead(200); return res.end('saved');
  }
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: { ...req.headers, 'cf-connecting-ip': '127.0.0.1' }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const mod = routes[url.pathname], h = mod && mod['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()];
    const context = { request, env, waitUntil: () => {}, next: async () => (h ? h(context) : new Response('{"error":"Not found."}', { status: 404 })) };
    const out = await mw.onRequest(context);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    return res.end(Buffer.from(await out.arrayBuffer()));
  }
  const f = join(ROOT, 'dist', url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
  if (!f.startsWith(join(ROOT, 'dist')) || !existsSync(f)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(f));
}).listen(8788, '127.0.0.1', () => console.log('http://localhost:8788'));
