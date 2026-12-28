from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import pandas as pd

BENCH = "NIFTY50"


def data_dir() -> Path:
    return Path(os.environ.get("ALGOVEDA_DATA", "data"))


def load_prices(dir_: str | Path | None = None, min_bars: int = 400, min_turnover: float = 1e7) -> dict[str, pd.DataFrame]:
    """Read the bot's CSVs. Drops illiquid names (median 60 day turnover below min_turnover, INR) so results are tradeable."""
    d = Path(dir_) if dir_ else data_dir()
    out: dict[str, pd.DataFrame] = {}
    for f in sorted(d.glob("*.csv")):
        df = pd.read_csv(f, parse_dates=["t"]).set_index("t").sort_index()
        if len(df) < min_bars:
            continue
        if f.stem != BENCH:
            turn = (df["c"] * df["v"]).rolling(60).median().iloc[-1]
            if not np.isfinite(turn) or turn < min_turnover:
                continue
        out[f.stem] = df
    return out
