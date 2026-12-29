"""Kaggle GPU run: do bigger models beat the current ones at ranking the next opening gap?

Each test year is scored by models trained only on earlier days (5 day gap), with the last 126 of those days
held out for early stopping. Choose on 2021-2023; 2024 onward is the check.
"""
import glob
import json
import time

import numpy as np
import pandas as pd
import torch
from catboost import CatBoostRegressor
from lightgbm import LGBMRegressor
from sklearn.linear_model import Ridge
from torch import nn
from xgboost import XGBRegressor

COST = 0.35  # round trip, per cent of position: fees and taxes plus slippage
DEV = "cuda"
assert torch.cuda.is_available(), "no GPU in this session"

z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
X, gap, day, cols = z["X"], z["y"], z["t"], [str(c) for c in z["cols"]]
X[~np.isfinite(X)] = np.nan
ok = X[:, cols.index("trade_ok")] > 0  # a small order could really get filled
F = [i for i, c in enumerate(cols) if c != "trade_ok"]
X = X[:, F]
# the target is where the stock's gap ranks among that day's gaps
y = (pd.Series(gap).groupby(day).rank(pct=True) - 0.5).to_numpy("float32")
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(day)


def day_rank(p, rows):
    return pd.Series(p).groupby(day[rows]).rank(pct=True).to_numpy()


def daily(p, rows):
    """Per day: rank correlation with the real gap, and the average gap of the top 5 fillable stocks."""
    d = pd.DataFrame({"d": day[rows], "p": p, "a": gap[rows], "ok": ok[rows]})
    ic = d.groupby("d")[["p", "a"]].apply(lambda g: g.p.rank().corr(g.a.rank()))
    top = d[d.ok].sort_values("p", ascending=False).groupby("d").head(5).groupby("d").a.mean()
    return ic, top


def mean_ic(p, rows):
    return float(daily(p, rows)[0].mean())


class Net(nn.Module):
    """Eight small networks sharing nothing but the input, averaged: a cheap deep ensemble."""

    def __init__(self, n, heads=8, width=192, drop=0.2):
        super().__init__()
        self.nets = nn.ModuleList([nn.Sequential(nn.Linear(n, width), nn.SiLU(), nn.Dropout(drop), nn.Linear(width, width), nn.SiLU(), nn.Dropout(drop), nn.Linear(width, 1)) for _ in range(heads)])

    def forward(self, x):
        return torch.cat([m(x) for m in self.nets], 1)


def mlp(tr, va, te, seed=0):
    torch.manual_seed(seed)
    med = np.nan_to_num(np.nanmedian(X[tr][::7], 0))
    mu = np.nan_to_num(np.nanmean(X[tr][::7], 0))
    sd = np.nan_to_num(np.nanstd(X[tr][::7], 0)) + 1e-6
    prep = lambda r: torch.from_numpy(np.clip((np.where(np.isnan(X[r]), med, X[r]) - mu) / sd, -5, 5).astype("float32")).to(DEV)
    xt, xv, xs = prep(tr), prep(va), prep(te)
    yt = torch.from_numpy(y[tr]).to(DEV)
    net = Net(xt.shape[1]).to(DEV)
    opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-2)
    predict = lambda x: (net.eval(), torch.cat([net(b).mean(1) for b in x.split(65536)]).cpu().numpy())[1]
    best, best_state, stale = -9, None, 0
    for epoch in range(30):
        net.train()
        for b in torch.randperm(len(yt), device=DEV).split(4096):
            loss = ((net(xt[b]) - yt[b, None]) ** 2).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
        with torch.no_grad():
            score = mean_ic(predict(xv), va)
        if score > best:
            best, best_state, stale = score, {k: v.clone() for k, v in net.state_dict().items()}, 0
        else:
            stale += 1
            if stale >= 5:
                break
    net.load_state_dict(best_state)
    with torch.no_grad():
        return predict(xs)


def fit_year(year):
    test = np.flatnonzero(years == year)
    past = days[days < day[test].min()][:-5]
    val_days, fit_days = past[-126:], past[:-126]
    tr = np.flatnonzero(np.isin(day, fit_days))
    va = np.flatnonzero(np.isin(day, val_days))
    all_past = np.flatnonzero(np.isin(day, past))
    preds = {}

    def timed(name, job):
        t = time.time()
        preds[name] = day_rank(job(), test)
        print(f"{year} {name:12s} IC {mean_ic(preds[name], test):.4f}  {time.time() - t:.0f}s", flush=True)

    # the models the project uses now, with the same settings, refit on all of the past
    def current():
        sub = all_past[::2]  # the project samples days too; this keeps CPU time reasonable
        lg = LGBMRegressor(n_estimators=300, learning_rate=0.03, num_leaves=31, min_child_samples=300, subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=5.0, verbose=-1).fit(X[sub], y[sub])
        xg = XGBRegressor(n_estimators=300, learning_rate=0.03, max_depth=5, min_child_weight=50, subsample=0.7, colsample_bytree=0.7, reg_lambda=5.0, tree_method="hist", device="cpu").fit(X[sub], y[sub])
        med = np.nan_to_num(np.nanmedian(X[sub][::7], 0))
        mu, sd = np.nanmean(X[sub], 0), np.nanstd(X[sub], 0) + 1e-6
        std = lambda r: np.clip(np.nan_to_num((np.where(np.isnan(X[r]), med, X[r]) - mu) / sd), -10, 10)
        rg = Ridge(alpha=2000.0).fit(std(sub), y[sub])
        return np.mean([day_rank(p, test) for p in (lg.predict(X[test]), xg.predict(X[test]), rg.predict(std(test)))], 0)

    timed("current", current)
    timed("xgb_gpu", lambda: XGBRegressor(n_estimators=4000, learning_rate=0.02, max_depth=8, min_child_weight=200, subsample=0.8, colsample_bytree=0.6, reg_lambda=10.0, tree_method="hist", device="cuda", early_stopping_rounds=150)
          .fit(X[tr], y[tr], eval_set=[(X[va], y[va])], verbose=False).predict(X[test]))
    timed("catboost_gpu", lambda: CatBoostRegressor(iterations=4000, learning_rate=0.03, depth=8, l2_leaf_reg=10, task_type="GPU", border_count=128, early_stopping_rounds=150, verbose=False)
          .fit(X[tr], y[tr], eval_set=(X[va], y[va])).predict(X[test]))
    timed("mlp_gpu", lambda: np.mean([day_rank(mlp(tr, va, test, s), test) for s in (0, 1)], 0))
    for name, parts in {"blend_gpu": ["xgb_gpu", "catboost_gpu", "mlp_gpu"], "blend_all": ["current", "xgb_gpu", "catboost_gpu", "mlp_gpu"]}.items():
        timed(name, lambda parts=parts: np.mean([preds[p] for p in parts], 0))
    return test, preds


rows, results, scores = [], {}, {}
for year in range(2021, int(years.max()) + 1):
    test, preds = fit_year(year)
    rows.append(test)
    for name, p in preds.items():
        scores.setdefault(name, []).append(p)
        ic, top = daily(p, test)
        results.setdefault(name, []).append((ic, top))

report = {}
print("\nmodel         period      rank IC   top5 gap %   after cost %   win days %   worst drop %")
for name, parts in results.items():
    ic = pd.concat([a for a, _ in parts])
    top = pd.concat([b for _, b in parts])
    for label, pick in (("2021-2023", lambda i: i < np.datetime64("2024-01-01").astype(int)), ("2024 on", lambda i: i >= np.datetime64("2024-01-01").astype(int))):
        a, b = ic[pick(ic.index)], top[pick(top.index)]
        net = b - COST
        eq = (1 + net / 100).cumprod()
        r = {"ic": float(a.mean()), "gross": float(b.mean()), "net": float(net.mean()), "win": float((net > 0).mean() * 100), "dd": float((eq / eq.cummax() - 1).min() * 100), "days": int(len(b))}
        report.setdefault(name, {})[label] = r
        print(f"{name:13s} {label:10s} {r['ic']:8.4f} {r['gross']:11.3f} {r['net']:13.3f} {r['win']:11.0f} {r['dd']:13.0f}", flush=True)
json.dump(report, open("results.json", "w"), indent=1)
all_rows = np.concatenate(rows)
np.savez_compressed("scores.npz", t=day[all_rows], symbol=z["symbol"][all_rows], **{k: np.concatenate(v).astype("float32") for k, v in scores.items()})
