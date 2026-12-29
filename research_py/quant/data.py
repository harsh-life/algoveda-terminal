from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import pandas as pd

BENCH = "NIFTY50"


def data_dir() -> Path:
    return Path(os.environ.get("ALGOVEDA_DATA", "data"))


def adjust_gaps(df: pd.DataFrame, down: float = 0.65, up: float = 1.55) -> pd.DataFrame:
    """Remove overnight steps no real trade can make (missed split or demerger, bad print). Same rule as src/data/store.ts."""
    gap = df["o"] / df["c"].shift()
    bad = gap.where((gap < down) | (gap > up), 1.0).fillna(1.0)
    k = bad[::-1].cumprod()[::-1].shift(-1).fillna(1.0)  # product of every later step
    if (k == 1.0).all():
        return df
    out = df.copy()
    out[["o", "h", "l", "c"]] = df[["o", "h", "l", "c"]].mul(k, axis=0)
    out["v"] = df["v"] / k
    return out


def load_prices(dir_: str | Path | None = None, min_bars: int = 260, min_turnover: float = 1e7) -> dict[str, pd.DataFrame]:
    """Read the bot's CSVs. Keeps every stock that was EVER liquid (60 day median turnover, INR). Which days it was
    liquid is decided row by row in build_panel; choosing by today's turnover would let the past see the future."""
    d = Path(dir_) if dir_ else data_dir()
    out: dict[str, pd.DataFrame] = {}
    for f in sorted(d.glob("*.csv")):
        df = pd.read_csv(f, parse_dates=["t"]).set_index("t").sort_index()
        if len(df) < min_bars:
            continue
        if f.stem != BENCH:
            turn = (df["c"] * df["v"]).rolling(60).median().max()
            if not np.isfinite(turn) or turn < min_turnover:
                continue
        out[f.stem] = df if f.stem == BENCH else adjust_gaps(df)
    return out
