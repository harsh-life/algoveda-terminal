"""Round two on Kaggle: does new information help, group by group, and how much of the opening-price model's gain
survives when the opening price is only roughly known?

    python -m quant.kaggle_intraday2 export
    python -m quant.kaggle_intraday2 score     after `kaggle kernels output` into data_history/kaggle_intraday2_out
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

from .intraday import features, panel
from .short_open import bhav, charges

UPLOAD, OUTPUT = Path("data_history/kaggle_intraday2"), Path("data_history/kaggle_intraday2_out")
ROWS = UPLOAD.parent / "kaggle_intraday2_rows.pkl"


def series(path: str) -> pd.Series:
    x = pd.read_csv(path)
    s = x.set_index(pd.to_datetime(x.iloc[:, 0]))["c"]
    return s[~s.index.duplicated()].sort_index()


def price_history(full: pd.DataFrame) -> pd.DataFrame:
    """Longer returns, distance from the year's high, limit hits, age."""
    full["r"] = np.log(full["c"] / full["prev"]).clip(-0.25, 0.25)
    full["cum"] = full.groupby("s")["r"].cumsum()
    up = ((full["h"] == full["l"]) & (full["c"] > full["prev"])) | ((full["c"] >= full["h"]) & (full["r"] > 0.044))
    down = ((full["h"] == full["l"]) & (full["c"] < full["prev"])) | ((full["c"] <= full["l"]) & (full["r"] < -0.044))
    full["up"], full["down"] = up.astype(float), down.astype(float)
    g = full.groupby("s")
    roll = lambda col, n, how: getattr(g[col].rolling(n, min_periods=max(3, n // 4)), how)().reset_index(level=0, drop=True)
    out = full[["s", "t"]].copy()
    for n in (120, 250):
        out[f"ret{n}"] = full["cum"] - g["cum"].shift(n)
    out["from_high250"] = full["cum"] - roll("cum", 250, "max")
    out["from_low250"] = full["cum"] - roll("cum", 250, "min")
    for n in (10, 60):
        out[f"up{n}"], out[f"down{n}"] = roll("up", n, "sum"), roll("down", n, "sum")
    out["age"] = g.cumcount()
    return out


def peers(full: pd.DataFrame) -> pd.DataFrame:
    """How the ten shares that moved most like this one, judged on the year before, did today and this week."""
    wide = full.pivot(index="t", columns="s", values="r")
    week = wide.rolling(5, min_periods=3).sum()
    busy = full.groupby([full["t"].dt.year, "s"])["value"].median()
    parts = []
    for year in sorted(wide.index.year.unique())[1:]:
        names = busy.loc[year - 1]
        names = names[names >= 2e7].index
        past = wide.loc[wide.index.year == year - 1, names]
        past = past.loc[:, past.notna().mean() > 0.8]
        z = ((past - past.mean()) / past.std()).fillna(0).to_numpy("float32")
        alike = z.T @ z
        np.fill_diagonal(alike, -np.inf)
        near = np.argsort(-alike, axis=1)[:, :10]
        now = wide.index.year == year
        for label, table in (("peer1", wide), ("peer5", week)):
            v = table.loc[now, past.columns].to_numpy("float32")
            seen = np.isfinite(v)
            total = np.where(seen, v, 0)[:, near].sum(axis=2)
            count = seen[:, near].sum(axis=2)
            part = pd.DataFrame(np.where(count >= 5, total / np.maximum(count, 1), np.nan), index=wide.index[now], columns=past.columns)
            parts.append(part.stack().rename(label).reset_index().assign(kind=label))
    long = pd.concat([p.rename(columns={p.columns[2]: "v"}) for p in parts])
    return long.pivot_table(index=["t", "s"], columns="kind", values="v").reset_index()


def export() -> None:
    d = panel().reset_index(drop=True)
    base = features(d)
    full = bhav()
    hist = price_history(full)
    d = d.merge(hist, on=["s", "t"], how="left").merge(peers(full), on=["s", "t"], how="left")
    groups = {"price": [c for c in hist.columns if c not in ("s", "t")], "peers": ["peer1", "peer5", "vs_peers"]}
    d["vs_peers"] = d["r1"] - d["peer1"]

    # the morning after: these are dated by the day being traded
    world = []
    nifty = series("data500/NIFTY50.csv")
    gift = pd.read_csv("data_history/gift_nifty.csv")
    gift = gift.set_index(pd.to_datetime(gift["t"]))
    d["gift"] = d["n_t"].map((gift["o"] / nifty.reindex(gift.index).ffill().shift(1) - 1) * 100)
    d["gift_vs_stock"] = d["gift"] - d["mkt_r"] * 100
    world += ["gift", "gift_vs_stock"]
    cal = pd.DatetimeIndex(sorted(d["t"].unique()))
    for name in ("US10Y", "INDIAVIX", "KOSPI", "TAIWAN", "BRENT", "SILVER", "DOLLAR"):
        s = series(f"data_global/{name}.csv")
        d[f"w_{name}"] = d["t"].map((s.pct_change() * 100).reindex(cal, method="ffill", limit=4))
        world.append(f"w_{name}")
    d["vix"] = d["t"].map(series("data_global/INDIAVIX.csv").reindex(cal, method="ffill", limit=4))
    d["weekday"], d["monthday"] = d["n_t"].dt.dayofweek, d["n_t"].dt.day
    groups["world"] = world + ["vix", "weekday", "monthday"]

    ranked = d.groupby("t")[base].rank(pct=True).astype("float32").add_prefix("k_")
    d = pd.concat([d, ranked], axis=1)
    groups["ranks"] = list(ranked.columns)

    cols = base + [c for g in groups.values() for c in g] + ["n_gap"]
    where = {"base": [cols.index(c) for c in base], **{k: [cols.index(c) for c in v] for k, v in groups.items()}}
    number = lambda s: np.where(s.isna(), 10**7, s.to_numpy("datetime64[D]").astype("int64")).astype("int32")
    UPLOAD.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(UPLOAD / "panel2.npz", X=d[cols].to_numpy("float32"), t=number(d["t"]), end=number(d["n_t"]), y=d["y"].to_numpy("float32"))
    (UPLOAD / "groups.json").write_text(json.dumps(where))
    d[["s", "t", "n_t", "n_o", "n_h", "n_l", "n_c", "n_prev", "n_last", "after_o", "turnover", "y"]].to_pickle(ROWS)
    (UPLOAD / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-intraday-panel", "id": "levitatelabs/algoveda-intraday-panel", "licenses": [{"name": "other"}]}))
    print(f"{len(d):,} rows, {len(cols)} inputs; " + ", ".join(f"{k} {len(v)}" for k, v in where.items()))
    print("filled: " + ", ".join(f"{c} {d[c].notna().mean():.0%}" for c in ("ret250", "peer1", "gift", "vix", "w_KOSPI")))


def score() -> None:
    from .intraday import trade
    rows = pd.read_pickle(ROWS)
    z = np.load(OUTPUT / "preds.npz")
    names: dict[str, list[str]] = {}
    for k in z.files:
        names.setdefault(k.split("__")[0], []).append(k)
    last60 = sorted(rows["t"].unique())[-60]
    for variant, keys in names.items():
        x = rows.assign(pred=sum(pd.Series(z[k], index=rows.index).groupby(rows["t"]).rank(pct=True) - 0.5 for k in keys) / len(keys))
        x = x[x["pred"].notna() & x["y"].notna()]
        rel = x["y"] - x.groupby("t")["y"].transform("mean")
        print(f"\n== {variant} ({len(keys)} models)")
        for label, m in (("2022-23", x["t"].dt.year < 2024), ("2024-26", x["t"].dt.year >= 2024), ("last 60 days", x["t"] >= last60)):
            q = x[m]
            days = pd.DatetimeIndex(sorted(q["n_t"].unique()))
            ic = q.groupby("t")[["pred", "y"]].apply(lambda g: g["pred"].rank().corr(g["y"].rank())).mean()
            line = f"  {label:12s} agreement {ic:.3f}, right {((q['pred'] > 0) == (rel[m] > 0)).mean() * 100:.1f}%"
            for who, part in (("all", q), ("large", q[q["turnover"] >= 2e8])):
                r = trade(part, -1, "n_c", charges() + 0.1, days)
                line += f" | short 5 {who}: {r['per trade %']:+.2f}% a trade, worst drop {r['worst drop %']:.0f}%"
            print(line, flush=True)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    {"export": export, "score": score}[sys.argv[1]]()
