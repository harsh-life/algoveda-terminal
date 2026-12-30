"""Does knowing what was filed make the models better? Each year is rated from earlier years only.

    python -m quant.news_train
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

from .anomalies import EXTRA, prepare
from .crash import BASE, NEW, train
from .news_study import KINDS, ORDER, L1

FLAGS = {"order": ORDER, "l1": L1, **{f"k{i}": KINDS[k] for i, k in enumerate(("fund raising", "bonus or split", "warrants or preferential issue", "results", "credit rating"))}}


def add(u: pd.DataFrame) -> pd.DataFrame:
    a = pd.read_csv("data_history/announcements.csv.gz").fillna("")
    a["t"] = pd.to_datetime(a["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce").dt.normalize()
    a = a[a["t"].notna()]
    words = (a["desc"] + " " + a["text"]).str.lower()
    for name, pattern in FLAGS.items():
        x = a[words.str.contains(pattern, regex=True)]
        seen = set()
        for back in range(5):
            seen |= set(zip(x["symbol"], x["t"] + pd.Timedelta(days=back)))
        u[name] = [float(k in seen) for k in zip(u["s"], u["t"])]
    g = u.groupby("s")
    ahead = np.expm1(g["cum"].shift(-5) - u["cum"]) * 100
    u["x5"] = (ahead - ahead.groupby(u["t"]).transform("median")).where((g["t"].shift(-5) - u["t"]).dt.days <= 12)
    return u


def walk(x: pd.DataFrame, cols: list[str], label: str, ended: str) -> pd.Series:
    p = pd.Series(np.nan, index=x.index)
    for year in (2022, 2023, 2024, 2025, 2026):
        te = x["t"].dt.year == year
        p[te] = train(x[x[ended] < f"{year}-01-01"], cols, label).predict(x.loc[te, cols])
    return p


def main() -> None:
    u = add(prepare())
    old = BASE + [c for v in NEW.values() for c in v]
    old += [c for c in EXTRA if c not in old]
    new = old + list(FLAGS)

    print("a fall to -8% or worse the next day: the 20 riskiest a day, and the riskiest tenth")
    x = u[((u["n_t"] - u["t"]).dt.days <= 5) & (u["n_low"] > -0.25)].copy()
    x["big"] = (x["n_low"] <= -0.08).astype(float)
    for name, cols in (("without the filing kinds", old), ("with them", new)):
        q = x.assign(p=walk(x, cols, "big", "n_t")).dropna(subset=["p"])
        out = f"  {name:26s}"
        for label, y in (("2022-23", q[q.t.dt.year < 2024]), ("2024-26", q[q.t.dt.year >= 2024])):
            top = y.sort_values("p", ascending=False).groupby("t").head(20)
            out += f" | {label}: {top.big.mean() * 100:.1f}%, {y[y.groupby('t').p.rank(pct=True) > 0.9].big.mean() * 100:.2f}% (all {y.big.mean() * 100:.2f}%)"
        print(out, flush=True)

    print("\nbeating the middle share over 5 days: return over it for the model's best and worst tenth, beyond the average share")
    u["t_end"] = u.groupby("s")["t"].shift(-5)
    x = u[u["x5"].notna() & (u["x5"].abs() < 60) & (u["t"] >= "2021-06-01")].copy()
    x["beat"] = (x["x5"] > 0).astype(float)
    for name, cols in (("without the filing kinds", old), ("with them", new)):
        q = x.assign(p=walk(x, cols, "beat", "t_end")).dropna(subset=["p"])
        out = f"  {name:26s}"
        for label, y in (("2022-23", q[q.t.dt.year < 2024]), ("2024-26", q[q.t.dt.year >= 2024]), ("last 60 days", q[q.t >= np.sort(q.t.unique())[-60]])):
            rank = y.groupby("t").p.rank(pct=True)
            mean = y.x5.mean()
            worst, best = y[rank <= 0.1], y[rank > 0.9]
            out += f" | {label}: best {best.x5.mean() - mean:+.2f}% ({(best.x5 > 0).mean() * 100:.0f}% beat), worst {worst.x5.mean() - mean:+.2f}% ({(worst.x5 > 0).mean() * 100:.0f}% beat)"
        print(out, flush=True)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    main()
