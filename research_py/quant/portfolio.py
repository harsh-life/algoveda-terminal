"""Turn a shortlist into weights with PyPortfolioOpt (hierarchical risk parity), falling back to inverse volatility."""
from __future__ import annotations

import numpy as np
import pandas as pd


def weights(returns: pd.DataFrame, max_weight: float = 0.35) -> dict[str, float]:
    returns = returns.dropna(axis=1, how="any")
    if returns.shape[1] == 0:
        return {}
    if returns.shape[1] == 1:
        return {returns.columns[0]: 1.0}
    try:
        from pypfopt import HRPOpt

        w = dict(HRPOpt(returns).optimize())
    except Exception:
        inv = 1 / returns.std().replace(0, np.nan)
        w = (inv / inv.sum()).to_dict()
    # cap any single name, redistribute the excess
    for _ in range(5):
        over = {k: v for k, v in w.items() if v > max_weight}
        if not over:
            break
        excess = sum(v - max_weight for v in over.values())
        under = [k for k in w if k not in over]
        for k in over:
            w[k] = max_weight
        if under:
            tot = sum(w[k] for k in under) or 1.0
            for k in under:
                w[k] += excess * w[k] / tot
    return {k: round(float(v), 4) for k, v in w.items()}
