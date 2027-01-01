"""Intraday rules on 60 days of 5-minute bars. A rule sees only finished bars; it fills at a level already set
(breakout) or at the next bar's open. Costs: charges 0.106% plus 0.05% slippage each side.

The rules the trader in src/pulse/db/site_bot.sql uses were picked from this run.
    PYTHONPATH=research_py python -m quant.intraday_rules_test <folder>
<folder> holds m5.pkl (60 days of 5-minute bars: s, o, h, l, c, v, t in India time) and daily.pkl (the exchange's daily rows)."""
import sys
import numpy as np, pandas as pd
sys.path.insert(0, "research_py")
from quant.events import fetch, kinds

D = sys.argv[1]
COST = 0.106 + 0.10
m = pd.read_pickle(D + "/m5.pkl"); daily = pd.read_pickle(D + "/daily.pkl")
m["day"] = m["t"].dt.normalize()
m["hm"] = m["t"].dt.hour * 100 + m["t"].dt.minute
m = m[(m.hm >= 915) & (m.hm <= 1525) & (m.o > 0)]
daily = daily[daily.series == "EQ"].sort_values(["s", "t"])
g = daily.groupby("s")
daily["tr"] = np.maximum(daily.h - daily.l, np.maximum((daily.h - daily.prev).abs(), (daily.l - daily.prev).abs())) / daily.c * 100
daily["atr"] = g.tr.transform(lambda x: x.rolling(14).mean().shift(1))
daily["pc"] = daily.prev
daily["val"] = g.value.transform(lambda x: x.rolling(20).median().shift(1))
daily["ret1"] = g.c.transform(lambda x: x.pct_change().shift(1) * 100)
info = daily.set_index(["s", "t"])[["atr", "pc", "val", "ret1"]]

# filings published after the last close and before today's open
f = fetch(); f["when"] = pd.to_datetime(f["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
f = f.dropna(subset=["when"]); f = f[f.when >= m.t.min() - pd.Timedelta(days=10)].copy()
f["kind"] = kinds(f)
days = sorted(m.day.unique())
filed = {}
for i, d in enumerate(days):
    prev = days[i - 1] if i else d - pd.Timedelta(days=1)
    w = f[(f.when > prev + pd.Timedelta(hours=15, minutes=30)) & (f.when < d + pd.Timedelta(hours=9, minutes=15)) & f.kind.notna()]
    for s, k in zip(w.symbol, w.kind):
        filed.setdefault((s, d), set()).add(k)

# one row per share per day with its bars
first = m.groupby(["s", "day"]).v.first().unstack()  # first bar's volume
vol5 = first.T.sort_index()
rel = {n: None for n in (1, 3, 6)}
for n in rel:
    v = m[m.groupby(["s", "day"]).cumcount() < n].groupby(["s", "day"]).v.sum().unstack().T.sort_index()
    rel[n] = v / v.rolling(14, min_periods=5).mean().shift(1)

rows = []
bars = {}
for (s, d), x in m.groupby(["s", "day"], sort=False):
    if len(x) < 40 or (s, d) not in info.index:
        continue
    a = info.loc[(s, d)]
    if not (a.atr > 0 and a.pc > 0 and a.val >= 5e7):
        continue
    bars[(s, d)] = (x.o.to_numpy(), x.h.to_numpy(), x.l.to_numpy(), x.c.to_numpy(), x.v.to_numpy(), x.hm.to_numpy())
    rows.append((s, d, a.atr, a.pc, a.val, a.ret1, (x.o.iloc[0] / a.pc - 1) * 100, bool(filed.get((s, d))), "Order win" in filed.get((s, d), ()),
                 *[rel[n].at[d, s] for n in rel]))
r = pd.DataFrame(rows, columns=["s", "day", "atr", "pc", "val", "ret1", "gap", "news", "order", "rv1", "rv3", "rv6"])
print(len(r), "share-days over", r.day.nunique(), "days")

def run(key, side, start, level, stop_pct, target=None, trail=None, exit_hm=1510):
    """Enter when price crosses `level` from bar `start` (None = that bar's open). Stop first if both in one bar."""
    o, h, l, c, v, hm = bars[key]
    i, n = start, len(o)
    if level is None:
        if i >= n or hm[i] > 1400: return None
        e = o[i]
    else:
        while i < n and hm[i] <= 1400 and not (h[i] >= level if side > 0 else l[i] <= level): i += 1
        if i >= n or hm[i] > 1400: return None
        e = max(o[i], level) if side > 0 else min(o[i], level)
    stop = e * (1 - side * stop_pct / 100)
    best = e
    out = None
    for j in range(i, n):
        if hm[j] >= exit_hm: out = o[j]; break
        if (l[j] <= stop) if side > 0 else (h[j] >= stop):
            out = (min(o[j], stop) if side > 0 else max(o[j], stop)) if j > i else stop; break
        if target and j > i:
            t = e * (1 + side * target / 100)
            if (h[j] >= t) if side > 0 else (l[j] <= t): out = t; break
        if trail:
            best = max(best, c[j]) if side > 0 else min(best, c[j])
            stop = max(stop, best * (1 - trail / 100)) if side > 0 else min(stop, best * (1 + trail / 100))
    if out is None: out = c[-1]
    return side * (out / e - 1) * 100 - COST

half = days[int(len(days) * 0.6)]
results = []
def report(name, trades):
    if not trades: return
    t = pd.DataFrame(trades, columns=["day", "p"])
    out = [name]
    for part in (t[t.day < half], t[t.day >= half]):
        dd = part.groupby("day").p.mean()
        out += [len(part), round(part.p.mean(), 3) if len(part) else 0, round((part.p > 0).mean() * 100) if len(part) else 0, round((dd > 0).mean() * 100) if len(dd) else 0,
                round(dd.mean() / (dd.std() / len(dd) ** 0.5), 1) if len(dd) > 2 else 0]
    results.append(out)

# 1. opening range breakout on shares in play
for n, col in ((1, "rv1"), (3, "rv3"), (6, "rv6")):
    for filt in ("any", "news", "nonews"):
        for minrv in (2, 4):
            pick = r[(r[col] >= minrv)]
            if filt == "news": pick = pick[pick.news]
            if filt == "nonews": pick = pick[~pick.news]
            pick = pick.sort_values(["day", col], ascending=[True, False]).groupby("day").head(20)
            for sides in ((1,), (-1,)):
                for stop_k, trail in ((0.1, None), (0.35, None), (0.6, None), (0.35, 1.0)):
                    tr = []
                    for p in pick.itertuples():
                        o, h, l, c, v, hm = bars[(p.s, p.day)]
                        up = c[n - 1] > o[0]
                        side = 1 if up else -1
                        if side not in sides: continue
                        level = h[:n].max() if up else l[:n].min()
                        x = run((p.s, p.day), side, n, level, p.atr * stop_k, trail=trail)
                        if x is not None: tr.append((p.day, x))
                    report(f"orb{n*5} {filt} rv{minrv} {'long' if sides[0]>0 else 'short'} stop{stop_k} trail{trail}", tr)
# 2. gap fade and gap go, entered at 9:20
for lo, hi in ((2, 4), (4, 8), (8, 25)):
    for sign in (1, -1):
        g_ = r[(r.gap * sign >= lo) & (r.gap * sign < hi)]
        for filt in ("any", "news", "nonews"):
            pick = g_ if filt == "any" else g_[g_.news] if filt == "news" else g_[~g_.news]
            pick = pick.sort_values("val", ascending=False).groupby("day").head(15)
            for mode, side in (("fade", -sign), ("go", sign)):
                for stop_k in (0.35, 0.6, 1.0):
                    tr = [(p.day, x) for p in pick.itertuples() if (x := run((p.s, p.day), side, 1, None, p.atr * stop_k)) is not None]
                    report(f"gap{'up' if sign>0 else 'dn'}{lo}-{hi} {filt} {mode} stop{stop_k}", tr)
# 3. movers at a time of day: top risers or fallers since yesterday, follow or fade
for at in (3, 9, 21, 45, 60):  # 9:30, 10:00, 11:00, 13:00, 14:15
    snap = []
    for p in r.itertuples():
        o, h, l, c, v, hm = bars[(p.s, p.day)]
        if len(c) <= at: continue
        tp = (h[:at] + l[:at] + c[:at]) / 3
        vw = (tp * v[:at]).sum() / max(v[:at].sum(), 1)
        snap.append((p.s, p.day, p.atr, (c[at - 1] / p.pc - 1) * 100, (c[at - 1] / o[0] - 1) * 100, (c[at - 1] / vw - 1) * 100, p.news))
    z = pd.DataFrame(snap, columns=["s", "day", "atr", "chg", "fromopen", "vwap", "news"])
    for col in ("chg", "fromopen", "vwap"):
        for asc in (False, True):
            pick = z.sort_values(["day", col], ascending=[True, asc]).groupby("day").head(10)
            for mode in ("follow", "fade"):
                side = (-1 if asc else 1) * (1 if mode == "follow" else -1)
                for stop_k in (0.35, 0.6):
                    tr = [(p.day, x) for p in pick.itertuples() if (x := run((p.s, p.day), side, at, None, p.atr * stop_k, exit_hm=1515)) is not None]
                    report(f"movers@{at} {'low' if asc else 'top'}-{col} {mode} stop{stop_k}", tr)

cols = ["rule", "n1", "avg1", "win1", "days+1", "t1", "n2", "avg2", "win2", "days+2", "t2"]
res = pd.DataFrame(results, columns=cols)
res.to_csv(D + "/results.csv", index=False)
print(len(res), "rules;", (res.avg1 > 0).sum(), "positive in first part;", ((res.avg1 > 0) & (res.avg2 > 0) & (res.n1 >= 60) & (res.n2 >= 40)).sum(), "in both")
print("--- best 15 by first-part t, with their later result ---")
print(res[res.n1 >= 60].sort_values("t1", ascending=False).head(15).to_string(index=False))
print("--- positive in both ---")
b = res[(res.avg1 > 0) & (res.avg2 > 0) & (res.n1 >= 60) & (res.n2 >= 40)].copy(); b["worst"] = b[["t1", "t2"]].min(axis=1)
print(b.sort_values("worst", ascending=False).head(25).to_string(index=False))
