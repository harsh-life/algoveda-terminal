"""Big rises: what came before them since 2019, whether they can be named the day before, and whether naming pays.

    python -m quant.jumps        next-day close 8% or more up
    python -m quant.jumps 4      4% or more
"""
from __future__ import annotations

import sys
import warnings

import numpy as np
import pandas as pd

from .anomalies import EXTRA, prepare
from .crash import BASE, NEW, train
from .short_open import charges

FILED = ["news1", "news5", "order", "results"]


def filings(u: pd.DataFrame) -> pd.DataFrame:
    """What the company had said by the evening of the day: a filing that day, in five days, an order, results."""
    a = pd.read_csv("data_history/announcements.csv.gz", usecols=["symbol", "at", "desc"])
    a["t"] = pd.to_datetime(a["at"], format="mixed", dayfirst=True).dt.normalize().astype("datetime64[ns]")
    kinds = {"news1": (a, 1), "news5": (a, 5), "order": (a[a["desc"].astype(str).str.contains("Bagging|Awarding", case=False)], 5),
             "results": (a[a["desc"].astype(str).str.contains("Financial Result|Outcome of Board", case=False)], 3)}
    for name, (x, days) in kinds.items():
        seen = set()
        for back in range(days):
            seen |= set(zip(x["symbol"], x["t"] + pd.Timedelta(days=back)))
        u[name] = [float(k in seen) for k in zip(u["s"], u["t"])]
    return u


def main() -> None:
    u = filings(prepare())
    soon = (u["n_t"] - u["t"]).dt.days <= 5
    day1 = (u["n_c"] / u["n_prev"] - 1) * 100
    x = u[soon & day1.notna() & (day1.abs() < 25) & (u["t"] >= "2021-06-01")].copy()
    size = float(sys.argv[1]) if len(sys.argv) > 1 else 8.0
    x["jump"] = ((x["n_c"] / x["n_prev"] - 1) * 100 >= size).astype(float)
    x["gap"] = (x["n_o"] / x["n_prev"] - 1) * 100
    x["held"] = (x["n_c"] / x["n_o"] - 1) * 100
    base = x["jump"].mean()
    print(f"a next-day close {size:g}% or more up: {base * 100:.2f}% of all cases. After each sign:")
    for name, m in (("up 8%+ today", x.day >= 8), ("10x usual trading today", x.spike >= 10), ("order filed in 5 days", x.order > 0), ("results filed in 3 days", x.results > 0),
                    ("any filing today", x.news1 > 0), ("fell 8%+ today, not locked", (x.day <= -8) & ~x.locked), ("swings over 6% a day", x.range20 > 0.06), ("down 8%+ in 5 days", x.m5 <= np.log(0.92)),
                    ("up 150%+ in a year", x.m250 > np.log(2.5))):
        y = x[m]
        print(f"  {name:28s} {y.jump.mean() * 100:5.1f}% ({y.jump.mean() / base:.1f}x) | next open {y.gap.mean():+.2f}% | open to close {y.held.mean():+.2f}% | {len(y):,} cases")

    cols = BASE + [c for v in NEW.values() for c in v]
    cols = cols + [c for c in EXTRA if c not in cols] + FILED
    x["p"] = np.nan
    for year in (2022, 2023, 2024, 2025, 2026):
        te = x["t"].dt.year == year
        x.loc[te, "p"] = train(x[x["n_t"] < f"{year}-01-01"], cols, "jump").predict(x.loc[te, cols])
    q = x[x["p"].notna()]
    top = q.sort_values("p", ascending=False).groupby("t").head(20)
    cost, delivery = charges() + 0.1, 0.35
    print("\nthe 20 named likeliest each day, each year from earlier years:")
    for label, m, w in (("2022-23", top.t.dt.year < 2024, q.t.dt.year < 2024), ("2024-26", top.t.dt.year >= 2024, q.t.dt.year >= 2024)):
        y = top[m]
        print(f"  {label}: closed {size:g}%+ up {y.jump.mean() * 100:.1f}% (all shares {q[w].jump.mean() * 100:.2f}%) | opened {y.gap.mean():+.2f}% | bought at that open, sold at close {y.held.mean() - cost:+.2f}% after costs, won {(y.held > cost).mean() * 100:.0f}%"
              f" | bought the evening before, sold next close {((y.n_c / y.n_prev - 1) * 100).mean() - delivery:+.2f}% after delivery costs")
    # a share that closes at its high after a big day is often locked: there is nothing to buy at that close
    stuck = lambda z: (z.c >= z.h * 0.999) & (z.day >= 4.5)
    print(f"  of those named, {stuck(top).mean() * 100:.0f}% closed stuck or at the high after a 4.5%+ day, so could hardly be bought")
    free = q[~stuck(q)].sort_values("p", ascending=False).groupby("t").head(20)
    for label, y in (("2022-23", free[free.t.dt.year < 2024]), ("2024-26", free[free.t.dt.year >= 2024]), ("last 60 days", free[free.t >= sorted(free.t.unique())[-60]])):
        over, full = y.gap - delivery, (y.n_c / y.n_prev - 1) * 100 - delivery
        daily = full.groupby(y.t).mean()
        print(f"  buyable only, {label}: bought at the close, sold next open {over.mean():+.2f}% | sold next close {full.mean():+.2f}%, won {(full > 0).mean() * 100:.0f}%, middle trade {full.median():+.2f}%, losing days {(daily < 0).mean() * 100:.0f}%, worst day {daily.min():.1f}%"
              f" | large shares only {full[y.turnover >= 2e8].mean():+.2f}% on {(y.turnover >= 2e8).sum()}")
    large = q[q.turnover >= 2e8].sort_values("p", ascending=False).groupby("t").head(10)
    print(f"  larger shares only, 10 a day, evening-before buy: {((large[large.t.dt.year < 2024].n_c / large[large.t.dt.year < 2024].n_prev - 1) * 100).mean() - delivery:+.2f}% (2022-23), {((large[large.t.dt.year >= 2024].n_c / large[large.t.dt.year >= 2024].n_prev - 1) * 100).mean() - delivery:+.2f}% (2024-26)")


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    main()
