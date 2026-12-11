-- Two-step verification with an authenticator app (TOTP, RFC 6238). Optional for every account.
-- Run once in the D1 console (Storage & databases → D1 → eitny-accounts → Console).

ALTER TABLE users ADD COLUMN totp_secret TEXT;                  -- base32 key; set while turning on, cleared when turned off
ALTER TABLE users ADD COLUMN totp_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN totp_step INTEGER NOT NULL DEFAULT 0; -- last 30-second step used, so a code works once

-- One-time recovery codes for a lost phone. Only a SHA-256 hash is kept.
CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  PRIMARY KEY (user_id, hash)
);
