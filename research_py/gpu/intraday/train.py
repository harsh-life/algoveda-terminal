"""Kaggle: many models on the intraday and swing questions. Each test year is predicted by models
trained only on what had finished before it. Predictions are written as they are made."""
import glob
import threading
import time
from queue import Queue

import numpy as np
import torch
from catboost import CatBoostRegressor
from torch import nn
from xgboost import XGBRegressor

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
BUDGET = 2.0 * 3600  # wall clock on two GPUs: stop starting new work after this
start = time.time()
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
X = z["X"].astype("float32")
X[~np.isfinite(X)] = np.nan
day = z["t"]
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
YEARS = [2022, 2023, 2024, 2025, 2026]
gap_col = X.shape[1] - 1  # the opening jump is the last column
# name: (target, day the answer is known, uses the opening jump)
TARGETS = {"night": (z["y1"], z["end1"], False), "gap": (z["y1"], z["end1"], True), "d5": (z["y5"], z["end5"], False), "d21": (z["y21"], z["end21"], False)}


def relative(y):
    """Against the day's average, clipped: what matters is which share does better, not where the market goes."""
    ok = np.isfinite(y)
    days, idx = np.unique(day, return_inverse=True)
    mean = np.bincount(idx[ok], y[ok], len(days)) / np.maximum(np.bincount(idx[ok], minlength=len(days)), 1)
    return np.clip(y - mean[idx], -20, 20).astype("float32")


class Net(nn.Module):
    def __init__(self, n, width, depth, drop):
        super().__init__()
        layers, last = [], n
        for _ in range(depth):
            layers += [nn.Linear(last, width), nn.BatchNorm1d(width), nn.SiLU(), nn.Dropout(drop)]
            last = width
        self.body = nn.Sequential(*layers, nn.Linear(last, 1))

    def forward(self, x):
        return self.body(x).squeeze(1)


def mlp(cfg, Xtr, ytr, Xte, gpu):
    dev = f"cuda:{gpu}"
    a = torch.from_numpy(Xtr).to(dev)
    mean = torch.nan_to_num(a).mean(0)
    std = torch.nan_to_num(a - mean).std(0) + 1e-6
    prep = lambda t: torch.clamp(torch.nan_to_num((t - mean) / std), -5, 5)
    a, b, y = prep(a), prep(torch.from_numpy(Xte).to(dev)), torch.from_numpy(ytr).to(dev)
    out = 0
    for seed in range(3):  # a small committee: one network depends too much on its start
        torch.manual_seed(seed)
        net = Net(a.shape[1], cfg["width"], cfg["depth"], cfg["drop"]).to(dev)
        opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=cfg["wd"])
        sched = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, epochs=cfg["epochs"], steps_per_epoch=len(a) // 4096)
        for _ in range(cfg["epochs"]):
            net.train()
            order = torch.randperm(len(a), device=dev)
            for i in range(len(a) // 4096):
                j = order[i * 4096:(i + 1) * 4096]
                loss = nn.functional.huber_loss(net(a[j]), y[j])
                opt.zero_grad()
                loss.backward()
                opt.step()
                sched.step()
        net.eval()
        with torch.no_grad():
            out = out + torch.cat([net(b[i:i + 65536]) for i in range(0, len(b), 65536)]).cpu().numpy() / 3
    return out


XGB = [dict(max_depth=6, learning_rate=.02, min_child_weight=500, n_estimators=600), dict(max_depth=8, learning_rate=.01, min_child_weight=1000, n_estimators=900),
       dict(max_depth=4, learning_rate=.03, min_child_weight=2000, n_estimators=500), dict(max_depth=10, learning_rate=.01, min_child_weight=2000, n_estimators=700)]
CAT = [dict(depth=6, learning_rate=.03, l2_leaf_reg=10, iterations=1500), dict(depth=8, learning_rate=.02, l2_leaf_reg=30, iterations=1500)]
MLP = [dict(width=256, depth=3, drop=.3, wd=1e-2, epochs=8), dict(width=128, depth=2, drop=.15, wd=1e-2, epochs=6), dict(width=512, depth=4, drop=.45, wd=5e-2, epochs=10)]

# one setting of each family on every question before a second setting, so a stopped run is still complete
jobs = Queue()
for i in range(max(len(XGB), len(CAT), len(MLP))):
    for family, grid in (("xgb", XGB), ("mlp", MLP), ("cat", CAT)):
        if i < len(grid):
            for name in TARGETS:
                jobs.put((family, i, name))
preds, lock = {}, threading.Lock()
labels = {k: relative(v[0]) for k, v in TARGETS.items()}


def worker(gpu):
    while not jobs.empty() and time.time() - start < BUDGET:
        family, i, name = jobs.get()
        y, end, with_gap = TARGETS[name]
        cols = slice(None) if with_gap else slice(0, gap_col)
        out = np.full(len(day), np.nan, "float32")
        began = time.time()
        for year in YEARS:
            first = np.datetime64(f"{year}-01-01").astype(int)
            tr = (end < first) & np.isfinite(y)  # nothing whose answer was not yet known
            te = years == year
            Xtr, ytr, Xte = X[tr][:, cols], labels[name][tr], X[te][:, cols]
            if family == "xgb":
                m = XGBRegressor(objective="reg:pseudohubererror", tree_method="hist", device=f"cuda:{gpu}", subsample=.7, colsample_bytree=.7, reg_lambda=10, **XGB[i])
                out[te] = m.fit(Xtr, ytr).predict(Xte)
            elif family == "cat":
                m = CatBoostRegressor(loss_function="Huber:delta=1.0", task_type="GPU", devices=str(gpu), verbose=False, **CAT[i])
                out[te] = m.fit(Xtr, ytr).predict(Xte)
            else:
                out[te] = mlp(MLP[i], Xtr, ytr, Xte, gpu)
        with lock:
            preds[f"{name}__{family}{i}"] = out
            np.savez_compressed("/kaggle/working/preds.npz", **preds)
            print(f"{family}{i} {name}: {time.time() - began:.0f}s, {len(preds)} done, {(time.time() - start) / 60:.0f} min in", flush=True)


threads = [threading.Thread(target=worker, args=(g,)) for g in range(GPUS)]
for t in threads:
    t.start()
for t in threads:
    t.join()
print("finished", len(preds), "of the planned runs;", jobs.qsize(), "not started", flush=True)
