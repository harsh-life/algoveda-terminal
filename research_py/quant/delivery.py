"""Delivery quantity and trade counts per stock per day, from NSE's full bhavcopy, for every date in bhav/.

python -m quant.delivery   (writes data_history/delivery.csv.gz, safe to re-run)
"""
from __future__ import annotations

import glob
import io
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import pandas as pd

OUT = Path("data_history/delivery.csv.gz")
URL = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{:%d%m%Y}.csv"


def one(day):
    for attempt in range(3):
        try:
            req = urllib.request.Request(URL.format(day), headers={"User-Agent": "Mozilla/5.0"})
            d = pd.read_csv(io.BytesIO(urllib.request.urlopen(req, timeout=30).read()), skipinitialspace=True)
            d.columns = [c.strip() for c in d.columns]
            d = d[d["SERIES"].astype(str).str.strip().isin(["EQ", "BE", "BZ"])]
            return pd.DataFrame({"t": day.strftime("%Y-%m-%d"), "symbol": d["SYMBOL"].str.strip(),
                                 "trades": pd.to_numeric(d["NO_OF_TRADES"], errors="coerce"),
                                 "qty": pd.to_numeric(d["TTL_TRD_QNTY"], errors="coerce"),
                                 "deliv": pd.to_numeric(d["DELIV_PER"], errors="coerce")})
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(3 * (attempt + 1))
        except Exception:
            time.sleep(3 * (attempt + 1))
    return None


def main():
    days = sorted({datetime.strptime(re.search(r"cm(\d{2}[A-Za-z]{3}\d{4})bhav", f).group(1).title(), "%d%b%Y") for f in glob.glob("bhav/cm*.csv")})
    old = pd.read_csv(OUT) if OUT.exists() else None
    have = set(old["t"]) if old is not None else set()
    todo = [d for d in days if d.strftime("%Y-%m-%d") not in have]
    print(f"{len(todo)} of {len(days)} days to fetch", flush=True)
    parts = [] if old is None else [old]
    got = 0
    with ThreadPoolExecutor(4) as pool:
        for i, d in enumerate(pool.map(one, todo), 1):
            if d is not None:
                parts.append(d)
                got += 1
            if i % 200 == 0:
                print(f"  {i}/{len(todo)}, {got} found", flush=True)
    # written beside and then swapped in, so another program reading the file never sees half of it
    part = OUT.with_name("delivery.part.csv.gz")
    pd.concat(parts, ignore_index=True).to_csv(part, index=False)
    part.replace(OUT)
    print(f"done: {got} new days, {len(todo) - got} not available")


if __name__ == "__main__":
    main()
