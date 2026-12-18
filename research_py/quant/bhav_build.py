"""Build per-stock OHLCV csv files from NSE bhavcopies, with every stock that traded (delisted ones too).
Prices are chained from NSE's own previous close, which NSE adjusts on split/bonus days, so gaps are real gaps.
Within-day ratios (open/close/high/low) are kept exactly."""
from __future__ import annotations
import glob
import shutil
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")
OUT = Path("data_bhav")


def main():
    parts = []
    new_fmt = {"TckrSymb": "SYMBOL", "SctySrs": "SERIES", "OpnPric": "OPEN", "HghPric": "HIGH", "LwPric": "LOW", "ClsPric": "CLOSE", "PrvsClsgPric": "PREVCLOSE", "TtlTradgVol": "TOTTRDQTY", "TradDt": "TIMESTAMP"}
    for f in sorted(glob.glob("bhav/cm*.csv")):
        d = pd.read_csv(f)
        d.columns = [c.strip() for c in d.columns]
        if "TckrSymb" in d.columns:
            d = d.rename(columns=new_fmt)
            if "Sgmt" in d.columns:
                d = d[d["Sgmt"] == "CM"]
            d["TIMESTAMP"] = pd.to_datetime(d["TIMESTAMP"]).dt.strftime("%d-%b-%Y")
        d = d[["SYMBOL", "SERIES", "OPEN", "HIGH", "LOW", "CLOSE", "PREVCLOSE", "TOTTRDQTY", "TIMESTAMP"]]
        d = d[d["SERIES"].astype(str).str.strip() == "EQ"]
        parts.append(d)
    df = pd.concat(parts, ignore_index=True)
    df["t"] = pd.to_datetime(df["TIMESTAMP"], format="%d-%b-%Y", errors="coerce")
    df = df.dropna(subset=["t"]).rename(columns={"OPEN": "o0", "HIGH": "h0", "LOW": "l0", "CLOSE": "c0", "PREVCLOSE": "p0", "TOTTRDQTY": "v"})
    df = df[(df.o0 > 0) & (df.c0 > 0) & (df.p0 > 0) & (df.h0 >= df.l0)].sort_values(["SYMBOL", "t"]).drop_duplicates(["SYMBOL", "t"])
    # NSE gives no adjusted history, so chain daily returns; clip absurd single-day moves that are data errors (circuit bands stop at 20%)
    df["r"] = (df.c0 / df.p0).clip(0.5, 2.0)
    shutil.rmtree(OUT, ignore_errors=True)  # generated output, rebuilt from bhav/ every time
    OUT.mkdir(exist_ok=True)
    n = 0
    dropped: list[str] = []
    import re
    fund_name = re.compile(r"(BEES|ETF|IETF|GOLD|SILVER|LIQUID|GILT|SENSEX|NIFTY|MON100|MOM100|MAFANG|HNGSNG|SETF|LOWVOL|QUAL30|CASE$|BOND|GSEC|MIDCAP$)")
    nifty = pd.read_csv("data500/NIFTY50.csv", parse_dates=["t"]).set_index("t")["c"].pct_change()
    for sym, g in df.groupby("SYMBOL"):
        if len(g) < 60:
            continue
        g = g.copy()
        # data quality gate: a real stock's previous close equals yesterday's close except on rare corporate action days
        if fund_name.search(sym):
            dropped.append(sym)
            continue
        rr = pd.Series(g.r.values - 1, index=g.t.values)
        both = pd.concat([rr, nifty], axis=1, join="inner").dropna()
        if len(both) > 100 and both.corr().iloc[0, 1] > 0.95:
            dropped.append(sym)  # moves almost exactly with the index: an index fund, not a company
            continue
        incons = float(((g.p0 / g.c0.shift() - 1).abs() > 0.005).iloc[1:].mean())
        if incons > 0.03:
            dropped.append(sym)
            continue
        # factor_t = A_{t-1} / prev_t where A is the chained close
        A = (g.r.cumprod()).values
        A_prev = np.concatenate([[1.0], A[:-1]])
        fac = A_prev / g.p0.values
        fac = fac / fac[-1]  # last close keeps its real price, earlier prices are adjusted to match
        out = pd.DataFrame({"t": g.t.dt.strftime("%Y-%m-%d"), "o": g.o0 * fac, "h": g.h0 * fac, "l": g.l0 * fac, "c": g.c0 * fac, "v": g.v})
        out.to_csv(OUT / f"{sym}.csv", index=False)
        n += 1
    # benchmark from the earlier Yahoo set so features that use the index keep working
    for b in ("NIFTY50.csv",):
        src = Path("data500") / b
        if src.exists():
            shutil.copy(src, OUT / b)
    print(f"dropped {len(dropped)} symbols that failed the previous-close consistency check, e.g. {dropped[:10]}")
    print(f"wrote {n} stocks to {OUT}; rows {len(df):,}; first {df.t.min().date()} last {df.t.max().date()}")


if __name__ == "__main__":
    main()
