"""Yahoo sometimes has no price for a day NSE traded. Fill the missing recent days from NSE's own daily file.

python -m quant.fill_gaps [folder]     (default: ALGOVEDA_DATA, else data500)
NSE prices are scaled by (our last close / NSE's previous close), so they join a split or dividend adjusted series.
"""
from __future__ import annotations

import datetime as dt
import io
import json
import os
import sys
import urllib.request
from pathlib import Path

import pandas as pd

URL = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{:%d%m%Y}.csv"
BACK = 10  # calendar days looked at


def nse_day(day):
    try:
        req = urllib.request.Request(URL.format(day), headers={"User-Agent": "Mozilla/5.0"})
        d = pd.read_csv(io.BytesIO(urllib.request.urlopen(req, timeout=40).read()), skipinitialspace=True)
    except Exception:
        return None  # holiday, or not published yet
    d.columns = [c.strip() for c in d.columns]
    # asked for a holiday, NSE answers with the previous day's file, so trust the date written inside
    if str(d["DATE1"].iloc[0]).strip() != day.strftime("%d-%b-%Y"):
        return None
    d = d[d["SERIES"].astype(str).str.strip().isin(["EQ", "BE", "BZ"])]
    d.index = d["SYMBOL"].str.strip()
    return d[~d.index.duplicated()]


def main():
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("ALGOVEDA_DATA", "data500"))
    today = dt.date.today()
    days = {}
    for back in range(BACK, -1, -1):
        day = today - dt.timedelta(days=back)
        if day.weekday() < 5:
            got = nse_day(day)
            if got is not None:
                days[day.isoformat()] = got
    if not days:
        raise SystemExit("no NSE daily file could be read")
    spelled = Path("state/nse_symbols.json")
    odd = json.loads(spelled.read_text()) if spelled.exists() else {}
    files = [f for f in folder.glob("*.csv") if f.stem != "NIFTY50"]
    gold = Path("data_history/GOLDBEES.csv")
    added, touched = 0, 0
    for f in files + ([gold] if gold.exists() else []):
        x = pd.read_csv(f)
        symbol = odd.get(f.stem, f.stem)
        have = set(x["t"])
        new = False
        for day, nse in days.items():
            if day in have or symbol not in nse.index or day < x["t"].iloc[0]:
                continue
            before = x[x["t"] < day]
            r = nse.loc[symbol]
            prev = float(r["PREV_CLOSE"])
            if before.empty or prev <= 0:
                continue
            # joining across a long break would hide a split or a suspension
            if (dt.date.fromisoformat(day) - dt.date.fromisoformat(before["t"].iloc[-1])).days > 5:
                continue
            k = before["c"].iloc[-1] / prev
            row = {"t": day, "o": float(r["OPEN_PRICE"]) * k, "h": float(r["HIGH_PRICE"]) * k, "l": float(r["LOW_PRICE"]) * k,
                   "c": float(r["CLOSE_PRICE"]) * k, "v": float(r["TTL_TRD_QNTY"])}
            x = pd.concat([x, pd.DataFrame([row])], ignore_index=True).sort_values("t")
            added += 1
            new = True
        if new:
            x.to_csv(f, index=False)
            touched += 1
    print(f"NSE files read for {', '.join(sorted(days))}; added {added} missing days to {touched} of {len(files) + 1} files")


if __name__ == "__main__":
    main()
