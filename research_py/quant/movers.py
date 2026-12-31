"""Which stocks are likelier to jump than to drop tomorrow, and does trading them pay?

python -m quant.movers            walk-forward test by year, then today's list (signals/movers.json)
python -m quant.movers --today    only refresh the list, keeping the stored test results
A share is listed only if BOTH rankings put it in their top 20 (about 8 a day): the chance of touching +5% above the
open, and the chance of closing 4% or more up minus half the chance of closing 4% or more down. No share is left out
for being risky. On 2022-26, next day from the last close and before costs: +0.44% in 2022-23 and +0.42% in 2024-26,
against +0.34% and +0.26% for the second ranking alone. The list is made after that close, though, and buying at the
next open and selling at its close still lost 0.03%. Big falls are commoner than on the second ranking alone.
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
MOVE = 4.0  # a close this far up or down counts as a big move
PICKS = 5
FALL = 0.5  # how much a likely big fall counts against a likely big rise
TOP = 20    # a share must be in this many of each ranking to be listed
SPLIT = pd.Timestamp("2024-01-01")


def next_day(prices) -> pd.DataFrame:
    parts = []
    for sym, p in prices.items():
        o = p["o"].shift(-1)
        parts.append(pd.DataFrame({"symbol": sym, "cc": (p["c"].shift(-1) / p["c"] - 1) * 100, "up": (p["h"].shift(-1) / o - 1) * 100, "down": (p["l"].shift(-1) / o - 1) * 100,
                                   "close": (p["c"].shift(-1) / o - 1) * 100}, index=p.index))
    return pd.concat(parts).reset_index().set_index(["t", "symbol"])


def outcome(d: pd.DataFrame, target: float, stop: float | None) -> pd.Series:
    """Percent made on each pick, before costs."""
    r = d["close"].where(d["up"] < target, target)
    return r if stop is None else r.where(d["down"] > -stop, -stop)


def model() -> LGBMClassifier:
    return LGBMClassifier(n_estimators=300, learning_rate=0.03, num_leaves=31, min_child_samples=500, subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)


def rank(panel, cols, y, train, test) -> pd.DataFrame:
    """Chance of a big rise and of a big fall for the rows in `test`, from the rows in `train`."""
    usable = train & (y["cc"].abs() < 25).values  # bigger moves are splits and bonus issues, not price moves
    out = {}
    for name, hit in (("rise", y["cc"] >= MOVE), ("fall", y["cc"] <= -MOVE), ("touch", y["up"] >= JUMP)):
        out[name] = model().fit(panel.loc[usable, cols], hit.values[usable]).predict_proba(panel.loc[test, cols])[:, 1]
    p = pd.DataFrame(out, index=panel.index[test])
    p["p"] = p["rise"] - FALL * p["fall"]
    place = p.groupby(level="t")[["p", "touch"]].rank(ascending=False, method="first")
    p["both"] = (place["p"] <= TOP) & (place["touch"] <= TOP)
    return p


def walk_forward(panel, cols, y, day, days, known, ok) -> dict:
    """Each year is scored by a model that saw only earlier years."""
    scored = []
    for year in range(2021, days[-1].year + 1):
        past = days[days < pd.Timestamp(year, 1, 1)][:-2]
        train = day.isin(past[::2]) & known
        test = (day.year == year) & ok & known
        r = rank(panel, cols, y, train, test)
        scored.append(y.loc[test].assign(p=r["p"].values, both=r["both"].values))
        print(f"  {year} scored", flush=True)
    s = pd.concat(scored)
    s["random"] = np.random.default_rng(0).random(len(s))

    report = {"asOfCost": COST, "method": "rise-minus-fall", "periods": {}}
    for label, rows in (("2021-2023", s[s.index.get_level_values("t") < SPLIT]), ("2024 on", s[s.index.get_level_values("t") >= SPLIT])):
        top = rows[rows["both"].astype(bool)].sort_values("p", ascending=False).groupby(level="t").head(PICKS)
        anyday = rows.sort_values("random").groupby(level="t").head(PICKS)
        print(f"\n=== {label}: share of picks reaching a level above the open the same day")
        for level in (1, 2, 3, 5):
            print(f"  +{level}%   model picks {100 * (top.up >= level).mean():5.1f}%   random stocks {100 * (anyday.up >= level).mean():5.1f}%")
        print(f"  also fell 3% or more: model picks {100 * (top.down <= -3).mean():.1f}%, random {100 * (anyday.down <= -3).mean():.1f}%")
        print(f"  {'sell at':8s} {'stop':>6s} {'wins':>6s} {'per trade before cost':>22s} {'after cost':>11s}")
        moved = {name: {"up": float(100 * (r.cc >= MOVE).mean()), "down": float(100 * (r.cc <= -MOVE).mean()), "nextDay": float(r.cc[r.cc.abs() < 25].mean())} for name, r in (("picks", top), ("random", anyday))}
        print(f"  closed {MOVE:.0f}%+ up {moved['picks']['up']:.1f}%, down {moved['picks']['down']:.1f}% (random {moved['random']['up']:.1f}% and {moved['random']['down']:.1f}%), next day {moved['picks']['nextDay']:+.2f}%")
        rules = []
        for target in (1, 2, 3, 5):
            for stop in (None, 1, 2, 3):
                r = outcome(top, target, stop)
                rules.append({"target": target, "stop": stop, "win": float(100 * (r - COST > 0).mean()), "gross": float(r.mean()), "net": float(r.mean() - COST)})
                print(f"  +{target}%     {'none' if stop is None else f'-{stop}%':>6s} {rules[-1]['win']:5.0f}% {rules[-1]['gross']:21.3f}% {rules[-1]['net']:10.3f}%")
        report["periods"][label] = {"hit": {str(v): float(100 * (top.up >= v).mean()) for v in (1, 2, 3, 5)}, "hitRandom": {str(v): float(100 * (anyday.up >= v).mean()) for v in (1, 2, 3, 5)},
                                    "fall3": float(100 * (top.down <= -3).mean()), "rules": rules, "moved": moved}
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
    known = y["up"].notna().values
    ok = panel["trade_ok"].values > 0

    out = Path("signals/movers.json")
    stored = json.loads(out.read_text()) if "--today" in sys.argv and out.exists() else None
    # --today never re-tests: that takes far longer than the evening job allows. Past odds stay empty until a full run
    if "--today" in sys.argv:
        report = stored if stored and stored.get("method") == "rise-minus-fall" else {"asOfCost": COST, "method": "rise-minus-fall", "periods": {}}
    else:
        report = walk_forward(panel, cols, y, day, days, known, ok)

    # today's list, from a model fitted on everything with a known result
    last = rank(panel, cols, y, day.isin(days[:-1:2]) & known, (day == days[-1]) & ok)
    best = last[last["both"]].droplevel("t").sort_values("p", ascending=False)
    report["asOf"] = str(days[-1].date())
    report["picks"] = [{"symbol": sym, "rise": round(float(100 * r.rise), 1), "fall": round(float(100 * r.fall), 1), "close": round(float(prices[sym]["c"].iloc[-1]), 2)} for sym, r in best.iterrows()]
    Path("signals").mkdir(exist_ok=True)
    out.write_text(json.dumps(report, indent=1))
    print(f"\nRise list after {report['asOf']} (chance of {MOVE:.0f}% up / down): " + ", ".join(f"{x['symbol']} {x['rise']}/{x['fall']}" for x in report["picks"][:8]))


if __name__ == "__main__":
    main()
