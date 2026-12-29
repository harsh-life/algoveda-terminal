"""Let the model decide what to buy, and whether to buy at all.

ALGOVEDA_DATA=data_bhav python -m quant.judge [capital]
The model forecasts each stock's next-day open-to-close return. Up to PICKS stocks are bought, only those
whose forecast beats a bar; otherwise the money stays in cash. The bar is chosen on 2021-23 and checked from 2024.
"evening" uses only information up to the previous close. "morning" also sees the opening gap, and assumes
a fill at that same open, so it is optimistic.
"""
from __future__ import annotations

import sys
import warnings

import numpy as np
import pandas as pd
from lightgbm import LGBMRegressor

from .data import BENCH, load_prices
from .features import build_panel, feature_columns
from .movers import COST, PICKS

warnings.filterwarnings("ignore")
BARS = (None, 0.0, 0.3, 0.6, 1.0, 1.5)  # forecast return in %, None means buy the top picks every day


def main():
    capital = float(sys.argv[1]) if len(sys.argv) > 1 else 30_000
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    cols = feature_columns(panel)
    y = pd.concat([pd.DataFrame({"symbol": s, "ret": (p["c"].shift(-1) / p["o"].shift(-1) - 1) * 100,
                                 "gap": (p["o"].shift(-1) / p["c"] - 1) * 100}, index=p.index)
                   for s, p in prices.items() if s != BENCH]).reset_index().set_index(["t", "symbol"]).reindex(panel.index)
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()
    known, ok = y["ret"].notna().values, panel["trade_ok"].values > 0

    for mode in ("evening", "morning"):
        X = panel[cols] if mode == "evening" else panel[cols].assign(gap=y["gap"].astype("float32"))
        scored = []
        for year in range(2021, days[-1].year + 1):
            past = days[days < pd.Timestamp(year, 1, 1)][:-2]
            train = day.isin(past[::2]) & known
            test = (day.year == year) & ok & known
            m = LGBMRegressor(objective="huber", n_estimators=400, learning_rate=0.02, num_leaves=31, min_child_samples=500,
                              subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)
            m.fit(X.loc[train], y["ret"].values[train].clip(-15, 15))
            scored.append(y.loc[test].assign(f=m.predict(X.loc[test])))
            print(f"  {mode} {year} scored", flush=True)
        s = pd.concat(scored).sort_values("f", ascending=False)
        all_days = s.index.get_level_values("t").unique().sort_values()
        top = s.groupby(level="t").head(PICKS)

        print(f"\n{mode.upper()}: Rs {capital:,.0f}, up to {PICKS} a day, {COST}% cost, sold at the close")
        print(f"{'buy only if forecast above':28s} {'2021-23 ends':>13s} {'days':>5s}   {'2024 on ends':>13s} {'days':>5s} {'worst drop':>11s}")
        results = []
        for bar in BARS:
            sel = top if bar is None else top[top["f"] > bar]
            # each pick gets 1/PICKS of the money; unused slots stay in cash
            daily = ((sel["ret"] - COST) / PICKS / 100).groupby(level="t").sum().reindex(all_days, fill_value=0)
            traded = pd.Series(all_days.isin(sel.index.get_level_values("t")), index=all_days)
            row = []
            for mask in (all_days < "2024-01-01", all_days >= "2024-01-01"):
                eq = capital * (1 + daily[mask]).cumprod()
                row.append((eq.iloc[-1], int(traded[mask].sum()), (eq / eq.cummax().clip(lower=capital) - 1).min() * 100))
            name = "every day" if bar is None else f"+{bar}%"
            results.append((name, row))
            print(f"{name:28s} Rs {row[0][0]:>10,.0f} {row[0][1]:5d}   Rs {row[1][0]:>10,.0f} {row[1][1]:5d} {row[1][2]:10.0f}%")
        chosen = max((r for r in results if r[1][0][1] >= 30), key=lambda r: r[1][0][0], default=None)
        if chosen:
            print(f"Bar picked on 2021-23: {chosen[0]} -> from 2024 Rs {capital:,.0f} became Rs {chosen[1][1][0]:,.0f}")


if __name__ == "__main__":
    main()
