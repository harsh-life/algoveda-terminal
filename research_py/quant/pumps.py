"""What happened after a share shot up, warnings and all, and whether the dangerous ones can be told apart.

    python -m quant.pumps

A candidate is a share up 30% or more in 20 sessions. It is bought at the next open (not while it is locked
at its upper limit), sold after the holding time or a stop, and cannot be sold while locked at its lower limit.
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from .short_open import bhav

COST = 1.25  # per cent for the round trip: delivery charges and 0.5% slippage each way, thin shares


def table() -> pd.DataFrame:
    d = bhav()
    # the files do not adjust the previous close for splits and bonuses: an opening that far from it is
    # one of those (ordinary shares are held within 20%), so it counts as no overnight move
    d["night"] = d["o"] / d["prev"]
    d.loc[(d["night"] < 0.7) | (d["night"] > 1.4), "night"] = 1.0
    d["r"] = np.log(d["night"] * d["c"] / d["o"]).clip(-0.25, 0.25)
    d["cum"] = d.groupby("s")["r"].cumsum()
    d["locked_up"] = (d["h"] == d["l"]) & (d["c"] > d["prev"])
    d["locked_down"] = (d["h"] == d["l"]) & (d["c"] < d["prev"])
    d["upper"] = ((d["c"] >= d["h"]) & (d["r"] > 0.044)) | d["locked_up"]
    g = d.groupby("s")
    roll = lambda col, n, how: getattr(g[col].rolling(n, min_periods=max(2, n // 4)), how)().reset_index(level=0, drop=True)
    for n in (5, 20, 60, 250):
        d[f"ret{n}"] = d["cum"] - g["cum"].shift(n)
    d["turnover"] = roll("value", 20, "mean")
    d["vol_jump"] = roll("qty", 5, "mean") / roll("qty", 120, "mean")
    d["trade_size"] = roll("value", 5, "sum") / roll("n", 5, "sum")
    d["upper10"] = roll("upper", 10, "sum")
    d["upper60"] = roll("upper", 60, "sum")
    d["swing"] = roll("r", 20, "std")
    d["from_high"] = d["cum"] - roll("cum", 250, "max")
    d["age"] = g.cumcount()
    d["trade_for_trade"] = (d["series"] != "EQ").astype(int)
    deliv = pd.read_csv("data_history/delivery.csv.gz", parse_dates=["t"], usecols=["t", "symbol", "deliv"])
    deliv["s"] = deliv.pop("symbol").str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    d = d.merge(deliv.drop_duplicates(["s", "t"]), on=["s", "t"], how="left")
    d["deliv20"] = d.groupby("s")["deliv"].rolling(20, min_periods=3).mean().reset_index(level=0, drop=True)
    return d


def filings(x: pd.DataFrame) -> pd.DataFrame:
    """How many filings the company made in the 30 days before; a rise with none has no stated reason."""
    a = pd.read_csv("data_history/announcements.csv.gz", usecols=["symbol", "at"])
    a["s"] = a["symbol"].str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    a["day"] = pd.to_datetime(a["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce").dt.normalize()
    by = {s: np.sort(v.to_numpy("datetime64[D]")) for s, v in a.dropna(subset=["day"]).groupby("s")["day"]}
    first = a["day"].min() + pd.Timedelta(days=30)
    out = np.full(len(x), np.nan)
    none = np.array([], "datetime64[D]")
    for i, (s, t) in enumerate(zip(x["s"], x["t"].to_numpy("datetime64[D]"))):
        if t >= np.datetime64(first, "D"):
            v = by.get(s, none)
            out[i] = np.searchsorted(v, t) - np.searchsorted(v, t - 30)
    x["filings30"] = out
    return x


def simulate(d: pd.DataFrame, rows: np.ndarray, hold: int, stop: float | None) -> pd.DataFrame:
    """One trade for each signal row of d; rows that could not be bought or are not finished are left out."""
    s, o, c, night, cum = d["s"].to_numpy(), d["o"].to_numpy(), d["c"].to_numpy(), d["night"].to_numpy(), d["cum"].to_numpy()
    up, down, t = d["locked_up"].to_numpy(), d["locked_down"].to_numpy(), d["t"].to_numpy()
    last_day = t.max()
    n, out = len(d), []
    for i in rows:
        j = i + 1
        while j < n and j <= i + 5 and s[j] == s[i] and up[j]:
            j += 1
        if j >= n or j > i + 5 or s[j] != s[i] or o[j] <= 0:
            continue
        start = cum[j] - np.log(c[j] / o[j])  # where the buying price sits on the adjusted path
        k, sell, stuck, ret = j, False, 0, None
        while k + 1 < n and s[k + 1] == s[i]:
            sell = sell or k - j + 1 >= hold or (stop is not None and np.exp(cum[k] - start) - 1 <= -stop)
            k += 1
            if sell:
                if down[k]:
                    stuck += 1
                    continue
                ret = np.exp(cum[k - 1] + np.log(night[k]) - start) - 1
                break
        if ret is None:
            # no more prices: finished only if the share stopped trading well before the data did
            if (last_day - t[k]) / np.timedelta64(1, "D") < 20:
                continue
            ret = np.exp(cum[k] - start) - 1
        out.append((i, ret * 100 - COST, t[k], stuck))
    return pd.DataFrame(out, columns=["row", "net", "out", "stuck"]).set_index("row")


def line(x: pd.DataFrame) -> str:
    if len(x) < 30:
        return f"{len(x)} trades, too few"
    n = x["net"]
    return (f"{len(x):5d} trades | average {n.mean():+6.2f}% | typical {n.median():+6.2f}% | won {(n > 0).mean() * 100:3.0f}% | "
            f"lost 25%+ {(n <= -25).mean() * 100:4.1f}% | gained 50%+ {(n >= 50).mean() * 100:4.1f}% | could not sell at once {(x['stuck'] > 0).mean() * 100:4.1f}%")


FEATURES = ["ret5", "ret20", "ret60", "ret250", "turnover", "vol_jump", "trade_size", "upper10", "upper60", "swing", "from_high", "age", "prev", "trade_for_trade", "deliv", "deliv20", "filings30"]


def params(target: str) -> dict:
    kind = {"objective": "huber", "alpha": 5.0} if target == "net" else {"objective": "binary"}
    return kind | {"learning_rate": 0.01, "num_leaves": 15, "min_data_in_leaf": 200, "feature_fraction": 0.7, "bagging_fraction": 0.7, "bagging_freq": 1, "lambda_l2": 10, "verbosity": -1, "seed": 1}


def candidates(d: pd.DataFrame) -> pd.DataFrame:
    """One signal for each rise of 30% or more, not one for each day of it."""
    hot = d[(d["turnover"] >= 5e6) & (d["prev"] >= 5) & (d["ret20"] >= np.log(1.3))]
    keep, last = [], {}
    for i, s, age in zip(hot.index, hot["s"], hot["age"]):
        if age - last.get(s, -99) >= 20:
            keep.append(i)
            last[s] = age
    return filings(d.loc[keep].copy())


def walk(q: pd.DataFrame) -> pd.DataFrame:
    """Each year of past rises rated by models that saw only trades finished before it began."""
    q = q.copy()
    q["crash"] = (q["net"] <= -20).astype(int)
    for target in ("net", "crash"):
        q[f"p_{target}"] = np.nan
        for year in range(2022, 2027):
            tr, te = q[q["out"] < pd.Timestamp(year, 1, 1)], q["t"].dt.year == year
            y = tr["net"].clip(-40, 60) if target == "net" else tr["crash"]
            q.loc[te, f"p_{target}"] = lgb.train(params(target), lgb.Dataset(tr[FEATURES], y), 400).predict(q.loc[te, FEATURES])
    return q


def outcome(x: pd.DataFrame) -> dict:
    n = x["net"]
    return {"trades": len(x), "average": round(float(n.mean()), 1), "typical": round(float(n.median()), 1), "won": round(float((n > 0).mean() * 100)),
            "lost20": round(float((n <= -20).mean() * 100)), "gained50": round(float((n >= 50).mean() * 100), 1), "stuck": round(float((x["stuck"] > 0).mean() * 100), 1)}


def now() -> None:
    """The shares that have shot up as of the latest prices, the most dangerous first, for the dashboard."""
    d = table()
    past = candidates(d)
    past = past.join(simulate(d, past.index.to_numpy(), 20, 0.15), how="inner")
    today = d["t"].max()
    x = filings(d[(d["t"] == today) & (d["turnover"] >= 5e6) & (d["prev"] >= 5) & (d["ret20"] >= np.log(1.3))].copy())
    for target in ("net", "crash"):
        y = past["net"].clip(-40, 60) if target == "net" else (past["net"] <= -20).astype(int)
        m = lgb.train(params(target), lgb.Dataset(past[FEATURES], y), 400)
        # where today's share stands among all the past rises
        x[f"rank_{target}"] = np.searchsorted(np.sort(m.predict(past[FEATURES])), m.predict(x[FEATURES])) / len(past) * 100 if len(x) else []

    # what really happened to past rises, by kind and by how dangerous the model had rated them beforehand
    ordinary = d[(d["turnover"] >= 5e6) & (d["prev"] >= 5) & d["ret20"].notna()].sample(20000, random_state=1).index.to_numpy()
    kinds = [("Any share, any day", d.loc[np.sort(ordinary)].join(simulate(d, np.sort(ordinary), 20, 0.15), how="inner")), ("Up 30% or more", past),
             ("Up 50% or more", past[past["ret20"] >= np.log(1.5)]), ("Up 100% or more", past[past["ret20"] >= np.log(2)]), ("Trade-for-trade", past[past["trade_for_trade"] == 1]),
             ("5 or more upper limits in 10 days", past[past["upper10"] >= 5]), ("Price under Rs 20", past[past["prev"] < 20]), ("No filing in 30 days", past[past["filings30"] == 0])]
    rated = walk(past)
    rated = rated[rated["p_crash"].notna()].copy()
    rated["place"] = rated.groupby(rated["t"].dt.year)["p_crash"].rank(pct=True) * 100
    bands = [outcome(rated[(rated["place"] > lo) & (rated["place"] <= lo + 20)]) for lo in range(0, 100, 20)]

    names = json.loads(Path("state/names.json").read_text(encoding="utf-8")) if Path("state/names.json").exists() else {}
    spelled = json.loads(Path("state/nse_symbols.json").read_text(encoding="utf-8")) if Path("state/nse_symbols.json").exists() else {}
    said = pd.read_csv("data_history/announcements.csv.gz", usecols=["symbol", "at", "desc", "text"])
    said["when"] = pd.to_datetime(said["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    deals = pd.read_csv("data_history/bulk_deals.csv.gz", parse_dates=["day"])
    stocks = []
    for r in x.sort_values("rank_crash", ascending=False).itertuples():
        h = d[(d["s"] == r.s)].tail(120)
        path = r.c * np.exp(h["cum"] - h["cum"].iloc[-1])  # splits taken out, ending at today's price
        nse = spelled.get(r.s, r.s)
        flags = [f for f, on in ((f"{r.upper10:.0f} upper limits in the last 10 days", r.upper10 >= 4), ("Trade-for-trade: every purchase must be taken as delivery", r.series == "BE"),
                 ("On the exchange's list of rule-breaking companies (BZ)", r.series == "BZ"), ("Priced under Rs 20", r.c < 20), ("No filing in 30 days to explain the rise", r.filings30 == 0),
                 (f"Volume {r.vol_jump:.0f} times its usual", r.vol_jump >= 3), (f"Only {r.deliv20:.0f}% taken for delivery: mostly in-and-out trading", r.deliv20 < 35),
                 (f"Daily swing {r.swing * 100:.0f}%", r.swing >= 0.05)) if on]
        level = "avoid" if r.rank_crash >= 80 or r.series != "EQ" or r.upper10 >= 4 else "very high" if r.rank_crash >= 50 else "high"
        news = said[said["symbol"] == nse].dropna(subset=["when"]).sort_values("when", ascending=False).head(4)
        big = deals[(deals["symbol"] == nse) & (deals["day"] >= today - pd.Timedelta(days=30))].sort_values("day", ascending=False).head(8)
        stocks.append({"symbol": r.s, "name": names.get(r.s, ""), "price": round(float(r.c), 2), "day": round(float((r.c / r.prev - 1) * 100), 1), "up20": round(float(np.expm1(r.ret20) * 100)),
                       "up60": None if np.isnan(r.ret60) else round(float(np.expm1(r.ret60) * 100)), "crore": round(float(r.turnover / 1e7), 1), "series": r.series,
                       "delivery": None if np.isnan(r.deliv20) else round(float(r.deliv20)), "volume": None if np.isnan(r.vol_jump) else round(float(r.vol_jump), 1),
                       "upper10": int(r.upper10), "upper60": int(r.upper60), "danger": round(float(r.rank_crash)), "rating": round(float(r.rank_net)), "level": level, "flags": flags,
                       "band": int(min(4, r.rank_crash // 20)), "prices": [{"t": f"{t:%Y-%m-%d}", "v": round(float(v), 2)} for t, v in zip(h["t"], path)],
                       "filings": [{"at": f"{n.when:%d %b %Y}", "kind": str(n.desc), "text": str(n.text)[:240]} for n in news.itertuples()],
                       "deals": [{"day": f"{b.day:%d %b}", "client": b.client, "side": b.side, "qty": int(b.qty), "price": float(b.price)} for b in big.itertuples()]})
    out = {"asOf": f"{today:%Y-%m-%d}", "madeAt": pd.Timestamp.now().isoformat(timespec="seconds"), "kinds": [{"kind": k, **outcome(v)} for k, v in kinds], "bands": bands, "stocks": stocks}
    Path("state/pumps.json").write_text(json.dumps(out), encoding="utf-8")
    print(f"prices of {today:%d %b %Y}: {len(stocks)} shares up 30% or more in 20 sessions")
    for s in stocks:
        print(f"  {s['symbol']:12s} {s['level']:10s} danger {s['danger']:3d}  up {s['up20']}%  Rs {s['crore']} cr a day")


def main() -> None:
    d = table()
    usual = (d["turnover"] >= 5e6) & (d["prev"] >= 5)
    hot = d[usual & (d["ret20"] >= np.log(1.3))]
    # one signal for each rise, not one for each day of it
    keep, last = [], {}
    for i, s, age in zip(hot.index, hot["s"], hot["age"]):
        if age - last.get(s, -99) >= 20:
            keep.append(i)
            last[s] = age
    x = filings(d.loc[keep].copy())
    ordinary = d[usual & d["ret20"].notna()].sample(20000, random_state=1).index.to_numpy()
    print(f"prices to {d['t'].max():%d %b %Y}; {len(x):,} separate rises of 30% or more in 20 sessions", flush=True)

    for hold, stop in ((5, None), (20, None), (60, None), (20, 0.15), (60, 0.15)):
        print(f"\n=== held {hold} sessions" + (f", stop at -{stop:.0%}" if stop else "") + " ===")
        res = simulate(d, x.index.to_numpy(), hold, stop)
        q = x.join(res, how="inner")
        groups = {"any share, any day": simulate(d, np.sort(ordinary), hold, stop), "up 30%+": q, "up 50%+": q[q["ret20"] >= np.log(1.5)], "up 100%+": q[q["ret20"] >= np.log(2)],
                  "up 30%+, trade-for-trade": q[q["trade_for_trade"] == 1], "5+ upper limits in 10 days": q[q["upper10"] >= 5], "no filing in 30 days": q[q["filings30"] == 0],
                  "price under Rs 20": q[q["prev"] < 20], "low delivery (under 35%)": q[q["deliv20"] < 35]}
        for name, g in groups.items():
            print(f"  {name:28s} {line(g)}")

    # can the good and the dangerous ones be told apart beforehand?
    feats = ["ret5", "ret20", "ret60", "ret250", "turnover", "vol_jump", "trade_size", "upper10", "upper60", "swing", "from_high", "age", "prev", "trade_for_trade", "deliv", "deliv20", "filings30"]
    res = simulate(d, x.index.to_numpy(), 20, 0.15)
    q = x.join(res, how="inner")
    q["crash"] = (q["net"] <= -20).astype(int)
    for target, params in (("net", {"objective": "huber", "alpha": 5.0}), ("crash", {"objective": "binary"})):
        q[f"p_{target}"] = np.nan
        for year in range(2022, 2027):
            tr = q[q["out"] < pd.Timestamp(year, 1, 1)]
            te = q["t"].dt.year == year
            params |= {"learning_rate": 0.01, "num_leaves": 15, "min_data_in_leaf": 200, "feature_fraction": 0.7, "bagging_fraction": 0.7, "bagging_freq": 1, "lambda_l2": 10, "verbosity": -1, "seed": 1}
            m = lgb.train(params, lgb.Dataset(tr[feats], tr[target].clip(-40, 60) if target == "net" else tr[target]), 400)
            q.loc[te, f"p_{target}"] = m.predict(q.loc[te, feats])
    q = q[q["p_net"].notna()].copy()
    for label, m in (("2022-23", q["t"].dt.year < 2024), ("2024-26", q["t"].dt.year >= 2024)):
        z = q[m].copy()
        # places within each year of signals
        for col in ("p_net", "p_crash"):
            z[col] = z.groupby(z["t"].dt.year)[col].rank(pct=True)
        print(f"\n=== model, {label}, held 20 sessions with stop ===")
        print(f"  {'all candidates':28s} {line(z)}")
        print(f"  {'model likes (top fifth)':28s} {line(z[z['p_net'] > 0.8])}")
        print(f"  {'model dislikes (low fifth)':28s} {line(z[z['p_net'] <= 0.2])}")
        print(f"  {'rated most dangerous fifth':28s} {line(z[z['p_crash'] > 0.8])}")
        print(f"  {'rated safest fifth':28s} {line(z[z['p_crash'] <= 0.2])}")
    q[["t", "s", "net", "p_net", "p_crash"]].to_csv("data_history/pumps_tested.csv", index=False)


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    now() if sys.argv[1:] == ["now"] else main()
