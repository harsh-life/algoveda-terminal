"""Which way of trading wins most often while still making money after costs?

ALGOVEDA_DATA=data_bhav python -m quant.winrate
Each week the 5 top momentum stocks are bought at the next open (only while Nifty is above its 200 day
average). Every mix of profit target, stop and longest holding time is tried. The rule is chosen on 2020-22
and then checked on 2023 onwards. The last table is how often simply holding the index made money.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices

COST = 0.3  # % for a round trip
TARGETS = (2, 3, 5, 8, 12, 20, None)
STOPS = (5, 8, 12, 20, 30, None)
HOLDS = (5, 10, 21, 63, 126)
SPLIT = pd.Timestamp("2023-01-01")


def signals(prices):
    """(symbol, position of the signal day) for the top 5 of each week."""
    frames = []
    for s, p in prices.items():
        if s == BENCH or len(p) < 260:
            continue
        c = p["c"]
        vol = np.log(c).diff().rolling(252).std()
        frames.append(pd.DataFrame({"symbol": s, "i": np.arange(len(p)), "a": (c / c.shift(126) - 1) / vol,
                                    "b": (c / c.shift(252) - 1) / vol, "v": vol,
                                    "turn": (c * p["v"]).rolling(60).median()}, index=p.index))
    f = pd.concat(frames).dropna()
    f = f[f["turn"] >= 1e8]
    bench = prices[BENCH]["c"]
    up = bench[bench > bench.rolling(200).mean()].index
    week_end = pd.Series(bench.index, index=bench.index).groupby(bench.index.to_period("W")).last()
    f = f[f.index.isin(up) & f.index.isin(week_end.values)]
    day = f.groupby(level=0)
    z = lambda col: (f[col] - day[col].transform("mean")) / day[col].transform("std")
    f = f.assign(score=0.67 * (z("a") + z("b")) / 2 - 0.33 * z("v"))
    top = f.sort_values("score", ascending=False).groupby(level=0).head(5)
    return list(zip(top.index, top["symbol"], top["i"].astype(int)))


def trade(o, h, low, c, i, target, stop, hold):
    """Net % of one trade bought at the open after day i. A stock that stops trading is sold at its last close."""
    if i + 1 >= len(c):
        return None
    entry = o[i + 1]
    up = None if target is None else entry * (1 + target / 100)
    down = None if stop is None else entry * (1 - stop / 100)
    for k in range(i + 1, min(i + 1 + hold, len(c))):
        # a gap through a level fills at the open; if one day touches both levels the loss is taken
        if down is not None and low[k] <= down:
            return (min(o[k], down) / entry - 1) * 100 - COST
        if up is not None and h[k] >= up:
            return (max(o[k], up) / entry - 1) * 100 - COST
    return (c[min(i + hold, len(c) - 1)] / entry - 1) * 100 - COST


def stats(x):
    x = np.asarray(x)
    return (x > 0).mean() * 100, x.mean(), np.percentile(x, 5), x.min()


def main():
    prices = load_prices(min_turnover=1e7)
    picks = signals(prices)
    # only signals old enough for the longest rule to finish, so early winners cannot be counted on their own
    calendar = prices[BENCH].index
    picks = [p for p in picks if p[0] <= calendar[-max(HOLDS) - 2]]
    arrays = {s: tuple(prices[s][k].values for k in ("o", "h", "l", "c")) for _, s, _ in picks}
    rows = []
    for target in TARGETS:
        for stop in STOPS:
            for hold in HOLDS:
                res = [(t, trade(*arrays[s], i, target, stop, hold)) for t, s, i in picks]
                old = [r for t, r in res if r is not None and t < SPLIT]
                new = [r for t, r in res if r is not None and t >= SPLIT]
                by_year = pd.Series({n: r for n, (t, r) in enumerate(res) if r is not None})
                years = by_year.groupby([picks[n][0].year for n in by_year.index]).mean()
                rows.append((target, stop, hold, len(old), *stats(old), len(new), *stats(new), int((years < 0).sum()), len(years)))
    cols = ["target", "stop", "hold", "n_old", "win_old", "avg_old", "bad_old", "min_old",
            "n_new", "win_new", "avg_new", "bad_new", "min_new", "losing_years", "years"]
    r = pd.DataFrame(rows, columns=cols)
    print(f"{len(picks)} weekly picks, {len(r)} exit rules, cost {COST}% a trade")
    label = lambda x: f"target {'none' if pd.isna(x.target) else f'{x.target:.0f}%':>4s} stop {'none' if pd.isna(x.stop) else f'{x.stop:.0f}%':>4s} hold {x.hold:3.0f}d"
    print(f"\nHighest win rate on 2020-22 among rules that made money then, at each level of average profit")
    print(f"{'rule':36s} {'2020-22 win':>11s} {'avg':>6s}   {'2023+ win':>9s} {'avg':>6s} {'1 in 20 worse than':>19s} {'worst':>7s} {'losing years':>13s}")
    seen = set()
    for floor in (0.0, 0.25, 0.5, 1.0, 2.0):
        ok = r[r["avg_old"] > floor]
        if not len(ok):
            continue
        x = ok.sort_values(["win_old", "avg_old"], ascending=False).iloc[0]
        key = (str(x.target), str(x.stop), x.hold)
        if key in seen:
            continue
        seen.add(key)
        print(f"{label(x):36s} {x.win_old:10.0f}% {x.avg_old:5.2f}%   {x.win_new:8.0f}% {x.avg_new:5.2f}% {x.bad_new:18.1f}% {x.min_new:6.0f}% {x.losing_years:8.0f} of {x.years:.0f}")
    good = r[(r["win_old"] >= 75) & (r["avg_old"] > 0)]
    print(f"\nRules with 75%+ winners and a profit on 2020-22: {len(good)}; of those also 75%+ and a profit on 2023+: "
          f"{int(((good['win_new'] >= 75) & (good['avg_new'] > 0)).sum())}")

    f = Path("data_history/nifty_tr.csv")
    if f.exists():
        t = pd.read_csv(f)
        day, value = pd.to_datetime(t["t"]), t["c"]
        s = pd.Series(value.values, index=day).sort_index()
        s = s[s > 0]
        print(f"\nHOLDING THE NIFTY WITH DIVIDENDS, every start day {s.index[0]:%Y-%m} to {s.index[-1]:%Y-%m}, before cost and tax")
        print(f"{'held for':>9s} {'made money':>11s} {'middle result a year':>21s} {'worst':>8s}")
        for name, years in (("1 month", 1 / 12), ("1 year", 1), ("3 years", 3), ("5 years", 5), ("7 years", 7)):
            n = int(round(years * 252))
            if len(s) <= n:
                continue
            ch = (s.values[n:] / s.values[:-n] - 1)
            a_year = (np.median(ch) + 1) ** (1 / max(years, 1)) - 1
            print(f"{name:>9s} {(ch > 0).mean() * 100:10.0f}% {a_year * 100:20.1f}% {ch.min() * 100:7.0f}%")


if __name__ == "__main__":
    main()
