import { json, fail, currentUser } from '../../_lib/util.js';

// GET /api/auth/me — who is signed in.
export async function onRequestGet(context) {
  const u = await currentUser(context);
  if (!u) return fail(401, 'Please log in.');
  return json({ email: u.email, name: u.name, role: u.role, mustChange: !!u.must_change, twoFactor: !!u.totp_on });
}
