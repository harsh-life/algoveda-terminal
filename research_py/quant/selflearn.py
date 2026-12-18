"""
Self-learning walk-forward loop.

For every block of future days it
  1. looks at how the model did on its own earlier forecasts (hard example mining: the rows it got most wrong count more),
  2. checks whether market behaviour has drifted (PSI); if so it trains on recent history only,
  3. trains every candidate model, holds out the most recent days, and crowns the best one on that validation window,
  4. refits the winner on everything available and forecasts the next block out of sample.
Nothing is scored with a model that saw its own answers: train and score windows are separated by a purge gap.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

from .cv import walk_forward_blocks
from .features import LABELS, feature_columns
from .models import fit_predict, make_models, rank_ic, rank_target


def psi(a: np.ndarray, b: np.ndarray, bins: int = 10) -> float:
    a, b = a[np.isfinite(a)], b[np.isfinite(b)]
    if len(a) < 100 or len(b) < 100:
        return 0.0
    edges = np.unique(np.quantile(a, np.linspace(0, 1, bins + 1)))
    if len(edges) < 3:
        return 0.0
    pa = np.histogram(a, edges)[0] / len(a) + 1e-6
    pb = np.histogram(b, edges)[0] / len(b) + 1e-6
    return float(np.sum((pb - pa) * np.log(pb / pa)))


def drift_score(panel: pd.DataFrame, cols: list[str], train_dates, recent_days: int = 60) -> float:
    idx = panel.index.get_level_values("t")
    recent = panel.loc[idx.isin(train_dates[-recent_days:]), cols]
    older = panel.loc[idx.isin(train_dates[:-recent_days]), cols]
    probe = [c for c in cols if c in ("vol20", "mkt_vol20", "ret21", "range_pct", "vol_spike", "gap")]
    return float(np.mean([psi(older[c].values, recent[c].values) for c in probe])) if probe else 0.0


def walk_forward(panel: pd.DataFrame, target: str = "y_oc1", min_train: int = 750, step: int = 126, purge: int = 5, val_days: int = 90,
                 fast: bool = False, seed: int = 0, log=print, sample_every: int = 2) -> tuple[pd.DataFrame, list[dict]]:
    cols = feature_columns(panel)
    y_all = rank_target(panel[target])
    dates = np.array(sorted(panel.index.get_level_values("t").unique()))
    didx = panel.index.get_level_values("t")
    scored: list[pd.DataFrame] = []
    learn_log: list[dict] = []
    prev_oos: pd.Series | None = None

    for train_dates, score_dates in walk_forward_blocks(dates, min_train, step, purge):
        t0 = time.time()
        drift = drift_score(panel, cols, train_dates)
        drifted = drift > 0.25
        use = train_dates[-750:] if drifted else train_dates  # market changed: trust recent history more
        use = use[::sample_every] if sample_every > 1 else use
        val = use[-max(10, val_days // sample_every):]
        fit_d = use[: max(0, len(use) - len(val) - 1)]
        tr = panel.loc[didx.isin(fit_d)]
        va = panel.loc[didx.isin(val)]
        y_tr, y_va = y_all.loc[tr.index], y_all.loc[va.index]
        ok = y_tr.notna()
        # learn from mistakes: rows the previous champion ranked badly count more next time
        w = np.ones(len(tr))
        if prev_oos is not None:
            miss = (prev_oos.rank(pct=True) - (y_all.reindex(prev_oos.index).rank(pct=True))).abs()
            m = miss.reindex(tr.index)
            w = (1.0 + 2.0 * m.fillna(m.mean() if m.notna().any() else 0.0)).values
        models = make_models(seed, fast)
        val_ic: dict[str, float] = {}
        val_pred: dict[str, np.ndarray] = {}
        for name, mdl in models.items():
            p = fit_predict(mdl, tr.loc[ok, cols], y_tr[ok], va[cols], w[ok.values])
            val_pred[name] = p
            val_ic[name] = rank_ic(pd.Series(p, index=va.index), y_va)
        ens = np.mean([pd.Series(p).rank().values for p in val_pred.values()], axis=0)
        val_ic["ensemble"] = rank_ic(pd.Series(ens, index=va.index), y_va)
        champion = max(val_ic, key=lambda k: (val_ic[k] if np.isfinite(val_ic[k]) else -9))

        # refit on everything allowed, then score the block
        full = panel.loc[didx.isin(use)]
        yf = y_all.loc[full.index]
        okf = yf.notna()
        sc = panel.loc[didx.isin(score_dates)]
        names = list(models) if champion == "ensemble" else [champion]
        preds = []
        for nm in names:
            mdl = make_models(seed, fast)[nm]
            preds.append(pd.Series(fit_predict(mdl, full.loc[okf, cols], yf[okf], sc[cols]), index=sc.index).groupby(level="t").rank(pct=True))
        pred = pd.concat(preds, axis=1).mean(axis=1)
        out = pd.DataFrame({"score": pred, "champion": champion})
        scored.append(out)
        prev_oos = pred
        entry = {"from": str(pd.Timestamp(score_dates[0]).date()), "to": str(pd.Timestamp(score_dates[-1]).date()), "champion": champion,
                 "val_ic": {k: round(v, 4) for k, v in val_ic.items() if np.isfinite(v)}, "drift_psi": round(drift, 3), "drifted": bool(drifted),
                 "train_rows": int(len(full)), "seconds": round(time.time() - t0, 1)}
        learn_log.append(entry)
        log(f"  block {entry['from']} to {entry['to']}: champion={champion:<9} val_ic={entry['val_ic'].get(champion)} drift={entry['drift_psi']}{' (shortened memory)' if drifted else ''} [{entry['seconds']}s]")
    return (pd.concat(scored) if scored else pd.DataFrame(columns=["score", "champion"])), learn_log


def save_log(path: str | Path, log: list[dict]):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(log, indent=1))
