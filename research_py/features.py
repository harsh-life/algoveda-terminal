"""Feature engineering. Every feature at date t uses ONLY data up to and including t."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

BENCH = "NIFTY50"


def load_prices(data_dir: str | Path = "data") -> dict[str, pd.DataFrame]:
    out: dict[str, pd.DataFrame] = {}
    for f in sorted(Path(data_dir).glob("*.csv")):
        df = pd.read_csv(f, parse_dates=["t"]).set_index("t").sort_index()
        if len(df) >= 300:
            out[f.stem] = df
    return out


def _rsi(c: pd.Series, n: int) -> pd.Series:
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def _atr(df: pd.DataFrame, n: int = 14) -> pd.Series:
    pc = df["c"].shift()
    tr = pd.concat([df["h"] - df["l"], (df["h"] - pc).abs(), (df["l"] - pc).abs()], axis=1).max(axis=1)
    return tr.ewm(alpha=1 / n, adjust=False, min_periods=n).mean()


def stock_features(df: pd.DataFrame, bench: pd.Series | None) -> pd.DataFrame:
    c = df["c"]
    f = pd.DataFrame(index=df.index)
    for n in (1, 5, 10, 21, 63, 126, 252):
        f[f"ret_{n}"] = c.pct_change(n)
    f["mom_12_1"] = c.shift(21) / c.shift(252) - 1
    for n in (20, 50, 200):
        f[f"dist_sma{n}"] = c / c.rolling(n).mean() - 1
    f["rsi_14"] = _rsi(c, 14)
    f["rsi_4"] = _rsi(c, 4)
    f["atr_pct"] = _atr(df) / c
    lr = np.log(c).diff()
    f["vol_20"] = lr.rolling(20).std() * np.sqrt(252)
    f["vol_60"] = lr.rolling(60).std() * np.sqrt(252)
    f["vol_ratio"] = f["vol_20"] / f["vol_60"]
    f["vol_z"] = (df["v"] - df["v"].rolling(60).mean()) / df["v"].rolling(60).std()
    f["range_pos_252"] = (c - c.rolling(252).min()) / (c.rolling(252).max() - c.rolling(252).min())
    f["dd_252"] = c / c.rolling(252).max() - 1
    f["gap"] = df["o"] / c.shift() - 1
    if bench is not None:
        b = bench.reindex(df.index).ffill()
        f["rel_21"] = f["ret_21"] - b.pct_change(21)
        f["rel_63"] = f["ret_63"] - b.pct_change(63)
        bl = np.log(b).diff()
        cov = lr.rolling(120).cov(bl)
        f["beta_120"] = cov / bl.rolling(120).var()
        f["mkt_ret_21"] = b.pct_change(21)
        f["mkt_trend"] = b / b.rolling(200).mean() - 1
        f["mkt_vol_20"] = bl.rolling(20).std() * np.sqrt(252)
    return f


def build_panel(prices: dict[str, pd.DataFrame], horizon: int = 10) -> pd.DataFrame:
    """Long panel indexed by (date, symbol) with features, cross-sectional ranks and forward-return label."""
    bench = prices.get(BENCH)
    bench_close = bench["c"] if bench is not None else None
    frames = []
    for sym, df in prices.items():
        if sym == BENCH:
            continue
        f = stock_features(df, bench_close)
        f["fwd_ret"] = df["c"].shift(-horizon) / df["c"] - 1  # LABEL ONLY - never a feature
        f["symbol"] = sym
        frames.append(f.reset_index())
    panel = pd.concat(frames, ignore_index=True).replace([np.inf, -np.inf], np.nan)
    panel = panel.set_index(["t", "symbol"]).sort_index()
    # cross-sectional ranks (date-wise) make features comparable across regimes
    rank_cols = ["ret_21", "ret_63", "mom_12_1", "vol_60", "rsi_14", "dist_sma50", "atr_pct", "vol_z"]
    for col in rank_cols:
        panel[f"{col}_rk"] = panel.groupby(level="t")[col].rank(pct=True)
    return panel
