"""Kaggle: do models that read each stock's last 60 days as a sequence beat one day's summary figures?

Same walk-forward rules as the other runs: earlier years only, gap = holding period + 1, early stopping on
the last 126 days. Choose on 2021-2023, check on 2024 onward.
"""
import glob
import json
import threading
import time
from queue import Queue

import numpy as np
import pandas as pd
import torch
from torch import nn

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
X, day, cols = z["X"], z["t"], [str(c) for c in z["cols"]]
ok = X[:, cols.index("trade_ok")] > 0
STEP = [c for c in ("ret1", "gap", "intraday", "range_pct", "close_pos", "vol_spike", "rsi14", "dist_sma20", "vol20", "amihud", "mkt1", "breadth_up", "disp1", "ret5_rk", "vol_spike_rk") if c in cols]
F = X[:, [cols.index(c) for c in STEP]].astype("float32")
F[~np.isfinite(F)] = np.nan
F = np.nan_to_num(np.clip((F - np.nanmedian(F[::11], 0)) / (np.nanstd(F[::11], 0) + 1e-6), -5, 5))
# rows of one stock in date order, so that 60 earlier rows are its previous 60 traded days
order = np.lexsort((day, z["symbol"]))
F, day, ok, symbol = F[order], day[order], ok[order], z["symbol"][order]
L = 60
start = np.r_[0, np.flatnonzero(symbol[1:] != symbol[:-1]) + 1]
position = np.arange(len(symbol)) - np.repeat(start, np.diff(np.r_[start, len(symbol)]))
full = position >= L - 1
years = day.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(day)
HOLD = {"night": 1, "d5": 5, "d21": 21}
CUT = np.datetime64("2024-01-01").astype(int)


class Target:
    def __init__(self, name):
        self.raw = z[name][order]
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


class GRU(nn.Module):
    def __init__(self, n, width, layers):
        super().__init__()
        self.rnn = nn.GRU(n, width, layers, batch_first=True, dropout=0.2 if layers > 1 else 0)
        self.head = nn.Sequential(nn.LayerNorm(width), nn.Linear(width, 1))

    def forward(self, x):
        return self.head(self.rnn(x)[0][:, -1])[:, 0]


class TCN(nn.Module):
    def __init__(self, n, width, layers):
        super().__init__()
        blocks = []
        for i in range(layers):
            blocks += [nn.Conv1d(n if i == 0 else width, width, 3, padding=2**i, dilation=2**i), nn.SiLU(), nn.Dropout(0.2)]
        self.body = nn.Sequential(*blocks)
        self.head = nn.Linear(2 * width, 1)

    def forward(self, x):
        h = self.body(x.transpose(1, 2))
        return self.head(torch.cat([h[:, :, -1], h.mean(2)], 1))[:, 0]


class Attn(nn.Module):
    def __init__(self, n, width, layers):
        super().__init__()
        self.inp = nn.Linear(n, width)
        self.pos = nn.Parameter(torch.zeros(1, L, width))
        layer = nn.TransformerEncoderLayer(width, 4, 2 * width, 0.2, batch_first=True, norm_first=True)
        self.enc = nn.TransformerEncoder(layer, layers)
        self.head = nn.Linear(width, 1)

    def forward(self, x):
        return self.head(self.enc(self.inp(x) + self.pos)[:, -1])[:, 0]


MODELS = {"gru64": (GRU, 64, 1), "gru128": (GRU, 128, 2), "tcn64": (TCN, 64, 4), "tcn128": (TCN, 128, 5), "attn64": (Attn, 64, 2), "attn128": (Attn, 128, 3)}
BUDGET = 9.5 * 3600


def fit(model, gpu, tr, va, te, t, seed):
    dev = f"cuda:{gpu}"
    torch.manual_seed(seed)
    data = torch.from_numpy(F).to(dev)
    back = torch.arange(-L + 1, 1, device=dev)
    batch = lambda rows: data[rows[:, None] + back]
    rows = {k: torch.from_numpy(v).to(dev) for k, v in (("tr", tr), ("va", va), ("te", te))}
    y = torch.from_numpy(t.y).to(dev)
    cls, width, layers = MODELS[model]
    net = cls(F.shape[1], width, layers).to(dev)
    opt = torch.optim.AdamW(net.parameters(), lr=7e-4, weight_decay=1e-2)

    def predict(r):
        net.eval()
        with torch.no_grad():
            return torch.cat([net(batch(b)) for b in r.split(8192)]).cpu().numpy()

    best, state, stale = -9.0, None, 0
    for _ in range(12):
        net.train()
        pick = rows["tr"][torch.randperm(len(rows["tr"]), device=dev)[:400_000]]  # a fresh sample each pass
        for b in pick.split(2048):
            loss = ((net(batch(b)) - y[b]) ** 2).mean()
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0)
            opt.step()
        score = float(ic(predict(rows["va"]), va, t).mean())
        if score > best:
            best, state, stale = score, {k: v.clone() for k, v in net.state_dict().items()}, 0
        else:
            stale += 1
            if stale >= 3:
                break
    net.load_state_dict(state)
    return predict(rows["te"])


targets = {k: Target(k) for k in HOLD}
pending, rows_of = [], {}
for name, t in targets.items():
    for year in range(2021, int(years.max()) + 1):
        te = np.flatnonzero((years == year) & t.known & full)
        past = days[days < day[years == year].min()][:-(HOLD[name] + 1)]
        tr = np.flatnonzero(np.isin(day, past[:-126]) & t.known & full)
        va = np.flatnonzero(np.isin(day, past[-126:]) & t.known & full)
        rows_of[name, year] = te
        if len(tr) < 50_000:
            continue
        for seed in range(2):
            for i, model in enumerate(MODELS):
                pending.append((seed, i, name, year, model, tr, va, te))
jobs = Queue()
for job in sorted(pending, key=lambda j: j[:2]):  # every model once before any second seed
    jobs.put(job)
total, started, preds = jobs.qsize(), time.time(), {}


def worker(gpu):
    while not jobs.empty() and time.time() - started < BUDGET:
        seed, _, name, year, model, tr, va, te = jobs.get()
        try:
            preds.setdefault((name, year, model), []).append(ranks(fit(model, gpu, tr, va, te, targets[name], seed), te))
            print(f"[gpu{gpu} {(time.time() - started) / 60:.0f}m, {total - jobs.qsize()}/{total}] {name} {year} {model} seed {seed}", flush=True)
        except Exception as e:
            print(f"FAILED {name} {year} {model}: {str(e)[:200]}", flush=True)
        torch.cuda.empty_cache()


threads = [threading.Thread(target=worker, args=(g,)) for g in range(GPUS)]
[t.start() for t in threads]
[t.join() for t in threads]

report = {}
for name, t in targets.items():
    yrs = sorted({y for (n, y, _) in preds if n == name})
    labels = [m for m in MODELS if all((name, y, m) in preds for y in yrs)]
    if not labels:
        continue
    rows = np.concatenate([rows_of[name, y] for y in yrs])
    whole = {m: np.concatenate([np.mean(preds[name, y, m], 0) for y in yrs]) for m in labels}
    series = {m: ic(p, rows, t) for m, p in whole.items()}
    design = {m: float(s[s.index < CUT].mean()) for m, s in series.items()}
    chosen = sorted(design, key=design.get, reverse=True)[:3]
    whole["best3"] = ranks(np.mean([whole[m] for m in chosen], 0), rows)
    series["best3"] = ic(whole["best3"], rows, t)
    print(f"\n=== {name} ({yrs[0]}-{yrs[-1]}): chosen on 2021-2023: {chosen}")
    print(f"{'model':8s} {'IC 21-23':>9s} {'IC 24+':>8s} {'top5 24+ %':>11s} {'all 24+ %':>10s}")
    for m in ["best3"] + sorted(design, key=design.get, reverse=True):
        d = pd.DataFrame({"d": day[rows], "p": whole[m], "a": t.raw[rows]})[ok[rows] & (day[rows] >= CUT)]
        top = d.sort_values("p", ascending=False).groupby("d").head(5).a.mean()
        r = {"design": float(series[m][series[m].index < CUT].mean()), "held": float(series[m][series[m].index >= CUT].mean()), "top5": float(top), "all": float(d.a.mean())}
        report.setdefault(name, {})[m] = r
        print(f"{m:8s} {r['design']:9.4f} {r['held']:8.4f} {r['top5']:11.3f} {r['all']:10.3f}")
    np.savez_compressed(f"scores_{name}.npz", t=day[rows], symbol=symbol[rows], best3=whole["best3"])
    json.dump(report, open("results.json", "w"), indent=1)
