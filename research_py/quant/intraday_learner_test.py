"""Can a learner pick the intraday signals worth taking? Walk-forward on 59 days; run 1 January 2027.
The trader in src/pulse/db/site_bot.sql follows the same signals and facts. Needs the names built by
intraday_rules_test (bars, r, daily, D, COST): run this file's text after that file's first half."""
# ---- every signal a learner could choose from, with only what is known at the moment of entry
prior = daily.set_index(["s", "t"])
keys = list(zip(r.s, r.day))
N = 75
arr = {}
for k in keys:
    o, h, l, c, v, hm = bars[k]
    tp = (h + l + c) / 3
    arr[k] = np.cumsum(tp * v) / np.maximum(np.cumsum(v), 1)
# the whole market: the middle share's move since yesterday, bar by bar
mk = {}
for d_, g_ in r.groupby("day"):
    rows_ = [bars[(s, d_)][3][:70] / pc - 1 for s, pc in zip(g_.s, g_.pc) if len(bars[(s, d_)][3]) >= 70]
    mk[d_] = np.median(np.array(rows_), axis=0) * 100

sig = []  # s, day, kind, side, bar of entry, level (None = that bar's open), rv
for p in r.itertuples():
    o, h, l, c, v, hm = bars[(p.s, p.day)]
    if -6 <= p.gap <= -1.5: sig.append((p.s, p.day, "gap", 1, 1, None, 1.0))
    if 1.5 <= p.gap <= 6: sig.append((p.s, p.day, "gap", -1, 1, None, 1.0))
for n, col in ((3, "rv3"), (6, "rv6")):
    pick = r[r[col] >= 1.5].sort_values(["day", col], ascending=[True, False]).groupby("day").head(40)
    for p in pick.itertuples():
        o, h, l, c, v, hm = bars[(p.s, p.day)]
        side = 1 if c[n - 1] > o[0] else -1
        level = h[:n].max() if side > 0 else l[:n].min()
        i = n
        while i < len(o) and hm[i] <= 1400 and not (h[i] >= level if side > 0 else l[i] <= level): i += 1
        if i < len(o) and hm[i] <= 1400 and abs(o[i] / level - 1) < 0.01 or (i < len(o) and hm[i] <= 1400 and (o[i] - level) * side <= 0):
            if (o[i] - level) * side <= level * 0.005: sig.append((p.s, p.day, "break", side, i, level, float(getattr(p, col))))
for at in (9, 21, 45):
    snap = []
    for p in r.itertuples():
        o, h, l, c, v, hm = bars[(p.s, p.day)]
        if len(c) <= at: continue
        snap.append((p.s, p.day, (c[at - 1] / arr[(p.s, p.day)][at - 1] - 1) * 100, p.rv6 if p.rv6 == p.rv6 else 1.0))
    z = pd.DataFrame(snap, columns=["s", "day", "vw", "rv"])
    for asc in (True, False):
        for p in z.sort_values(["day", "vw"], ascending=[True, asc]).groupby("day").head(10).itertuples():
            down = asc
            for side in (1, -1):
                sig.append((p.s, p.day, "vwap", side, at, None, p.rv))
print(len(sig), "signals")

FEATS = ["one", "side", "gapk", "brk", "vwk", "lrv", "gap", "fromopen", "vwap", "ret1", "atr", "news", "mkt", "hour"]
info_r = r.set_index(["s", "day"])
def features(s, d, kind, side, i, level, rv):
    o, h, l, c, v, hm = bars[(s, d)]
    a = info_r.loc[(s, d)]
    px = level if level is not None else o[i]
    j = i - 1
    ret1 = a.ret1 if a.ret1 == a.ret1 else 0.0
    mins = (hm[i] // 100) * 60 + hm[i] % 100 - 555
    clip = lambda x, n: max(-n, min(n, x))
    return [1.0, side, float(kind == "gap"), float(kind == "break"), float(kind == "vwap"), np.log(clip(max(rv, 0.2), 20)),
            clip(a.gap, 8) * side, clip((px / o[0] - 1) * 100, 10) * side, clip((px / arr[(s, d)][j] - 1) * 100, 8) * side,
            clip(ret1, 10) * side, a.atr, float(a.news), clip(mk[d][min(j, 69)], 4) * side, mins / 375]

def outcome(s, d, side, i, level, atr, stop_k, target_k=None, even_k=None):
    o, h, l, c, v, hm = bars[(s, d)]
    if i >= len(o): return None
    e = o[i] if level is None else (max(o[i], level) if side > 0 else min(o[i], level))
    stop = e * (1 - side * atr * stop_k / 100)
    for j in range(i, len(o)):
        if hm[j] >= 1510: return side * (o[j] / e - 1) * 100 - COST
        if (l[j] <= stop) if side > 0 else (h[j] >= stop):
            x = (min(o[j], stop) if side > 0 else max(o[j], stop)) if j > i else stop
            return side * (x / e - 1) * 100 - COST
        if j > i:
            if target_k:
                t = e * (1 + side * atr * target_k / 100)
                if (h[j] >= t) if side > 0 else (l[j] <= t): return side * (t / e - 1) * 100 - COST
            if even_k and side * (c[j] / e - 1) * 100 >= atr * even_k:
                stop = max(stop, e * 1.0021) if side > 0 else min(stop, e * 0.9979)  # no loss from here, costs covered
    return side * (c[-1] / e - 1) * 100 - COST

X = np.array([features(*g) for g in sig])
days_of = np.array([g[1] for g in sig])
atrs = [info_r.loc[(g[0], g[1])].atr for g in sig]
EXITS = {f"stop{sk}{'' if not tk else f' target{tk}'}{'' if not ek else f' even{ek}'}": (sk, tk, ek)
         for sk in (0.25, 0.35, 0.6, 1.0) for tk in (None, 0.3, 0.6, 1.0) for ek in (None, 0.3)}
Y = {name: np.array([outcome(g[0], g[1], g[3], g[4], g[5], a, *ex) for g, a in zip(sig, atrs)], dtype=float) for name, ex in EXITS.items()}
udays = np.array(sorted(set(days_of)))
cut = udays[35]
print("--- every signal taken, by way of getting out (first 35 days / later 24): avg, won%, worst 5%")
for name, y in Y.items():
    a, b = y[days_of < cut], y[days_of >= cut]
    print(f"{name:26s} {a.mean():+.3f} {np.mean(a>0)*100:3.0f}% {np.percentile(a,5):+.2f} | {b.mean():+.3f} {np.mean(b>0)*100:3.0f}% {np.percentile(b,5):+.2f}")

def ridge(A, y, lam):
    P = np.eye(A.shape[1]) * lam; P[0, 0] = 0
    return np.linalg.solve(A.T @ A + P, A.T @ y)
mu, sd = X.mean(0), X.std(0) + 1e-9
mu[0], sd[0] = 0, 1
Z = (X - mu) / sd
print("--- learner, each day predicted from earlier days only (days 16 to 59)")
def walk(y, how, lam=300.0):
    pred = np.full(len(y), np.nan)
    for d_ in udays[15:]:
        tr_, te = days_of < d_, days_of == d_
        yy = np.clip(y[tr_], -4, 4)
        if how == "ridge":
            pred[te] = Z[te] @ ridge(Z[tr_], yy, lam)
        else:
            import lightgbm as lgb
            m_ = lgb.train(dict(objective="huber", learning_rate=0.02, num_leaves=7, min_data_in_leaf=200, feature_fraction=0.8, lambda_l2=5, verbose=-1), lgb.Dataset(X[tr_], yy), 150)
            pred[te] = m_.predict(X[te])
    return pred
def judge(label, y, pred):
    for part, name in ((days_of < cut, "days16-35"), (days_of >= cut, "days36-59")):
        have = part & ~np.isnan(pred)
        line = f"{label:34s} {name}: all {y[have].mean():+.3f}"
        for thr, per_day in (("best10", 10), ("best20", 20), ("best40", 40)):
            chosen = []
            for d_ in sorted(set(days_of[have])):
                idx = np.flatnonzero(have & (days_of == d_))
                idx = idx[np.argsort(-pred[idx])][:per_day]
                chosen.append(y[idx])
            c_ = np.concatenate(chosen); dm = np.array([x.mean() for x in chosen])
            line += f" | {thr} {c_.mean():+.3f} won {np.mean(c_>0)*100:.0f}% days+ {np.mean(dm>0)*100:.0f}% t {dm.mean()/(dm.std()/len(dm)**.5):+.1f}"
        pos = have & (pred > 0)
        line += f" | pred>0: {pos.sum()} {y[pos].mean() if pos.sum() else 0:+.3f}"
        print(line)
for name in ("stop0.6", "stop0.35", "stop1.0", "stop0.6 target0.6", "stop0.35 even0.3", "stop1.0 target0.3"):
    for how in ("ridge", "gbm"):
        judge(f"{name} {how}", Y[name], walk(Y[name], how))
import pickle
pickle.dump(dict(X=X, Y=Y, mu=mu, sd=sd, days=days_of, sig=sig, feats=FEATS), open(D + "/learn.pkl", "wb"))
