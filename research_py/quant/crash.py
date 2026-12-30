"""How likely is a fall of 15% or more within five days? Trained on every NSE share since 2019.

    python -m quant.crash          train on everything known and write state/crash.json
    python -m quant.crash study    which warning signs matter, and whether adding them helps (each year from earlier ones)
    python -m quant.crash check    how the lists written earlier turned out

A second model rates a fall to -8% or worse on the very next day. A third rates which shares will trail the middle share
over five days; its worst tenth is tagged "avoid for now". Each list is kept in state/crash_record.csv.

The riskiest third are not newly bought by the momentum tests. It rates the danger; it cannot say which day.
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from .pumps import table

OUT, RECORD = Path("state/crash.json"), Path("state/crash_record.csv")
BASE = ["m5", "m20", "m60", "m125", "m250", "vol20", "worst20", "worst60", "turn20", "spike", "range20", "deliv", "dl20", "size", "per_trade", "high250"]
NEW = {"heavy selling": ["sold_hard"], "money raised": ["raising"], "trading-house churn": ["churn"]}


def build() -> pd.DataFrame:
    d = table().sort_values(["s", "t"]).reset_index(drop=True)
    g = d.groupby("s")

    def roll(col, n, how):
        return getattr(g[col].rolling(n, min_periods=max(3, n // 4)), how)().reset_index(level=0, drop=True)

    d["cum"] = g["r"].cumsum()
    for n in (5, 20, 60, 125, 250):
        d[f"m{n}"] = d["cum"] - g["cum"].shift(n)
    d["vol20"], d["worst20"], d["worst60"] = roll("r", 20, "std"), roll("r", 20, "min"), roll("r", 60, "min")
    d["turn20"] = roll("turnover", 20, "mean")
    d["spike"] = d["turnover"] / d["turn20"]
    d["range"] = (d["h"] - d["l"]) / d["c"]
    d["range20"] = roll("range", 20, "mean")
    d["dl20"] = roll("deliv", 20, "mean")
    d["size"] = np.log1p(d["value"] / d["qty"])
    d["per_trade"] = np.log1p(d["value"] / d["n"].clip(lower=1))
    d["high250"] = d["cum"] - roll("cum", 250, "max")
    # a sharp fall on unusual volume, the worst of the last ten days
    d["hit"] = d["r"] * d["spike"].clip(upper=10)
    d["sold_hard"] = roll("hit", 10, "min")

    day = lambda s: pd.to_datetime(s).astype("datetime64[ns]")
    d["t"] = day(d["t"])
    a = pd.read_csv("data_history/announcements.csv.gz", usecols=["symbol", "at", "desc", "text"])
    words = a["desc"].astype(str) + " " + a["text"].astype(str)
    a = a[words.str.contains(r"preferential|convertible warrant|qualified institution", case=False, regex=True)]
    a = a.assign(t=day(pd.to_datetime(a["at"], format="mixed", dayfirst=True).dt.normalize()), s=a["symbol"])
    deals = pd.read_csv("data_history/bulk_deals.csv.gz", usecols=["day", "symbol", "client", "side"])
    both = deals.groupby(["symbol", "day", "client"])["side"].nunique()
    churn = both[both > 1].reset_index()[["symbol", "day"]].drop_duplicates()
    churn = churn.assign(t=day(churn["day"]), s=churn["symbol"])
    for name, events, window in (("raising", a, 45), ("churn", churn, 365)):
        daily = events.groupby(["s", "t"]).size().rename("n").reset_index().sort_values("t")
        daily["total"] = daily.groupby("s")["n"].cumsum().astype(float)
        upto = lambda at: pd.merge_asof(at.sort_values("t"), daily[["s", "t", "total"]], on="t", by="s").set_index("row")["total"].fillna(0)
        now = d[["s", "t"]].assign(row=d.index)
        d[name] = upto(now) - upto(now.assign(t=now["t"] - pd.Timedelta(days=window)))

    low = np.log(pd.concat([g["l"].shift(-k) / g["prev"].shift(-k) for k in range(1, 6)], axis=1).clip(0.5, 1.5)).to_numpy()
    ahead = np.column_stack([g["r"].shift(-k).to_numpy() for k in range(1, 6)])
    before = np.column_stack([np.zeros(len(d)), np.cumsum(np.nan_to_num(ahead), axis=1)[:, :4]])
    d["fall"] = np.expm1(np.nanmin(before + low, axis=1)) * 100
    d["end"] = g["t"].shift(-5)
    d["n_t"] = g["t"].shift(-1)
    d["n_low"] = g["l"].shift(-1) / g["prev"].shift(-1) - 1
    d["f20"] = np.expm1(g["cum"].shift(-20) - d["cum"]) * 100
    u = d[(d["turnover"] >= 1e7) & (d["prev"] >= 20) & (d["series"] == "EQ")].copy()
    u["crash"] = (u["fall"] <= -15).astype(float)
    return u


def train(x: pd.DataFrame, cols: list[str], label: str = "crash") -> lgb.Booster:
    return lgb.train(dict(objective="binary", learning_rate=0.02, num_leaves=31, min_data_in_leaf=2000, feature_fraction=0.7, lambda_l2=10, verbosity=-1),
                     lgb.Dataset(x[cols], x[label]), 400)


def study(u: pd.DataFrame) -> None:
    x = u[u["end"].notna()]
    base = x["crash"].mean()
    print(f"a fall of 15%+ within 5 days follows {base * 100:.1f}% of all cases. After each sign:")
    for name, m in (("up 150%+ in a year", x.m250 > np.log(2.5)), ("7%+ down on 2x volume in the last 10 days", x.sold_hard <= np.log(0.93) * 2),
                    ("delivery 35% or less", x.dl20 <= 35), ("raising money, filed in the last 45 days", x.raising > 0),
                    ("same house bought and sold in bulk, last year", x.churn > 0), ("swings over 6% a day", x.range20 > 0.06),
                    ("up 150%+ and low delivery", (x.m250 > np.log(2.5)) & (x.dl20 <= 35))):
        print(f"  {name:48s} {x[m].crash.mean() * 100:5.1f}%  ({x[m].crash.mean() / base:.1f}x, {m.sum():,} cases)")
    print("\nrated only from earlier years (2022-26): crashes among the riskiest tenth / third; share of all crashes the third holds")
    sets = {"as before": BASE, **{f"+ {k}": BASE + v for k, v in NEW.items()}, "+ all three": BASE + [c for v in NEW.values() for c in v]}
    for name, cols in sets.items():
        p = pd.Series(np.nan, index=x.index)
        for year in (2022, 2023, 2024, 2025, 2026):
            te = x["t"].dt.year == year
            p[te] = train(x[x["end"] < f"{year}-01-01"], cols).predict(x.loc[te, cols])
        q = x[p.notna()]
        rank = p[p.notna()].groupby(q["t"]).rank(pct=True)
        third = rank > 0.67
        print(f"  {name:24s} {q[rank > 0.9].crash.mean() * 100:5.2f}% / {q[third].crash.mean() * 100:5.2f}% | {q[third].crash.sum() / q.crash.sum() * 100:.0f}%", flush=True)


def write(u: pd.DataFrame) -> None:
    cols = BASE + [c for v in NEW.values() for c in v]
    m = train(u[u["end"].notna()], cols)
    # the next-day model also reads the day's shape and the whole market's: see anomalies.py
    from .anomalies import EXTRA, enrich
    u = enrich(u)
    last = u[u["t"] == u["t"].max()]
    rank = pd.Series(m.predict(last[cols]), index=last.index).rank(pct=True)
    wide = cols + [c for c in EXTRA if c not in cols]
    # a fall deeper than 25% in a day is a split the file does not adjust
    soon = u[((u["n_t"] - u["t"]).dt.days <= 5) & (u["n_low"] > -0.25)]
    soon = soon.assign(big=(soon["n_low"] <= -0.08).astype(float))
    nxt = pd.Series(train(soon, wide, "big").predict(last[wide]), index=last.index)
    # which shares will trail the middle one over five days: only the worst tenth is used, as a warning (news_train.py)
    ahead = np.expm1(u.groupby("s")["cum"].shift(-5) - u["cum"]) * 100
    rel = (ahead - ahead.groupby(u["t"]).transform("median")).where((u["end"] - u["t"]).dt.days <= 12)
    known = u.assign(beat=(rel > 0).astype(float))[rel.notna() & (rel.abs() < 60) & (u["t"] >= "2021-06-01")]
    beats = pd.Series(train(known, wide, "beat").predict(last[wide]), index=last.index).rank(pct=True)
    avoid = last.loc[beats <= 0.1, "s"]
    day = str(last["t"].iloc[0].date())
    OUT.write_text(json.dumps({"asOf": day, "avoid": sorted(avoid), "third": sorted(last[rank > 0.67]["s"]), "tenth": sorted(last[rank > 0.9]["s"]), "next": last.loc[nxt.nlargest(20).index, "s"].tolist()}))
    old = pd.read_csv(RECORD, dtype=str) if RECORD.exists() else pd.DataFrame(columns=["day", "list", "symbol"])
    new = [("next day", s) for s in last.loc[nxt.nlargest(20).index, "s"]] + [("five days", s) for s in last.loc[rank.nlargest(30).index, "s"]] + [("avoid", s) for s in avoid]
    written = set(old.loc[old["day"] == day, "list"])
    new = [(k, s) for k, s in new if k not in written]
    if new:
        pd.concat([old, pd.DataFrame([{"day": day, "list": k, "symbol": s} for k, s in new])]).to_csv(RECORD, index=False)
    print(f"crash risk written for {last['t'].iloc[0]:%d %b}: {(rank > 0.67).sum()} shares in the riskiest third", flush=True)


def check(u: pd.DataFrame) -> None:
    """Each written list against what then happened, beside every share of the same day."""
    log = pd.read_csv(RECORD, parse_dates=["day"])
    for (day, name), part in log.groupby(["day", "list"]):
        rows = u[u["t"] == day]
        if name == "avoid":
            later = (np.expm1(u.groupby("s")["cum"].shift(-5) - u["cum"]) * 100)[u["t"] == day]
            later.index = rows["s"]
            later = later.dropna()
            mine = later[later.index.isin(part["symbol"])]
            if mine.empty:
                print(f"{day:%d %b} {name}: not finished yet")
                continue
            print(f"{day:%d %b} {name}: {len(mine)} shares made {mine.mean():+.2f}% in 5 days, all shares {later.mean():+.2f}%")
            continue
        col, hit, done = ("n_low", -0.08, rows["n_low"].notna()) if name == "next day" else ("fall", -15, rows["end"].notna())
        mine = rows[done & rows["s"].isin(part["symbol"])]
        if mine.empty:
            print(f"{day:%d %b} {name}: not finished yet")
        else:
            print(f"{day:%d %b} {name}: {(mine[col] <= hit).sum()} of {len(mine)} fell that far ({(mine[col] <= hit).mean() * 100:.0f}%), all shares {(rows[done][col] <= hit).mean() * 100:.1f}%")


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    u = build()
    {"study": study, "check": check}.get(sys.argv[1] if len(sys.argv) > 1 else "", write)(u)
