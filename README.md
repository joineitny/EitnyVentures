# Eitny Ventures

Website prototype and investor panel preview. Static HTML, no server yet.

## Files

- `eitny-ventures.html` — the source. Edit this file.
- `build.ps1` — builds `dist/` from the source. Run it after every edit.
- `dist/` — what the host serves: `index.html`, the logo, `robots.txt` and `_headers`.
- `eitny-mark.svg` — the logo.

## Build

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

## Cloudflare Pages

Live preview: https://eitnyventures.pages.dev (project `eitnyventures`, direct upload).
To update it, run the build, then upload the contents of `dist` as a new deployment in the project.

If the project is later connected to this repository instead:

- Framework preset: None
- Build command: leave empty
- Build output directory: `dist`

The preview is excluded from search engines (`noindex` and `robots.txt`). Remove both at launch.

## Content settings

Everything the site shows as fact lives in the `CONFIG` block at the top of the script in `eitny-ventures.html`:
headline figures, licences, legal details, accounts, token wallets, weekly reports, portfolio, jobs, events and contacts.
Fill these only with information you can back with a source.

## Status

- The ETN token has not been created. All ETN balances, supply and price in the panel are sample values.
- Trading results in the panel come from a Hyperliquid test account.
- Forms do not send anything yet.
