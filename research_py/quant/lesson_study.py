"""What each reading shown in the terminal was followed by, for the Learn pages (src/terminal/lessons.ts).

    python -m quant.lesson_study

The figure is the 5 day return over the middle share, less the same for every share: 2021-23 / 2024-26.
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

from .news_study import prices


def main() -> None:
    u = prices()
    g = u.groupby("s")
    u["price"] = np.exp(u["cum"])
    roll = lambda col, n: g[col].rolling(n, min_periods=n).mean().reset_index(level=0, drop=True)
    u["sma50"], u["sma200"] = roll("price", 50), roll("price", 200)
    u["up"], u["down"] = u["r"].clip(lower=0), (-u["r"]).clip(lower=0)
    u["rsi"] = 100 * roll("up", 14) / (roll("up", 14) + roll("down", 14))
    u["vol"] = g["r"].rolling(60, min_periods=60).std().reset_index(level=0, drop=True) * np.sqrt(252) * 100
    u["m1"] = np.expm1(u["cum"] - g["cum"].shift(21)) * 100
    u["m12"] = np.expm1(u["cum"] - g["cum"].shift(250)) * 100
    breadth = (u["r"] > 0).astype(float).groupby(u["t"]).transform("mean")
    x = u[(u["turnover"] >= 1e7) & (u["t"] >= "2021-06-01") & (u["day"].abs() < 25) & u["f5"].notna()]
    b = breadth.loc[x.index]
    rows = {
        "every share": x.index == x.index,
        "rsi over 70": x.rsi > 70, "rsi under 30": x.rsi < 30,
        "above 200 day average": x.price > x.sma200, "below 200 day average": x.price < x.sma200,
        "above 50 and 200": (x.price > x.sma50) & (x.price > x.sma200),
        "within 5% of year high": x.from_high >= np.log(0.95), "40% below year high": x.from_high <= np.log(0.6),
        "up 20%+ in a month": x.m1 >= 20, "down 20%+ in a month": x.m1 <= -20,
        "up 100%+ in a year": x.m12 >= 100, "down 30%+ in a year": x.m12 <= -30,
        "swing under 30% a year": x.vol < 30, "swing over 70% a year": x.vol > 70,
        "volume 5x usual, price up 3%+": (x.spike >= 5) & (x.day >= 3), "volume 5x usual, price down 3%+": (x.spike >= 5) & (x.day <= -3),
        "volume under half usual": x.spike < 0.5,
        "delivery over 60%": x.deliv > 60, "delivery under 20%": x.deliv < 20,
        "turnover over 100 cr a day": x.turnover >= 1e9, "turnover 1 to 5 cr a day": x.turnover < 5e7,
        "price under Rs 50": x.c < 50, "upper circuit close": (x.c >= x.h * 0.999) & (x.day >= 4.5), "lower circuit close": (x.c <= x.l * 1.001) & (x.day <= -4.5),
        "market: 80%+ of shares rose": b >= 0.8, "market: 80%+ of shares fell": b <= 0.2,
    }
    base = {}
    for name, m in rows.items():
        out = []
        for label, y in (("a", x[m & (x.t.dt.year < 2024)]), ("b", x[m & (x.t.dt.year >= 2024)])):
            # market wide readings are compared with the plain return, since every share shares them
            v = y.f5.mean()
            base.setdefault(label, v)
            out.append(v - base[label])
        print(f"{name:36s} {out[0]:+.2f} / {out[1]:+.2f}  ({m.sum():,})", flush=True)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    main()
