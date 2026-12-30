"""GIFT Nifty daily futures from NSE IX's public daily files, and how they line up with Nifty.

    python -m quant.gift            download what is missing into data_history/gift_nifty.csv, then compare
"""
from __future__ import annotations

import io
import time
from pathlib import Path

import pandas as pd
import requests

OUT = Path("data_history/gift_nifty.csv")  # not data_global: the forecaster reads every file there as date,close
URL = "https://www.nseix.com/api/content/daily_report/G_T_Bhavcopy_FO_{:%d%m%y}.CSV"
FIRST = pd.Timestamp("2023-07-03")  # when SGX Nifty moved to GIFT City and became GIFT Nifty


def download() -> pd.DataFrame:
    """One file a trading day. Days already stored are not asked for again."""
    old = pd.read_csv(OUT, parse_dates=["t", "expiry"]) if OUT.exists() else pd.DataFrame(columns=["t", "o", "h", "l", "c", "v", "expiry"])
    rows, session = old.to_dict("records"), requests.Session()
    session.headers["User-Agent"] = "Mozilla/5.0 (compatible; Algoveda)"
    start = old["t"].max() + pd.Timedelta(days=1) if len(old) else FIRST
    for n, day in enumerate(pd.bdate_range(start, pd.Timestamp.today().normalize())):
        try:
            r = session.get(URL.format(day), timeout=60)
        except requests.ConnectionError:
            print(f"no connection at {day:%d %b %Y}: stopped here, run again to carry on", flush=True)
            break  # what is already fetched is kept below
        time.sleep(0.4)  # one small file at a time
        if r.status_code != 200:
            continue  # a holiday
        f = pd.read_csv(io.StringIO(r.text))
        f.columns = [c.strip() for c in f.columns]
        x = f[f["CONTRACT_D"].astype(str).str.match(r"FUTIDXNIFTY\d")].copy()
        x["expiry"] = pd.to_datetime(x["CONTRACT_D"].str[-11:], format="%d-%b-%Y")
        x = x[(x["expiry"] >= day) & (pd.to_numeric(x["CLOSE_PRIC"], errors="coerce") > 0)].sort_values("expiry")
        if len(x):  # the nearest month is the one quoted as GIFT Nifty
            k = x.iloc[0]
            rows.append({"t": day, "o": k["OPEN_PRICE"], "h": k["HIGH_PRICE"], "l": k["LOW_PRICE"], "c": k["CLOSE_PRIC"], "v": k["TRD_NO_CON"], "expiry": k["expiry"]})
        if n % 50 == 49:
            pd.DataFrame(rows).to_csv(OUT, index=False)
        if n % 100 == 0:
            print(f"{day:%b %Y}: {len(rows)} days", flush=True)
    d = pd.DataFrame(rows)
    d["t"], d["expiry"] = pd.to_datetime(d["t"]), pd.to_datetime(d["expiry"])
    for k in "ohlc":
        d[k] = pd.to_numeric(d[k], errors="coerce")
    d.to_csv(OUT, index=False)
    return d


def compare(g: pd.DataFrame) -> None:
    n = pd.read_csv("data500/NIFTY50.csv", parse_dates=["t"]).set_index("t")
    n = n[n.index >= g["t"].min()]
    x = pd.DataFrame({"prev": n["c"].shift(), "gap": (n["o"] / n["c"].shift() - 1) * 100, "day": (n["c"] / n["o"] - 1) * 100}).dropna()
    # GIFT trades past midnight: the last row dated before the Indian day is complete by 9:00
    i = g["t"].searchsorted(x.index, side="left") - 1
    last = g.iloc[i.clip(0)]
    move = (last["c"].to_numpy() / g["c"].shift().iloc[i.clip(0)].to_numpy() - 1) * 100
    # against Nifty's own close: what GIFT said after India shut. The futures premium shifts it by a near constant amount
    lead = pd.Series((last["c"].to_numpy() / x["prev"].to_numpy() - 1) * 100, index=x.index)
    lead = lead - lead.rolling(20, min_periods=5).median().shift(1)
    ok = (i >= 0) & (x.index - pd.DatetimeIndex(last["t"])).days.to_series().le(5).to_numpy()
    # the 6:30 opening price of the same morning: what GIFT says before India opens
    early = pd.Series(g.set_index("t")["o"].where(lambda o: o > 0).reindex(x.index).to_numpy() / x["prev"].to_numpy() * 100 - 100, index=x.index)
    early = early - early.rolling(20, min_periods=5).median().shift(1)
    for name, v in [("GIFT's own day change", pd.Series(move, index=x.index)), ("GIFT last price against Nifty's close", lead), ("GIFT at 6:30 against Nifty's close", early)]:
        for label, m in [("all years", ok), ("2024 on", ok & (x.index >= "2024-01-01"))]:
            a = pd.DataFrame({"v": v[m], "gap": x["gap"][m], "day": x["day"][m]}).dropna()
            a = a[(a["v"].abs() < 8) & (a["gap"].abs() < 15)]
            big = a[a["v"].abs() > 0.3]
            print(f"{name:38} {label:9} days {len(a):4} | with opening jump {a['v'].corr(a['gap']):+.2f} | with open-to-close {a['v'].corr(a['day']):+.2f}"
                  f" | when it moved 0.3%+, Nifty opened the same way {((big['v'] > 0) == (big['gap'] > 0)).mean() * 100:.0f}% of {len(big)} days")


if __name__ == "__main__":
    d = download()
    print(f"{len(d)} days of GIFT Nifty, {d['t'].min():%d %b %Y} to {d['t'].max():%d %b %Y}")
    compare(d)
