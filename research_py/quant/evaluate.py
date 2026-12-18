"""Honest evaluation of out-of-sample scores: what do the top picks really earn, after costs?"""
from __future__ import annotations

import numpy as np
import pandas as pd

ROUND_TRIP_COST_PCT = 0.15  # intraday brokerage + STT + exchange + slippage, both legs, in percent of position


def daily_pick_returns(panel: pd.DataFrame, scores: pd.DataFrame, k: int = 5, label: str = "y_oc1", cost_pct: float = ROUND_TRIP_COST_PCT) -> pd.DataFrame:
    df = scores[["score"]].join(panel[[label, "trade_ok"]]).dropna()
    df = df[df["trade_ok"] > 0]  # only stocks a retail order could really get filled in
    rows = []
    for t, g in df.groupby(level="t"):
        if len(g) < 3 * k:
            continue
        top = g.nlargest(k, "score")[label]
        rows.append({"t": t, "gross": top.mean(), "net": top.mean() - cost_pct, "market": g[label].mean(), "bottom": g.nsmallest(k, "score")[label].mean(), "hit": float((top > cost_pct).mean())})
    return pd.DataFrame(rows).set_index("t")


def summarize(d: pd.DataFrame) -> dict:
    if d.empty:
        return {}
    eq = (1 + d["net"] / 100).cumprod()
    dd = (eq / eq.cummax() - 1).min() * 100
    ann = (eq.iloc[-1] ** (252 / len(d)) - 1) * 100
    sd = d["net"].std()
    return {
        "days": int(len(d)), "avg_daily_net_pct": float(d["net"].mean()), "avg_daily_gross_pct": float(d["gross"].mean()), "avg_daily_market_pct": float(d["market"].mean()),
        "median_daily_net_pct": float(d["net"].median()), "win_days_pct": float((d["net"] > 0).mean() * 100), "pick_hit_rate_pct": float(d["hit"].mean() * 100),
        "best_day_pct": float(d["net"].max()), "worst_day_pct": float(d["net"].min()), "sharpe": float(d["net"].mean() / sd * np.sqrt(252)) if sd > 0 else 0.0,
        "annualised_pct": float(ann), "max_drawdown_pct": float(dd), "days_over_1pct": float((d["net"] >= 1).mean() * 100), "days_over_2pct": float((d["net"] >= 2).mean() * 100),
    }


def decile_table(panel: pd.DataFrame, scores: pd.DataFrame, label: str = "y_oc1") -> pd.DataFrame:
    df = scores[["score"]].join(panel[[label, "trade_ok"]]).dropna()
    df = df[df["trade_ok"] > 0]
    df["decile"] = df.groupby(level="t")["score"].transform(lambda s: pd.qcut(s.rank(method="first"), 10, labels=False, duplicates="drop"))
    return df.groupby("decile")[label].agg(["mean", "count"])
