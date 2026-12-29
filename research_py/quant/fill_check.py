"""Does the "morning" model survive a fill you could really get? The opening price is set in an auction that is over
before anyone can see it, so this buys 5, 10 and 15 minutes into the session instead, using Yahoo 5 minute bars
(which only reach back about 60 days).

ALGOVEDA_DATA=data_bhav python -m quant.fill_check
"""
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
import warnings

import pandas as pd
from lightgbm import LGBMRegressor

from .data import BENCH, load_prices
from .features import build_panel, feature_columns
from .movers import COST, PICKS

warnings.filterwarnings("ignore")


def bars(symbol):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}.NS?range=60d&interval=5m"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        r = json.load(urllib.request.urlopen(req, timeout=20))["chart"]["result"][0]
        q = r["indicators"]["quote"][0]
        t = pd.to_datetime(r["timestamp"], unit="s") + pd.Timedelta(minutes=330)
        return pd.DataFrame({"o": q["open"], "c": q["close"]}, index=t).dropna()
    except Exception:
        return None


def bars5(symbol):
    """The same bars with high, low and volume as well."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}.NS?range=60d&interval=5m"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        r = json.load(urllib.request.urlopen(req, timeout=20))["chart"]["result"][0]
        q = r["indicators"]["quote"][0]
        t = pd.to_datetime(r["timestamp"], unit="s") + pd.Timedelta(minutes=330)
        return pd.DataFrame({k[0]: q[k] for k in ("open", "high", "low", "close", "volume")}, index=t).dropna()
    except Exception:
        return None


def main():
    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    cols = feature_columns(panel)
    y = pd.concat([pd.DataFrame({"symbol": s, "ret": (p["c"].shift(-1) / p["o"].shift(-1) - 1) * 100,
                                 "gap": (p["o"].shift(-1) / p["c"] - 1) * 100,
                                 "on": p.index.to_series().shift(-1)}, index=p.index)
                   for s, p in prices.items() if s != BENCH]).reset_index().set_index(["t", "symbol"]).reindex(panel.index)
    day = panel.index.get_level_values("t")
    days = day.unique().sort_values()
    X = panel[cols].assign(gap=y["gap"].astype("float32"))
    known, ok = y["ret"].notna().values, panel["trade_ok"].values > 0
    recent = day >= days[-1] - pd.Timedelta(days=80)
    train = day.isin(days[days < days[-1] - pd.Timedelta(days=85)][::2]) & known
    m = LGBMRegressor(objective="huber", n_estimators=400, learning_rate=0.02, num_leaves=31, min_child_samples=500,
                      subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)
    m.fit(X.loc[train], y["ret"].values[train].clip(-15, 15))
    test = recent & ok & known
    s = y.loc[test].assign(f=m.predict(X.loc[test])).sort_values("f", ascending=False)
    top = s.groupby(level="t").head(PICKS).reset_index()

    seen, rows = {}, []
    for r in top.itertuples():
        if r.symbol not in seen:
            seen[r.symbol] = bars(r.symbol)
            time.sleep(0.3)
        b = seen[r.symbol]
        if b is None:
            continue
        d = b[b.index.date == r.on.date()]
        if len(d) < 50:
            continue
        o, c = d["o"].iloc[0], d["c"].iloc[-1]
        row = {"day": r.on, "ret_daily_file": r.ret, "buy at open": (c / o - 1) * 100}
        for mins in (5, 10, 15):
            later = d[d.index >= d.index[0].normalize() + pd.Timedelta(hours=9, minutes=15 + mins)]
            row[f"buy after {mins} min"] = (c / later["o"].iloc[0] - 1) * 100
        rows.append(row)
    x = pd.DataFrame(rows)
    if x.empty:
        raise SystemExit("no 5 minute bars came back")
    print(f"{len(x)} of {len(top)} picks have 5 minute bars, {x.day.nunique()} days, {x.day.min().date()} to {x.day.max().date()}")
    print(f"same trades from the daily files: {x.ret_daily_file.mean() - COST:+.2f}% each after {COST}% cost")
    for name in ("buy at open", "buy after 5 min", "buy after 10 min", "buy after 15 min"):
        daily = x.groupby("day")[name].mean() - COST
        print(f"{name:18s} {x[name].mean() - COST:+.2f}% a trade, {(x[name] > COST).mean() * 100:.0f}% winners, Rs 30,000 -> Rs {30000 * (1 + daily / 100).prod():,.0f}")


if __name__ == "__main__":
    main()
