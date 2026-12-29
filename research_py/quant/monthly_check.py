"""Does the GPU monthly model beat plain momentum once the picks have to be bought for real?

ALGOVEDA_DATA=data_bhav python -m quant.monthly_check
Top 5 among liquid stocks, bought at the next open, held 21 days, 0.6% a round trip (cost and price
impact), cash while Nifty is below its 200 day average. Repeated from each of 21 start days.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .data import BENCH, load_prices

COST, HOLD, PICKS = 0.6, 21, 5


def main():
    prices = load_prices(min_turnover=1e7)
    parts = []
    for s, p in prices.items():
        if s == BENCH or len(p) < 260:
            continue
        c, o = p["c"], p["o"]
        vol = np.log(c).diff().rolling(252).std()
        # a stock that stops trading inside the month is sold at its last close
        leave = c.shift(-HOLD).fillna(c.iloc[-1])
        parts.append(pd.DataFrame({"t": p.index, "symbol": s, "ret": (leave / o.shift(-1) - 1) * 100, "a": (c / c.shift(126) - 1) / vol,
                                   "b": (c / c.shift(252) - 1) / vol, "v": vol, "turn": (c * p["v"]).rolling(60).median()}))
    f = pd.concat(parts, ignore_index=True)
    f = f[f["turn"] >= 1e8].dropna()
    bench = prices[BENCH]["c"]
    days = bench.index
    f = f[f["t"] <= days[-HOLD - 2]]
    g = f.groupby("t")
    z = lambda col: (f[col] - g[col].transform("mean")) / g[col].transform("std")
    f["momentum"] = 0.67 * (z("a") + z("b")) / 2 - 0.33 * z("v")
    s = np.load("data_history/kaggle_monthly/scores_monthly.npz", allow_pickle=True)
    scores = pd.DataFrame({"t": s["t"].astype("datetime64[D]").astype("datetime64[ns]"), "symbol": s["symbol"].astype(str),
                           **{k: s[k] for k in ("return", "top10", "riskadj", "blend")}})
    f = f.merge(scores, on=["t", "symbol"])
    names = ["momentum", "return", "top10", "riskadj", "blend"]
    f["both"] = f.groupby("t")["momentum"].rank(pct=True) + f.groupby("t")["blend"].rank(pct=True)
    names.append("both")
    up = bench > bench.rolling(200).mean()
    top = {n: f.sort_values(n, ascending=False).groupby("t").head(PICKS).groupby("t")["ret"].mean() for n in names}
    calendar = days[(days >= f["t"].min()) & (days <= f["t"].max())]
    print(f"{'picked by':10s} {'period':8s} {'a year':>7s} {'worst start':>11s} {'best start':>10s} {'worst drop':>10s} {'months up':>9s}")
    for n in names:
        for period, start, end in (("2021-23", "2021-01-01", "2024-01-01"), ("2024 on", "2024-01-01", "2030-01-01")):
            window = calendar[(calendar >= start) & (calendar < end)]
            results = []
            for offset in range(HOLD):
                pick_days = window[offset::HOLD]
                r = np.array([(top[n].get(d, 0.0) - COST) / 100 if up[d] and d in top[n].index else 0.0 for d in pick_days])
                eq = np.cumprod(1 + r)
                years = len(r) * HOLD / 248
                results.append(((eq[-1] ** (1 / years) - 1) * 100, (eq / np.maximum(np.maximum.accumulate(eq), 1) - 1).min() * 100, (r[r != 0] > 0).mean() * 100))
            a = np.array(results)
            print(f"{n:10s} {period:8s} {np.median(a[:, 0]):6.1f}% {a[:, 0].min():10.1f}% {a[:, 0].max():9.1f}% {np.median(a[:, 1]):9.0f}% {a[:, 2].mean():8.0f}%")


if __name__ == "__main__":
    main()
