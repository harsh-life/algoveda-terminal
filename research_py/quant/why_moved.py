"""What was behind the big risers? Every liquid stock-day with a large rise, matched to what was public before it.

ALGOVEDA_DATA=data_bhav python -m quant.why_moved
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices
from .events import FILE, kinds
from .events_deep import DEALS


def session_of(when, days):
    """The first session that could react: same day if filed before the 15:30 close, else the next one."""
    day = when.dt.normalize() + pd.to_timedelta((when.dt.hour * 60 + when.dt.minute >= 930).astype(int), unit="D")
    i = days.searchsorted(day)
    return pd.Series(np.where(i < len(days), days.values[np.minimum(i, len(days) - 1)], np.datetime64("NaT")), index=when.index)


def main():
    prices = load_prices(min_turnover=1e7)
    cal = prices[BENCH].index
    parts = []
    for sym, p in prices.items():
        if sym == BENCH:
            continue
        prev = p.c.shift()
        x = pd.DataFrame({"symbol": sym, "day": p.index, "rise": ((p.c / prev - 1) * 100).values, "gap": ((p.o / prev - 1) * 100).values,
                          "vol_before": (p.v.shift() / p.v.shift(2).rolling(20).mean()).values, "run20": ((prev / p.c.shift(21) - 1) * 100).values,
                          "off_high": ((prev / p.c.shift().rolling(252).max() - 1) * 100).values,
                          "next5": ((p.c.shift(-5) / p.o.shift(-1) - 1) * 100).values})
        liquid = ((p.c * p.v).rolling(60).median().shift(1) >= 5e7).values & (prev >= 20).values
        parts.append(x[liquid & (p.index >= "2021-01-01")])
    d = pd.concat(parts, ignore_index=True).dropna(subset=["rise"])
    f = pd.read_csv(FILE)
    f["when"] = pd.to_datetime(f["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    f = f.dropna(subset=["when"]).reset_index(drop=True)
    f["kind"] = kinds(f).fillna("Other filing")
    f["day"] = session_of(f.when, cal)
    keys = f[["symbol", "day", "kind"]].dropna().drop_duplicates()
    if DEALS.exists():
        b = pd.read_csv(DEALS, parse_dates=["day"])
        b = b[b.side.str.upper().str.startswith("B")]
        i = cal.searchsorted(b.day, side="right")  # published after the close
        nxt = pd.DataFrame({"symbol": b.symbol.values, "day": cal.values[np.minimum(i, len(cal) - 1)], "kind": "Bulk buy day before"})
        keys = pd.concat([keys, nxt]).drop_duplicates()

    big = {"rose 8%+ in a day": d.rise >= 8, "opened 4%+ higher": d.gap >= 4, "rose 15%+ in a day": d.rise >= 15}
    have = {k: set(zip(g.symbol, g.day)) for k, g in keys.groupby("kind")}
    pairs = list(zip(d.symbol, d.day))
    flag = pd.DataFrame({k: [p in s for p in pairs] for k, s in have.items()}, index=d.index)
    named = flag.drop(columns=[c for c in ("Other filing", "Bulk buy day before") if c in flag])
    print(f"{len(d):,} liquid stock days from 2021, {d.day.nunique()} sessions")
    for title, mask in big.items():
        print(f"\n=== {title}: {int(mask.sum()):,} cases ({mask.mean() * 100:.1f}% of all days, about {mask.sum() / d.day.nunique():.0f} a day) ===")
        print(f"{'what was public beforehand':28s} {'share of risers':>16s} {'share of ordinary days':>23s} {'how often it leads to such a rise':>34s}")
        for k in flag.columns:
            print(f"{k:28s} {flag[k][mask].mean() * 100:15.1f}% {flag[k].mean() * 100:22.1f}% {mask[flag[k]].mean() * 100:33.1f}%")
        print(f"{'no price-type filing at all':28s} {(~named[mask].any(axis=1)).mean() * 100:15.1f}% {(~named.any(axis=1)).mean() * 100:22.1f}%")
        up, rest = d[mask], d
        print(f"day before the rise: volume {up.vol_before.median():.2f}x usual (all days {rest.vol_before.median():.2f}x), prior 20 days {up.run20.median():+.1f}% ({rest.run20.median():+.1f}%), below 52 week high {up.off_high.median():.0f}% ({rest.off_high.median():.0f}%)")
        print(f"bought the next morning, 5 days later: {up.next5.mean() - 0.55:+.2f}% after cost, {(up.next5 > 0.55).mean() * 100:.0f}% winners")

    # the last 30 days have news headlines too
    news = Path("state/news.json")
    if news.exists():
        from_app = json.loads(news.read_text(encoding="utf-8"))
        names = json.loads(Path("state/names.json").read_text(encoding="utf-8"))
        recent = d[(d.rise >= 8) & (d.day >= d.day.max() - pd.Timedelta(days=30))]
        print(f"\n=== risers of 8%+ in the last 30 days of data: {len(recent)} ===")
        found = 0
        for r in recent.sort_values("rise", ascending=False).itertuples():
            core = names.get(r.symbol, r.symbol).replace(" Limited", "").lower()
            hits = [s["title"] for s in from_app if core in s["title"].lower() and pd.Timestamp(s["at"][:10]) <= r.day and pd.Timestamp(s["at"][:10]) >= r.day - pd.Timedelta(days=3)]
            why = [k for k in flag.columns if flag.at[r.Index, k]]
            found += bool(hits or why)
            print(f"{r.day.date()} {r.symbol:12s} +{r.rise:4.1f}%  filings: {', '.join(why) or 'none'}" + (f"  | news: {hits[0][:80]}" if hits else ""))
        print(f"with a filing or headline: {found} of {len(recent)}")


if __name__ == "__main__":
    main()
