"""Scores the predictions written in docs/notes/2026-12-30.md and adds what happened to the note.

    python -m quant.note_check       after the market has closed on 31 December 2026
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import warnings
from pathlib import Path

import pandas as pd

from .short_open import bhav

NOTE = Path("docs/notes/2026-12-30.md")
MADE, NEXT = pd.Timestamp("2026-12-30"), pd.Timestamp("2026-12-31")
AT_LOW = ["CUPID", "GCSL", "HUBTOWN", "LOTUSDEV", "ONEPOINT", "PANORAMA", "SHALPAINTS", "STYLEBAAZA", "TFCILTD"]
HEAD = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
        "Accept": "application/json", "Referer": "https://www.nseindia.com/"}


def quote(symbol: str) -> dict | None:
    """Today's figures from NSE, for a share in the ordinary or the trade-for-trade series."""
    for series in ("EQ", "BE"):
        url = f"https://www.nseindia.com/api/NextApi/apiClient/GetQuoteApi?functionName=getSymbolData&marketType=N&series={series}&symbol={urllib.parse.quote(symbol)}"
        for _ in range(2):
            try:
                got = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=HEAD), timeout=30))["equityResponse"]
                if not got:
                    break
                m, last = got[0]["metaData"], got[0]["tradeInfo"]["lastPrice"]
                if not got[0]["lastUpdateTime"].startswith(NEXT.strftime("%d-%b-%Y")):
                    return None
                return {"prev": m["previousClose"], "open": m["open"], "low": m["dayLow"], "close": last}
            except Exception:
                time.sleep(2)
    return None


def pct(a: float, b: float) -> str:
    return f"{(a / b - 1) * 100:+.1f}%"


def followups(before: pd.DataFrame, quotes: dict) -> list[str]:
    """Predictions 1 and 2: what a share that closed at its low, or came off it, did the next day."""
    rows = ["| Share | Closed at its low on 30 Dec | Next open | Next close |", "|---|---|---|---|"]
    held = []
    for s in [*AT_LOW, "SBC"]:
        b, q = before.loc[s] if s in before.index else None, quotes.get(s)
        if b is None or q is None:
            rows.append(f"| {s} | no figures | | |")
            continue
        low = b["c"] - b["l"] < 0.001 * b["c"]
        rows.append(f"| {s} | {'yes' if low else 'no'} | {pct(q['open'], q['prev'])} | {pct(q['close'], q['prev'])} |")
        if low:
            held.append((q["open"] / q["prev"] - 1, q["close"] / q["prev"] - 1))
    if held:
        o, c = pd.DataFrame(held).mean() * 100
        rows.append(f"\nOf {len(held)} that closed at the low: average next open {o:+.1f}%, next close {c:+.1f}%, {sum(x[1] < 0 for x in held)} closed lower (expected about 7 in 10, -4%).")
    return rows


def say(*cmd: str) -> str:
    env = {**__import__("os").environ, "PYTHONPATH": "research_py", "PYTHONIOENCODING": "utf-8"}
    r = subprocess.run([sys.executable, "-W", "ignore", "-m", *cmd], env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=1800)
    return (r.stdout + r.stderr).strip() or "nothing printed"


def preopen() -> str:
    """How near the price shown before the open was to the one the share opened at."""
    f = Path(f"data_history/preopen/{NEXT:%Y-%m-%d}.csv.gz")
    if not f.exists():
        return "The pre-open prices were not recorded on 31 December."
    with gzip.open(f, "rt") as h:
        x = pd.read_csv(h)
    at = pd.to_datetime(x["read_at"]).dt.tz_convert("Asia/Kolkata").dt.strftime("%H:%M")
    opened = x[x["final_price"] > 0].groupby("symbol")["final_price"].last()
    rows = []
    for t in ("09:01", "09:04", "09:07"):
        seen = x[(at == t) & (x["iep"] > 0)].groupby("symbol")["iep"].last()
        miss = ((opened / seen - 1).dropna() * 100).abs()
        if len(miss):
            rows.append(f"- at {t}: typical miss {miss.median():.2f}%, within 0.5% for {(miss <= 0.5).mean() * 100:.0f}% of {len(miss)} shares")
    return "\n".join(rows) or "No usable readings."


def main() -> None:
    if dt.datetime.now() < NEXT + pd.Timedelta(hours=15, minutes=45):
        return print("too early: run after 15:45 on 31 December 2026")
    if "## Checked on 31 December" in NOTE.read_text(encoding="utf-8"):
        return print("the note already has the check")
    say("quant.bhav_download", str((MADE - pd.Timedelta(days=5)).date()))
    prices = bhav()
    day = prices[(prices["t"] == MADE) & prices["series"].isin(["EQ", "BE"])].set_index("s")
    text = ["", "## Checked on 31 December 2026", ""]
    if day.empty:
        text.append("30 December's exchange file was not available, so predictions 1 and 2 are not checked.")
    else:
        quotes = {s: quote(s) for s in [*AT_LOW, "SBC"]}
        text += followups(day, quotes)
    text += ["", "### Model lists (prediction 3)", "", "```", say("quant.crash", "check"), "```",
             "", "### Morning lists and day-trading test (prediction 4)", "", "```", say("quant.morning", "show")]
    view = Path("state/daytrade.json")
    text.append(f"day-trading test: {json.loads(view.read_text())['orders']}" if view.exists() else "day-trading test: no orders written yet")
    text += ["```", "These are settled from the exchange file, so 31 December's trades appear after the next morning's run.",
             "", "### Price before the open (prediction 5)", "", preopen(), ""]
    with NOTE.open("a", encoding="utf-8") as h:
        h.write("\n".join(text))
    print("added to", NOTE)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    main()
