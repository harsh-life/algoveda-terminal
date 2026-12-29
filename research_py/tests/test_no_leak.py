"""Leakage tests. If any of these fail, no backtest number from this package can be trusted."""
import numpy as np
import pandas as pd
import pytest

from quant.features import build_panel, feature_columns, LABELS
from quant.cv import walk_forward_blocks


def synth(n_sym=12, n=700, seed=3):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2019-01-01", periods=n, name="t")
    out = {}
    for s in range(n_sym):
        r = rng.normal(0.0004, 0.015, n)
        c = 100 * np.exp(np.cumsum(r))
        o = c * (1 + rng.normal(0, 0.004, n))
        h = np.maximum(o, c) * (1 + abs(rng.normal(0, 0.004, n)))
        l = np.minimum(o, c) * (1 - abs(rng.normal(0, 0.004, n)))
        out[f"S{s}"] = pd.DataFrame({"o": o, "h": h, "l": l, "c": c, "v": rng.integers(1e5, 1e6, n)}, index=idx)
    r = rng.normal(0.0003, 0.01, n)
    cb = 8000 * np.exp(np.cumsum(r))
    out["NIFTY50"] = pd.DataFrame({"o": cb, "h": cb * 1.003, "l": cb * 0.997, "c": cb, "v": 1e8}, index=idx)
    return out


def test_features_are_causal():
    prices = synth()
    full = build_panel(prices)
    cut = prices["S0"].index[500]
    part = build_panel({k: v[v.index <= cut] for k, v in prices.items()})
    cols = feature_columns(full)
    a = full.loc[full.index.get_level_values("t") <= cut, cols].sort_index()
    b = part[cols].sort_index()
    a, b = a.align(b, join="inner")
    # cross-sectional ranks depend only on the same date, so everything must match exactly
    np.testing.assert_allclose(a.fillna(-9e9).values, b.fillna(-9e9).values, rtol=1e-9, atol=1e-9)


def test_labels_are_never_features():
    cols = set(feature_columns(build_panel(synth())))
    assert not cols & set(LABELS)


def test_walk_forward_blocks_respect_purge():
    dates = np.arange(1000)
    for train, score in walk_forward_blocks(dates, 300, 100, purge=5):
        assert train.max() < score.min() - 4, "training must end at least `purge` days before scoring starts"


def test_liquidity_is_judged_day_by_day():
    prices = synth()
    late = prices["S0"].copy()
    late.iloc[:400, late.columns.get_loc("v")] = 1  # untradeable at first, busy later
    prices["S0"] = late
    panel = build_panel(prices, min_turnover=1e6)
    days = panel.xs("S0", level="symbol").index
    assert days.min() > late.index[400] and days.max() == late.index[-1]
