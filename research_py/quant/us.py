"""US market figures for the website: S&P 500 shares, popular funds, indices and a test of the momentum rule.

Writes state/us.json (repo root: python -m quant.us). Prices from Yahoo Finance, company list from the
public "s-and-p-500-companies" dataset. Symbols carry "US:" so they never mix with Indian ones.
"""
from __future__ import annotations

import datetime as dt
import io
import json
import urllib.request
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import yfinance as yf

warnings.filterwarnings("ignore")
OUT = Path("state/us.json")
LIST = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
INDICES = {"S&P 500": "^GSPC", "Nasdaq": "^IXIC", "Dow Jones": "^DJI", "Small companies (Russell 2000)": "^RUT", "Fear index (VIX)": "^VIX", "10 year government yield %": "^TNX", "Rupees to the dollar": "INR=X", "Gold, $ an ounce": "GC=F", "Oil (WTI), $": "CL=F"}
SECTORS = {"XLK": "Technology", "XLF": "Finance", "XLV": "Health care", "XLY": "Consumer spending", "XLP": "Everyday goods", "XLE": "Energy", "XLI": "Industry", "XLB": "Materials", "XLU": "Utilities", "XLRE": "Property", "XLC": "Communication"}
ETFS = {"SPY": "S&P 500", "VOO": "S&P 500, low fee", "VTI": "Whole US market", "QQQ": "Nasdaq 100", "DIA": "Dow Jones", "IWM": "Small companies", "VT": "Whole world", "VEA": "Developed markets outside US", "VWO": "Emerging markets", "INDA": "India", "SCHD": "Dividend payers", "VYM": "High dividend", "VUG": "Growth", "VTV": "Value", "SMH": "Chip makers", "SOXX": "Chip makers (iShares)", "ARKK": "New technology, very risky", "XBI": "Biotech", "GLD": "Gold", "SLV": "Silver", "TLT": "Long government bonds", "BND": "All bonds", "SHY": "Short government bonds", "HYG": "Risky company bonds", "VNQ": "Property", "BITO": "Bitcoin futures"}
TOP = 20


def pct(a: float, b: float) -> float | None:
    return round((a / b - 1) * 100, 1) if np.isfinite(a) and np.isfinite(b) and b else None


def move(s: pd.Series, n: int) -> float | None:
    return pct(s.iloc[-1], s.iloc[-1 - n]) if len(s) > n else None


def series(s: pd.Series, n: int = 260) -> list:
    return [[str(d.date()), round(float(v), 2)] for d, v in s.tail(n).items()]


def momentum(close: pd.DataFrame, at: int) -> pd.Series:
    """Rise over 6 and 12 months (leaving out the last), divided by how much the price swings."""
    now, half, year = close.iloc[at - 21], close.iloc[at - 126], close.iloc[at - 252]
    swing = close.iloc[at - 126:at + 1].pct_change().std() * np.sqrt(252)
    return (((now / half - 1) + (now / year - 1)) / 2 / swing).replace([np.inf, -np.inf], np.nan).dropna()


def backtest(close: pd.DataFrame, index: pd.Series) -> dict:
    """Every 21 days hold the 20 best by momentum, 0.1% cost a side; compared with holding every share on the list."""
    rets = close.pct_change().fillna(0)
    held: list[str] = []
    value, every, dates, curve, market = 1.0, 1.0, [], [], []
    for t in range(253, len(close)):
        if (t - 253) % 21 == 0:
            new = list(momentum(close, t - 1).nlargest(TOP).index)
            value *= 1 - 0.001 * 2 * len(set(new) - set(held)) / TOP
            held = new
        value *= 1 + rets[held].iloc[t].mean()
        every *= 1 + rets.iloc[t][close.iloc[t - 1].notna()].mean()
        dates.append(close.index[t])
        curve.append(value)
        market.append(every)
    c, m, i = pd.Series(curve, dates), pd.Series(market, dates), index.reindex(dates).ffill()
    years = (dates[-1] - dates[0]).days / 365.25

    def line(name, s):
        return [name, round(float((s.iloc[-1] / s.iloc[0]) ** (1 / years) - 1) * 100, 1), round(float((s / s.cummax() - 1).min()) * 100, 1)]

    yearly = [[int(y), *[pct(s[s.index.year == y].iloc[-1], s[s.index.year == y].iloc[0]) for s in (c, m, i)]] for y in sorted(set(c.index.year))]
    return {"from": str(dates[0].date()), "rows": [line("Momentum, 20 shares", c), line("All shares on the list, equal parts", m), line("S&P 500 index", i)],
            "years": yearly, "curve": [[str(d.date()), round(float(v) * 10000)] for d, v in c.iloc[::3].items()]}


def main():
    req = urllib.request.Request(LIST, headers={"User-Agent": "algoveda"})
    members = pd.read_csv(io.BytesIO(urllib.request.urlopen(req, timeout=60).read()))
    names = {r.Symbol.replace(".", "-"): (r.Security, getattr(r, "CIK", 0), r[3]) for r in members.itertuples(index=False)}
    tickers = sorted({*names, *ETFS, *SECTORS, *INDICES.values()})
    raw = yf.download(tickers, period="6y", auto_adjust=True, progress=False, threads=True)
    close = raw["Close"]
    stocks, ciks, sectors_of = [], {}, {}
    for t in [*names, *ETFS]:
        s = close[t].dropna() if t in close else pd.Series(dtype=float)
        if len(s) < 30 or (close.index[-1] - s.index[-1]).days > 10:
            continue
        name = names[t][0] if t in names else f"{ETFS[t]} (fund)"
        shown = f"US:{t.replace('-', '.')}"
        stocks.append([shown, name, round(float(s.iloc[-1]), 2), move(s, 1), move(s, 21), move(s, 126), move(s, 252), pct(s.iloc[-1], s.tail(252).max())])
        if t in names:
            ciks[shown], sectors_of[shown] = int(names[t][1]), names[t][2]
    if len(stocks) < 300:
        raise SystemExit(f"only {len(stocks)} prices came back; nothing written")

    sp = close["^GSPC"].dropna()
    shares = close[[t for t in names if t in close]].loc[sp.index].dropna(axis=1, how="all").ffill()
    score = momentum(shares, len(shares) - 1)
    swing = shares.iloc[-126:].pct_change().std() * np.sqrt(252) * 100
    leaders = [{"symbol": f"US:{t.replace('-', '.')}", "close": round(float(shares[t].iloc[-1]), 2), "ret6": pct(shares[t].iloc[-22], shares[t].iloc[-127]),
                "ret12": pct(shares[t].iloc[-22], shares[t].iloc[-253]), "swing": round(float(swing[t]))} for t in score.nlargest(TOP).index]

    def years(t, n):
        s = close[t].dropna()
        return round(float((s.iloc[-1] / s.iloc[-1 - 252 * n]) ** (1 / n) - 1) * 100, 1) if len(s) > 252 * n else None

    out = {
        "at": dt.datetime.now(dt.timezone.utc).isoformat(), "asOf": str(sp.index[-1].date()),
        "stocks": stocks, "ciks": ciks, "sectorOf": sectors_of,
        "market": {"close": round(float(sp.iloc[-1]), 2), "day": move(sp, 1), "vsAvg": round(float(sp.iloc[-1] / sp.tail(200).mean() - 1) * 100, 1), "asOf": str(sp.index[-1].date())},
        "indices": [{"name": n, "last": round(float(s.iloc[-1]), 2), "day": move(s, 1), "month": move(s, 21), "year": move(s, 252), "series": series(s)} for n, t in INDICES.items() for s in [close[t].dropna()] if len(s) > 252],
        "sectors": [[n, move(s, 1), move(s, 21), move(s, 126), move(s, 252)] for t, n in SECTORS.items() for s in [close[t].dropna()]],
        "etfs": [[f"US:{t}", about, round(float(close[t].dropna().iloc[-1]), 2), move(close[t].dropna(), 21), move(close[t].dropna(), 126), move(close[t].dropna(), 252), years(t, 3), years(t, 5)] for t, about in ETFS.items() if t in close and len(close[t].dropna()) > 30],
        "leaders": {"rows": leaders, "ranked": int(len(score))},
        "backtest": backtest(shares, sp),
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out), encoding="utf-8")
    print(f"US: {len(stocks)} shares and funds to {out['asOf']}; backtest {out['backtest']['rows']}")


if __name__ == "__main__":
    main()
