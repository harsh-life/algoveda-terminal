"""Kaggle round 2, both GPUs: many model settings on three tradeable targets.

Each test year is scored by models trained on earlier days only (gap = holding period + 1). Settings are
chosen on 2021-2023 rank correlation; 2024 onward is the check.
"""
import glob
import json
import threading
import time
from queue import Queue

import numpy as np
import pandas as pd
import torch
from catboost import CatBoostRegressor
from torch import nn
from xgboost import XGBRegressor

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
print("GPUs:", GPUS, flush=True)
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
X, day, cols = z["X"], z["t"], [str(c) for c in z["cols"]]
X[~np.isfinite(X)] = np.nan
ok = X[:, cols.index("trade_ok")] > 0
X = X[:, [i for i, c in enumerate(cols) if c != "trade_ok"]]
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(day)
HOLD = {"night": 1, "d5": 5, "d21": 21}
CUT = np.datetime64("2024-01-01").astype(int)

XGB = [dict(max_depth=d, learning_rate=lr, min_child_weight=w) for d, lr, w in ((4, .02, 500), (6, .02, 200), (8, .02, 200), (8, .01, 1000), (10, .01, 500), (6, .05, 100),
                                                                              (3, .03, 1000), (5, .01, 2000), (7, .01, 300), (12, .01, 2000), (6, .01, 5000), (9, .02, 1000))]
CAT = [dict(depth=d, learning_rate=lr, l2_leaf_reg=r) for d, lr, r in ((6, .03, 10), (8, .03, 10), (8, .01, 30), (10, .03, 20), (4, .05, 10), (7, .02, 100), (9, .01, 50), (6, .01, 3))]
MLP = [dict(width=w, depth=d, drop=p) for w, d, p in ((192, 2, .2), (384, 3, .3), (96, 2, .1), (256, 4, .4), (512, 2, .5), (64, 3, .1), (768, 3, .5), (128, 5, .2))]
BUDGET = 9.5 * 3600  # stop starting new settings after this, so the report is always written


class Target:
    def __init__(self, name):
        self.raw = z[name]
        self.known = np.isfinite(self.raw)
        self.y = (pd.Series(self.raw).groupby(day).rank(pct=True) - 0.5).to_numpy("float32")


def ic(pred, rows, t):
    d = pd.DataFrame({"d": day[rows], "p": pred, "a": t.raw[rows]}).dropna()
    r = d.groupby("d")[["p", "a"]].rank()
    r["d"] = d.d.values
    r[["p", "a"]] -= r.groupby("d")[["p", "a"]].transform("mean")
    s = r.assign(pa=r.p * r.a, pp=r.p**2, aa=r.a**2).groupby("d")[["pa", "pp", "aa"]].sum()
    return s.pa / np.sqrt(s.pp * s.aa)


def ranks(p, rows):
    return pd.Series(p).groupby(day[rows]).rank(pct=True).to_numpy("float32")


def fit(kind, cfg, gpu, tr, va, te, t):
    if kind == "xgb":
        return XGBRegressor(n_estimators=5000, subsample=0.8, colsample_bytree=0.6, reg_lambda=10.0, tree_method="hist", device=f"cuda:{gpu}", early_stopping_rounds=150, **cfg) \
            .fit(X[tr], t.y[tr], eval_set=[(X[va], t.y[va])], verbose=False).predict(X[te])
    if kind == "cat":
        return CatBoostRegressor(iterations=5000, task_type="GPU", devices=str(gpu), border_count=128, early_stopping_rounds=150, verbose=False, allow_writing_files=False, **cfg) \
            .fit(X[tr], t.y[tr], eval_set=(X[va], t.y[va])).predict(X[te])
    dev = f"cuda:{gpu}"
    sample = X[tr][::7]
    med, mu, sd = (np.nan_to_num(f(sample, 0)) for f in (np.nanmedian, np.nanmean, np.nanstd))
    prep = lambda r: torch.from_numpy(np.clip((np.where(np.isnan(X[r]), med, X[r]) - mu) / (sd + 1e-6), -5, 5).astype("float32")).to(dev)
    xt, xv, xs, yt = prep(tr), prep(va), prep(te), torch.from_numpy(t.y[tr]).to(dev)
    out = []
    for seed in range(3):
        torch.manual_seed(seed)
        layers, n = [], xt.shape[1]
        for _ in range(cfg["depth"]):
            layers += [nn.Linear(n, cfg["width"]), nn.SiLU(), nn.Dropout(cfg["drop"])]
            n = cfg["width"]
        net = nn.Sequential(*layers, nn.Linear(n, 1)).to(dev)
        opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-2)

        def predict(x):
            net.eval()
            with torch.no_grad():
                return torch.cat([net(b)[:, 0] for b in x.split(65536)]).cpu().numpy()

        best, state, stale = -9.0, None, 0
        for _ in range(30):
            net.train()
            for b in torch.randperm(len(yt), device=dev).split(4096):
                loss = ((net(xt[b])[:, 0] - yt[b]) ** 2).mean()
                opt.zero_grad()
                loss.backward()
                opt.step()
            score = float(ic(predict(xv), va, t).mean())
            if score > best:
                best, state, stale = score, {k: v.clone() for k, v in net.state_dict().items()}, 0
            else:
                stale += 1
                if stale >= 5:
                    break
        net.load_state_dict(state)
        out.append(ranks(predict(xs), te))
    return np.mean(out, 0)


jobs, preds, rows_of = Queue(), {}, {}
targets = {k: Target(k) for k in HOLD}
pending = []
for name, t in targets.items():
    for year in range(2021, int(years.max()) + 1):
        te = np.flatnonzero((years == year) & t.known)
        past = days[days < day[years == year].min()][:-(HOLD[name] + 1)]
        tr = np.flatnonzero(np.isin(day, past[:-126]) & t.known)
        va = np.flatnonzero(np.isin(day, past[-126:]) & t.known)
        rows_of[name, year] = te
        for kind, grid in (("xgb", XGB), ("cat", CAT), ("mlp", MLP)):
            for i, cfg in enumerate(grid):
                pending.append((i, name, year, f"{kind}{i}", kind, cfg, tr, va, te))
# every first setting, then every second one: if time runs out, what finished covers all years and targets
for job in sorted(pending, key=lambda j: j[0]):
    jobs.put(job[1:])
total, started = jobs.qsize(), time.time()


def worker(gpu):
    while not jobs.empty() and time.time() - started < BUDGET:
        name, year, label, kind, cfg, tr, va, te = jobs.get()
        try:
            preds[name, year, label] = ranks(fit(kind, cfg, gpu, tr, va, te, targets[name]), te)
            print(f"[gpu{gpu} {len(preds)}/{total} {(time.time() - started) / 60:.0f}m] {name} {year} {label}", flush=True)
        except Exception as e:  # one failed setting must not lose the whole run
            print(f"FAILED {name} {year} {label}: {str(e)[:200]}", flush=True)


threads = [threading.Thread(target=worker, args=(g,)) for g in range(GPUS)]
[t.start() for t in threads]
[t.join() for t in threads]

report = {}
for name, t in targets.items():
    yrs = [y for (n, y) in rows_of if n == name]
    rows = np.concatenate([rows_of[name, y] for y in yrs])
    labels = sorted({k[2] for k in preds if k[0] == name and all((name, y, k[2]) in preds for y in yrs)})
    full = {m: np.concatenate([preds[name, y, m] for y in yrs]) for m in labels}
    series = {m: ic(p, rows, t) for m, p in full.items()}
    design = {m: float(s[s.index < CUT].mean()) for m, s in series.items()}
    chosen = sorted(design, key=design.get, reverse=True)[:5]
    full["best5"] = ranks(np.mean([full[m] for m in chosen], 0), rows)
    series["best5"] = ic(full["best5"], rows, t)
    print(f"\n=== {name}: chosen on 2021-2023: {chosen}")
    print(f"{'model':8s} {'IC 21-23':>9s} {'IC 24+':>8s} {'top5 24+ %':>11s} {'all 24+ %':>10s}")
    for m in ["best5"] + sorted(design, key=design.get, reverse=True):
        d = pd.DataFrame({"d": day[rows], "p": full[m], "a": t.raw[rows]})[ok[rows] & (day[rows] >= CUT)]
        top = d.sort_values("p", ascending=False).groupby("d").head(5).a.mean()
        r = {"design": float(series[m][series[m].index < CUT].mean()), "held": float(series[m][series[m].index >= CUT].mean()), "top5": float(top), "all": float(d.a.mean())}
        report.setdefault(name, {})[m] = r
        print(f"{m:8s} {r['design']:9.4f} {r['held']:8.4f} {r['top5']:11.3f} {r['all']:10.3f}")
    np.savez_compressed(f"scores_{name}.npz", t=day[rows], symbol=z["symbol"][rows], best5=full["best5"])
    json.dump(report, open("results.json", "w"), indent=1)
