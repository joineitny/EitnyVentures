#!/usr/bin/env python3
"""Same build as build.ps1, for macOS and Linux: wraps eitny-ventures.html into dist/index.html.

Run it after every edit of eitny-ventures.html:  python3 build.py
"""
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"

# noindex keeps the preview out of search engines until launch. Remove it, and dist/robots.txt, when the site goes public.
HEAD = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    '<meta name="robots" content="noindex, nofollow"><link rel="icon" href="eitny-mark.svg">'
    "<style>[hidden]{display:none!important}img{max-width:100%}</style></head><body>"
)


def write(path: Path, text: str) -> None:
    # newline="" keeps line endings exactly as given, so the output matches build.ps1 byte for byte.
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def main() -> None:
    with open(ROOT / "eitny-ventures.html", encoding="utf-8", newline="") as f:
        body = f.read()
    DIST.mkdir(exist_ok=True)
    write(DIST / "index.html", HEAD + body + "</body></html>")
    shutil.copyfile(ROOT / "eitny-mark.svg", DIST / "eitny-mark.svg")
    # Translations: i18n/en.json (ids to English keys) and one file per language. Files starting with _ are working files.
    (DIST / "i18n").mkdir(exist_ok=True)
    for f in sorted((ROOT / "i18n").glob("*.json")):
        if not f.name.startswith("_"):
            shutil.copyfile(f, DIST / "i18n" / f.name)
    write(DIST / "robots.txt", "User-agent: *\nDisallow: /\n")
    # Cloudflare Pages reads this file for response headers.
    write(
        DIST / "_headers",
        "/*\n  X-Robots-Tag: noindex, nofollow\n  X-Content-Type-Options: nosniff\n"
        "  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: DENY\n",
    )
    print("Built", DIST / "index.html")


if __name__ == "__main__":
    main()
