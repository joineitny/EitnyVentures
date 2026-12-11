# Eitny Ventures

Website, investor panel and admin area. Static site in `dist/`, API in `functions/` (Cloudflare Pages Functions), data in Cloudflare D1.

## Files

- `eitny-ventures.html` — the site source. Edit this file, then build.
- `build.ps1` / `build.py` — build `dist/` from the source (Windows / macOS and Linux). Same output.
- `snapshot.py` — saves the latest Hyperliquid readings of the main account into the source.
- `dist/` — what Cloudflare serves: `index.html`, the logo, `robots.txt` and `_headers`.
- `functions/api/` — the API. `functions/_lib/util.js` holds shared code (passwords, sessions, rate limits).
- `migrations/0001_init.sql` — database tables.
- `wrangler.toml` — Cloudflare settings: build output folder and the D1 binding.
- `tests/api.test.js` — API tests on a local SQLite database: `node tests/api.test.js` (Node 22.5+).
- `tests/dev-server.js` — local preview of site and API: `node tests/dev-server.js`, then http://localhost:8788.

## Build

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

```sh
python3 build.py
```

Commit `dist/` together with the source: Cloudflare serves `dist/` as it is and runs no build.

## Cloudflare

- Pages project `eitnyventures`, connected to this repository. Every commit to `main` deploys.
- Build command: none. Output directory: `dist` (set in `wrangler.toml`).
- D1 database `eitny`, bound as `DB` in `wrangler.toml`.
- Secret `SETUP_TOKEN` (Pages project → Settings → Variables and Secrets), 24+ random characters.
  It opens `/#admin-setup` to create the first administrator. Remove it after that.

## Accounts

1. A visitor sends an application (`/#login`, Apply). It is stored in D1. The team gets an email at hello@eitnyventures.com
   and the applicant gets a short confirmation.
2. An administrator opens `/#admin`, reviews it and presses Approve. The person receives an invitation email with a
   one-time link (7 days) to choose a password.
3. Forgotten password: "Forgot your password?" on the log-in page emails a one-time link (1 hour).
   An administrator can also send one from the Accounts tab.
4. Contact form messages are stored and forwarded to hello@eitnyventures.com. Replying to that email answers the sender.

If an email cannot be sent, the admin page shows the one-time link instead, so it can be sent by hand.

Security: passwords hashed with PBKDF2-SHA256 (100,000 iterations), sessions in an HttpOnly, Secure, SameSite=Strict
cookie with only a hash stored, one-time links stored only as hashes, 5 failed log-ins lock an email for 15 minutes,
forms rate-limited per connection, requests that change data must come from the site itself.

## Email

- Sent through Cloudflare Email Sending from no-reply@eitnyventures.com, with replies going to hello@eitnyventures.com.
- Pages Functions cannot hold the email binding, so a small Worker in `mailer/` sends the mail. It has no public address;
  the site reaches it through the `MAILER` service binding in `wrangler.toml`.
- Worker `eitny-mailer` in Cloudflare is connected to this repository with root directory `mailer`, so commits redeploy it.
- `ADMIN_EMAIL` in `wrangler.toml` sets where notifications go.
- Delivery and bounces: Cloudflare → Email Service → Email Sending → eitnyventures.com → Activity log.

## Cookies and analytics

- First visit shows a cookie banner: Accept all, Reject non-essential, or Settings by category
  (Functionality, Performance and analytics, Marketing). "Cookie settings" in the footer reopens it.
- The choice is stored for 12 months in the `ev_consent` cookie. The sign-in cookie is essential and always on.
- With Functionality allowed, the log-in email is remembered for 30 days (`ev_email`).
- Analytics and marketing tags load only after consent, from `CONFIG.analytics` in `eitny-ventures.html`:
  `cloudflare` (Web Analytics token), `ga4` (Google Analytics ID, `G-…`), `metaPixel` (Meta Pixel ID).
  All empty: nothing third-party is loaded. When a visitor withdraws consent, their cookies are removed and the page reloads.

## Two-step verification

Optional for every account: Account tab in the investor panel, or the bottom of the Admin page. It uses an authenticator app (TOTP, 6 digits, 30 seconds) and gives 10 one-time recovery codes.

- Log-in asks for the code after a correct password. A password reset link does not skip it.
- An admin can turn it off for another account (Admin → Accounts → Turn off 2FA), for example after a lost phone. Confirm who is asking first.
- If the only admin loses both the phone and the recovery codes, run in the D1 console:
  `UPDATE users SET totp_on = 0, totp_secret = NULL WHERE email = 'you@example.com'; DELETE FROM recovery_codes WHERE user_id = (SELECT id FROM users WHERE email = 'you@example.com');`
- Schema: `migrations/0003_two_factor.sql`. Run it in the D1 console before deploying code that uses it.

## Languages

English, Korean and Simplified Chinese, chosen in the header and remembered in the browser. A first visit follows the browser language.

- `i18n/en.json` maps ids to the English text of each block, with numbers and dates replaced by `{A}`, `{B}`, …
- `i18n/ko.json` and `i18n/zh.json` map the same ids to translations. Text without a translation stays in English.
- When you change English text in `eitny-ventures.html`, its block gets a new key: add it to `en.json` under a new id and translate it in both files. The old entry can stay.
- The admin area and emails stay in English. Legal pages show a note that the English version prevails.

## Content settings

Everything the site shows as fact lives in the `CONFIG` block at the top of the script in `eitny-ventures.html`.
Fill it only with information you can back with a source.

## Trading account in the panel

The investor panel reads the first account in `CONFIG.hl.accounts`. While that list is empty, it falls back to the
first test account in `CONFIG.hl.tests`. Data comes live from Hyperliquid's public API; `snap` is a saved copy,
refreshed with `python3 snapshot.py`.

## Status

- The ETN token has not been created. All ETN balances, supply and price in the panel are sample values.
- The preview is excluded from search engines (`noindex` and `robots.txt`). Remove both at launch.
