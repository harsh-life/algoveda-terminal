"""Round 2's table plus new information: delivery share, trade size and company filings.

Usage (repo root): python research_py/gpu/export3.py OUT_DIR KAGGLE_USER
Every added value at day t uses only what was published on or before day t.
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extras import extras  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
old = np.load("data_history/kaggle_upload2/panel.npz")
names, E = extras(old["t"], old["symbol"])
np.savez_compressed(out / "panel.npz", X=old["X"], E=E, t=old["t"], symbol=old["symbol"], cols=old["cols"], extra=np.array(names),
                    d5=old["d5"], d21=old["d21"])
print(f"{len(E):,} rows, {E.shape[1]} new inputs, delivery known on {np.isfinite(E[:, 0]).mean():.0%} of rows")
(out / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-panel3", "id": f"{sys.argv[2]}/algoveda-panel3", "licenses": [{"name": "other"}]}))
