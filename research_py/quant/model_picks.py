"""The lead from the GPU study, in a form that runs on this computer, so it can be tried on days not yet seen.

It asks which stocks will beat the typical stock over the next 21 trading days and buys the 20 easily
traded ones it rates highest, each year using only earlier years to learn from.
    ALGOVEDA_DATA=data_bhav python -m quant.model_picks
It did not hold up: behind the Nifty in 2023 and 2025. So no live list is made from it.
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier

from .data import BENCH, load_prices
from .features import build_panel, feature_columns

warnings.filterwarnings("ignore")
HOLD, TOP, COST, TRADED = 21, 20, 0.6, 1e8


def main():
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    X = panel[feature_columns(panel)]
    close = pd.DataFrame({s: p["c"] for s, p in prices.items()}).sort_index()
    opens = pd.DataFrame({s: p["o"] for s, p in prices.items()}).reindex(close.index)
    turn = pd.DataFrame({s: p["c"] * p["v"] for s, p in prices.items()}).reindex(close.index).rolling(60, min_periods=20).median()
    ahead = (close.shift(-HOLD) / close - 1).drop(columns=BENCH).stack()
    ahead.index.names = ["t", "symbol"]
    ahead = ahead.reindex(panel.index)
    label = ((ahead - ahead.groupby(level="t").transform("median")) > 0).astype(int).values
    known, ok = ahead.notna().values, panel["trade_ok"].values > 0
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()

    def model(before):
        past = days[days < before][:-(HOLD + 1)]
        train = day.isin(past[::3]) & known
        m = LGBMClassifier(n_estimators=500, learning_rate=0.01, num_leaves=31, min_child_samples=300,
                           subsample=0.7, subsample_freq=1, colsample_bytree=0.6, reg_lambda=10.0, verbose=-1)
        return m.fit(X.loc[train], label[train])

    def top(m, when):
        now = X.loc[(day == when) & ok]
        score = pd.Series(m.predict_proba(now)[:, 1], index=now.index.get_level_values("symbol"))
        score = score[turn.loc[when].reindex(score.index) >= TRADED]
        return score.nlargest(TOP).index.tolist()

    last = close.ffill()
    cal = close.index
    for year in range(2023, days[-1].year + 1):
        m = model(pd.Timestamp(year, 1, 1))
        span = cal[(cal.year == year) & cal.isin(days)]
        chosen = {d: top(m, d) for d in span}
        out, right = [], []
        for start in range(HOLD):
            money = 1.0
            for i in range(start, len(span) - HOLD, HOLD):
                k = cal.get_loc(span[i])
                r = (last.iloc[k + HOLD][chosen[span[i]]] / opens.iloc[k + 1][chosen[span[i]]] - 1).dropna()
                if not len(r):
                    continue
                money *= 1 + r.mean() - COST / 100
                mid = ahead.loc[span[i]].median()
                right.append(((last.iloc[k + HOLD] / close.iloc[k] - 1)[chosen[span[i]]] > mid).mean())
            out.append((money ** (250 / (len(span) - start)) - 1) * 100)
        nifty = (close[BENCH][span].iloc[-1] / close[BENCH][span].iloc[0] - 1) * 100
        print(f"{year}: {np.mean(out):6.1f}% a year (start days {min(out):.0f} to {max(out):.0f}), beat the typical stock {np.mean(right) * 100:.0f}% of the time; Nifty {nifty:.1f}%", flush=True)


if __name__ == "__main__":
    main()
