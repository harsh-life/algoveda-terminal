import pandas as pd

from quant import daytrade


def bar(s, o, h, c, prev=100.0, day="2026-01-05"):
    return {"s": s, "t": pd.Timestamp(day), "series": "EQ", "o": o, "h": h, "l": min(o, c), "c": c, "prev": prev}


def test_orders_fit_the_money_and_skip_small_shares():
    today = pd.DataFrame({"s": ["A", "B", "C"], "c": [100.0, 5000.0, 50.0], "turnover": [3e8, 3e8, 1e7], "pred": [-3.0, -2.0, -1.0]})
    assert daytrade.plan(today, 10000) == [{"symbol": "A", "limit": 100.0, "qty": 10}]


def test_fill_stop_and_close():
    x = pd.DataFrame([{"day": "2026-01-05", "symbol": s, "limit": 102.0, "qty": 9, "status": "waiting", "sold": None, "bought": None, "pnl": 0.0} for s in ("LOW", "WIN", "STOP")], columns=daytrade.FIELDS)
    prices = pd.DataFrame([bar("LOW", 101, 103, 100), bar("WIN", 103, 104, 100), bar("STOP", 103, 110, 100)])
    got = daytrade.settle(x.astype({"status": object, "sold": float, "bought": float}), prices).set_index("symbol")
    assert list(got["status"]) == ["not filled", "closed", "stopped"]
    assert got.loc["LOW", "pnl"] == 0
    assert got.loc["WIN", "pnl"] > 24  # 9 shares, 3 rupees each, less charges
    assert -33 < got.loc["STOP", "pnl"] < -27  # held to about 3.3% of the money in the trade
