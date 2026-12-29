"""Round 2 table: the same features with targets a buyer can actually get. Usage (repo root): python research_py/gpu/export2.py OUT_DIR"""
import glob
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from quant.data import load_prices  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
old = np.load("data_history/kaggle_upload/panel.npz")
base = pd.DataFrame({"t": old["t"], "symbol": old["symbol"], "row": np.arange(len(old["t"]))})

parts = []
for f in glob.glob("bhav/cm*.csv"):
    d = pd.read_csv(f)
    d.columns = [c.strip() for c in d.columns]
    d = d.rename(columns={"TckrSymb": "SYMBOL", "SctySrs": "SERIES", "ClsPric": "CLOSE", "LastPric": "LAST", "TradDt": "TIMESTAMP"})
    d = d[d["SERIES"].astype(str).str.strip().isin(["EQ", "BE", "BZ"])]
    parts.append(d[["SYMBOL", "TIMESTAMP", "CLOSE", "LAST"]].assign(TIMESTAMP=pd.to_datetime(d["TIMESTAMP"], format="mixed", dayfirst=True)))
px = pd.concat(parts).drop_duplicates(["SYMBOL", "TIMESTAMP"])
lift = pd.DataFrame({"symbol": px.SYMBOL, "t": px.TIMESTAMP.values.astype("datetime64[D]").astype("int32"), "lift": (px.CLOSE / px.LAST.where(px.LAST > 0)).astype("float32")})

later = []
for sym, p in load_prices(min_turnover=1e7).items():
    buy = p["o"].shift(-1)  # bought at the next open
    later.append(pd.DataFrame({"symbol": sym, "t": p.index.values.astype("datetime64[D]").astype("int32"),
                               "d5": ((p["c"].shift(-5) / buy - 1) * 100).values, "d21": ((p["c"].shift(-21) / buy - 1) * 100).values}))
m = base.merge(lift, on=["symbol", "t"], how="left").merge(pd.concat(later), on=["symbol", "t"], how="left").sort_values("row")
assert (m.row.values == base.row.values).all(), "rows out of step with the feature table"
night = ((1 + old["y"] / 100) * m.lift.values - 1) * 100
np.savez_compressed(out / "panel.npz", X=old["X"], t=old["t"], symbol=old["symbol"], cols=old["cols"],
                    night=night.astype("float32"), d5=m.d5.to_numpy("float32"), d21=m.d21.to_numpy("float32"))
print(f"{len(base):,} rows; known targets: overnight {np.isfinite(night).sum():,}, 5 day {m.d5.notna().sum():,}, 21 day {m.d21.notna().sum():,}")
(out / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-panel2", "id": f"{sys.argv[2]}/algoveda-panel2", "licenses": [{"name": "other"}]}))
