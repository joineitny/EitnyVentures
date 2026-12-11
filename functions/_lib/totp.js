// Two-step verification: TOTP (RFC 6238, SHA-1, 6 digits, 30 seconds), the kind every authenticator app reads.
import { sha256 } from './util.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function fromBase32(s) {
  let bits = 0, value = 0; const out = [];
  for (const c of s.replace(/[\s=]/g, '').toUpperCase()) {
    const i = B32.indexOf(c); if (i < 0) return null;
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

// 160-bit key, as RFC 4226 recommends. Shown to the user as 32 letters and digits.
export const newSecret = () => base32(crypto.getRandomValues(new Uint8Array(20)));

export async function codeAt(secret, step) {
  const key = await crypto.subtle.importKey('raw', fromBase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8); let s = step;
  for (let i = 7; i >= 0; i--) { msg[i] = s & 255; s = Math.floor(s / 256); }
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg)), o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
}

// Returns the step the code belongs to, allowing one step of clock drift each way, or 0.
// A step at or before lastStep is refused, so a code cannot be used twice.
export async function checkCode(secret, code, lastStep = 0, t = Date.now()) {
  if (!secret || !/^\d{6}$/.test(code)) return 0;
  const now = Math.floor(t / 30000);
  for (const step of [now, now - 1, now + 1]) if (step > lastStep && (await codeAt(secret, step)) === code) return step;
  return 0;
}

export const otpauthUri = (secret, email) =>
  `otpauth://totp/${encodeURIComponent('Eitny Ventures:' + email)}?secret=${secret}&issuer=${encodeURIComponent('Eitny Ventures')}&algorithm=SHA1&digits=6&period=30`;

// Recovery codes: 10 of the form xxxx-xxxx, no look-alike characters.
export function recoveryCodes(n = 10) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', out = [];
  while (out.length < n) {
    let c = '';
    for (const b of crypto.getRandomValues(new Uint8Array(16))) { if (b < 248) c += abc[b % abc.length]; if (c.length === 8) break; }
    if (c.length === 8) out.push(c.slice(0, 4) + '-' + c.slice(4));
  }
  return out;
}
export const normalRecovery = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
export const recoveryHash = (s) => sha256('recovery:' + normalRecovery(s));

// Checks a 6-digit code or a recovery code for a user with 2FA on. Uses it up. Returns true or false.
export async function useSecondFactor(db, user, raw) {
  const code = String(raw || '').trim().replace(/\s/g, '');
  if (/^\d{6}$/.test(code)) {
    const step = await checkCode(user.totp_secret, code, user.totp_step);
    if (!step) return false;
    const r = await db.prepare('UPDATE users SET totp_step = ? WHERE id = ? AND totp_step < ?').bind(step, user.id, step).run();
    return r.meta.changes === 1;
  }
  if (normalRecovery(code).length === 8) {
    const r = await db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND hash = ?').bind(user.id, await recoveryHash(code)).run();
    return r.meta.changes === 1;
  }
  return false;
}
