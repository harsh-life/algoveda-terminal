"""Stocks only, one month ahead: can a model rank stocks better than plain momentum? Uses both GPUs.

Each year is scored by models trained on earlier days only, with the 21 day holding period left out in between.
"""
import glob
import threading
import time
from queue import Queue

import numpy as np
import pandas as pd
import torch
from xgboost import XGBClassifier, XGBRegressor

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
print("GPUs:", GPUS, flush=True)
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
X, day, cols, raw = z["X"], z["t"], [str(c) for c in z["cols"]], z["d21"]
X[~np.isfinite(X)] = np.nan
ok = X[:, cols.index("trade_ok")] > 0
X = X[:, [i for i, c in enumerate(cols) if c != "trade_ok"]]
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(day)
dayno = np.searchsorted(days, day)
known = np.isfinite(raw)
rank = pd.Series(raw).groupby(day).rank(pct=True)
vol = X[:, [c for c in cols if c != "trade_ok"].index("vol60")]
TARGETS = {
    "return": (rank - 0.5).to_numpy("float32"),                                   # where the stock ranks that month
    "top10": (rank > 0.9).to_numpy("float32"),                                    # will it be in the best tenth
    "riskadj": (pd.Series(raw / np.maximum(vol, 10)).groupby(day).rank(pct=True) - 0.5).to_numpy("float32"),  # return per unit of swing
}
start = time.time()
jobs, out, lock = Queue(), {}, threading.Lock()
for year in range(2021, int(years.max()) + 1):
    first = np.searchsorted(days, day[years == year].min())
    train = np.where(known & (dayno < first - 22) & (dayno % 2 == 0))[0]
    test = np.where((years == year) & ok)[0]
    for target in TARGETS:
        for depth, rate, leaf in ((3, 0.02, 2000), (5, 0.01, 1000), (7, 0.01, 2000), (6, 0.02, 500)):
            for seed in (1, 2, 3):
                jobs.put((target, year, train, test, depth, rate, leaf, seed))
total, done = jobs.qsize(), [0]


def work(gpu):
    while not jobs.empty():
        target, year, train, test, depth, rate, leaf, seed = jobs.get()
        cls = XGBClassifier if target == "top10" else XGBRegressor
        m = cls(n_estimators=600, max_depth=depth, learning_rate=rate, min_child_weight=leaf if target != "top10" else leaf / 20,
                subsample=0.7, colsample_bytree=0.6, reg_lambda=10.0, tree_method="hist", device=f"cuda:{gpu}", random_state=seed)
        train = train[np.isfinite(TARGETS[target][train])]  # the risk adjusted target needs a swing figure
        m.fit(X[train], TARGETS[target][train])
        p = m.predict_proba(X[test])[:, 1] if target == "top10" else m.predict(X[test])
        p = pd.Series(p).groupby(day[test]).rank(pct=True).to_numpy("float32")
        with lock:
            out.setdefault((target, year), []).append(p)
            done[0] += 1
            print(f"[gpu{gpu} {(time.time() - start) / 60:.0f}m {done[0]}/{total}] {target} {year} depth{depth} seed{seed}", flush=True)


threads = [threading.Thread(target=work, args=(g,)) for g in range(GPUS)]
for t in threads:
    t.start()
for t in threads:
    t.join()

assert done[0] == total, f"only {done[0]} of {total} fits finished"
scores = {k: np.full(len(day), np.nan, "float32") for k in TARGETS}
for (target, year), preds in out.items():
    scores[target][(years == year) & ok] = np.mean(preds, 0)
keep = np.isfinite(scores["return"])
scores = {k: v[keep] for k, v in scores.items()}
scores["blend"] = np.mean([scores["return"], scores["top10"], scores["riskadj"]], 0)
np.savez_compressed("scores_monthly.npz", t=day[keep], symbol=z["symbol"][keep], **scores)
d = pd.DataFrame({"t": day[keep], "a": raw[keep], **scores}).dropna()
print("\nAverage 21 day return of the top 5 picks, before costs")
for label, m in (("2021-23", d.t < np.datetime64("2024-01-01").astype(int)), ("2024 on", d.t >= np.datetime64("2024-01-01").astype(int))):
    part = d[m]
    print(label, "all stocks", round(float(part.a.mean()), 2), {k: round(float(part.sort_values(k, ascending=False).groupby("t").head(5).a.mean()), 2) for k in scores})
