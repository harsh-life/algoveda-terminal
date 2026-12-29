"""Feature engineering. Every value at date t uses only data up to and including t."""
from __future__ import annotations

import numpy as np
import pandas as pd

try:
    import talib  # type: ignore

    HAVE_TALIB = True
except Exception:  # pragma: no cover
    HAVE_TALIB = False

from .data import BENCH


def _ta(df: pd.DataFrame) -> pd.DataFrame:
    """Classic indicators. Uses TA-Lib when installed (the industry standard), plain pandas otherwise."""
    o, h, l, c, v = (df[k].astype(float) for k in ("o", "h", "l", "c", "v"))
    f = pd.DataFrame(index=df.index)
    if HAVE_TALIB:
        f["rsi14"] = talib.RSI(c.values, 14)
        f["rsi3"] = talib.RSI(c.values, 3)
        f["adx14"] = talib.ADX(h.values, l.values, c.values, 14)
        f["cci20"] = talib.CCI(h.values, l.values, c.values, 20)
        f["mfi14"] = talib.MFI(h.values, l.values, c.values, v.values, 14)
        f["willr14"] = talib.WILLR(h.values, l.values, c.values, 14)
        sk, sd = talib.STOCH(h.values, l.values, c.values)
        f["stoch_k"], f["stoch_d"] = sk, sd
        f["aroonosc"] = talib.AROONOSC(h.values, l.values, 25)
        f["natr14"] = talib.NATR(h.values, l.values, c.values, 14)
        _, _, hist = talib.MACD(c.values)
        f["macd_hist"] = hist / c
        up, mid, lo = talib.BBANDS(c.values, 20)
        f["bb_pctb"] = (c - lo) / (up - lo)
        f["bb_width"] = (up - lo) / mid
        f["obv_slope"] = pd.Series(talib.OBV(c.values, v.values), index=df.index).diff(10) / (v.rolling(20).mean() * 10)
        f["roc10"] = talib.ROC(c.values, 10)
    else:
        d = c.diff()
        up = d.clip(lower=0).ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
        dn = (-d.clip(upper=0)).ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
        f["rsi14"] = 100 - 100 / (1 + up / dn.replace(0, np.nan))
        pc = c.shift()
        tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
        f["natr14"] = tr.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean() / c * 100
        ma, sd = c.rolling(20).mean(), c.rolling(20).std()
        f["bb_pctb"] = (c - (ma - 2 * sd)) / (4 * sd)
        f["bb_width"] = 4 * sd / ma
        f["roc10"] = c.pct_change(10) * 100
    return f


def stock_features(df: pd.DataFrame, bench: pd.DataFrame | None) -> pd.DataFrame:
    o, h, l, c, v = (df[k].astype(float) for k in ("o", "h", "l", "c", "v"))
    f = _ta(df)
    lr = np.log(c).diff()
    for n in (1, 2, 3, 5, 10, 21, 63, 126, 252):
        f[f"ret{n}"] = c.pct_change(n) * 100
    f["mom12_1"] = (c.shift(21) / c.shift(252) - 1) * 100
    # overnight vs intraday split: persistent overnight drift and intraday reversal are well known effects
    on = (o / c.shift() - 1) * 100
    idy = (c / o - 1) * 100
    f["gap"] = on
    f["intraday"] = idy
    f["gap_avg5"] = on.rolling(5).mean()
    f["gap_avg21"] = on.rolling(21).mean()
    f["intraday_avg5"] = idy.rolling(5).mean()
    f["close_pos"] = (c - l) / (h - l).replace(0, np.nan)
    f["range_pct"] = (h - l) / c * 100
    for n in (20, 50, 200):
        f[f"dist_sma{n}"] = (c / c.rolling(n).mean() - 1) * 100
    f["vol20"] = lr.rolling(20).std() * np.sqrt(252) * 100
    f["vol60"] = lr.rolling(60).std() * np.sqrt(252) * 100
    f["vol_ratio"] = f["vol20"] / f["vol60"]
    f["skew60"] = lr.rolling(60).skew()
    f["kurt60"] = lr.rolling(60).kurt()
    f["vol_spike"] = v / v.rolling(20).mean() - 1
    f["amihud"] = (lr.abs() / (c * v)).rolling(20).mean() * 1e9
    # can a retail order realistically fill? (not a model input; used only to decide which picks count)
    r1 = c.pct_change() * 100
    circuit = ((r1 >= 4.4) & (c >= h * 0.997)) | ((r1 <= -4.4) & (c <= l * 1.003))
    f["trade_ok"] = ((c >= 20) & ((c * v).rolling(20).mean() >= 5e7) & ~circuit).astype(float)
    f["off52h"] = (c / c.rolling(252).max() - 1) * 100
    f["off52l"] = (c / c.rolling(252).min() - 1) * 100
    f["up_days10"] = (c.diff() > 0).rolling(10).mean()
    f["streak"] = c.diff().gt(0).astype(int).groupby(c.diff().le(0).cumsum()).cumsum()
    if bench is not None:
        bc = bench["c"].reindex(df.index).ffill()
        bl = np.log(bc).diff()
        f["mkt1"] = bc.pct_change() * 100
        f["mkt5"] = bc.pct_change(5) * 100
        f["mkt21"] = bc.pct_change(21) * 100
        f["mkt_trend"] = (bc / bc.rolling(200).mean() - 1) * 100
        f["mkt_vol20"] = bl.rolling(20).std() * np.sqrt(252) * 100
        f["rel21"] = f["ret21"] - f["mkt21"]
        f["rel63"] = f["ret63"] - bc.pct_change(63) * 100
        f["beta120"] = lr.rolling(120).cov(bl) / bl.rolling(120).var()
        f["idio_vol60"] = (lr - f["beta120"] * bl).rolling(60).std() * np.sqrt(252) * 100
    return f.replace([np.inf, -np.inf], np.nan)


CS_RANK = ["ret5", "ret21", "ret63", "mom12_1", "vol60", "rsi14", "dist_sma50", "vol_spike", "gap_avg5", "intraday_avg5", "off52h", "rel21"]


def build_panel(prices: dict[str, pd.DataFrame], min_turnover: float = 0.0) -> pd.DataFrame:
    """Long panel indexed (date, symbol): features, cross-sectional ranks, and forward labels (labels are never features)."""
    bench = prices.get(BENCH)
    parts = []
    for sym, df in prices.items():
        if sym == BENCH:
            continue
        f = stock_features(df, bench)
        o, c = df["o"].astype(float), df["c"].astype(float)
        f["y_oc1"] = (c.shift(-1) / o.shift(-1) - 1) * 100  # buy next open, sell next close
        f["y_cc1"] = (c.shift(-1) / c - 1) * 100
        f["y_gap1"] = (o.shift(-1) / c - 1) * 100
        f["y_cc5"] = (c.shift(-5) / c - 1) * 100
        f["symbol"] = sym
        if min_turnover > 0:  # only the days the stock was liquid, judged on what was known then
            f = f[((c * df["v"]).rolling(60).median() >= min_turnover).values]
        # half precision is plenty for features and halves the memory of the whole market
        parts.append(f.astype({k: "float32" for k in f.columns if k != "symbol"}).reset_index())
    panel = pd.concat(parts, ignore_index=True).set_index(["t", "symbol"]).sort_index()
    g = panel.groupby(level="t")
    for col in CS_RANK:
        panel[f"{col}_rk"] = g[col].rank(pct=True)
    panel["breadth_up"] = g["ret1"].transform(lambda s: (s > 0).mean())
    panel["disp1"] = g["ret1"].transform("std")
    return panel


LABELS = ["y_oc1", "y_cc1", "y_gap1", "y_cc5"]


def feature_columns(panel: pd.DataFrame) -> list[str]:
    return [c for c in panel.columns if c not in LABELS and c != "trade_ok"]
