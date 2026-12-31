"""The morning record: before 9:00, write down the shares the intraday model expects to fall, place no order,
and later note what each one did. Lists are never changed once written.

    python -m quant.morning          (repo root) score earlier lists, then record this morning's
    python -m quant.morning refresh  only bring the exchange files, filings and risk ratings up to date
    python -m quant.morning risk     only the risk ratings, which take a quarter of an hour
    python -m quant.morning show     what the record says so far

Three lists a day: "all sizes", the 5 weakest of every share trading Rs 5 crore a day; "large", 10 trading
Rs 20 crore a day with at most one from a business group; and "limit 2%", the 30 weakest, each with a price.
A share on the third list counts only if it opens at that price or higher, which is what a sell limit order
placed before the open would do. Put y or n under broker_allowed in
state/morning_record.csv to say whether your broker would have let you sell that share short.
"""
from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
import time
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from .intraday import features, panel, train
from .short_open import bhav, charges

RECORD = Path("state/morning_record.csv")
MODEL, COLUMNS = Path("state/intraday_model.txt"), Path("state/intraday_model.json")
LIMIT, ABOVE, WIDE = "limit 2%", 2.0, 30
SLIPPAGE = 0.1  # percent, taken off every trade in the record
FIELDS = ["day", "list", "rank", "symbol", "expected", "recorded_at", "prices_to", "late", "broker_allowed", "open", "close", "net_pct", "note", "limit"]


def run(*cmd) -> None:
    env = {**__import__("os").environ, "PYTHONPATH": "research_py", "PYTHONIOENCODING": "utf-8"}
    r = subprocess.run(cmd, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
    print("\n".join((r.stdout + r.stderr).strip().splitlines()[-2 if r.returncode == 0 else -8:]), flush=True)
    r.check_returncode()  # a step that crashed must not be reported as done


def pumps_now() -> None:
    from .pumps import now
    now()


def refresh(prices: bool = True, ratings: bool = True) -> list[str]:
    """Each source on its own: one that fails leaves the older figures and is named in the log.
    The list and the orders need the prices and filings, not the ratings."""
    days = [dt.datetime.strptime(f.name[2:11], "%d%b%Y").date() for f in Path("bhav").glob("cm*.csv")]
    start = max(days) - dt.timedelta(days=7)
    for n in range((dt.date.today() - start).days + 1):  # a day asked for too early was remembered as a holiday
        Path(f"bhav/.none_{start + dt.timedelta(n)}").unlink(missing_ok=True)
    from .events import fetch
    from .events_deep import deals
    failed = []
    for name, job in [("NSE prices", lambda: run(sys.executable, "-m", "quant.bhav_download", str(start))),
                      ("delivery", lambda: run(sys.executable, "-m", "quant.delivery")),
                      ("world markets", lambda: run(sys.executable, "-m", "quant.global_data")),
                      ("metals", lambda: run(sys.executable, "-m", "quant.commodities")), ("filings", lambda: fetch(update=True)), ("bulk deals", lambda: deals(update=True)), ("risky shares", pumps_now), ("crash risk", lambda: run(sys.executable, "-m", "quant.crash"))]:
        if not (ratings if name in ("risky shares", "crash risk") else prices):
            continue
        try:
            job()
            print(f"{name}: done", flush=True)
        except Exception as e:
            failed.append(name)
            print(f"{name}: not updated ({str(e)[:150]})", flush=True)
    return failed


def read() -> pd.DataFrame:
    if not RECORD.exists():
        return pd.DataFrame(columns=FIELDS)
    return pd.read_csv(RECORD, dtype={"broker_allowed": str, "note": str, "day": str, "prices_to": str}).reindex(columns=FIELDS)


def limit_price(close: float, above: float = ABOVE) -> float:
    """The lowest price NSE accepts that is `above` percent or more over the last close."""
    at = close * (1 + above / 100)
    tick = next(size for below, size in ((250, 0.01), (1000, 0.05), (5000, 0.1), (10000, 0.5), (20000, 1), (float("inf"), 5)) if at < below)
    return round(float(np.ceil(at / tick - 1e-6)) * tick, 2)


def score(log: pd.DataFrame, prices: pd.DataFrame) -> pd.DataFrame:
    """Sold at the official open, bought back at the official close of the same day, charges and slippage taken."""
    log = log.astype({"note": object, "broker_allowed": object, "open": float, "close": float, "net_pct": float})
    by = prices.set_index(["s", "t"]).sort_index()
    newest = prices["t"].max()
    for i, row in log[log["net_pct"].isna() & log["note"].isna()].iterrows():
        day = pd.Timestamp(row["day"])
        if day > newest:
            continue
        if (row["symbol"], day) not in by.index:
            log.loc[i, "note"] = "did not trade (or the market was shut)"
            continue
        p = by.loc[(row["symbol"], day)]
        if p["series"] != "EQ":
            log.loc[i, "note"] = "trade to trade: cannot be shorted"
            continue
        if pd.notna(row["limit"]) and p["o"] < row["limit"] - 0.001:
            log.loc[i, ["open", "note"]] = [p["o"], "not filled: opened below the limit"]
            continue
        rise = (p["c"] / p["prev"] - 1) * 100
        cover = p["c"]
        if p["h"] - p["c"] < 0.001 * p["c"] and (4.8 < rise < 5.1 or 9.8 < rise < 10.1 or rise > 19.8):
            later = by.loc[row["symbol"]].loc[day + pd.Timedelta(days=1):]
            if later.empty:
                continue  # locked at its upper limit: bought back at the next open, not yet known
            cover = later["o"].iloc[0]
        log.loc[i, ["open", "close", "net_pct"]] = [p["o"], cover, round((1 - cover / p["o"]) * 100 - charges() - SLIPPAGE, 3)]
    return log


def model(d: pd.DataFrame) -> tuple[lgb.Booster, list[str]]:
    """Trained on everything known so far, and again once it is a month old."""
    if MODEL.exists() and COLUMNS.exists() and time.time() - MODEL.stat().st_mtime < 30 * 86400:
        cols = json.loads(COLUMNS.read_text())
        if set(cols) <= set(d.columns):
            return lgb.Booster(model_file=str(MODEL)), cols
    cols = features(d)
    target = d["y"] - d.groupby("t")["y"].transform("mean")
    m = train(d, cols, target, d["y"].notna().to_numpy())
    m.save_model(str(MODEL))
    COLUMNS.write_text(json.dumps(cols))
    return m, cols


def group_of(symbols: pd.Series) -> pd.Series:
    sector = {x["local"]: x.get("sector") for x in json.loads(Path("config/universe_751.json").read_text(encoding="utf-8"))["symbols"]}
    adani = symbols.str.startswith("ADANI") | symbols.isin(["ATGL", "AWL", "ACC", "AMBUJACEM", "NDTV"])
    return symbols.map(sector).fillna(symbols).where(~adani, "Adani")


def lists(today: pd.DataFrame) -> list[tuple[str, int, str, float]]:
    today = today.sort_values("pred")
    large = today[today["turnover"] >= 2e8]
    large = large[~group_of(large["s"]).duplicated()]
    return [(name, rank, r.s, round(float(r.pred), 3), limit_price(r.c) if name == LIMIT else np.nan)
            for name, rows in (("all sizes", today.head(5)), ("large", large.head(10)), (LIMIT, today.head(WIDE)))
            for rank, r in enumerate(rows.itertuples(), 1)]


def record() -> None:
    refresh(ratings=False)
    now = dt.datetime.now()
    day = pd.Timestamp(now.date())
    log = read()
    d = panel(today=day).reset_index(drop=True)
    d = d[d["t"] < day]
    log = score(log, bhav())
    log.to_csv(RECORD, index=False)
    from . import daytrade
    daytrade.update(bhav())
    if day.weekday() >= 5 or str(day.date()) in set(log["day"]):
        return print("no new list: a weekend, or this morning's is already written")
    last = d["t"].max()
    if (day - last).days > 5:
        return print(f"no list: the newest prices are from {last:%d %b}, too old")
    m, cols = model(d)
    today = d[d["t"] == last].copy()
    today["pred"] = m.predict(today[cols])
    stamp = dt.datetime.now()
    rows = [{"day": str(day.date()), "list": name, "rank": rank, "symbol": s, "expected": pred, "recorded_at": stamp.strftime("%H:%M"),
             "prices_to": str(last.date()), "late": stamp.time() >= dt.time(9, 0), "limit": limit} for name, rank, s, pred, limit in lists(today)]
    pd.concat([log, pd.DataFrame(rows, columns=FIELDS)], ignore_index=True).to_csv(RECORD, index=False)
    print(f"recorded {stamp:%H:%M} for {day:%d %b}, from prices to {last:%d %b}" + (" (LATE: after 9:00, left out of the totals)" if rows[0]["late"] else ""))
    for name in ("all sizes", "large"):
        print(f"  {name}: " + ", ".join(r["symbol"] for r in rows if r["list"] == name))
    print_orders(pd.DataFrame(rows, columns=FIELDS))
    if stamp.time() < dt.time(9, 8):  # the last minute a limit order can still join the opening auction
        daytrade.update(bhav(), today, str(day.date()))


def print_orders(rows: pd.DataFrame) -> None:
    x = rows[rows["list"] == LIMIT]
    if len(x):
        print(f"  sell limit orders for {x['day'].iloc[0]}, to place before 9:08 (nothing is placed for you):")
        for r in x.itertuples():
            print(f"    {r.symbol:12s} at {r.limit:.2f} or higher")


def show() -> None:
    log = read()
    if log.empty:
        return print("nothing recorded yet")
    done = log[log["net_pct"].notna() & ~log["late"].astype(bool)]
    print(f"{log['day'].nunique()} mornings recorded, {done['day'].nunique()} with results. Each after charges and {SLIPPAGE}% slippage.")
    for name, x in done.groupby("list"):
        for label, y in (("every pick", x), ("only those your broker allowed", x[x["broker_allowed"].astype(str).str.lower() == "y"])):
            if len(y):
                print(f"  {name:10} {label:32} {len(y):4} trades, {y['net_pct'].mean():+.2f}% each, {(y['net_pct'] > 0).mean() * 100:.0f}% won")
    print_orders(log[log["day"] == log["day"].max()])


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    if sys.platform == "win32":  # hold the laptop awake while this runs; Windows lets go when the process ends
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    out = {"show": show, "refresh": refresh, "risk": lambda: refresh(prices=False)}.get(sys.argv[1] if len(sys.argv) > 1 else "", record)()
    if out:  # something was not updated: say so to whoever started this, so it can try again
        sys.exit(1)
