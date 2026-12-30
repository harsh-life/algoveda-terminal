"""Kaggle, round two: the same models with one group of new inputs added at a time, then all of them."""
import glob
import json
import threading
import time
from queue import Queue

import numpy as np
import torch
from torch import nn
from xgboost import XGBRegressor

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
BUDGET = 2.5 * 3600
start = time.time()
z = np.load(glob.glob("/kaggle/input/**/panel2.npz", recursive=True)[0])
groups = json.load(open(glob.glob("/kaggle/input/**/groups.json", recursive=True)[0]))
X = z["X"].astype("float32")
X[~np.isfinite(X)] = np.nan
day, end, y = z["t"], z["end"], z["y"]
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
YEARS = [2022, 2023, 2024, 2025, 2026]
GAP = X.shape[1] - 1
NOISE = [0.0, 0.25, 0.5, 1.0]  # how wrong the price seen before the open might be, in per cent

days, idx = np.unique(day, return_inverse=True)
mean = np.bincount(idx, y, len(days)) / np.bincount(idx, minlength=len(days))
label = np.clip(y - mean[idx], -20, 20).astype("float32")

extra = [k for k in groups if k != "base"]
VARIANTS = {"base": groups["base"], **{f"base+{k}": groups["base"] + groups[k] for k in extra}, "everything": sum(groups.values(), [])}
VARIANTS["gap"] = VARIANTS["everything"] + [GAP]


class Net(nn.Module):
    def __init__(self, n):
        super().__init__()
        layers, last = [], n
        for _ in range(3):
            layers += [nn.Linear(last, 256), nn.BatchNorm1d(256), nn.SiLU(), nn.Dropout(0.3)]
            last = 256
        self.body = nn.Sequential(*layers, nn.Linear(256, 1))

    def forward(self, x):
        return self.body(x).squeeze(1)


def mlp(Xtr, ytr, tests, gpu):
    dev = f"cuda:{gpu}"
    a = torch.from_numpy(Xtr).to(dev)
    mu = torch.nan_to_num(a).mean(0)
    sd = torch.nan_to_num(a - mu).std(0) + 1e-6
    prep = lambda t: torch.clamp(torch.nan_to_num((t - mu) / sd), -5, 5)
    a, t = prep(a), torch.from_numpy(ytr).to(dev)
    out = [0] * len(tests)
    for seed in range(2):
        torch.manual_seed(seed)
        net = Net(a.shape[1]).to(dev)
        opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-2)
        sched = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, epochs=8, steps_per_epoch=len(a) // 4096)
        for _ in range(8):
            net.train()
            order = torch.randperm(len(a), device=dev)
            for i in range(len(a) // 4096):
                j = order[i * 4096:(i + 1) * 4096]
                loss = nn.functional.huber_loss(net(a[j]), t[j])
                opt.zero_grad()
                loss.backward()
                opt.step()
                sched.step()
        net.eval()
        with torch.no_grad():
            for n, test in enumerate(tests):
                b = prep(torch.from_numpy(test).to(dev))
                out[n] = out[n] + torch.cat([net(b[i:i + 65536]) for i in range(0, len(b), 65536)]).cpu().numpy() / 2
    return out


XGB = [dict(max_depth=6, learning_rate=.02, min_child_weight=500, n_estimators=600), dict(max_depth=8, learning_rate=.01, min_child_weight=1000, n_estimators=900)]
jobs = Queue()
for model in ("xgb0", "mlp", "xgb1"):
    for name in VARIANTS:
        jobs.put((model, name))
preds, lock = {}, threading.Lock()


def worker(gpu):
    while not jobs.empty() and time.time() - start < BUDGET:
        model, name = jobs.get()
        cols = VARIANTS[name]
        noises = NOISE if name == "gap" else [0.0]
        out = [np.full(len(day), np.nan, "float32") for _ in noises]
        began = time.time()
        for year in YEARS:
            tr = end < np.datetime64(f"{year}-01-01").astype(int)
            te = years == year
            Xtr, ytr = X[tr][:, cols], label[tr]
            tests = []
            for sd in noises:
                t = X[te][:, cols]  # a copy
                if sd:
                    t[:, -1] += np.random.default_rng(year).normal(0, sd, len(t)).astype("float32")
                tests.append(t)
            if model == "mlp":
                got = mlp(Xtr, ytr, tests, gpu)
            else:
                m = XGBRegressor(objective="reg:pseudohubererror", tree_method="hist", device=f"cuda:{gpu}", subsample=.7, colsample_bytree=.7, reg_lambda=10, **XGB[int(model[-1])]).fit(Xtr, ytr)
                got = [m.predict(t) for t in tests]
            for k in range(len(noises)):
                out[k][te] = got[k]
        with lock:
            for sd, o in zip(noises, out):
                preds[f"{name if name != 'gap' else f'gap, price off by {sd}%'}__{model}"] = o
            np.savez_compressed("/kaggle/working/preds.npz", **preds)
            print(f"{model} {name}: {time.time() - began:.0f}s, {(time.time() - start) / 60:.0f} min in", flush=True)


threads = [threading.Thread(target=worker, args=(g,)) for g in range(GPUS)]
for t in threads:
    t.start()
for t in threads:
    t.join()
print("finished;", jobs.qsize(), "runs not started", flush=True)
