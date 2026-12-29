"""Do candlestick patterns tell anything on NSE? All TA-Lib patterns, on every liquid stock.

ALGOVEDA_DATA=data_bhav python -m quant.candles
A pattern seen at the close of day t is bought at the next open. "Edge" is the return minus that of every liquid
stock bought the same day. Patterns are ranked on 2021-23 and checked from 2024.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import talib

from .data import BENCH, load_prices


def main():
    prices = load_prices(min_turnover=1e7)
    names = talib.get_function_groups()["Pattern Recognition"]
    base, hits = [], []
    for sym, p in prices.items():
        if sym == BENCH:
            continue
        o, h, l, c = (p[k].to_numpy(float) for k in "ohlc")
        x = pd.DataFrame({"day": p.index})
        buy = p.o.shift(-1)
        x["r1"] = ((p.c.shift(-1) / buy - 1) * 100).to_numpy()
        x["r5"] = ((p.c.shift(-5) / buy - 1) * 100).to_numpy()
        x["fell"] = (p.c.pct_change(5) < 0).to_numpy()
        ok = (((p.c * p.v).rolling(60).median() >= 5e7) & (p.c >= 20)).to_numpy() & np.isfinite(x.r5.to_numpy()) & (x.day >= "2021-01-01").to_numpy()
        if not ok.any():
            continue
        base.append(x[ok])
        for name in names:
            s = getattr(talib, name)(o, h, l, c)
            for sign, word in ((1, "bullish"), (-1, "bearish")):
                idx = np.flatnonzero(ok & (s * sign > 0))
                if len(idx):
                    hits.append(x.iloc[idx].assign(pattern=f"{name[3:].lower()} {word}"))
    all_ = pd.concat(base)
    usual = all_.groupby("day")[["r1", "r5"]].mean()
    e = pd.concat(hits).join(usual, on="day", rsuffix="_all")
    e["e1"], e["e5"] = e.r1 - e.r1_all, e.r5 - e.r5_all
    e["held"] = e.day >= "2024-01-01"
    print(f"{len(all_):,} stock days, {len(e):,} pattern sightings. An ordinary stock: next day {all_.r1.mean():+.2f}%, 5 days {all_.r5.mean():+.2f}% before cost")
    for label, data in (("Any time", e), ("Only after a 5 day fall", e[e.fell])):
        for h, cost in ((1, 0.30), (5, 0.55)):
            g = data.groupby(["pattern", "held"]).agg(n=(f"r{h}", "size"), ret=(f"r{h}", "mean"), edge=(f"e{h}", "mean")).unstack()
            g = g[(g[("n", False)] >= 300) & (g[("n", True)] >= 300)]
            best = g.sort_values(("edge", False), ascending=False).head(5)
            paid = g[g[("ret", False)] > cost]
            print(f"\n{label}, hold {h} day(s), cost {cost}%: {len(g)} patterns with enough cases; {len(paid)} paid more than cost in 2021-23, {int((paid[('ret', True)] > cost).sum())} of those also from 2024")
            print(f"  {'best 5 on 2021-23':30s} {'edge 21-23':>11s} {'edge 2024+':>11s} {'after cost 2024+':>17s} {'cases 2024+':>12s}")
            for name, r in best.iterrows():
                print(f"  {name:30s} {r[('edge', False)]:10.2f}% {r[('edge', True)]:10.2f}% {r[('ret', True)] - cost:16.2f}% {int(r[('n', True)]):12,d}")


if __name__ == "__main__":
    main()
