"""Company figures, quarterly results and price moves from Yahoo, for every share on the website.

python -m quant.facts in.json out.jsonl   in: [[symbol, yahoo name], ...]; out: one {"symbol", "body"} a line
"""
from __future__ import annotations

import json
import re
import sys
import time
import warnings
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import yfinance as yf
from curl_cffi import requests

warnings.filterwarnings("ignore")
KEEP = ["marketCap", "trailingPE", "forwardPE", "priceToBook", "trailingEps", "dividendYield", "returnOnEquity", "returnOnAssets", "profitMargins", "operatingMargins", "revenueGrowth", "earningsGrowth",
        "debtToEquity", "totalRevenue", "totalCash", "totalDebt", "beta", "heldPercentInsiders", "heldPercentInstitutions", "sector", "industry", "website", "fullTimeEmployees",
        "targetMeanPrice", "numberOfAnalystOpinions", "recommendationKey", "fiftyTwoWeekHigh", "fiftyTwoWeekLow", "bookValue"]
ROWS = {"Sales": "Total Revenue", "Operating profit": "Operating Income", "Profit": "Net Income", "Profit per share": "Diluted EPS"}


def moves(names: list[str]) -> dict[str, list]:
    """[month %, 6 month %, year %, % from the 52 week high] for each, fetched in batches."""
    out = {}
    for i in range(0, len(names), 200):
        part = names[i:i + 200]
        close = yf.download(part, period="1y", auto_adjust=True, progress=False, threads=True)["Close"]
        for name in part:
            s = close[name].dropna() if name in close else []
            if len(s) < 5:
                continue
            gain = lambda n: round(float(s.iloc[-1] / s.iloc[-1 - n] - 1) * 100, 1) if len(s) > n else None
            out[name] = [gain(21), gain(126), gain(min(len(s) - 1, 250)) if len(s) > 200 else None, round(float(s.iloc[-1] / s.max() - 1) * 100, 1)]
    return out


BLOCK = re.compile(r'<script type="application/json" data-sveltekit-fetched data-url="[^"]*quoteSummary[^"]*"[^>]*>(.*?)</script>', re.S)
PARTS = ("summaryProfile", "assetProfile", "summaryDetail", "defaultKeyStatistics", "financialData", "price")
web = requests.Session(impersonate="chrome")
refused = 0  # pages refused in a row; past a few, Yahoo is limiting and asking again only prolongs it


def profile(name: str) -> dict:
    """The company's facts, read from its quote page. yfinance's own route needs a token that Yahoo rate-limits."""
    global refused
    if refused >= 12:
        return {}
    try:
        page = web.get(f"https://finance.yahoo.com/quote/{name}/", timeout=30)
        if page.status_code != 200:
            raise RuntimeError(page.status_code)
        out: dict = {}
        for block in BLOCK.findall(page.text):
            result = (json.loads(json.loads(block)["body"]).get("quoteSummary") or {}).get("result")
            for part in PARTS:
                for key, value in ((result or [{}])[0].get(part) or {}).items():
                    if isinstance(value, dict):
                        value = value.get("raw")
                    if value not in (None, ""):
                        out.setdefault(key, value)
        refused = 0
        return out
    except Exception:
        refused += 1
        time.sleep(5)
        return {}


def one(name: str) -> dict:
    t = yf.Ticker(name)
    info = profile(name)
    body = {k: info[k] for k in KEEP if info.get(k) not in (None, "", "Infinity")}
    if "dividendYield" in body:
        body["dividendYield"] = round(body["dividendYield"] * 100, 2)  # the page gives a fraction; the website shows percent
    if info.get("longBusinessSummary"):
        body["about"] = info["longBusinessSummary"][:700]
    try:
        q = t.quarterly_income_stmt
        dates = list(q.columns)[:5]
        body["quarters"] = [str(d.date()) for d in dates]
        body["results"] = [[label, [None if not np.isfinite(float(q.loc[key, d])) else float(q.loc[key, d]) for d in dates]] for label, key in ROWS.items() if key in q.index]
    except Exception:
        pass
    return body


def main():
    wanted = json.load(open(sys.argv[1], encoding="utf-8"))
    symbol_of = {name: symbol for symbol, name in wanted}
    moved = moves(list(symbol_of))
    started, done, failed = time.time(), 0, 0

    def work(item):
        symbol, name = item
        for attempt in (1, 2):
            try:
                return symbol, name, one(name)
            except Exception:
                time.sleep(5 * attempt)
        return symbol, name, None

    with open(sys.argv[2], "w", encoding="utf-8") as out, ThreadPoolExecutor(4) as pool:
        for symbol, name, body in pool.map(work, wanted):
            if body is None:
                failed += 1
                continue
            if name in moved:
                body["m"] = moved[name]
            out.write(json.dumps({"symbol": symbol, "body": body}) + "\n")
            out.flush()
            done += 1
            if done % 200 == 0:
                print(f"  {done} of {len(wanted)} in {time.time() - started:.0f} s", flush=True)
    print(f"facts: {done} companies, {failed} not read" + (". Yahoo is refusing company profiles for now; they are asked for again next run" if refused >= 12 else ""), flush=True)


if __name__ == "__main__":
    main()
