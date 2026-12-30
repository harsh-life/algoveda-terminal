"""Sends the intraday table to a private Kaggle dataset, and scores what comes back.

    python -m quant.kaggle_intraday export     build the table and the dataset folder
    python -m quant.kaggle_intraday score      after `kaggle kernels output` into data_history/kaggle_intraday_out
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

from .intraday import features, panel, trade
from .short_open import bhav, charges

UPLOAD, OUTPUT = Path("data_history/kaggle_intraday"), Path("data_history/kaggle_intraday_out")
SWING_COST = 0.45  # delivery charges and 0.1% slippage each way


def export() -> None:
    d = panel().reset_index(drop=True)
    cols = features(d) + ["n_gap"]
    full = bhav()
    full["r"] = np.log(full["c"] / full["prev"]).clip(-0.25, 0.25)
    full["cum"] = full.groupby("s")["r"].cumsum()
    g = full.groupby("s")
    for h in (5, 21):
        # bought at the next open, sold at the close h sessions after the signal
        full[f"y{h}"] = (g["c"].shift(-1) / g["o"].shift(-1) * np.exp(g["cum"].shift(-h) - g["cum"].shift(-1)) - 1) * 100
        full[f"end{h}"] = g["t"].shift(-h)
    d = d.merge(full[["s", "t", "y5", "end5", "y21", "end21"]], on=["s", "t"], how="left")
    number = lambda s: np.where(s.isna(), 10**7, s.to_numpy("datetime64[D]").astype("int64")).astype("int32")
    UPLOAD.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(UPLOAD / "panel.npz", X=d[cols].to_numpy("float32"), t=number(d["t"]), end1=number(d["n_t"]), end5=number(d["end5"]), end21=number(d["end21"]),
                        y1=d["y"].to_numpy("float32"), y5=d["y5"].clip(-30, 30).to_numpy("float32"), y21=d["y21"].clip(-60, 60).to_numpy("float32"))
    d[["s", "t", "n_t", "n_o", "n_h", "n_l", "n_c", "n_prev", "n_last", "after_o", "turnover", "y", "y5", "y21"]].to_pickle(UPLOAD.parent / "kaggle_intraday_rows.pkl")
    (UPLOAD / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-intraday-panel", "id": "levitatelabs/algoveda-intraday-panel", "licenses": [{"name": "other"}]}))
    print(f"{len(d):,} rows, {len(cols)} inputs, to {d['t'].max():%d %b %Y}")


def intraday_table(x: pd.DataFrame, side: int) -> str:
    q = x[x["y"].notna()]
    days = pd.DatetimeIndex(sorted(q["n_t"].unique()))
    r = trade(q, side, "n_c", charges() + 0.1, days)
    return f"{r['per trade %']:+.2f}% a trade, {r['won %']:.0f}% won, worst drop {r['worst drop %']:.0f}%"


def swing_table(x: pd.DataFrame, h: int) -> str:
    """Ten strongest, held h sessions; every possible starting day, so that no lucky one is chosen."""
    q = x[x[f"y{h}"].notna()]
    every = sorted(q["t"].unique())
    res = []
    for start in range(h):
        z = q[q["t"].isin(every[start::h])]
        got = z.sort_values("pred", ascending=False).groupby("t").head(10).groupby("t")[f"y{h}"].mean() - SWING_COST
        all_ = z.groupby("t")[f"y{h}"].mean()
        yearly = lambda v: ((1 + v / 100).prod() ** (250 / (h * len(v))) - 1) * 100
        eq = (1 + got / 100).cumprod()
        res.append((yearly(got), (eq / eq.cummax().clip(lower=1) - 1).min() * 100, yearly(all_)))
    r = np.array(res)
    return f"{np.median(r[:, 0]):+.0f}% a year (start days {r[:, 0].min():+.0f}% to {r[:, 0].max():+.0f}%), worst drop {np.median(r[:, 1]):.0f}%, all shares {np.median(r[:, 2]):+.0f}%"


def score() -> None:
    rows = pd.read_pickle(UPLOAD.parent / "kaggle_intraday_rows.pkl")
    z = np.load(OUTPUT / "preds.npz")
    keys = sorted(z.files)
    for target in ("night", "gap", "d5", "d21"):
        mine = [k for k in keys if k.startswith(target + "__")]
        if not mine:
            continue
        # each model's scores as places within the day, so that they can be averaged
        place = {k: pd.Series(z[k], index=rows.index).groupby(rows["t"]).rank(pct=True) - 0.5 for k in mine}
        groups = {k.split("__")[1]: place[k] for k in mine}
        for fam in ("xgb", "cat", "mlp"):
            have = [place[k] for k in mine if k.split("__")[1].startswith(fam)]
            if len(have) > 1:
                groups[f"all {fam}"] = sum(have) / len(have)
        groups["ALL TOGETHER"] = sum(place.values()) / len(place)
        col = {"night": "y", "gap": "y", "d5": "y5", "d21": "y21"}[target]
        print(f"\n================ {target}: {len(mine)} models")
        for name, pred in groups.items():
            x = rows.assign(pred=pred)
            x = x[x["pred"].notna() & x[col].notna()]
            rel = x[col] - x.groupby("t")[col].transform("mean")
            out = []
            for label, m in (("2022-23", x["t"].dt.year < 2024), ("2024-26", x["t"].dt.year >= 2024)):
                q, rq = x[m], rel[m]
                ic = q.groupby("t")[["pred", col]].apply(lambda g: g["pred"].rank().corr(g[col].rank())).mean()
                # right = it beat the day's average when rated above the middle, or lagged it when rated below
                right = ((q["pred"] > 0) == (rq > 0)).mean() * 100
                line = f"  {label}: agreement {ic:.3f}, right {right:.1f}%"
                big = q[q["turnover"] >= 2e8]
                if col == "y":
                    line += f" | short 5: {intraday_table(q, -1)} | large: {intraday_table(big, -1)} | buy 5: {intraday_table(q, 1)} | large: {intraday_table(big, 1)}"
                else:
                    line += f" | large, ten strongest: {swing_table(big, int(col[1:]))}"
                out.append(line)
            print(f"{name}\n" + "\n".join(out), flush=True)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    {"export": export, "score": score}[sys.argv[1]]()
