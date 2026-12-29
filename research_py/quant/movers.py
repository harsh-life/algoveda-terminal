"""Which stocks are likely to jump tomorrow, and does trading them pay?

python -m quant.movers            walk-forward test by year, then today's list (signals/movers.json)
python -m quant.movers --today    only refresh the list, keeping the stored test results
Needs ALGOVEDA_DATA pointing at daily prices. Entry is the next open. When one daily bar touches both the
target and the stop, the STOP is assumed to have come first, because daily data cannot say which did.
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier

from .data import BENCH, load_prices
from .features import build_panel, feature_columns

warnings.filterwarnings("ignore")
COST = 0.30  # same day round trip, per cent: charges about 0.1 plus slippage both ways
JUMP = 5.0
PICKS = 5
SPLIT = pd.Timestamp("2024-01-01")


def next_day(prices) -> pd.DataFrame:
    parts = []
    for sym, p in prices.items():
        o = p["o"].shift(-1)
        parts.append(pd.DataFrame({"symbol": sym, "up": (p["h"].shift(-1) / o - 1) * 100, "down": (p["l"].shift(-1) / o - 1) * 100,
                                   "close": (p["c"].shift(-1) / o - 1) * 100}, index=p.index))
    return pd.concat(parts).reset_index().set_index(["t", "symbol"])


def outcome(d: pd.DataFrame, target: float, stop: float | None) -> pd.Series:
    """Percent made on each pick, before costs."""
    r = d["close"].where(d["up"] < target, target)
    return r if stop is None else r.where(d["down"] > -stop, -stop)


def model() -> LGBMClassifier:
    return LGBMClassifier(n_estimators=300, learning_rate=0.03, num_leaves=31, min_child_samples=500, subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)


def walk_forward(panel, cols, y, day, days, known, jump, ok) -> dict:
    """Each year is scored by a model that saw only earlier years."""
    scored = []
    for year in range(2021, days[-1].year + 1):
        past = days[days < pd.Timestamp(year, 1, 1)][:-2]
        train = day.isin(past[::2]) & known
        test = (day.year == year) & ok & known
        m = model().fit(panel.loc[train, cols], jump[train])
        scored.append(y.loc[test].assign(p=m.predict_proba(panel.loc[test, cols])[:, 1]))
        print(f"  {year} scored", flush=True)
    s = pd.concat(scored)
    s["random"] = np.random.default_rng(0).random(len(s))

    report = {"asOfCost": COST, "periods": {}}
    for label, rows in (("2021-2023", s[s.index.get_level_values("t") < SPLIT]), ("2024 on", s[s.index.get_level_values("t") >= SPLIT])):
        top = rows.sort_values("p", ascending=False).groupby(level="t").head(PICKS)
        anyday = rows.sort_values("random").groupby(level="t").head(PICKS)
        print(f"\n=== {label}: share of picks reaching a level above the open the same day")
        for level in (1, 2, 3, 5):
            print(f"  +{level}%   model picks {100 * (top.up >= level).mean():5.1f}%   random stocks {100 * (anyday.up >= level).mean():5.1f}%")
        print(f"  also fell 3% or more: model picks {100 * (top.down <= -3).mean():.1f}%, random {100 * (anyday.down <= -3).mean():.1f}%")
        print(f"  {'sell at':8s} {'stop':>6s} {'wins':>6s} {'per trade before cost':>22s} {'after cost':>11s}")
        rules = []
        for target in (1, 2, 3, 5):
            for stop in (None, 1, 2, 3):
                r = outcome(top, target, stop)
                rules.append({"target": target, "stop": stop, "win": float(100 * (r - COST > 0).mean()), "gross": float(r.mean()), "net": float(r.mean() - COST)})
                print(f"  +{target}%     {'none' if stop is None else f'-{stop}%':>6s} {rules[-1]['win']:5.0f}% {rules[-1]['gross']:21.3f}% {rules[-1]['net']:10.3f}%")
        report["periods"][label] = {"hit": {str(v): float(100 * (top.up >= v).mean()) for v in (1, 2, 3, 5)}, "hitRandom": {str(v): float(100 * (anyday.up >= v).mean()) for v in (1, 2, 3, 5)},
                                    "fall3": float(100 * (top.down <= -3).mean()), "rules": rules}
    return report


def main():
    # today's list also looks at recent listings (60 days is enough for the turnover filter); the stored odds were
    # measured on stocks with a year of history, so for a new listing they are a guess
    prices = load_prices(min_turnover=1e7, min_bars=60 if "--today" in sys.argv else 260)
    panel = build_panel(prices, 1e7)
    cols = feature_columns(panel)
    y = next_day({k: v for k, v in prices.items() if k != BENCH}).reindex(panel.index)
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()
    known, jump = y["up"].notna().values, (y["up"] >= JUMP).values
    ok = panel["trade_ok"].values > 0

    out = Path("signals/movers.json")
    stored = json.loads(out.read_text()) if "--today" in sys.argv and out.exists() else None
    report = stored or walk_forward(panel, cols, y, day, days, known, jump, ok)

    # today's list, from a model fitted on everything with a known result
    final = model().fit(panel.loc[day.isin(days[:-1:2]) & known, cols], jump[day.isin(days[:-1:2]) & known])
    last = panel.loc[(day == days[-1]) & ok]
    p = pd.Series(final.predict_proba(last[cols])[:, 1], index=last.index.get_level_values("symbol")).nlargest(20)
    report["asOf"] = str(days[-1].date())
    report["picks"] = [{"symbol": sym, "chance": round(float(100 * v), 1), "close": round(float(prices[sym]["c"].iloc[-1]), 2)} for sym, v in p.items()]
    Path("signals").mkdir(exist_ok=True)
    out.write_text(json.dumps(report, indent=1))
    print(f"\nMost likely to reach +{JUMP:.0f}% after {report['asOf']}: " + ", ".join(f"{x['symbol']} {x['chance']}%" for x in report["picks"][:8]))


if __name__ == "__main__":
    main()
