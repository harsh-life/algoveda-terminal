"""Money backtest of the JUMP list: buy the top picks at the next open, sell at a target or at the close.

ALGOVEDA_DATA=data_bhav python -m quant.movers_backtest [capital]
Each year is picked by a model that saw only earlier years. The money is split equally across the picks every day.
"""
from __future__ import annotations

import sys
import warnings

import numpy as np
import pandas as pd

from .data import BENCH, load_prices
from .features import build_panel, feature_columns
from .movers import COST, JUMP, PICKS, model, next_day, outcome

warnings.filterwarnings("ignore")


def main():
    capital = float(sys.argv[1]) if len(sys.argv) > 1 else 30_000
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    cols = feature_columns(panel)
    y = next_day({k: v for k, v in prices.items() if k != BENCH}).reindex(panel.index)
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()
    known, jump = y["up"].notna().values, (y["up"] >= JUMP).values
    ok = panel["trade_ok"].values > 0

    scored = []
    for year in range(2021, days[-1].year + 1):
        past = days[days < pd.Timestamp(year, 1, 1)][:-2]
        train = day.isin(past[::2]) & known
        test = (day.year == year) & ok & known
        m = model().fit(panel.loc[train, cols], jump[train])
        scored.append(y.loc[test].assign(p=m.predict_proba(panel.loc[test, cols])[:, 1]))
        print(f"  {year} scored", flush=True)
    top = pd.concat(scored).sort_values("p", ascending=False).groupby(level="t").head(PICKS)

    print(f"\nRs {capital:,.0f}, {PICKS} picks a day, {COST}% round trip cost, {top.index.get_level_values('t').min().date()} to {days[-1].date()}")
    print(f"{'exit rule':28s} {'ends with':>12s} {'return a year':>14s} {'worst drop':>11s} {'winning days':>13s}   {'ends with if NO costs':>22s}")
    for target in (1, 2, 3, 5, None):
        r = top["close"] if target is None else outcome(top, target, None)
        gross = r.groupby(level="t").mean() / 100
        for_cost = gross - COST / 100
        eq = capital * (1 + for_cost).cumprod()
        years = len(eq) / 252
        print(f"{'sell at close' if target is None else f'+{target}% target, else close':28s} Rs {eq.iloc[-1]:>9,.0f} {((eq.iloc[-1] / capital) ** (1 / years) - 1) * 100:13.1f}% "
              f"{(eq / eq.cummax() - 1).min() * 100:10.0f}% {(for_cost > 0).mean() * 100:12.0f}%   Rs {capital * (1 + gross).prod():>18,.0f}")
    for label, mask in (("2021-2023", top.index.get_level_values("t") < "2024-01-01"), ("2024 on", top.index.get_level_values("t") >= "2024-01-01")):
        d = outcome(top[mask], 2, None).groupby(level="t").mean() - COST
        eq = capital * (1 + d / 100).cumprod()
        print(f"  +2% rule, {label}: Rs {capital:,.0f} -> Rs {eq.iloc[-1]:,.0f}")


if __name__ == "__main__":
    main()
