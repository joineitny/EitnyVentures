// Email through the eitny-mailer Worker (service binding MAILER).
// Sending never blocks or breaks a request: failures are logged and reported as { ok: false }.
import { randomToken, sha256 } from './util.js';

export const ADMIN_EMAIL = (env) => env.ADMIN_EMAIL || 'hello@eitnyventures.com';
export const siteUrl = (env, request) => (env.SITE_URL || new URL(request.url).origin).replace(/\/$/, '');

export async function sendMail(env, msg) {
  if (!env.MAILER) return { ok: false, error: 'mailer_not_connected' };
  try {
    const r = await env.MAILER.fetch('https://mailer/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) console.error('mail failed', d.error || r.status);
    return { ok: r.ok && !!d.ok, error: d.error };
  } catch (e) {
    console.error('mail failed', e && e.message);
    return { ok: false, error: 'mailer_unreachable' };
  }
}

// Runs after the response is sent, when the platform allows it.
export const later = (context, promise) => (context.waitUntil ? context.waitUntil(promise) : promise);

// One-time link tokens. kind: 'invite' (7 days) or 'reset' (1 hour).
const TTL = { invite: 7 * 86400000, reset: 3600000 };
export async function issueLink(db, env, request, userId, kind) {
  const token = randomToken(32);
  await db.batch([
    db.prepare('DELETE FROM tokens WHERE user_id = ? AND kind = ?').bind(userId, kind),
    db.prepare('INSERT INTO tokens (hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), userId, kind, Date.now() + TTL[kind]),
  ]);
  return `${siteUrl(env, request)}/?t=${token}#set-password`;
}

export const inviteText = (name, link) =>
  `Hello ${name || ''},\n\nYour Eitny Ventures account is ready. Choose your password here:\n\n${link}\n\nThe link works once and expires in 7 days.\n\nIf you did not apply for an account, ignore this email.\n\nEitny Ventures\nhello@eitnyventures.com`;

export const resetText = (link) =>
  `Someone asked to reset the password of your Eitny Ventures account.\n\nChoose a new password here:\n\n${link}\n\nThe link works once and expires in 1 hour. If it was not you, ignore this email: your password stays the same.\n\nEitny Ventures\nhello@eitnyventures.com`;
