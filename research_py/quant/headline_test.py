"""Did headlines naming a company say anything about its price afterwards?

ALGOVEDA_DATA=data_bhav python -m quant.headline_test NEWS.csv.gz
NEWS.csv.gz is TigZig's headline history (api.tigzig.com/downloads/news). Each headline naming a listed company
is given to the first opening price after it was published, so nothing is bought before it was public. Moves
are compared with the typical stock of the same day. The word lists are the ones in src/research/signals.ts.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices

SRC = Path("src/research/signals.ts").read_text(encoding="utf-8")
WORDS = {k: re.compile(re.search(rf"const {k} = /(.*)/gi;", SRC).group(1), re.I) for k in ("GOOD", "BAD")}


def tone(title):
    good, bad = (len(list(WORDS[k].finditer(title))) for k in ("GOOD", "BAD"))
    return (good - bad) / (good + bad) if good + bad else 0.0


def main():
    news = pd.read_csv(sys.argv[1], low_memory=False)
    news = news[news["duplicate_of"].isna()]
    names = json.loads(Path("state/names.json").read_text(encoding="utf-8"))
    prices = load_prices(min_turnover=5e7)
    key = {}
    for symbol, name in names.items():
        short = re.sub(r"\b(limited|ltd)\b\.?", "", name, flags=re.I).strip(" .").lower()
        if symbol in prices and (len(short.split()) >= 2 and len(short) >= 8):
            key[short] = symbol
    pattern = re.compile(r"\b(" + "|".join(map(re.escape, sorted(key, key=len, reverse=True))) + r")\b")
    hits = []
    for title, at in zip(news["title"].fillna(""), news["published_utc"]):
        found = {key[m] for m in pattern.findall(title.lower())}
        if len(found) == 1 and tone(title):
            hits.append((found.pop(), at, tone(title)))
    h = pd.DataFrame(hits, columns=["symbol", "at", "tone"])
    ist = pd.to_datetime(h["at"], utc=True).dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    close = pd.DataFrame({s: p["c"] for s, p in prices.items() if s != BENCH}).sort_index()
    opens = pd.DataFrame({s: p["o"] for s, p in prices.items() if s != BENCH}).reindex(close.index)
    days = close.index
    # published before 09:15 on a trading day: that day's open. Later: the next one.
    h["i"] = days.searchsorted(ist.dt.normalize() + pd.to_timedelta(((ist.dt.hour * 60 + ist.dt.minute) >= 555).astype(int), unit="D"))
    h = h.groupby(["symbol", "i"], as_index=False)["tone"].mean()
    h = h[(h["tone"] != 0) & (h["i"] > 0) & (h["i"] < len(days))]
    moves = {"before it could be bought (last close to open)": opens / close.shift() - 1,
             "same day, open to close": close / opens - 1,
             "five days from that open": close.shift(-4) / opens - 1}
    print(f"{len(news):,} headlines, {len(h):,} company days with a clear tone, {days[h['i'].min()].date()} to {days[h['i'].max()].date()}")
    for label, frame in moves.items():
        rel = frame.sub(frame.median(axis=1), axis=0).to_numpy()
        col = frame.columns.get_indexer(h["symbol"])
        r = rel[h["i"].to_numpy(), col]
        ok = np.isfinite(r) & (r != 0)
        right = np.sign(r[ok]) == np.sign(h["tone"].to_numpy()[ok])
        daily = pd.Series(right).groupby(h["i"].to_numpy()[ok]).mean()
        gain = (r[ok] * np.sign(h["tone"].to_numpy()[ok])).mean() * 100
        print(f"  {label:48s} right {right.mean() * 100:.1f}% of {ok.sum():,} (by day {daily.mean() * 100:.1f}% +/- {2 * daily.std() / len(daily) ** 0.5 * 100:.1f}), average move its way {gain:+.2f}%")


if __name__ == "__main__":
    main()
