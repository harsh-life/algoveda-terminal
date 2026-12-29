"""How accurate is the model when it only speaks on its most confident calls?

ALGOVEDA_DATA=data_bhav python -m quant.selective
Each year from 2023 is predicted by a model trained only on earlier years. Accuracy is shown for all calls
and for the most confident share of them, next to what those calls earned. The last table shows how a high
win rate can be had without any prediction, and what it is worth.
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier

from .data import BENCH, load_prices
from .features import build_panel, feature_columns

warnings.filterwarnings("ignore")
COST = 0.3  # % for a round trip
SHARES = (1.0, 0.1, 0.01, 0.001)


def outcomes(prices):
    out = []
    for s, p in prices.items():
        if s == BENCH:
            continue
        c, o = p["c"], p["o"]
        out.append(pd.DataFrame({"symbol": s, "gap": (o.shift(-1) / c - 1) * 100,
                                 "d5": (c.shift(-5) / c - 1) * 100, "d20": (c.shift(-20) / c - 1) * 100}, index=p.index))
    return pd.concat(out).reset_index().set_index(["t", "symbol"])


def main():
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    X = panel[feature_columns(panel)]
    y = outcomes(prices).reindex(panel.index)
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()
    ok = panel["trade_ok"].values > 0

    targets = (("next open higher than close", "gap", 1, False), ("up after 5 days", "d5", 5, False),
               ("beats the middle stock over 5 days", "d5", 5, True), ("up after 20 days", "d20", 20, False))
    for name, col, horizon, relative in targets:
        move = y[col]
        value = move - move.groupby(level="t").transform("median") if relative else move
        label = (value > 0).astype(int).values
        known = move.notna().values
        parts = []
        for year in range(2023, days[-1].year + 1):
            past = days[days < pd.Timestamp(year, 1, 1)][:-(horizon + 1)]
            train = day.isin(past[::3]) & known
            test = (day.year == year) & ok & known
            if not test.any():
                continue
            m = LGBMClassifier(n_estimators=300, learning_rate=0.02, num_leaves=31, min_child_samples=500,
                               subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)
            m.fit(X.loc[train], label[train])
            parts.append(pd.DataFrame({"p": m.predict_proba(X.loc[test])[:, 1], "true": label[test], "move": move.values[test]}))
            print(f"  {name}: {year} done", flush=True)
        r = pd.concat(parts)
        r["sure"] = (r["p"] - 0.5).abs()
        r["right"] = (r["p"] > 0.5).astype(int) == r["true"]
        r = r.sort_values("sure", ascending=False)
        up = r["true"].mean()
        print(f"\n{name.upper()} (2023 on, {len(r):,} calls; always saying the common answer scores {max(up, 1 - up) * 100:.0f}%)")
        print(f"{'calls kept':>12s} {'number':>9s} {'right':>7s} {'buy calls':>10s} {'right':>7s} {'avg move':>9s} {'after cost':>11s}")
        for share in SHARES:
            top = r.head(int(len(r) * share))
            buy = top[top["p"] > 0.5]
            tail = f"{buy['right'].mean() * 100:6.0f}% {buy['move'].mean():8.2f}% {buy['move'].mean() - COST:10.2f}%" if len(buy) else "     -"
            print(f"{share * 100:11.1f}% {len(top):9,d} {top['right'].mean() * 100:6.0f}% {len(buy):10,d} {tail}")

    # a high win rate with no prediction at all: take a small gain quickly, wait out losses
    print("\nWIN RATE WITHOUT ANY PREDICTION: buy any liquid stock at the close, 2023 on, 0.3% cost")
    print(f"{'sell at gain':>13s} {'or at loss':>11s} {'trades':>9s} {'winners':>8s} {'average':>8s}")
    liquid = panel[ok & (day >= "2023-01-01")].index
    for gain, loss in ((1, 8), (2, 10), (3, 15), (5, 5)):
        results = []
        for s, p in prices.items():
            if s == BENCH:
                continue
            h, l, c = p["h"].values, p["l"].values, p["c"].values
            n = len(c) - 20
            if n <= 0:
                continue
            res = (c[20:] / c[:n] - 1) * 100  # sold after 20 days if neither price is reached
            open_ = np.ones(n, bool)
            for k in range(1, 21):
                # the loss is checked first, so a day that reaches both counts as a loss
                lost = open_ & (l[k:n + k] <= c[:n] * (1 - loss / 100))
                res[lost], open_[lost] = -loss, False
                won = open_ & (h[k:n + k] >= c[:n] * (1 + gain / 100))
                res[won], open_[won] = gain, False
            idx = pd.MultiIndex.from_arrays([p.index[:n], [s] * n])
            results.append(res[idx.isin(liquid)] - COST)
        a = np.concatenate(results)
        print(f"{gain:12d}% {loss:10d}% {len(a):9,d} {(a > 0).mean() * 100:7.0f}% {a.mean():7.2f}%")


if __name__ == "__main__":
    main()
