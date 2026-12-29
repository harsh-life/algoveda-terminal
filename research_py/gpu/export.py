"""Writes the training table the GPU run reads. Usage (repo root): python research_py/gpu/export.py OUT_DIR"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from quant.data import load_prices  # noqa: E402
from quant.features import LABELS, build_panel  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
panel = build_panel(load_prices(min_turnover=1e7), 1e7)
keep = [c for c in panel.columns if c not in LABELS] + ["y_gap1"]
panel = panel[keep].dropna(subset=["y_gap1"]).astype("float32").reset_index()
# plain numpy arrays load on any library version, unlike pickles
cols = keep[:-1]
np.savez_compressed(out / "panel.npz", X=panel[cols].to_numpy("float32"), y=panel["y_gap1"].to_numpy("float32"),
                    t=panel["t"].to_numpy("datetime64[D]").astype("int32"), symbol=panel["symbol"].to_numpy(str), cols=np.array(cols))
print(f"{len(panel):,} rows, {panel.symbol.nunique()} stocks, {len(cols)} columns, {panel.t.min().date()} to {panel.t.max().date()}")
(out / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-panel", "id": f"{sys.argv[2]}/algoveda-panel", "licenses": [{"name": "other"}]}))
