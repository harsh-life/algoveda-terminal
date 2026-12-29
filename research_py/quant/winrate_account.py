"""The high win rate rules as one account: 10 equal slots, a new pick only when a slot is free.

ALGOVEDA_DATA=data_bhav python -m quant.winrate_account
Holdings are valued every day, so losses being waited out show up. Idle cash earns nothing here.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, adjust_gaps, load_prices
from .winrate import COST, HOLDS, signals

SLOTS = 10


def account(prices, picks, calendar, target, hold, start, end):
    by_day = {}
    for t, s, i in picks:
        by_day.setdefault(t, []).append(s)
    days = calendar[(calendar >= start) & (calendar < end)]
    frames = {s: prices[s] for _, s, _ in picks}
    cash, book, waiting, curve, done, held_days = 1.0, {}, [], [], [], []
    for day in days:
        value = cash + sum(p["units"] * p["last"] for p in book.values())
        for s in waiting:  # yesterday's picks, bought at today's open
            f = frames[s]
            if len(book) >= SLOTS or s in book or day not in f.index:
                continue
            money = min(value / SLOTS, cash)
            price = float(f.at[day, "o"])
            book[s] = {"units": money * (1 - COST / 100) / price, "entry": price, "age": 0, "last": price, "money": money, "gone": 0}
            cash -= money
        for s in list(book):
            p, f = book[s], frames[s]
            if day in f.index:
                o, h, c = (float(f.at[day, k]) for k in ("o", "h", "c"))
                p["last"], p["age"], p["gone"] = c, p["age"] + 1, 0
                level = p["entry"] * (1 + target / 100)
                out = max(o, level) if h >= level else c if p["age"] >= hold else None
            else:  # no price for two weeks: the stock is gone, sold at its last close
                p["gone"] += 1
                out = p["last"] if p["gone"] > 10 else None
            if out is not None:
                got = p["units"] * out
                cash += got
                done.append(got / p["money"] - 1)
                held_days.append(p["age"])
                del book[s]
        curve.append(cash + sum(p["units"] * p["last"] for p in book.values()))
        waiting = by_day.get(day, [])
    eq = pd.Series(curve, index=days)
    years = (days[-1] - days[0]).days / 365.25
    return ((eq.iloc[-1] ** (1 / years) - 1) * 100, (eq / eq.cummax() - 1).min() * 100,
            np.mean(np.array(done) > 0) * 100 if done else float("nan"), len(done), np.mean(held_days) if held_days else 0)


def main():
    prices = load_prices(min_turnover=1e7)
    calendar = prices[BENCH].index
    picks = signals(prices)
    # the same days and the same number of picks, but chosen blindly from liquid stocks
    liquid = {s: (p, ((p["c"] * p["v"]).rolling(60).median() >= 1e8)) for s, p in prices.items() if s != BENCH and len(p) >= 260}
    rng = np.random.default_rng(1)
    random_picks = []
    for day in sorted({t for t, _, _ in picks}):
        pool = [s for s, (p, ok) in liquid.items() if day in p.index and ok[day]]
        random_picks += [(day, s, 0) for s in rng.choice(pool, 5, replace=False)]
    print(f"{'rule':34s} {'period':8s} {'won':>5s} {'trades':>6s} {'days held':>9s} {'a year':>7s} {'worst drop':>10s}")
    for target, hold in ((3, max(HOLDS)), (5, max(HOLDS)), (20, max(HOLDS))):
        for label, chosen in (("momentum", picks), ("random", random_picks)):
            for period, start, end in (("2020-22", "2020-01-01", "2023-01-01"), ("2023 on", "2023-01-01", "2030-01-01")):
                a_year, drop, won, n, held = account(prices, chosen, calendar, target, hold, pd.Timestamp(start), pd.Timestamp(end))
                print(f"{f'{label}, sell at +{target}%, else 6 months':34s} {period:8s} {won:4.0f}% {n:6d} {held:9.0f} {a_year:6.1f}% {drop:9.0f}%")

    f = Path("data_history/nifty_tr.csv")
    t = pd.read_csv(f, parse_dates=["t"]).set_index("t").sort_index()
    s = adjust_gaps(t[t["c"] > 0], down=0.65, up=1.55)["c"]
    print(f"\nNIFTY WITH DIVIDENDS, every start day {s.index[0]:%Y-%m} to {s.index[-1]:%Y-%m}, before cost and tax")
    print(f"{'held for':>9s} {'made money':>11s} {'middle result a year':>21s} {'worst':>7s}")
    for name, years in (("1 month", 1 / 12), ("1 year", 1), ("3 years", 3), ("5 years", 5), ("7 years", 7)):
        n = int(round(years * 248))
        ch = s.values[n:] / s.values[:-n] - 1
        print(f"{name:>9s} {(ch > 0).mean() * 100:10.0f}% {((np.median(ch) + 1) ** (1 / max(years, 1)) - 1) * 100:20.1f}% {ch.min() * 100:6.0f}%")


if __name__ == "__main__":
    main()
