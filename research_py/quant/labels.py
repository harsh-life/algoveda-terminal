"""Triple-barrier labels and meta-labels (Lopez de Prado). Implemented directly so they stay small and testable."""
from __future__ import annotations

import numpy as np
import pandas as pd


def triple_barrier(close: pd.Series, vol: pd.Series, horizon: int = 10, up_mult: float = 2.0, dn_mult: float = 1.0) -> pd.DataFrame:
    """For each day: did price hit +up_mult*vol (1), -dn_mult*vol (-1), or neither before `horizon` days (0)?

    `vol` is a daily volatility estimate (fraction, e.g. 0.02). The label looks FORWARD by design, so it may only be
    used as a training target, and only with purged validation (see cv.py).
    """
    c = close.values
    n = len(c)
    lab = np.zeros(n, dtype=np.int8)
    ret = np.full(n, np.nan)
    t_hit = np.full(n, horizon, dtype=np.int16)
    for i in range(n - 1):
        v = vol.iloc[i]
        if not np.isfinite(v) or v <= 0:
            lab[i] = 0
            continue
        up, dn = up_mult * v, -dn_mult * v
        end = min(n - 1, i + horizon)
        path = c[i + 1 : end + 1] / c[i] - 1
        hit_up = np.where(path >= up)[0]
        hit_dn = np.where(path <= dn)[0]
        u = hit_up[0] if len(hit_up) else 10**9
        d = hit_dn[0] if len(hit_dn) else 10**9
        if u < d:
            lab[i], t_hit[i] = 1, u + 1
        elif d < u:
            lab[i], t_hit[i] = -1, d + 1
        ret[i] = path[-1] if len(path) else np.nan
    return pd.DataFrame({"tb": lab, "tb_ret": ret, "tb_days": t_hit}, index=close.index)
