"""Why is one-week direction a coin toss, what can be predicted instead, and when should a share be sold?

Runs on Kaggle (GPU). Each year 2022-2026 is scored by models that saw only earlier years, with a gap of 25 days so
no training label overlaps the test year. A share is bought at the next open. Stops fill at the open when the price
gaps through them, a stop is assumed to come before a target on the same day, a share locked at the lower limit
cannot be sold that day, and 0.3% is charged for the round trip.
"""
import glob
import time

import lightgbm as lgb
import numpy as np
import torch
from torch import nn

start = time.time()
say = lambda *a: print(*a, flush=True)
z = np.load(glob.glob("/kaggle/input/**/week.npz", recursive=True)[0])
X, P, s, t, ok, names = z["X"], z["P"], z["s"], z["t"], z["ok"], list(z["names"])
O, H, L, C, UP, DN = (P[:, i] for i in range(6))
n = len(t)
year = t.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(t)
d = np.searchsorted(days, t)
device = "cuda" if torch.cuda.is_available() else "cpu"
say(f"{n:,} rows, device {device}" + ("" if device == "cuda" else ": NO GPU, so the 'network' and 'both' rows below are the trees again"))


def ahead(a, k):
    """The same share's value k rows later (rows are sorted by share then date)."""
    out = np.full(n, np.nan)
    out[:-k] = np.where(s[k:] == s[:-k], a[k:], np.nan)
    return out


buy = ahead(O, 1)
buyable = ok & np.isfinite(buy) & (ahead(UP, 1) == 0)
ret = {h: (ahead(C, h) / buy - 1) * 100 for h in (1, 5, 10, 20)}
for h in ret:
    ret[h][np.abs(ret[h]) > 90] = np.nan


def by_day(v, rows):
    """Median of v over `rows` on each day."""
    out = np.full(len(days), np.nan)
    idx = np.where(rows & np.isfinite(v))[0]
    order = idx[np.argsort(d[idx], kind="stable")]
    cuts = np.searchsorted(d[order], np.arange(len(days) + 1))
    for i in range(len(days)):
        if cuts[i + 1] > cuts[i]:
            out[i] = np.median(v[order[cuts[i]:cuts[i + 1]]])
    return out


median = {h: by_day(ret[h], buyable)[d] for h in ret}
say("\n=== 1. WHY IS 'UP OR DOWN IN A WEEK' A COIN TOSS?")
for h in (1, 5, 20):
    m = buyable & np.isfinite(ret[h])
    share = np.corrcoef(ret[h][m], median[h][m])[0, 1] ** 2
    say(f"  {h:2d} days: share of shares up {100 * (ret[h][m] > 0).mean():.1f}% | part of a share's move that is just the market's move {100 * share:.0f}%"
        f" | shares going the market's way {100 * (np.sign(ret[h][m]) == np.sign(median[h][m])).mean():.0f}%")
m5 = by_day(ret[5], buyable)
say("  can the market's own next week be told in advance? correlation with what is known the evening before:")
first = np.unique(d, return_index=True)[1]
for name in ("mday", "mkt5", "mkt20", "breadth", "SP500", "SP5005", "USVIX", "INDIAVIX", "CRUDE5", "USDINR5", "US10Y5", "DOLLAR5"):
    v = X[first, names.index(name)]
    parts = []
    for lab, lo, hi in (("2019-21", 2019, 2021), ("2022-23", 2022, 2023), ("2024-26", 2024, 2026)):
        k = np.isfinite(v) & np.isfinite(m5) & (year[first] >= lo) & (year[first] <= hi)
        parts.append(f"{lab} {np.corrcoef(v[k], m5[k])[0, 1]:+.2f}")
    say(f"    {name:9s} {'  '.join(parts)}")


class Net(nn.Module):
    def __init__(self, k):
        super().__init__()
        self.f = nn.Sequential(nn.Linear(k, 256), nn.GELU(), nn.Dropout(0.3), nn.Linear(256, 128), nn.GELU(), nn.Dropout(0.3), nn.Linear(128, 64), nn.GELU(), nn.Linear(64, 1))

    def forward(self, x):
        return self.f(x).squeeze(-1)


def net_score(train, test, y):
    """Three small networks with different starting points, averaged. Without a GPU the trees stand in: the network is too slow."""
    if device == "cpu":
        return forest(train, test, y)
    mean, std = np.nanmean(X[train], 0), np.nanstd(X[train], 0) + 1e-6
    prep = lambda rows: torch.tensor(np.nan_to_num(np.clip((X[rows] - mean) / std, -5, 5)), device=device)
    a, b = prep(train), prep(test)
    target = torch.tensor(y[train].astype("float32"), device=device)
    total = 0
    for seed in range(3):
        torch.manual_seed(seed)
        net = Net(X.shape[1]).to(device)
        opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-2)
        for _ in range(6):
            perm = torch.randperm(len(target), device=device)
            for i in range(0, len(perm), 4096):
                j = perm[i:i + 4096]
                opt.zero_grad()
                nn.functional.binary_cross_entropy_with_logits(net(a[j]), target[j]).backward()
                opt.step()
        net.eval()
        with torch.no_grad():
            total = total + torch.sigmoid(net(b)).cpu().numpy()
    return total / 3


def forest(train, test, y):
    params = dict(objective="binary", learning_rate=0.02, num_leaves=63, min_data_in_leaf=2000, feature_fraction=0.6, bagging_fraction=0.7, bagging_freq=1, lambda_l2=20, verbosity=-1)
    return lgb.train(params, lgb.Dataset(X[train], y[train].astype(int)), 600).predict(X[test])


# the question asked two ways: will it go up, and will it do better than the middle share
TARGETS = {"up in 5 days": ret[5] > 0, "beats the middle share in 5 days": ret[5] > median[5], "beats the middle share in 20 days": ret[20] > median[20]}
HORIZON = {"up in 5 days": 5, "beats the middle share in 5 days": 5, "beats the middle share in 20 days": 20}
score = {(k, m): np.full(n, np.nan) for k in TARGETS for m in ("trees", "network", "both")}
for year_ in range(2022, int(year.max()) + 1):
    cut = np.searchsorted(days, np.datetime64(f"{year_}-01-01").astype("int32")) - 25
    test = buyable & (year == year_)
    for k, y in TARGETS.items():
        train = buyable & (d < cut) & np.isfinite(ret[HORIZON[k]])
        score[k, "trees"][test] = forest(train, test, y)
        score[k, "network"][test] = net_score(train, test, y)
        score[k, "both"][test] = (score[k, "trees"][test] + score[k, "network"][test]) / 2
    say(f"  {year_} scored ({time.time() - start:.0f}s)")


def top(v, rows, k):
    """The k highest of v on each day."""
    idx = np.where(rows & np.isfinite(v))[0]
    order = idx[np.lexsort((-v[idx], d[idx]))]
    rank = np.arange(len(order)) - np.searchsorted(d[order], d[order])
    return order[rank < k]


say("\n=== 2. HOW OFTEN IS EACH QUESTION ANSWERED RIGHT? (2022-23 / 2024-26)")
eras = (("2022-23", (year >= 2022) & (year <= 2023)), ("2024-26", year >= 2024))
for k, y in TARGETS.items():
    h = HORIZON[k]
    for m in ("trees", "network", "both"):
        v = score[k, m]
        cells = []
        for _, era in eras:
            rows = era & np.isfinite(v) & np.isfinite(ret[h])
            every = 100 * ((v[rows] > np.median(v[rows])) == y[rows]).mean() if "beats" in k else 100 * ((v[rows] > 0.5) == y[rows]).mean()
            picks = top(v, rows, 15)
            sure = rows & (v >= np.quantile(v[rows], 0.99))
            cells.append(f"all {every:4.1f}% | top 15 a day {100 * y[picks].mean():4.1f}% ({ret[h][picks].mean():+.2f}% vs middle {np.nanmean(median[h][picks]):+.2f}%) | surest 1% {100 * y[sure].mean():4.1f}%")
        say(f"  {k:34s} {m:8s} {cells[0]}  ||  {cells[1]}")

say("\n=== 2b. NEXT DAY: a model trained only to get the direction right, top 15 a day")
for lab_, col_ in (("opens higher", "gap"), ("closes up", "day")):
    v_next = ahead(X[:, names.index(col_)].astype("float64"), 1)
    y1 = v_next > 0
    p1 = np.full(n, np.nan)
    for year_ in range(2022, int(year.max()) + 1):
        cut = np.searchsorted(days, np.datetime64(f"{year_}-01-01").astype("int32")) - 2
        train, test = buyable & (d < cut) & np.isfinite(v_next), buyable & (year == year_) & np.isfinite(v_next)
        p1[test] = (forest(train, test, y1) + net_score(train, test, y1)) / 2
    for el, era in eras:
        k = top(p1, era & np.isfinite(p1), 15)
        say(f"  target '{lab_}' {el}: right {100 * y1[k].mean():.1f}% of picks ({np.nanmean(v_next[k]):+.2f}%)")

say("\n=== 3. WHEN TO SELL (buy the next open; top 15 a day by the 20-day 'both' score; 0.3% cost)")
rank_score = score["beats the middle share in 20 days", "both"]
# where each share stands on each day, 0 worst to 1 best, for the sell-when-the-model-cools rule
pct = np.full(n, np.nan)
idx = np.where(np.isfinite(rank_score))[0]
order = idx[np.lexsort((rank_score[idx], d[idx]))]
lo, hi = np.searchsorted(d[order], d[order]), np.searchsorted(d[order], d[order], side="right")
pct[order] = (np.arange(len(order)) - lo) / np.maximum(1, hi - lo - 1)
ma10 = np.full(n, np.nan)
cs = np.cumsum(np.nan_to_num(C))
ma10[9:] = np.where(s[9:] == s[:-9], (cs[9:] - np.concatenate([[0], cs[:-10]])) / 10, np.nan)

picks = top(rank_score, buyable, 15)
picks = picks[picks + 45 < n]
picks = picks[s[picks + 45] == s[picks]]  # the path must exist in full
W = 45
at = picks[:, None] + np.arange(1, W + 1)[None, :]
entry = O[at[:, 0]][:, None]
o, h_, l, c = (A[at] / entry * 100 - 100 for A in (O, H, L, C))
locked = DN[at] > 0
below = C[at] < ma10[at]
cool = pct[at] < 0.5
drop = X[at, names.index("day")] <= -8


def run(hold, stop=None, target=None, trail=None, signal=None):
    """Percent made on each pick and the days held."""
    N = len(picks)
    result, held = np.full(N, np.nan), np.zeros(N)
    live, pending = np.ones(N, bool), np.zeros(N, bool)
    peak = np.zeros(N)
    for i in range(W):
        can = live & ~locked[:, i]
        leave = can & pending  # decided at yesterday's close, sold at today's open
        result[leave], held[leave], live[leave] = o[leave, i], i, False
        can &= live
        floor = np.full(N, -1e9)
        if stop is not None:
            floor[:] = -stop
        if trail is not None:
            floor = np.maximum(floor, (100 + peak) * (1 - trail / 100) - 100)
        hit = can & (l[:, i] <= floor)
        result[hit], held[hit], live[hit] = np.minimum(o[hit, i], floor[hit]), i + 1, False
        can &= live
        if target is not None:
            won = can & (h_[:, i] >= target)
            result[won], held[won], live[won] = np.maximum(o[won, i], target), i + 1, False
            can &= live
        if i + 1 >= hold:
            done = can
            result[done], held[done], live[done] = c[done, i], i + 1, False
        peak = np.where(live, np.maximum(peak, c[:, i]), peak)
        if signal is not None:
            pending |= live & signal[:, i]
        pending |= live & (i + 1 >= hold)  # locked on the last day: sell at the next open that trades
    result[live], held[live] = c[live, -1], W
    keep = np.abs(result) < 200
    return result - 0.3, held, keep


rules = {f"sell after {h} days": dict(hold=h) for h in (1, 3, 5, 10, 20, 40)}
for h in (5, 20, 40):
    for v in (3, 5, 8, 12, 20):
        rules[f"{h} days, stop {v}%"] = dict(hold=h, stop=v)
        rules[f"{h} days, trailing stop {v}%"] = dict(hold=h, trail=v)
    for v in (3, 5, 10, 20):
        rules[f"{h} days, take profit {v}%"] = dict(hold=h, target=v)
    rules[f"{h} days, out on a close below the 10 day average"] = dict(hold=h, signal=below)
    rules[f"{h} days, out when the model cools"] = dict(hold=h, signal=cool)
    rules[f"{h} days, out after an 8% down day"] = dict(hold=h, signal=drop)
    rules[f"{h} days, stop 8% and model cools"] = dict(hold=h, stop=8, signal=cool)
    rules[f"{h} days, trailing 12% and model cools"] = dict(hold=h, trail=12, signal=cool)

table = {}
for name, kw in rules.items():
    r, held, keep = run(**kw)
    row = []
    for lab, era in eras:
        x = r[keep & era[picks]]
        hd = held[keep & era[picks]]
        row.append(dict(mean=x.mean(), win=100 * (x > 0).mean(), bad=np.quantile(x, 0.05), loss=x[x <= 0].mean(), days=hd.mean(), month=x.mean() / hd.mean() * 21))
    table[name] = row
fmt = lambda a: f"{a['mean']:+6.2f}% a trade, wins {a['win']:3.0f}%, average loss {a['loss']:+6.2f}%, 1 in 20 worse than {a['bad']:+6.1f}%, held {a['days']:4.1f} days, {a['month']:+5.2f}% a month"
say(f"  {len(rules)} rules. Ranked on 2022-23 by return per month held; each is then judged on 2024-26.")
for name, (a, b) in sorted(table.items(), key=lambda kv: -kv[1][0]["month"]):
    say(f"  {name:48s} 2022-23: {fmt(a)}\n  {'':48s} 2024-26: {fmt(b)}")
say(f"\nfinished in {time.time() - start:.0f}s")
