"""Blend the online regression forecaster with the tree models. Weight chosen on the design period only."""
from __future__ import annotations
import warnings
import numpy as np
import pandas as pd
from .data import load_prices
from .features import build_panel
warnings.filterwarnings("ignore")
COST = 0.25
SPLIT = pd.Timestamp("2024-01-01")


def picks(df, col, k=5):
    out = []
    for t, g in df.groupby(level="t"):
        if len(g) < 30:
            continue
        top = g.nlargest(k, col)
        out.append((t, top.y.mean() - COST, g.y.mean()))
    return pd.DataFrame(out, columns=["t", "net", "mkt"]).set_index("t")


def stat(r):
    eq = (1 + r.net / 100).cumprod()
    return dict(days=len(r), avg=r.net.mean(), win=(r.net > 0).mean() * 100, ge1=(r.net >= 1).mean() * 100, worst=r.net.min(), dd=(eq / eq.cummax() - 1).min() * 100,
                sharpe=r.net.mean() / r.net.std() * np.sqrt(252), excess=(r.net + COST - r.mkt).mean() - COST)


def main():
    panel = build_panel(load_prices(min_turnover=1e7), 1e7)
    tree = pd.read_pickle("signals/oos_scores_y_gap1.pkl")[["score"]].rename(columns={"score": "tree"})
    r = pd.read_csv("signals/rls_gap.csv", parse_dates=["date"]).rename(columns={"date": "t", "gap": "rls"}).set_index(["t", "symbol"])
    df = tree.join(r, how="inner").join(panel[["y_gap1", "trade_ok"]]).rename(columns={"y_gap1": "y"}).dropna()
    df = df[df.trade_ok > 0]
    df = df[df.index.get_level_values("t") >= "2020-01-01"]
    g = df.groupby(level="t")
    df["rt"] = g["tree"].rank(pct=True)
    df["rr"] = g["rls"].rank(pct=True)
    design = df[df.index.get_level_values("t") < SPLIT]
    hold = df[df.index.get_level_values("t") >= SPLIT]
    rows = []
    for w in [0, 0.25, 0.5, 0.75, 1.0]:
        for name, d in (("design", design), ("holdout", hold)):
            d = d.copy(); d["bl"] = w * d.rt + (1 - w) * d.rr
            rows.append(dict(weight_trees=w, period=name, **stat(picks(d, "bl"))))
    out = pd.DataFrame(rows)
    pd.set_option("display.width", 200)
    print(out.round(3).to_string(index=False))
    print("\ncorrelation of daily cross-sectional ranks (trees vs regression):", round(df[["rt", "rr"]].corr().iloc[0, 1], 3))


if __name__ == "__main__":
    main()
