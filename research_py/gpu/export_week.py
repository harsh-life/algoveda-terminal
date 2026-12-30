"""Table for the one-week and exit study: prices, delivery and world markets only (no filings).

PYTHONPATH=research_py python research_py/gpu/export_week.py POST_PKL OUT_DIR KAGGLE_USER
POST_PKL is quant.pumps.table() saved to disk: one row per share per day from NSE's daily files.
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

u = pd.read_pickle(sys.argv[1]).sort_values(["s", "t"]).reset_index(drop=True)
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
g = u.groupby("s")
u["rng"] = (u.h - u.l) / u.c * 100
u["pos"] = (u.c - u.l) / (u.h - u.l).replace(0, np.nan)
u["vr"] = u.turnover / u.turn
u["gap5"] = g.gap.transform(lambda v: v.rolling(5, min_periods=3).mean())
u["gap60"] = g.gap.transform(lambda v: v.rolling(60, min_periods=20).mean())
u["intra20"] = g.intra.transform(lambda v: v.rolling(20, min_periods=10).mean())
# prices with splits and bonuses taken out, so a path over several days is comparable
adj = np.exp(u["cum"])
for k in "ohl":
    u["a" + k] = adj * u[k] / u.c
u["ac"] = adj
u["lock_dn"] = u.locked_down.astype("float32")
u["lock_up"] = u.locked_up.astype("float32")

liquid = u[u.turnover >= 2e7]
mk = liquid.groupby("t").agg(mday=("day", "median"), mintra=("intra", "median"), mgap=("gap", "median"), breadth=("day", lambda v: (v > 0).mean()))
mk["mkt5"], mk["mkt20"] = mk.mday.rolling(5).sum(), mk.mday.rolling(20).sum()
u = u.join(mk, on="t")
world = []
for n in ("SP500", "NASDAQ", "USVIX", "CRUDE", "USDINR", "US10Y", "DOLLAR", "INDIAVIX"):
    d = pd.read_csv(f"data_global/{n}.csv")
    d["t"] = pd.to_datetime(d.t).astype(u.t.dtype)
    d[n], d[n + "5"] = d.c.pct_change() * 100, d.c.pct_change(5) * 100
    u = pd.merge_asof(u.sort_values("t"), d[["t", n, n + "5"]].sort_values("t"), on="t")
    world += [n, n + "5"]

FEATURES = ["day", "intra", "gap", "rng", "pos", "vol", "vr", "gap5", "gap60", "intra20", "ret5", "ret20", "ret60", "ret250",
            "turnover", "fh", "deliv", "deliv20", "trade_size", "vol_jump", "upper10", "upper60", "swing", "age", "prev",
            "m5", "m20", "m250", "mday", "mintra", "mgap", "breadth", "mkt5", "mkt20"] + world
# only shares that were ever liquid, and all their days, so that paths have no holes
keep = u[u.s.isin(u.loc[u.turnover >= 2e7, "s"].unique())].sort_values(["s", "t"])
codes = keep.s.astype("category")
np.savez_compressed(out / "week.npz", X=keep[FEATURES].values.astype("float32"), P=keep[["ao", "ah", "al", "ac", "lock_up", "lock_dn"]].values.astype("float64"),
                    s=codes.cat.codes.values.astype("int32"), t=keep.t.values.astype("datetime64[D]").astype("int32"),
                    ok=((keep.turnover >= 2e7) & (keep.prev >= 20)).values, names=np.array(FEATURES))
(out / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-week", "id": f"{sys.argv[3]}/algoveda-week", "licenses": [{"name": "other"}]}))
print(f"{len(keep):,} rows, {codes.nunique()} shares, {len(FEATURES)} features, {keep.t.min():%d %b %Y} to {keep.t.max():%d %b %Y}")
