# Eitny Ventures

Website prototype and investor panel preview. Static HTML, no server yet.

## Files

- `eitny-ventures.html` — the source. Edit this file.
- `build.ps1` — builds `dist/` from the source. Run it after every edit.
- `build.py` — the same build for macOS and Linux. Both give the same `dist/`.
- `snapshot.py` — saves the latest Hyperliquid readings of the main account into the source.
- `dist/` — what the host serves: `index.html`, the logo, `robots.txt` and `_headers`.
- `eitny-mark.svg` — the logo.

## Build

Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

macOS and Linux:

```sh
python3 build.py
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

## Trading account in the panel

The investor panel reads the first account in `CONFIG.hl.accounts`: the main account,
`0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00`. Its address is listed on the Transparency page.
While that list is empty, the panel falls back to the first test account in `CONFIG.hl.tests`.

- The page reads the account live from Hyperliquid's public API. No key is used.
- Hyperliquid keeps detailed readings for about a month. Its older ones are up to two weeks apart.
  So the panel lists week-by-week results only for weeks with detailed readings. The chart and the
  result since opening cover the whole history.
- `snap` in the account entry is a saved copy of the readings. The page shows it until live data loads,
  and keeps its detailed readings after Hyperliquid has thinned them. To let the weekly table grow
  beyond a month, refresh it at least once a month, then build:

```sh
python3 snapshot.py
python3 build.py
```

- `CONFIG.sample` holds the sample ETN supply and price. They are sized so that supply × price is close
  to the value of the main account. Replace them when the token terms are decided.

## Status

- The ETN token has not been created. All ETN balances, supply and price in the panel are sample values.
- Trading results in the panel come from the main Hyperliquid account. The test account stays on the Transparency page.
- Forms do not send anything yet.
