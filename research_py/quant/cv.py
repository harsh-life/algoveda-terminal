"""Leak-free validation: purged + embargoed time splits."""
from __future__ import annotations

import numpy as np


def walk_forward_blocks(dates: np.ndarray, min_train: int, step: int, purge: int):
    """Yield (train_dates, score_dates). `purge` days are dropped between them so forward-looking labels cannot leak."""
    for start in range(min_train, len(dates), step):
        score = dates[start : start + step]
        train = dates[: max(0, start - purge)]
        if len(train) and len(score):
            yield train, score


def purged_kfold(dates: np.ndarray, k: int = 5, purge: int = 5, embargo: int = 5):
    """K contiguous folds. Training excludes `purge` days before and `embargo` days after each test fold."""
    folds = np.array_split(np.arange(len(dates)), k)
    for f in folds:
        lo, hi = f[0], f[-1]
        tr = np.concatenate([np.arange(0, max(0, lo - purge)), np.arange(min(len(dates), hi + 1 + embargo), len(dates))])
        yield dates[tr], dates[f]
