# Wraps eitny-ventures.html into dist/index.html, ready for any static host (Cloudflare Pages serves the dist folder).
$body = [IO.File]::ReadAllText("$PSScriptRoot\eitny-ventures.html")
# noindex keeps the preview out of search engines until launch. Remove it, and dist/robots.txt, when the site goes public.
$head = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex, nofollow"><link rel="icon" href="eitny-mark.svg"><style>[hidden]{display:none!important}img{max-width:100%}</style></head><body>'
New-Item -ItemType Directory -Force "$PSScriptRoot\dist" | Out-Null
[IO.File]::WriteAllText("$PSScriptRoot\dist\index.html", $head + $body + '</body></html>')
Copy-Item "$PSScriptRoot\eitny-mark.svg" "$PSScriptRoot\dist\" -Force
# Translations: i18n/en.json (ids to English keys) and one file per language. Files starting with _ are working files.
New-Item -ItemType Directory -Force "$PSScriptRoot\dist\i18n" | Out-Null
Get-ChildItem "$PSScriptRoot\i18n\*.json" -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '_*' } | Copy-Item -Destination "$PSScriptRoot\dist\i18n\" -Force
[IO.File]::WriteAllText("$PSScriptRoot\dist\robots.txt", "User-agent: *`nDisallow: /`n")
# Cloudflare Pages reads this file for response headers.
[IO.File]::WriteAllText("$PSScriptRoot\dist\_headers", "/*`n  X-Robots-Tag: noindex, nofollow`n  X-Content-Type-Options: nosniff`n  Referrer-Policy: strict-origin-when-cross-origin`n  X-Frame-Options: DENY`n")
