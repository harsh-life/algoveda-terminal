"""Fine tuning of how scores become daily picks. Variants are chosen on the design period only,
then reported once on the hold-out, so a lucky variant cannot pass as skill."""
from __future__ import annotations

import itertools
import warnings

import numpy as np
import pandas as pd

from .data import load_prices
from .features import build_panel

warnings.filterwarnings("ignore")
COST = 0.25
SPLIT = pd.Timestamp("2024-01-01")


def run_variant(df, k, pool, tilt, conv, minprice, wscore):
    """df has score, y, vol20, trade_ok, close. pool: consider top `pool` by score; tilt: 'none'|'vol'|'range'; conv: percentile gate or 0."""
    out = []
    hist = []
    for t, g in df.groupby(level="t"):
        g = g[(g.trade_ok > 0) & (g.close >= minprice)]
        if len(g) < 3 * pool:
            continue
        cand = g.nlargest(pool, "score")
        if tilt == "vol":
            cand = cand.nlargest(k, "vol20")
        elif tilt == "range":
            cand = cand.nlargest(k, "range_avg")
        else:
            cand = cand.nlargest(k, "score")
        strength = cand.score.mean()
        ok = True
        if conv > 0 and len(hist) >= 60:
            ok = strength >= np.quantile(hist[-250:], conv)  # gate uses only past strengths
        hist.append(strength)
        mkt = g.y.mean()
        if not ok:
            out.append((t, 0.0, mkt, 0))  # sit in cash
            continue
        w = cand.score.values - cand.score.min() + 1e-6 if wscore else np.ones(len(cand))
        gross = float((cand.y.values * w).sum() / w.sum())
        out.append((t, gross - COST, mkt, 1))
    r = pd.DataFrame(out, columns=["t", "net", "mkt", "traded"]).set_index("t")
    return r


def stats(r):
    if r.empty:
        return {}
    eq = (1 + r.net / 100).cumprod()
    tr = r[r.traded > 0]
    return {"avg": r.net.mean(), "win": (tr.net > 0).mean() * 100 if len(tr) else 0, "ge1": (r.net >= 1).mean() * 100, "ge2": (r.net >= 2).mean() * 100,
            "worst": r.net.min(), "dd": (eq / eq.cummax() - 1).min() * 100, "sharpe": r.net.mean() / r.net.std() * np.sqrt(252) if r.net.std() > 0 else 0,
            "traded%": r.traded.mean() * 100, "excess": (r.net - r.mkt.where(r.traded > 0, 0)).mean()}


def main():
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    sc = pd.read_pickle("signals/oos_scores_y_gap1.pkl")
    df = sc[["score"]].join(panel[["y_gap1", "vol20", "trade_ok", "range_pct"]]).rename(columns={"y_gap1": "y"})
    df["close"] = pd.concat({s: p["c"] for s, p in prices.items() if s != "NIFTY50"}, names=["symbol"]).swaplevel().reindex(df.index).values
    df["range_avg"] = df.groupby(level="symbol")["range_pct"].transform(lambda s: s.rolling(20, min_periods=5).mean())
    df = df.dropna(subset=["y", "score", "vol20"])
    design = df[df.index.get_level_values("t") < SPLIT]
    hold = df[df.index.get_level_values("t") >= SPLIT]
    rows = []
    for k, pool, tilt, conv, mp, ws in itertools.product([3, 5, 8], [8, 15, 30], ["none", "vol", "range"], [0, 0.5, 0.75], [20, 100], [False, True]):
        if pool < k or (tilt == "none" and pool != k and pool != 8):
            continue
        if tilt == "none" and pool != 8:
            continue
        rd = run_variant(design, k, pool, tilt, conv, mp, ws)
        s = stats(rd)
        if s:
            rows.append(dict(k=k, pool=pool, tilt=tilt, conv=conv, minp=mp, wscore=ws, **s))
    res = pd.DataFrame(rows).sort_values("sharpe", ascending=False)
    pd.set_option("display.width", 200)
    print("DESIGN period (before 2024), best 12 by Sharpe:")
    print(res.head(12).round(3).to_string(index=False))
    base = res[(res.tilt == "none") & (res.conv == 0) & (res.k == 5) & (res.minp == 20) & (~res.wscore)]
    print("\nplain top-5 on design period:\n", base.round(3).to_string(index=False))
    print("\nHOLD-OUT (2024 onward), reported once for the design winners and the plain top-5:")
    hrows = []
    picks = [res.iloc[i] for i in range(3)] + ([base.iloc[0]] if len(base) else [])
    for p in picks:
        rh = run_variant(hold, int(p.k), int(p.pool), p.tilt, p.conv, int(p.minp), bool(p.wscore))
        hrows.append(dict(k=int(p.k), pool=int(p.pool), tilt=p.tilt, conv=p.conv, minp=int(p.minp), wscore=bool(p.wscore), **stats(rh)))
    print(pd.DataFrame(hrows).round(3).to_string(index=False))
    res.to_csv("state/tune_gap.csv", index=False)


if __name__ == "__main__":
    main()
