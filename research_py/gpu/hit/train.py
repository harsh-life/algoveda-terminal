"""Can the +5% picks be made more accurate, and does any of it make money? Runs on Kaggle (CPU).

Walk-forward by year: each year is scored by models that saw only earlier years. Rules are ranked on 2021-23
and judged on 2024 onwards. Money: Rs 30,000, entry at the next open, costs include the flat depository charge
on anything held overnight, and a stop is assumed to fill before a target when one day touches both.
"""
import glob
import json
import time

import lightgbm as lgb
import numpy as np

CAPITAL, start = 30_000, time.time()
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
X, E, F, t, ok = z["X"], z["E"], z["F"], z["t"], z["ok"]
year = t.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
O, H, L, C = (F[:, i::4] for i in range(4))  # rows x 5 days, % from the entry price
days = np.unique(t)
dayno = np.searchsorted(days, t)

with np.errstate(invalid="ignore"):
    y1 = (H[:, 0] >= 5).astype(float)
    y5 = (H >= 5).any(1).astype(float)
    up_at = np.where((H >= 5).any(1), (H >= 5).argmax(1), 9)
    dn_at = np.where((L <= -5).any(1), (L <= -5).argmax(1), 9)
    first = (up_at < dn_at).astype(float)  # +5% before -5%
known1, known5 = np.isfinite(C[:, 0]), np.isfinite(C[:, 4])
TARGETS = {"hit1": (y1, known1, 1), "hit5": (y5, known5, 5), "first5": (first, known5, 5)}
both = np.concatenate([X, E], axis=1)

scores = {}
for feats, M in (("usual", X), ("plus_new", both)):
    for name, (y, known, horizon) in TARGETS.items():
        s = np.full(len(t), np.nan, dtype="float32")
        for yr in range(2021, year.max() + 1):
            cut = np.searchsorted(days, t[year == yr].min()) - horizon - 1  # labels must end before the test year
            train = known & (dayno < cut) & (dayno % 2 == 0)
            test = (year == yr) & ok
            total = 0
            for seed in (1, 2):
                m = lgb.train(dict(objective="binary", learning_rate=0.03, num_leaves=31 if seed == 1 else 63, min_data_in_leaf=500,
                                   bagging_fraction=0.7, bagging_freq=1, feature_fraction=0.6, lambda_l2=10.0, seed=seed, verbose=-1),
                              lgb.Dataset(M[train], y[train]), num_boost_round=350)
                total = total + m.predict(M[test])
            s[test] = total / 2
            print(f"{feats} {name} {yr} done at {(time.time() - start) / 60:.0f} min", flush=True)
        scores[f"{feats}:{name}"] = s

order = {}
for key, s in scores.items():  # rows of each day, best first
    rows = np.where(np.isfinite(s))[0]
    rows = rows[np.lexsort((-s[rows], t[rows]))]
    order[key] = np.split(rows, np.flatnonzero(np.diff(t[rows])) + 1)
design = days < np.datetime64("2024-01-01").astype("datetime64[D]").astype(int)

print("\n=== HOW OFTEN THE PICKS REACH +5% (2024 onwards) ===")
accuracy = []
tradable = ok & (year >= 2024)
for key, groups in order.items():
    y, known, _ = TARGETS[key.split(":")[1]]
    row = {"model": key, "random": float(y[tradable & known].mean() * 100)}
    for k in (1, 3, 5):
        pick = np.concatenate([g[:k] for g in groups if year[g[0]] >= 2024])
        row[f"top{k}"] = float(y[pick[known[pick]]].mean() * 100)
    best = np.array([scores[key][g[0]] for g in groups])
    sure = [g[0] for i, g in enumerate(groups) if i >= 60 and best[i] > np.quantile(best[i - 60:i], 0.9) and year[g[0]] >= 2024]
    sure = np.array([r for r in sure if known[r]])
    row["top1_sure_days"], row["sure_days"] = float(y[sure].mean() * 100), int(len(sure))
    accuracy.append(row)
    print(row, flush=True)


def outcome(rows, hold, target, stop):
    """Net % of each trade before costs: stop checked first, gaps through a level fill at the open, else exit at the close of day `hold`."""
    res = C[rows, hold - 1].astype(float).copy()
    open_ = np.ones(len(rows), bool)
    for d in range(hold):
        o, h, l = O[rows, d], H[rows, d], L[rows, d]
        with np.errstate(invalid="ignore"):
            if stop is not None:
                hit = open_ & (l <= -stop)
                res[hit] = np.minimum(o[hit], -stop)
                open_ &= ~hit
            if target is not None:
                hit = open_ & (h >= target)
                res[hit] = np.maximum(o[hit], target)
                open_ &= ~hit
    return res


rules = []
for key, groups in order.items():
    best = np.array([scores[key][g[0]] for g in groups])
    gday = np.array([dayno[g[0]] for g in groups])
    sure = np.array([i >= 60 and best[i] > np.quantile(best[i - 60:i], 0.9) for i in range(len(groups))])
    for k in (1, 2, 5):
        for hold in (1, 3, 5):
            position = CAPITAL / (k * hold)
            cost = 0.30 if hold == 1 else 0.42 + 15.93 / position * 100  # intraday, or delivery with the flat sell charge
            rows = np.concatenate([g[:k] for g in groups])
            slot = np.concatenate([np.full(len(g[:k]), i) for i, g in enumerate(groups)])
            for target in (2, 3, 5, 8, None):
                for stop in (None, 3, 5):
                    res = outcome(rows, hold, target, stop) - cost
                    good = np.isfinite(res)
                    total = np.bincount(slot[good], res[good], minlength=len(groups))
                    for gate in ("every day", "sure days only"):
                        daily = np.zeros(len(days))
                        daily[gday] = total / k / hold / 100  # one day's cohort gets 1/hold of the money
                        traded = np.zeros(len(days), bool)
                        traded[gday] = True
                        if gate == "sure days only":
                            daily[gday] *= sure
                            traded[gday] &= sure
                        use = slot[good] if gate == "every day" else slot[good][sure[slot[good]]]
                        wins = res[good] if gate == "every day" else res[good][sure[slot[good]]]
                        row = {"model": key, "picks": k, "hold": hold, "target": target, "stop": stop, "when": gate}
                        for label, mask in (("design", design & (days >= days[gday.min()])), ("held", ~design)):
                            eq = CAPITAL * np.cumprod(1 + daily[mask])
                            w = wins[design[gday[use]] == (label == "design")]
                            row[label] = {"ends": float(eq[-1]), "yearly": float(((eq[-1] / CAPITAL) ** (252 / mask.sum()) - 1) * 100),
                                          "drop": float((eq / np.maximum.accumulate(np.maximum(eq, CAPITAL)) - 1).min() * 100),
                                          "wins": float((w > 0).mean() * 100) if len(w) else 0.0, "trade_days": int(traded[mask].sum())}
                        rules.append(row)
    print(f"money rules for {key} done at {(time.time() - start) / 60:.0f} min", flush=True)

eligible = [r for r in rules if r["design"]["trade_days"] >= 60]
eligible.sort(key=lambda r: -r["design"]["yearly"])
made = [r for r in eligible if r["design"]["yearly"] > 0]
print(f"\n=== MONEY: {len(rules)} rules tried; {len(made)} made money on 2021-23, {sum(r['held']['yearly'] > 0 for r in made)} of those also from 2024 ===")
for r in eligible[:15]:
    print(json.dumps(r), flush=True)
json.dump({"accuracy": accuracy, "rules_tried": len(rules), "made_design": len(made),
           "made_both": sum(r["held"]["yearly"] > 0 for r in made), "best": eligible[:40]}, open("results.json", "w"), indent=1)
np.savez_compressed("scores.npz", t=t, **{k.replace(":", "_"): v for k, v in scores.items()})
