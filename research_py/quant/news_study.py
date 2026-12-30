"""What a share did after each kind of company filing and price pattern, against the middle share of the same days.

    python -m quant.news_study
"""
from __future__ import annotations

import re
import warnings

import numpy as np
import pandas as pd

from .pumps import table

ORDER = r"bagging|receiving of orders|letter of award|letter of intent|letter of acceptance|work order|purchase order|order worth|new order"
L1 = r"\bl[- ]?1\b|lowest bidder"
KINDS = {
    "auditor resigned": r"resignation of (?:the )?(?:statutory )?auditor|auditors? (?:has |have )?resigned",
    "a director or officer resigned": r"resignation",
    "shares pledged": r"pledge",
    "warrants or preferential issue": r"warrant|preferential",
    "fund raising": r"fund rais|raising of funds|qualified institution|rights issue",
    "tax demand, penalty or show cause": r"demand order|penalty|show cause",
    "exchange asked about price or volume": r"spurt in volume|movement in price|clarification sought",
    "credit rating": r"credit rating",
    "buyback": r"buy ?back",
    "bonus or split": r"\bbonus\b|sub-division|stock split",
    "results": r"financial result",
    "press release": r"press release",
}


def prices() -> pd.DataFrame:
    u = table().sort_values(["s", "t"]).reset_index(drop=True)
    g = u.groupby("s")
    for k in (1, 5, 20):
        f = np.expm1(g["cum"].shift(-k) - u["cum"]) * 100
        u[f"f{k}"] = f - f.groupby(u["t"]).transform("median")
    u["day"] = np.expm1(u["r"]) * 100
    u["rel"] = u["day"] - u.groupby("t")["day"].transform("median")
    u["gap"] = (u["night"] - 1) * 100
    u["held"] = (u["c"] / u["o"] - 1) * 100
    u["before5"] = np.expm1(u["cum"] - g["cum"].shift(1) * 0 - g["cum"].shift(6)) * 100 - u["day"]
    u["spike"] = u["value"] / g["value"].transform(lambda v: v.rolling(20, min_periods=5).mean().shift(1))
    low = g["cum"].transform(lambda v: v.rolling(250, min_periods=120).min().shift(1))
    u["new_low"] = u["cum"] < low
    return u


def filings(days: np.ndarray) -> pd.DataFrame:
    """Each filing with the first session in which it could be traded."""
    a = pd.read_csv("data_history/announcements.csv.gz").fillna("")
    at = pd.to_datetime(a["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    a = a[at.notna()].copy()
    at = at[at.notna()]
    date = at.dt.normalize().to_numpy("datetime64[ns]")
    late = (at.dt.hour * 60 + at.dt.minute >= 15 * 60 + 25).to_numpy()
    i = np.where(late, np.searchsorted(days, date, side="right"), np.searchsorted(days, date))
    ok = i < len(days)
    a, i, date, at = a[ok], i[ok], date[ok], at[ok]
    a["t"], a["at"] = days[i], at
    a = a[(a["t"].to_numpy() - date) <= np.timedelta64(5, "D")].copy()
    a["s"] = a["symbol"].str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    a["words"] = (a["desc"] + " " + a["text"]).str.lower()
    return a


def line(name: str, x: pd.DataFrame) -> None:
    if len(x) < 40:
        return
    out = f"{name:58s} {len(x):7,d} |"
    for y in (x[x.t.dt.year < 2024], x[x.t.dt.year >= 2024]):
        daily = y.groupby("t")["f5"].mean()
        t = daily.mean() / daily.std() * np.sqrt(len(daily)) if len(daily) > 10 else np.nan
        out += f" day {y.rel.mean():+5.2f} open {y.gap.mean():+5.2f} then 1d {y.f1.mean():+5.2f} 5d {y.f5.mean():+5.2f} (t {t:+4.1f}) 20d {y.f20.mean():+5.2f} |"
    print(out, flush=True)


def main() -> None:
    u = prices()
    days = np.sort(u["t"].unique())
    a = filings(days)
    liquid = u[(u["turnover"] >= 1e7) & (u["t"] >= "2021-06-01") & (u["day"].abs() < 25)]
    join = lambda x: x.drop_duplicates(["s", "t"]).merge(liquid, on=["s", "t"], how="inner")
    print("returns in % over the middle share; 'day' is the first session the news could be traded, 'then' is from that close")
    print("each row: 2021-23 | 2024-26\n")
    line("any share, any day", liquid)

    o = a[a.words.str.contains(ORDER, regex=True) & ~a.words.str.contains(L1, regex=True)].drop_duplicates(["s", "t"])
    l1 = a[a.words.str.contains(L1, regex=True)].drop_duplicates(["s", "t"])
    seen = {s: np.sort(v.to_numpy()) for s, v in l1.groupby("s")["t"]}
    known = [s in seen and bool(((seen[s] < t) & (seen[s] >= t - np.timedelta64(150, "D"))).any()) for s, t in zip(o.s, o.t.to_numpy())]
    o = o.assign(known=known)
    # the size of the order against what the share trades in a day
    def crore(w: str) -> float:
        m = re.search(r"(?:rs\.?|inr|₹|&#8377;)\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr\b)", w)
        return float(m.group(1).replace(",", "") or 0) if m else np.nan
    o["crore"] = o.words.map(crore)
    e = join(o[["s", "t", "known", "crore", "at"]])
    e["size"] = e["crore"] * 1e7 / e["turnover"]
    print("\nORDERS")
    line("any order or letter of award", e)
    line("  lowest-bidder (L1) notice", join(l1[["s", "t"]]))
    line("  order after an L1 notice from the same company", e[e.known])
    line("  order with no earlier L1 notice", e[~e.known])
    line("  order worth over 5 days' trading", e[e["size"] > 5])
    line("  order worth under 1 day's trading", e[e["size"] < 1])
    line("  share already up 10%+ in the 5 days before", e[e.before5 >= 10])
    line("  share down 5%+ in the 5 days before", e[e.before5 <= -5])
    line("  share 40%+ below its year high", e[e.from_high <= np.log(0.6)])
    line("  share within 10% of its year high", e[e.from_high >= np.log(0.9)])
    line("  opened 4%+ up on it", e[e.gap >= 4])
    line("  opened up but fell 2%+ against the market", e[(e.gap > 0.5) & (e.rel <= -2)])
    line("  filed during market hours", e[(e["at"].dt.hour * 60 + e["at"].dt.minute).between(555, 924)])

    print("\nOTHER FILINGS")
    for name, pattern in KINDS.items():
        line(name, join(a[a.words.str.contains(pattern, regex=True)][["s", "t"]]))

    print("\nPRICE AND TRADING PATTERNS (no filing needed)")
    x = liquid
    deliv = x["deliv"] < 15
    line("new one-year low", x[x.new_low])
    line("  new low on 5x usual trading", x[x.new_low & (x.spike >= 5)])
    line("  new low on usual trading or less", x[x.new_low & (x.spike <= 1)])
    line("5x trading, price within 2%, under 15% delivered", x[(x.spike >= 5) & (x.day.abs() < 2) & deliv])
    line("5x trading, price within 2%, over 50% delivered", x[(x.spike >= 5) & (x.day.abs() < 2) & (x.deliv > 50)])
    line("up 5%+, under 15% delivered", x[(x.day >= 5) & deliv])
    line("up 5%+, over 50% delivered", x[(x.day >= 5) & (x.deliv > 50)])
    line("down 5%+, over 50% delivered", x[(x.day <= -5) & (x.deliv > 50)])
    line("opened 4%+ up", x[x.gap >= 4])
    line("opened 4%+ down", x[x.gap <= -4])

    print("\nWHEN THE MONEY IS MADE (middle of each day's liquid shares, % a day: opening jump / open to close)")
    d = liquid.groupby("t")[["gap", "held"]].median()
    for label, y in (("2021-23", d[d.index.year < 2024]), ("2024-26", d[d.index.year >= 2024])):
        print(f"  {label}: {y.gap.mean():+.3f} / {y.held.mean():+.3f}")

    print("\nMCLOUD filings on this contract and what followed")
    m = a[(a.s == "MCLOUD") & a.words.str.contains("bank of maharashtra")].drop_duplicates("t").merge(u[u.s == "MCLOUD"], on=["s", "t"])
    print(m[["t", "c", "gap", "day", "rel", "f1", "f5", "f20"]].round(2).to_string(index=False))


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    main()
