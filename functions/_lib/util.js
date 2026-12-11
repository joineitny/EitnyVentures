// Shared helpers for the Pages Functions. Files under functions/_lib are not routes.

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

export const fail = (status, error) => json({ error }, status);

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

export async function sha256(text) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compares two strings without stopping at the first difference.
export function same(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Passwords: PBKDF2-SHA256. 100,000 iterations is the most Cloudflare Workers allow.
const ITER = 100000;
async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64url(salt)}$${b64url(await derive(password, salt, ITER))}`;
}
export async function verifyPassword(password, stored) {
  const [kind, iter, salt, hash] = String(stored).split('$');
  if (kind !== 'pbkdf2' || !salt || !hash) return false;
  return same(b64url(await derive(password, fromB64url(salt), Number(iter))), hash);
}
// Used when the email is unknown, so a wrong email takes as long as a wrong password.
export const DUMMY_HASH = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// Temporary passwords given out by an admin: no look-alike characters.
export function tempPassword(len = 16) {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(len * 2));
  let out = '';
  for (const b of r) { if (b < 248) out += abc[b % abc.length]; if (out.length === len) break; }
  return out;
}

export const passwordProblem = (p) =>
  typeof p !== 'string' || p.length < 12 ? 'Use at least 12 characters.' : p.length > 128 ? 'Use at most 128 characters.' : '';

export const EMAIL = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,190}\.[a-z]{2,24}$/i;
export const ADDR = /^0x[0-9a-fA-F]{40}$/;

// Trims, drops control characters, cuts to max length.
export const clean = (v, max = 200) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);

export async function readJson(request, limit = 20000) {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'The request is too large.');
  try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch { throw new HttpError(400, 'The request is not valid JSON.'); }
}

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export const now = () => new Date().toISOString();
export const ipOf = (request) => request.headers.get('cf-connecting-ip') || '0.0.0.0';

// Rate limits. count() reads recent attempts, note() records one. Rows older than a day are removed.
export async function count(db, key, windowSec) {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND at > ?').bind(key, Date.now() - windowSec * 1000).first();
  return r ? r.n : 0;
}
export async function note(db, key) {
  await db.batch([
    db.prepare('INSERT INTO attempts (key, at) VALUES (?, ?)').bind(key, Date.now()),
    db.prepare('DELETE FROM attempts WHERE at < ?').bind(Date.now() - 86400000),
  ]);
}

// Sessions live in an HttpOnly cookie. __Host- means: Secure, path /, no Domain attribute.
export const COOKIE = '__Host-ev_session';
export const SESSION_DAYS = 7;
export const sessionCookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

export function cookieValue(request) {
  const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,100})`));
  return m ? m[1] : '';
}

export async function createSession(db, userId) {
  const token = randomToken(32), t = Date.now();
  await db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), userId, t, t + SESSION_DAYS * 86400000).run();
  return sessionCookie(token, SESSION_DAYS * 86400);
}

// Returns the signed-in user, or null.
export async function currentUser(context) {
  const token = cookieValue(context.request);
  if (!token) return null;
  const idHash = await sha256(token);
  const u = await context.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.must_change, u.disabled, u.totp_on, s.id_hash FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = ? AND s.expires_at > ?`).bind(idHash, Date.now()).first();
  if (!u || u.disabled) return null;
  return u;
}

export async function requireUser(context, { admin = false, allowMustChange = false } = {}) {
  const u = await currentUser(context);
  if (!u) throw new HttpError(401, 'Please log in.');
  if (u.must_change && !allowMustChange) throw new HttpError(403, 'Set a new password first.');
  if (admin && u.role !== 'admin') throw new HttpError(403, 'This needs an administrator account.');
  return u;
}
