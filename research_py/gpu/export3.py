"""Round 2's table plus new information: delivery share, trade size and company filings.

Usage (repo root): python research_py/gpu/export3.py OUT_DIR KAGGLE_USER
Every added value at day t uses only what was published on or before day t.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from quant.events import kinds  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
old = np.load("data_history/kaggle_upload2/panel.npz")
base = pd.DataFrame({"t": old["t"], "symbol": old["symbol"].astype(str), "row": np.arange(len(old["t"]))})
clean = lambda s: s.astype(str).str.replace(r"[^A-Za-z0-9]", "_", regex=True)
number = lambda day: day.values.astype("datetime64[D]").astype("int32")

d = pd.read_csv("data_history/delivery.csv.gz", parse_dates=["t"])
d["symbol"] = clean(d["symbol"])
d = d.sort_values(["symbol", "t"])
d["size"] = d["qty"] / d["trades"].where(d["trades"] > 0)
g = d.groupby("symbol")
ratio = lambda col: g[col].transform(lambda s: s.rolling(5, min_periods=3).mean()) / g[col].transform(lambda s: s.rolling(60, min_periods=30).mean())
new = pd.DataFrame({"symbol": d["symbol"], "t": number(d["t"]), "deliv": d["deliv"], "deliv_up": ratio("deliv"), "size_up": ratio("size"),
                    "trades_up": ratio("trades"), "qty_up": ratio("qty")})
m = base.merge(new.drop_duplicates(["symbol", "t"]), on=["symbol", "t"], how="left")

a = pd.read_csv("data_history/announcements.csv.gz")
a["symbol"] = clean(a["symbol"])
a["t"] = number(pd.to_datetime(a["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce").dt.normalize())
a["kind"] = kinds(a)
words = (a["desc"].fillna("") + " " + a["text"].fillna("")).str.lower()
a.loc[words.str.contains(r"default|insolvency|\bcirp\b|resignation of (?:the )?(?:statutory )?auditor|resignation.{0,30}chief financial", regex=True), "kind"] = "Warning"
a = a.dropna(subset=["kind"])
a = a[a["t"] > 0]
first_day = int(a["t"].min())
rows_of = {s: x.sort_values("t") for s, x in m[["symbol", "t", "row"]].groupby("symbol")}
names = []
for kind, hits in a.groupby("kind"):
    tag = re.sub(r"\W+", "_", kind.lower())
    days_of = {s: np.sort(x["t"].values) for s, x in hits.groupby("symbol")}
    for span in (1, 5, 20):
        col = np.full(len(base), np.nan, "float32")
        for s, x in rows_of.items():
            t = x["t"].values
            filed = days_of.get(s, np.array([], dtype="int32"))
            count = np.searchsorted(filed, t, "right") - np.searchsorted(filed, t - span, "right")
            col[x["row"].values] = np.where(t >= first_day + 20, count, np.nan)
        name = f"f_{tag}_{span}"
        base[name] = col
        names.append(name)
m = m.sort_values("row")
assert (m.row.values == np.arange(len(base))).all(), "rows out of step with the feature table"
extra = ["deliv", "deliv_up", "size_up", "trades_up", "qty_up"]
E = np.column_stack([m[c].to_numpy("float32") for c in extra] + [base[c].to_numpy("float32") for c in names])
np.savez_compressed(out / "panel.npz", X=old["X"], E=E, t=old["t"], symbol=old["symbol"], cols=old["cols"], extra=np.array(extra + names),
                    d5=old["d5"], d21=old["d21"])
print(f"{len(base):,} rows, {E.shape[1]} new inputs, delivery known on {np.isfinite(E[:, 0]).mean():.0%} of rows")
(out / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-panel3", "id": f"{sys.argv[2]}/algoveda-panel3", "licenses": [{"name": "other"}]}))
