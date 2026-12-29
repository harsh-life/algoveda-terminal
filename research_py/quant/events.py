"""Does buying after an NSE filing make money? Each filing is bought at the first open after it was published.

ALGOVEDA_DATA=data_bhav python -m quant.events
Filings are fetched once into data_history/announcements.csv.gz. Kinds are judged on 2021-23 and checked from 2024.
"""
from __future__ import annotations

import datetime as dt
import json
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices

FILE = Path("data_history/announcements.csv.gz")
URL = "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date={:%d-%m-%Y}&to_date={:%d-%m-%Y}"
HEADERS = {"User-Agent": "Mozilla/5.0", "Accept": "application/json", "Referer": "https://www.nseindia.in/"}


def fetch(update=False):
    old = pd.read_csv(FILE) if FILE.exists() else None
    if old is not None and not update:
        return old
    rows, start = [], dt.date(2021, 1, 1)
    if old is not None:
        start = pd.to_datetime(old["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce").max().date() - dt.timedelta(days=3)
    while start <= dt.date.today():
        end = start + dt.timedelta(days=6)
        for attempt in range(4):
            try:
                got = json.load(urllib.request.urlopen(urllib.request.Request(URL.format(start, end), headers=HEADERS), timeout=40))
                rows += [(a["symbol"], a["an_dt"], a.get("desc") or "", (a.get("attchmntText") or "")[:200]) for a in got]
                break
            except Exception:
                time.sleep(4 * (attempt + 1))
        else:
            if old is not None:
                raise RuntimeError(f"NSE filings for the week of {start} could not be read")
            print(f"  week of {start} failed", flush=True)
        start = end + dt.timedelta(days=1)
        if start.month % 3 == 1 and start.day <= 7:
            print(f"  fetched to {start}: {len(rows):,}", flush=True)
        time.sleep(0.3)
    x = pd.DataFrame(rows, columns=["symbol", "at", "desc", "text"])
    if old is not None:
        x = pd.concat([old, x]).fillna("").drop_duplicates(["symbol", "at", "desc"])
    x.to_csv(FILE, index=False)
    return x


def kinds(x):
    both = (x.desc + " " + x.text.fillna("")).str.lower()
    d = x.desc.str.lower()
    pick = [
        ("Order win", both.str.contains(r"bagging|receiving of orders|letter of award|letter of intent|order worth|order valued|new order", regex=True)),
        ("Results", d.str.contains("financial result") | (d.str.contains("outcome of board") & both.str.contains("result"))),
        ("Acquisition or merger", d.str.contains("acquisition|amalgamation|merger|scheme of arrangement", regex=True)),
        ("Buyback", d.str.contains("buy ?back", regex=True)),
        ("Bonus or split", d.str.contains("bonus|split", regex=True)),
        ("Credit rating", d.str.contains("credit rating")),
        ("Approval or launch", both.str.contains(r"usfda|regulatory approval|product launch|commissioning", regex=True)),
        ("Press release", d.str.contains("press release")),
    ]
    out = pd.Series(None, index=x.index, dtype=object)
    for name, mask in reversed(pick):
        out[mask] = name
    return out


def main():
    x = fetch()
    print(f"{len(x):,} filings, {x['at'].iloc[0] if len(x) else ''} onwards", flush=True)
    x["kind"] = kinds(x)
    x["when"] = pd.to_datetime(x["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    x = x.dropna(subset=["kind", "when"])
    prices = load_prices(min_turnover=1e7)
    nifty = prices[BENCH]
    ndays = nifty.index
    rows = []
    for sym, g in x.groupby("symbol"):
        p = prices.get(sym)
        if p is None:
            continue
        liquid = ((p.c * p.v).rolling(60).median().shift(1) >= 5e7).values
        o, c, days = p.o.values, p.c.values, p.index
        for r in g.itertuples():
            day = r.when.normalize()
            # filed before 09:00: tradable at that day's open; otherwise the next session's
            i = days.searchsorted(day) if r.when.hour < 9 else days.searchsorted(day, side="right")
            if i < 1 or i + 20 >= len(days) or not liquid[i] or (days[i] - day).days > 5:
                continue
            j = ndays.searchsorted(days[i])
            if j + 20 >= len(ndays):
                continue
            row = {"kind": r.kind, "symbol": sym, "day": days[i], "gap": (o[i] / c[i - 1] - 1) * 100}
            for h in (1, 5, 20):
                row[f"r{h}"] = (c[i + h - 1] / o[i] - 1) * 100
                row[f"x{h}"] = row[f"r{h}"] - (nifty.c.iloc[j + h - 1] / nifty.o.iloc[j] - 1) * 100
            rows.append(row)
    e = pd.DataFrame(rows).drop_duplicates(["kind", "symbol", "day"])
    print(f"{len(e):,} filings on liquid stocks with prices, {e.day.min().date()} to {e.day.max().date()}")
    print("\nAverage return after cost, buying the first open after the filing (1 day: 0.3% cost; 5 and 20 days: 0.55%)")
    print(f"{'kind':24s} {'period':8s} {'cases':>6s} {'open gap':>9s} {'same day':>9s} {'5 days':>8s} {'20 days':>8s} {'20d above index':>16s} {'20d winners':>12s}")
    for kind, g in e.groupby("kind"):
        for label, part in (("2021-23", g[g.day < "2024-01-01"]), ("2024 on", g[g.day >= "2024-01-01"])):
            if len(part) < 30:
                continue
            print(f"{kind:24s} {label:8s} {len(part):6d} {part.gap.mean():8.2f}% {part.r1.mean() - 0.3:8.2f}% {part.r5.mean() - 0.55:7.2f}% {part.r20.mean() - 0.55:7.2f}% {part.x20.mean():15.2f}% {(part.r20 > 0.55).mean() * 100:11.0f}%")
    print("\nOnly when the stock also opened 2% to 8% up on the filing:")
    for kind, g in e[(e.gap >= 2) & (e.gap < 8)].groupby("kind"):
        for label, part in (("2021-23", g[g.day < "2024-01-01"]), ("2024 on", g[g.day >= "2024-01-01"])):
            if len(part) >= 30:
                print(f"{kind:24s} {label:8s} {len(part):6d} same day {part.r1.mean() - 0.3:6.2f}%  5 days {part.r5.mean() - 0.55:6.2f}%  20 days {part.r20.mean() - 0.55:6.2f}%  above index {part.x20.mean():6.2f}%")
    e.to_csv("data_history/events.csv", index=False)


if __name__ == "__main__":
    main()
