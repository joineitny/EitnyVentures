// Local preview: serves dist/ and runs functions/api against an in-memory SQLite database.
//   node tests/dev-server.js        → http://localhost:8788
// The setup token below works only here. In Cloudflare you set your own SETUP_TOKEN secret.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import * as mw from '../functions/api/_middleware.js';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(join(ROOT, 'migrations/0001_init.sql'), 'utf8'));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
});
const env = { SETUP_TOKEN: 'local-dev-setup-token-0123456789', DB: { prepare: (s) => stmt(s), batch: async (l) => { db.exec('BEGIN'); try { for (const s of l) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } } };

const routes = {};
for (const p of ['apply', 'contact', 'auth/login', 'auth/logout', 'auth/me', 'auth/password', 'admin/setup', 'admin/applications', 'admin/messages', 'admin/users'])
  routes['/api/' + p] = await import('../functions/api/' + p + '.js');

const types = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:8788');
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = { ...req.headers, 'cf-connecting-ip': '127.0.0.1' };
    const request = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const mod = routes[url.pathname], h = mod && mod['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()];
    const context = { request, env, next: async () => (h ? h(context) : new Response('{"error":"Not found."}', { status: 404 })) };
    const out = await mw.onRequest(context);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    return res.end(Buffer.from(await out.arrayBuffer()));
  }
  const f = join(ROOT, 'dist', url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
  if (!f.startsWith(join(ROOT, 'dist')) || !existsSync(f)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(f));
}).listen(8788, '127.0.0.1', () => console.log('http://localhost:8788'));
