"""Puts what actually happened next to each of the forecaster's big misses, from filings, headlines, bulk deals,
dividends and the price itself. Rewrites the reasons in state/forecast_eval.json (repo root: python -m quant.why_misses).
It says what was found; when nothing was, it says where it looked.
"""
from __future__ import annotations

import json
import os
import re
import warnings
from pathlib import Path

import pandas as pd

warnings.filterwarnings("ignore")
EVAL = Path("state/forecast_eval.json")
DULL = re.compile(r"trading window|loss of share|newspaper|analyst|investor meet|certificate|duplicate|shareholding|compliance", re.I)
PLAIN = {"No clear cause, treated as noise": "Nothing in price or volume beforehand", "Large overnight gap, probably company news": "Move over 8%",
         "Very large move, probably company news": "Move over 8%", "Heavy volume came in before the move": "Volume jumped before it"}


def table(path: str) -> pd.DataFrame:
    return pd.read_csv(path) if Path(path).exists() else pd.DataFrame()


def headlines() -> pd.DataFrame:
    """The archive of 70+ feeds, plus what the computer read today."""
    parts = []
    old = table("data_history/tigzig/news.news_headlines.csv.gz")
    if len(old):
        parts.append(old[["published_utc", "title"]].rename(columns={"published_utc": "at"}))
    if Path("state/news.json").exists():
        parts.append(pd.DataFrame(json.loads(Path("state/news.json").read_text(encoding="utf-8")))[["at", "title"]])
    if not parts:
        return pd.DataFrame(columns=["at", "title"])
    n = pd.concat(parts)
    n["t"] = pd.to_datetime(n["at"], utc=True, errors="coerce", format="mixed").dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    return n.dropna(subset=["t"])


def limit_run(b: pd.DataFrame, i: int) -> str | None:
    """Days in a row, ending at i, that the share sat at its price limit."""
    move = b["c"].pct_change() * 100
    sign = 1 if move.iloc[i] > 0 else -1
    def stuck(k):
        end = b["h"] if sign > 0 else b["l"]
        return move.iloc[k] * sign >= 4.5 and abs(b["c"].iloc[k] - end.iloc[k]) < 0.01 and abs(b["o"].iloc[k] - b["c"].iloc[k]) < 0.01
    n = 0
    while i - n > 0 and stuck(i - n):
        n += 1
    if not n:
        return None
    side = "upper limit: buyers but no sellers" if sign > 0 else "lower limit: sellers but no buyers"
    return f"Locked at its {side}" + (f", {n} days running since {b['t'].iloc[i - n + 1]}" if n > 1 else "")


def why(m: dict, data: str, ann: pd.DataFrame, news: pd.DataFrame, deals: pd.DataFrame, div: pd.DataFrame) -> str:
    s, day = m["symbol"], pd.Timestamp(m["date"])
    path = Path(data, f"{s}.csv")
    if not path.exists():
        return m["reason"]
    b = pd.read_csv(path)
    at = b.index[b["t"] == m["date"]]
    if not len(at) or at[0] < 1:
        return m["reason"]
    i = int(at[0])
    week = m["kind"] == "week"
    before = pd.Timestamp(b["t"].iloc[i - 1])
    start, end = (day, day + pd.Timedelta(days=8)) if week else (before + pd.Timedelta(hours=9), day + pd.Timedelta(hours=16))
    found = []

    mine = ann[(ann["symbol"] == s) & ~ann["desc"].astype(str).str.contains(DULL)] if len(ann) else ann
    now = mine[(mine["t"] >= start) & (mine["t"] <= end)] if len(mine) else mine
    earlier = mine[(mine["t"] >= start - pd.Timedelta(days=10)) & (mine["t"] < start)] if len(mine) else mine

    def quote(r):
        text = str(r.text)
        # what follows the standard opening is the substance
        said = re.sub(r"^.*?has informed the Exchange (about|regarding)\s*|^.*?with respect to recent news item captioned\s*", "", text, flags=re.I)
        said = "" if said.lower().startswith(str(r.desc).lower()[:14]) else said[:150].strip()
        return f"{r.desc}{': ' + said if said else ''} ({r.t:%d %b})"

    if len(now):
        found.append("Filed " + quote(now.sort_values("t").iloc[-1]))
    lock = limit_run(b, i)
    if lock:
        found.append(lock)
    elif abs(b["c"].iloc[i - 1] / b["c"].iloc[i - 2] - 1) >= 0.07 if i >= 2 else False:
        found.append(f"It had already moved {(b['c'].iloc[i - 1] / b['c'].iloc[i - 2] - 1) * 100:+.0f}% the day before")
    if not len(now) and len(earlier):
        # a run of limit days usually started with something: the last real filing before it
        found.append("Last filing before it, " + quote(earlier.sort_values("t").iloc[-1]))

    names = ann.loc[ann["symbol"] == s, "text"].astype(str).str.extract(r"^(.{4,60}?)\s+(?:Limited|Ltd\.?)\s+has informed", expand=False).dropna() if len(ann) else []
    if len(names) and len(news):
        name = re.sub(r"^The\s+", "", names.iloc[-1]).strip()
        hit = news[(news["t"] >= start - pd.Timedelta(days=5)) & (news["t"] <= end) & news["title"].astype(str).str.contains(rf"\b{re.escape(name)}\b", case=False)]
        if len(hit):
            r = hit.sort_values("t").iloc[-1]
            found.append(f"Headline: {str(r.title)[:140]} ({r.t:%d %b})")

    if len(deals):
        d = deals[(deals["symbol"] == s) & (deals["day"] >= str(before.date())) & (deals["day"] <= m["date"])]
        if len(d):
            net = d.assign(v=d["qty"] * d["price"] * d["side"].map({"BUY": 1, "SELL": -1})).groupby("client")["v"].sum()
            gross = (d["qty"] * d["price"]).groupby(d["client"]).sum()
            real = net[net.abs() > 0.2 * gross].sort_values(key=abs, ascending=False)
            found.append(f"Bulk deal: {real.index[0]} {'bought' if real.iloc[0] > 0 else 'sold'} Rs {abs(real.iloc[0]) / 1e7:.1f} cr" if len(real)
                         else f"Only day-trading firms in the bulk deals ({d['client'].nunique()}), which keeps the price swinging")
    if len(div):
        x = div[(div["symbol"] == s) & (div["exDate"] == m["date"])]
        if len(x):
            found.append(f"Traded without its Rs {x['amount'].sum():g} dividend from this day")

    if not any(f.startswith(("Filed", "Last filing", "Headline", "Bulk deal", "Only day", "Traded without")) for f in found):
        found.append(f"No filing, headline, bulk deal or dividend naming it was found from {start - pd.Timedelta(days=10):%d %b} to {end:%d %b}")
    return ". ".join(f.rstrip(". ") for f in found[:3]).replace("\ufffd", " ")


def main():
    if not EVAL.exists():
        return
    out = json.loads(EVAL.read_text(encoding="utf-8"))
    misses = out.get("misses", [])
    symbols = {m["symbol"] for m in misses}
    ann = table("data_history/announcements.csv.gz")
    if len(ann):
        ann = ann[ann["symbol"].isin(symbols)].copy()
        ann["t"] = pd.to_datetime(ann["at"], format="mixed", dayfirst=True, errors="coerce")
    news, deals, div = headlines(), table("data_history/bulk_deals.csv.gz"), table("data_history/dividends.csv")
    data = os.environ.get("ALGOVEDA_DATA", "data500")
    for m in misses:
        m.setdefault("group", PLAIN.get(m["reason"], m["reason"]))
        m["reason"] = why(m, data, ann, news, deals, div)
    summary = out.get("summary", {})
    merged: dict[str, int] = {}
    for reason, n in summary.get("reasons", []):
        merged[PLAIN.get(reason, reason)] = merged.get(PLAIN.get(reason, reason), 0) + n
    if merged:
        summary["reasons"] = sorted(merged.items(), key=lambda x: -x[1])
    EVAL.write_text(json.dumps(out), encoding="utf-8")
    print(f"looked up {len(misses)} misses")


if __name__ == "__main__":
    main()
