"""Table for the +5% study: usual features, delivery and trade-count features, and the next 5 days' prices.

ALGOVEDA_DATA=data_bhav PYTHONPATH=research_py python research_py/gpu/export_hit.py OUT_DIR KAGGLE_USER
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from quant.data import BENCH, load_prices  # noqa: E402
from quant.features import build_panel, feature_columns  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
prices = load_prices(min_turnover=1e7)
panel = build_panel(prices, 1e7)
cols = feature_columns(panel)

raw = pd.read_csv("data_history/delivery.csv.gz", parse_dates=["t"]).drop_duplicates(["t", "symbol"])
by = dict(tuple(raw.groupby("symbol")))
extra, future = [], []
for sym, p in prices.items():
    if sym == BENCH:
        continue
    x = pd.DataFrame(index=p.index)
    d = by.get(sym)
    d = d.set_index("t").reindex(p.index) if d is not None else pd.DataFrame(index=p.index, columns=["trades", "qty", "deliv"], dtype=float)
    size = d.qty / d.trades
    x["trades_x"] = d.trades / d.trades.rolling(20, min_periods=10).mean()
    x["size_x"] = size / size.rolling(20, min_periods=10).mean()
    x["deliv"] = d.deliv
    x["deliv_d"] = d.deliv - d.deliv.rolling(20, min_periods=10).mean()
    x["deliv_x"] = (d.deliv * d.qty) / (d.deliv * d.qty).rolling(20, min_periods=10).mean()
    r = p.c.pct_change() * 100
    jump = (p.h / p.c.shift() - 1) * 100 >= 5
    x["jumps60"] = jump.rolling(60).sum()
    x["jumps10"] = jump.rolling(10).sum()
    x["since_jump"] = (~jump).astype(int).groupby(jump.cumsum()).cumsum()
    x["max20"] = r.rolling(20).max()
    x["locked20"] = ((r >= 4.4) & (p.c >= p.h * 0.997)).rolling(20).sum()
    x["ret1_vol"] = r / r.rolling(60).std()
    buy = p.o.shift(-1)
    f = pd.DataFrame(index=p.index)
    for k in range(1, 6):
        for name in "ohlc":
            f[f"{name}{k}"] = (p[name].shift(-k) / buy - 1) * 100
    x["symbol"] = f["symbol"] = sym
    extra.append(x.replace([np.inf, -np.inf], np.nan))
    future.append(f)
join = lambda parts: pd.concat(parts).rename_axis("t").reset_index().set_index(["t", "symbol"]).reindex(panel.index)
e, f = join(extra), join(future)
t = panel.index.get_level_values("t").values.astype("datetime64[D]").astype("int32")
np.savez_compressed(out / "panel.npz", X=panel[cols].values.astype("float32"), E=e.values.astype("float32"),
                    F=f.values.astype("float32"), t=t, ok=panel["trade_ok"].values > 0)
print(f"{len(panel):,} rows, {len(cols)} usual and {e.shape[1]} new features; delivery known on {e['deliv'].notna().mean() * 100:.0f}% of rows")
(out / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-hit", "id": f"{sys.argv[2]}/algoveda-hit", "licenses": [{"name": "other"}]}))
