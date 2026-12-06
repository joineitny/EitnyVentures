#!/usr/bin/env python3
"""Saves the latest Hyperliquid readings of the main account into eitny-ventures.html.

The investor panel shows this snapshot until live data loads, and keeps its readings where they are
finer than what Hyperliquid still publishes. Hyperliquid keeps detailed readings for about a month,
so run this at least once a month, then build:

    python3 snapshot.py
    python3 build.py

Read-only: it calls the public "portfolio" endpoint and needs no key.
"""
import datetime
import json
import re
import sys
import urllib.request
from pathlib import Path

SRC = Path(__file__).resolve().parent / "eitny-ventures.html"
API = "https://api.hyperliquid.xyz/info"


def portfolio(address: str) -> dict:
    req = urllib.request.Request(
        API,
        data=json.dumps({"type": "portfolio", "user": address}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return dict(json.load(r))


def rows(window: dict) -> list:
    return [
        [a[0], float(a[1]), float(p[1])]
        for a, p in zip(window["accountValueHistory"], window["pnlHistory"])
    ]


def merged(p: dict) -> list:
    """All-time readings, with the finer month and week readings in place of the ones they cover.

    Must stay the same as hlStats() in eitny-ventures.html.
    """
    hist = rows(p["allTime"])
    start, end = hist[0][0], hist[-1]
    for key in ("month", "week"):
        h = [x for x in rows(p[key]) if x[0] >= start]
        if len(h) < 2:
            continue
        # A window counts profit from its own start. Shift it onto the all-time scale.
        off = end[2] - h[-1][2]
        hist = [x for x in hist if x[0] < h[0][0]] + [[x[0], x[1], x[2] + off] for x in h]
    return hist


def num(v: float) -> str:
    # Whole dollars are enough from $100,000 up.
    r = round(v) if abs(v) >= 1e5 else round(v, 2)
    return str(int(r)) if r == int(r) else str(r)


def main() -> None:
    with open(SRC, encoding="utf-8", newline="") as f:
        src = f.read()
    block = re.search(r"accounts:\[\{.*?address:'(0x[0-9a-fA-F]{40})'.*?snap:\{[^{}]*\}", src, re.S)
    if not block:
        sys.exit("No account with a snap found in CONFIG.hl.accounts.")
    address = block.group(1)
    p = portfolio(address)
    hist = merged(p)
    if len(hist) < 2:
        sys.exit("Hyperliquid returned no history for " + address)
    utc = datetime.timezone.utc
    day = lambda ms: datetime.datetime.fromtimestamp(ms / 1000, utc).strftime("%Y-%m-%d")
    snap = "snap:{value:%s,pnl:%s,vlm:%s,since:'%s',at:'%s',hist:[%s]}" % (
        num(hist[-1][1]),
        num(hist[-1][2]),
        num(float(p["allTime"]["vlm"])),
        day(hist[0][0]),
        day(hist[-1][0]),
        ",".join("[%d,%s,%s]" % (t, num(v), num(c)) for t, v, c in hist),
    )
    start = block.start() + block.group(0).rindex("snap:{")
    with open(SRC, "w", encoding="utf-8", newline="") as f:
        f.write(src[:start] + snap + src[block.end():])
    print(f"{address}: {len(hist)} readings, {day(hist[0][0])} to {day(hist[-1][0])}, "
          f"value ${hist[-1][1]:,.0f}, result ${hist[-1][2]:,.0f}")


if __name__ == "__main__":
    main()
