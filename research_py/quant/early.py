"""Spot it early instead of predicting it: a stock already up, on unusual volume, 30 minutes after the open.
Does buying then make money? Uses the last 60 days of Yahoo 5 minute bars for every liquid stock in the app.

ALGOVEDA_DATA=data500 python -m quant.early
Rules are chosen on the first half of the days and checked on the second.
"""
from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from .fill_check import bars5

COST = 0.30  # intraday round trip with slippage, per cent


def days_of(path: Path):
    x = pd.read_csv(path).tail(40)
    if len(x) < 20 or (x.c * x.v).median() < 5e7:  # the same Rs 5 crore floor the JUMP list uses
        return []
    b = bars5(path.stem)
    if b is None:
        return []
    out, early, prev = [], [], None
    for day, d in b.groupby(b.index.date):
        open_ = d.index[0].normalize() + pd.Timedelta(hours=9, minutes=15)
        first = d[d.index < open_ + pd.Timedelta(minutes=30)]
        rest = d[d.index >= open_ + pd.Timedelta(minutes=35)]  # five minutes to see the signal and place the order
        vol = first.v.sum()
        if prev is not None and len(early) >= 10 and len(first) >= 5 and len(rest) >= 30 and np.mean(early) > 0:
            buy = rest.o.iloc[0]
            r = {"day": day, "symbol": path.stem, "up": (first.c.iloc[-1] / prev - 1) * 100, "vol": vol / np.mean(early[-20:]),
                 "at_high": first.c.iloc[-1] / first.h.max(), "close": (rest.c.iloc[-1] / buy - 1) * 100}
            for target in (1, 2, 3):
                for stop in (2,):
                    hit_t = np.argmax(rest.h.values >= buy * (1 + target / 100)) if (rest.h >= buy * (1 + target / 100)).any() else 999
                    hit_s = np.argmax(rest.l.values <= buy * (1 - stop / 100)) if (rest.l <= buy * (1 - stop / 100)).any() else 999
                    r[f"+{target}%/-{stop}%"] = -stop if hit_s <= hit_t and hit_s < 999 else target if hit_t < 999 else r["close"]
            out.append(r)
        early.append(vol)
        prev = d.c.iloc[-1]
    return out


def main():
    files = sorted(f for f in Path(os.environ.get("ALGOVEDA_DATA", "data500")).glob("*.csv") if f.stem != "NIFTY50")
    with ThreadPoolExecutor(4) as pool:
        rows = [r for part in pool.map(days_of, files) for r in part]
    x = pd.DataFrame(rows)
    days = sorted(x.day.unique())
    half = days[len(days) // 2]
    print(f"{x.symbol.nunique()} liquid stocks, {len(days)} days, {days[0]} to {days[-1]}; second half from {half}")
    exits = ["close", "+1%/-2%", "+2%/-2%", "+3%/-2%"]
    rules = []
    for lo, hi in ((2, 5), (3, 7), (5, 10), (7, 15)):
        for vol in (2, 4, 8):
            for near_high in (False, True):
                s = x[(x.up >= lo) & (x.up < hi) & (x.vol >= vol) & ((x.at_high >= 0.995) | (not near_high))]
                s = s.sort_values("vol", ascending=False).groupby("day").head(5)
                for e in exits:
                    a, b = s[s.day < half], s[s.day >= half]
                    if len(a) >= 30 and len(b) >= 30:
                        rules.append((f"up {lo}-{hi}% by 9:45, volume {vol}x{', at the high' if near_high else ''}, exit {e}",
                                      a[e].mean() - COST, b[e].mean() - COST, (b[e] > COST).mean() * 100, len(a), len(b)))
    rules.sort(key=lambda r: -r[1])
    made = [r for r in rules if r[1] > 0]
    print(f"{len(rules)} rules tried; {len(made)} made money after {COST}% cost in the first half, {sum(r[2] > 0 for r in made)} of those also in the second")
    print(f"{'rule':66s} {'1st half':>9s} {'2nd half':>9s} {'wins':>5s} {'trades':>9s}")
    for r in rules[:8]:
        print(f"{r[0]:66s} {r[1]:8.2f}% {r[2]:8.2f}% {r[3]:4.0f}% {r[4]:4d}/{r[5]}")
    s = x[(x.up >= 5) & (x.vol >= 4)]
    print(f"\nOf stocks up 5%+ by 9:45 on 4x volume ({len(s)} cases): went on to add 1% more from the buy price by the close in {(s.close >= 1).mean() * 100:.0f}%, "
          f"lost 1% or more in {(s.close <= -1).mean() * 100:.0f}%, average {s.close.mean():+.2f}% before cost")


if __name__ == "__main__":
    main()
