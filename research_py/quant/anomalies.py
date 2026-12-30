"""Unusual days since 2019 and what followed them, and whether what was learnt makes the next-day fall model better.

    python -m quant.anomalies          the study
    python -m quant.anomalies train    the next-day model with the new inputs, each year from earlier ones
"""
from __future__ import annotations

import sys
import warnings

import numpy as np
import pandas as pd

from .crash import BASE, NEW, build, train

LIMIT = np.log(0.955)  # a fall of 4.5% or more


def enrich(u: pd.DataFrame) -> pd.DataFrame:
    """crash.build() with the day's shape, lower-limit runs and what the whole market did."""
    u = u.sort_values(["s", "t"]).reset_index(drop=True)
    g = u.groupby("s")
    soon = (g["t"].shift(-1) - u["t"]).dt.days <= 5
    for c in ("o", "c", "prev"):
        u[f"n_{c}"] = g[c].shift(-1).where(soon)
    u["rest1"] = (u["n_c"] / u["n_prev"] - 1) * 100
    u["gap1"] = (u["n_o"] / u["n_prev"] - 1) * 100
    u["day"] = np.expm1(u["r"]) * 100
    u["locked"] = (u["r"] <= LIMIT) & (u["c"] - u["l"] < 0.001 * u["c"])
    run = (~u["locked"]).groupby(u["s"]).cumsum()
    u["streak"] = u["locked"].astype(int).groupby([u["s"], run]).cumsum()
    # where it closed in the day's range, and how far it opened from the last close
    u["place"] = ((u["c"] - u["l"]) / (u["h"] - u["l"]).replace(0, np.nan)).fillna(0.5)
    u["gap0"] = np.log((u["night"] if "night" in u else u["o"] / u["prev"]).clip(0.7, 1.4))
    u["locks20"] = g["locked"].rolling(20, min_periods=1).sum().reset_index(level=0, drop=True)
    u["falls5"] = (u["r"] < 0).astype(float).groupby(u["s"]).rolling(5, min_periods=1).sum().reset_index(level=0, drop=True)
    # the whole market that day
    big = u["turn20"] >= u.groupby("t")["turn20"].transform("quantile", 0.8)
    by = u.groupby("t")["r"]
    u["mkt"] = by.transform("median")
    u["mkt_down"] = (u["r"] <= LIMIT).astype(float).groupby(u["t"]).transform("mean")
    u["mkt_split"] = u["mkt"] - u["t"].map(u[big].groupby("t")["r"].median())
    u["own"] = u["r"] - u["mkt"]
    return u


def prepare() -> pd.DataFrame:
    return enrich(build())


EXTRA = ["place", "gap0", "streak", "locks20", "falls5", "mkt", "mkt_down", "mkt_split", "own", "r"]


def show(name: str, x: pd.DataFrame) -> None:
    x = x[x["rest1"].notna() & (x["rest1"].abs() < 25)]
    old, new = x[x["t"].dt.year < 2024], x[x["t"].dt.year >= 2024]
    print(f"{name:52s} {len(x):7d} | next day {old['rest1'].mean():+.2f}% / {new['rest1'].mean():+.2f}% (lower {(x['rest1'] < 0).mean() * 100:.0f}%)"
          f" | next open {x['gap1'].mean():+.2f}% | 5 days had a 15% fall {x['fall'].le(-15).mean() * 100:.1f}% | 20 days {x['f20'].mean():+.2f}%", flush=True)


def study(u: pd.DataFrame) -> None:
    print("what followed, 2019-23 / 2024-26\n")
    show("any share, any day", u)
    a = pd.read_csv("data_history/announcements.csv.gz", usecols=["symbol", "at"])
    a["t"] = pd.to_datetime(a["at"], format="mixed", dayfirst=True).dt.normalize().astype("datetime64[ns]")
    said = set()
    for back in (0, 1, 2):  # filed that day or in the two days before
        said |= set(zip(a["symbol"], a["t"] + pd.Timedelta(days=back)))
    u["news"] = [k in said for k in zip(u["s"], u["t"])]
    x = u[u["t"] >= "2021-06-01"]
    fell, jumped = x["day"] <= -8, (x["day"] >= 10) & (x["spike"] >= 5)
    print()
    show("fell 8%+, a company filing in the last 3 days", x[fell & x["news"]])
    show("fell 8%+, no filing", x[fell & ~x["news"]])
    show("jumped 10%+ on 5x trading, with a filing", x[jumped & x["news"]])
    show("jumped 10%+ on 5x trading, no filing", x[jumped & ~x["news"]])
    print()
    for n, label in ((1, "first day locked at the lower limit"), (2, "second day locked in a row"), (3, "third or later day locked")):
        show(label, u[(u["streak"] == n) if n < 3 else (u["streak"] >= 3)])
    show("fell 8%+ but closed in the top third of the day", u[(u["day"] <= -8) & (u["place"] > 0.67)])
    show("opened 8%+ down", u[u["gap0"] <= np.log(0.92)])
    show("trading 10x usual, price within 1%", u[(u["spike"] >= 10) & (u["day"].abs() <= 1)])
    days = u.groupby("t")[["mkt", "mkt_split", "mkt_down"]].first()
    odd = days[(days["mkt"] <= np.log(0.99)) & (days["mkt_split"] <= -0.007)]
    print(f"\ndays when most shares fell 1%+ while large ones held up: {len(odd)} of {len(days)}")
    show("any share on such a day", u[u["t"].isin(odd.index)])
    show("an 8%+ fall on such a day", u[u["t"].isin(odd.index) & (u["day"] <= -8)])
    show("an 8%+ fall on any other day", u[~u["t"].isin(odd.index) & (u["day"] <= -8)])
    # how long a holder waits to get out once a share locks
    first = u[u["streak"] == 1]
    longest = u.groupby([u["s"], (~u["locked"]).groupby(u["s"]).cumsum()])["streak"].max()
    longest = longest[longest > 0]
    print(f"\nonce locked at the lower limit ({len(first):,} times): locked again the next day {(longest >= 2).mean() * 100:.0f}%, "
          f"3 days or more {(longest >= 3).mean() * 100:.0f}%, 5 days or more {(longest >= 5).mean() * 100:.0f}%")


def learn(u: pd.DataFrame) -> None:
    cols = BASE + [c for v in NEW.values() for c in v]
    x = u[((u["n_t"] - u["t"]).dt.days <= 5) & (u["n_low"] > -0.25)].copy()
    x["big"] = (x["n_low"] <= -0.08).astype(float)
    for name, use in (("as before", cols), ("with the new inputs", cols + [c for c in EXTRA if c not in cols])):
        p = pd.Series(np.nan, index=x.index)
        for year in (2022, 2023, 2024, 2025, 2026):
            te = x["t"].dt.year == year
            p[te] = train(x[x["n_t"] < f"{year}-01-01"], use, "big").predict(x.loc[te, use])
        q = x[p.notna()].assign(p=p[p.notna()])
        print(name)
        for label, y in (("2022-23", q[q["t"].dt.year < 2024]), ("2024-26", q[q["t"].dt.year >= 2024])):
            top = y.sort_values("p", ascending=False).groupby("t").head(20)
            tenth = y[y.groupby("t")["p"].rank(pct=True) > 0.9]
            print(f"  {label}: the 20 riskiest a day that fell 8% next day {top['big'].mean() * 100:.1f}% | riskiest tenth {tenth['big'].mean() * 100:.2f}% | share of all such falls in the tenth {tenth['big'].sum() / y['big'].sum() * 100:.0f}% (all shares {y['big'].mean() * 100:.2f}%)", flush=True)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    u = prepare()
    if sys.argv[1:] == ["train"]:
        learn(u)
    else:
        study(u)
        print()
        learn(u)
