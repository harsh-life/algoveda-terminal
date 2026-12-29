"""Do the most confident 5 day calls survive buying at the next open and a limit fixed in advance?

ALGOVEDA_DATA=data_bhav python -m quant.selective_check
The confidence needed in a year is taken from the year before, so nothing about the tested year sets it.
"""
from __future__ import annotations

import warnings

import pandas as pd
from lightgbm import LGBMClassifier

from .data import BENCH, load_prices
from .features import build_panel, feature_columns
from .selective import COST

warnings.filterwarnings("ignore")


def main():
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    X = panel[feature_columns(panel)]
    y = pd.concat([pd.DataFrame({"symbol": s, "close": (p["c"].shift(-5) / p["c"] - 1) * 100,
                                 "open": (p["c"].shift(-5) / p["o"].shift(-1) - 1) * 100,
                                 "gap": (p["o"].shift(-1) / p["c"] - 1) * 100}, index=p.index)
                   for s, p in prices.items() if s != BENCH]).reset_index().set_index(["t", "symbol"]).reindex(panel.index)
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()
    ok = panel["trade_ok"].values > 0
    known = y["close"].notna().values
    for name, relative in (("UP AFTER 5 DAYS", False), ("BEATS THE MIDDLE STOCK", True)):
        value = y["close"] - y["close"].groupby(level="t").transform("median") if relative else y["close"]
        label = (value > 0).astype(int).values
        scored = {}
        for year in range(2022, days[-1].year + 1):
            past = days[days < pd.Timestamp(year, 1, 1)][:-6]
            train = day.isin(past[::3]) & known
            test = (day.year == year) & ok & known
            m = LGBMClassifier(n_estimators=300, learning_rate=0.02, num_leaves=31, min_child_samples=500,
                               subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)
            m.fit(X.loc[train], label[train])
            scored[year] = y.loc[test].assign(p=m.predict_proba(X.loc[test])[:, 1])
        for share in (0.001, 0.01):
            picks = pd.concat([s[s["p"] >= scored[yr - 1]["p"].quantile(1 - share)] for yr, s in scored.items() if yr - 1 in scored])
            print(f"\n{name}: buy calls as sure as the top {share * 100:g}% of the year before, after {COST}% cost")
            print(f"{'year':>6s} {'calls':>6s} {'days':>5s} {'right':>6s} {'bought at close':>16s} {'bought next open':>17s} {'winners':>8s} {'median':>7s}")
            for yr, g in [*picks.groupby(picks.index.get_level_values("t").year), ("all", picks)]:
                if not len(g):
                    continue
                net = g["open"].dropna() - COST
                print(f"{yr!s:>6s} {len(g):6d} {g.index.get_level_values('t').nunique():5d} {(g['close'] > 0).mean() * 100:5.0f}% "
                      f"{g['close'].mean() - COST:15.2f}% {net.mean():16.2f}% {(net > 0).mean() * 100:7.0f}% {net.median():6.2f}%")
            if len(picks):
                net = (picks["open"].dropna() - COST).sort_values()
                trimmed = net.iloc[: int(len(net) * 0.95)]
                by_day = (picks["open"] - COST).groupby(level="t").mean()
                busiest = picks.index.get_level_values("t").value_counts()
                print(f"  without the best 5% of calls: {trimmed.mean():.2f}% a trade. Average of daily averages: {by_day.mean():.2f}%. "
                      f"10 busiest days hold {busiest.head(10).sum() / len(picks) * 100:.0f}% of calls. Average next open gap {picks['gap'].mean():.2f}%.")


if __name__ == "__main__":
    main()
