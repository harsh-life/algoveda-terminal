"""An automatic day-trading test with Rs 10,000 of pretend money. It places no order anywhere.

Every morning, from the model's ranking: the 10 weakest larger shares get a sell limit at the last close,
a tenth of the balance each, never borrowing. One that opens there is sold at the opening price and bought back at
a stop 3% higher, or else at the close. Buying first is left out: in testing it lost.

The limit was 2% above the last close on 31 December 2026, which often filled nothing. At the last close, each year
predicted from earlier ones (charges and slippage taken): Rs 7,000 (2024), 6,500 (2025), 2,600 (2026) on Rs 10,000,
worst day -Rs 266, worst fall from a high -Rs 945. At 2% it was Rs 2,500, 3,700, 1,800 and -Rs 398. The limit was
chosen on those years, so expect less. It assumes the share may be sold short, which no free source says.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from .morning import SLIPPAGE, limit_price
from .short_open import charges

ORDERS_FILE, VIEW = Path("state/daytrade_orders.csv"), Path("state/daytrade.json")
GAP, CAPITAL, ORDERS, STOP, LARGE, WORSE = 0.0, 10000.0, 10, 3.0, 2e8, 0.3  # WORSE: a stop fills this much above its level
FIELDS = ["day", "symbol", "limit", "qty", "status", "sold", "bought", "pnl"]


def read() -> pd.DataFrame:
    x = pd.read_csv(ORDERS_FILE, dtype={"day": str, "status": str}) if ORDERS_FILE.exists() else pd.DataFrame(columns=FIELDS)
    return x.astype({"status": object, "sold": float, "bought": float, "pnl": float})


def balance(x: pd.DataFrame) -> float:
    return CAPITAL + float(x["pnl"].sum())


def plan(today: pd.DataFrame, money: float) -> list[dict]:
    """The weakest larger shares whose price fits in a tenth of the money."""
    budget, out = money / ORDERS, []
    for r in today[today["turnover"] >= LARGE].sort_values("pred").itertuples():
        limit = limit_price(r.c, GAP)
        if limit <= budget:
            out.append({"symbol": r.s, "limit": limit, "qty": int(budget // limit)})
        if len(out) == ORDERS:
            break
    return out


def settle(x: pd.DataFrame, prices: pd.DataFrame) -> pd.DataFrame:
    """Each finished day from the exchange's own open, high and close."""
    by = prices.set_index(["s", "t"]).sort_index()
    for i, row in x[x["status"] == "waiting"].iterrows():
        day = pd.Timestamp(row["day"])
        if day > prices["t"].max():
            continue
        p = by.loc[(row["symbol"], day)] if (row["symbol"], day) in by.index else None
        if p is None or p["series"] != "EQ" or p["o"] < row["limit"] - 0.001:
            x.loc[i, ["status", "pnl"]] = ["not filled", 0.0]
            continue
        sold, stop = p["o"], p["o"] * (1 + STOP / 100)
        rise = (p["c"] / p["prev"] - 1) * 100
        if p["h"] >= stop:
            status, bought = "stopped", stop * (1 + WORSE / 100)
        elif p["h"] - p["c"] < 0.001 * p["c"] and (4.8 < rise < 5.1 or 9.8 < rise < 10.1 or rise > 19.8):
            later = by.loc[row["symbol"]].loc[day + pd.Timedelta(days=1):]
            if later.empty:
                continue  # locked at its upper limit: bought back at the next open, not yet known
            status, bought = "locked", later["o"].iloc[0]
        else:
            status, bought = "closed", p["c"]
        pnl = row["qty"] * (sold - bought) - row["qty"] * sold * (charges() + SLIPPAGE) / 100
        x.loc[i, ["status", "sold", "bought", "pnl"]] = [status, sold, bought, round(pnl, 2)]
    return x


def write(x: pd.DataFrame) -> None:
    x.to_csv(ORDERS_FILE, index=False)
    done = x[x["status"].isin(["closed", "stopped", "locked"])]
    days = done.groupby("day")["pnl"].sum()
    VIEW.write_text(json.dumps({
        "start": CAPITAL, "balance": round(balance(x), 2), "stopPct": STOP, "stopWorsePct": WORSE, "costPct": round(charges() + SLIPPAGE, 3),
        "trades": len(done), "won": int((done["pnl"] > 0).sum()), "days": len(days), "worstDay": round(float(days.min()), 2) if len(days) else 0,
        "orders": json.loads(x[x["day"] == x["day"].max()].to_json(orient="records")) if len(x) else [],
        "history": [{"day": d, "pnl": round(float(v), 2)} for d, v in days.tail(20).items()],
    }))


def update(prices: pd.DataFrame, today: pd.DataFrame | None = None, day: str | None = None) -> None:
    """Settle what has finished; then, if asked and not yet done, write this morning's orders."""
    x = settle(read(), prices)
    if today is not None and day not in set(x["day"]):
        rows = [{"day": day, "status": "waiting", "pnl": 0.0, **o} for o in plan(today, balance(x))]
        x = pd.concat([x, pd.DataFrame(rows, columns=FIELDS)], ignore_index=True).astype({"status": object, "sold": float, "bought": float, "pnl": float})
        print(f"  day-trading test: Rs {balance(x):,.0f}, {len(rows)} sell limit orders written")
    write(x)
