"""Does new information make the calls more accurate? Uses both GPUs.

Two kinds of model (boosted trees and a neural net), with and without delivery and filing inputs, each year
predicted from earlier years only. Accuracy is measured on the most confident picks of EVERY day, so a few
lucky days cannot carry it.
"""
import glob
import threading
import time
from queue import Queue

import numpy as np
import pandas as pd
import torch
from torch import nn
from xgboost import XGBClassifier

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
print("GPUs:", GPUS, flush=True)
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
cols = [str(c) for c in z["cols"]]
X, day = z["X"], z["t"]
ok = X[:, cols.index("trade_ok")] > 0
X = X[:, [i for i, c in enumerate(cols) if c != "trade_ok"]]
full = np.concatenate([X, z["E"]], 1)
full[~np.isfinite(full)] = np.nan
SETS = {"old": full[:, : X.shape[1]], "new": full}
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(day)
dayno = np.searchsorted(days, day)
moves = {"d5": z["d5"], "d21": z["d21"]}
middle = {k: v - pd.Series(v).groupby(day).transform("median").to_numpy() for k, v in moves.items()}
TARGETS = {"up5": ("d5", moves["d5"], 5), "beat5": ("d5", middle["d5"], 5), "beat21": ("d21", middle["d21"], 21)}
YEARS = list(range(2023, int(years.max()) + 1))
start = time.time()
jobs, out, lock = Queue(), {}, threading.Lock()


def net_predict(data, label, train, test, device, seed):
    torch.manual_seed(seed)
    sample = data[train[::20]]
    mean, sd = np.nan_to_num(np.nanmean(sample, 0)), np.nanstd(sample, 0)
    sd[~(sd > 0)] = 1
    prep = lambda i: torch.from_numpy(np.clip(np.nan_to_num((data[i] - mean) / sd), -5, 5).astype("float32")).to(device)
    A, y = prep(train), torch.from_numpy(label[train].astype("float32")).to(device)
    model = nn.Sequential(nn.Linear(A.shape[1], 256), nn.GELU(), nn.Dropout(0.3), nn.Linear(256, 128), nn.GELU(), nn.Dropout(0.3),
                          nn.Linear(128, 1)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=0.05)
    for _ in range(4):
        order = torch.randperm(len(y), device=device)
        for i in range(0, len(y), 4096):
            j = order[i:i + 4096]
            opt.zero_grad()
            nn.functional.binary_cross_entropy_with_logits(model(A[j]).squeeze(1), y[j]).backward()
            opt.step()
    model.eval()
    with torch.no_grad():
        return torch.sigmoid(model(prep(test)).squeeze(1)).cpu().numpy()


for target, (col, value, horizon) in TARGETS.items():
    label, known = (value > 0).astype("int8"), np.isfinite(value)
    for year in YEARS:
        first = np.searchsorted(days, day[years == year].min())
        train = np.where(known & (dayno < first - horizon - 1) & (dayno % 2 == 0))[0]
        test = np.where((years == year) & ok)[0]
        for inputs in SETS:
            for kind in ("tree", "net"):
                for seed in (1, 2, 3):
                    jobs.put((target, year, inputs, kind, seed, label, train, test))
total, done = jobs.qsize(), [0]


def work(gpu):
    while not jobs.empty():
        target, year, inputs, kind, seed, label, train, test = jobs.get()
        data = SETS[inputs]
        if kind == "tree":
            m = XGBClassifier(n_estimators=700, max_depth=4 + seed, learning_rate=0.01, min_child_weight=300, subsample=0.7,
                              colsample_bytree=0.6, reg_lambda=10.0, tree_method="hist", device=f"cuda:{gpu}", random_state=seed)
            m.fit(data[train], label[train])
            p = m.predict_proba(data[test])[:, 1]
        else:
            p = net_predict(data, label, train, test, torch.device(f"cuda:{gpu}"), seed)
        with lock:
            out.setdefault((target, inputs, year), []).append(p)
            done[0] += 1
            print(f"[gpu{gpu} {(time.time() - start) / 60:.0f}m {done[0]}/{total}] {target} {year} {inputs} {kind}", flush=True)


threads = [threading.Thread(target=work, args=(g,)) for g in range(GPUS)]
for t in threads:
    t.start()
for t in threads:
    t.join()
assert done[0] == total, f"only {done[0]} of {total} fits finished"

saved = {"t": day, "symbol": z["symbol"]}
print("\nACCURACY ON EACH DAY'S MOST CONFIDENT PICKS, 2023 on. 'net' is the average move after 0.6% cost")
for target, (col, value, horizon) in TARGETS.items():
    for inputs in SETS:
        p = np.full(len(day), np.nan, "float32")
        for year in YEARS:
            p[(years == year) & ok] = np.mean(out[(target, inputs, year)], 0)
        saved[f"{target}_{inputs}"] = p
        f = pd.DataFrame({"t": day, "y": years, "p": p, "right": value > 0, "move": moves[col]})[np.isfinite(p) & np.isfinite(value)]
        ic = f.groupby("t")[["p", "move"]].corr(method="spearman").iloc[0::2, 1].mean()
        print(f"\n{target} with {inputs} inputs: right on all calls {((f.p > 0.5) == f.right).mean():.1%}, ranking score {ic:.3f}")
        ranked = f.sort_values("p", ascending=False)
        for n in (1, 5, 20):
            top = ranked.groupby("t").head(n)
            by_year = "  ".join(f"{yr}: {g.right.mean():.0%}" for yr, g in top.groupby("y"))
            print(f"  top {n:2d} a day: right {top.right.mean():.1%}  net {top.move.mean() - 0.6:+.2f}%  ({by_year})")
np.savez_compressed("scores_extra.npz", **saved)
