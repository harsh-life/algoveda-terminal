"""Which shares open higher or lower after a metal or oil moves overnight, and whether one just moved.

For each share and each series: how its opening jump, less the typical share's that morning, has followed the last
finished session over two years. A share is listed only if the link held in both years. It is a description of
opening prices, not a trading rule: the move is usually in the price by the open.
    python -m quant.commodities   (writes state/commodities.json)
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import numpy as np
import pandas as pd

SERIES = {"COPPER": "Copper", "ALUMINIUM": "Aluminium", "ZINC": "Zinc", "SILVER": "Silver", "GOLD": "Gold", "CRUDE": "Crude oil"}
DAYS, LINK, HALF, TRADED, TOP = 500, 0.12, 0.06, 5e7, 10
OUT = Path("state/commodities.json")


def moves(name: str, today: pd.Timestamp) -> pd.Series:
    """Daily percent moves of finished sessions: nothing dated today or later."""
    x = pd.read_csv(f"data_global/{name}.csv", parse_dates=["t"]).set_index("t")["c"]
    return (x[x.index < today].pct_change() * 100).dropna()


def gaps(folder: str = "data500") -> pd.DataFrame:
    """Each liquid share's opening jump by day, less that morning's typical jump."""
    out = {}
    for f in Path(folder).glob("*.csv"):
        d = pd.read_csv(f, parse_dates=["t"]).tail(DAYS + 1)
        if len(d) < DAYS // 2 or f.stem.startswith("NIFTY") or (d["c"] * d["v"]).tail(60).median() < TRADED:
            continue
        d = d.set_index("t")
        out[f.stem] = ((d["o"] / d["c"].shift() - 1) * 100).clip(-20, 20)
    g = pd.DataFrame(out).sort_index().tail(DAYS)
    return g.sub(g.median(axis=1), axis=0)


def linked(g: pd.DataFrame, m: pd.Series) -> pd.DataFrame:
    """Shares whose opening has followed the series, with the size of the link."""
    # the session before each Indian morning: the newest one dated earlier than that day
    x = pd.Series(m.reindex(m.index.union(g.index)).sort_index().ffill(limit=4).shift(1).reindex(g.index).to_numpy(), index=g.index)
    half = len(g) // 2
    whole, first, second = g.corrwith(x), g.iloc[:half].corrwith(x.iloc[:half]), g.iloc[half:].corrwith(x.iloc[half:])
    keep = (whole.abs() >= LINK) & (first * np.sign(whole) >= HALF) & (second * np.sign(whole) >= HALF)
    slope = whole * g.std() / x.std()
    return pd.DataFrame({"slope": slope[keep], "link": whole[keep]})


def record(g: pd.DataFrame, m: pd.Series, big: float, top: int = 0) -> tuple[float | None, int]:
    """Chosen on the first year, checked on the second: how often a listed share opened the expected way."""
    half = len(g) // 2
    x = pd.Series(m.reindex(m.index.union(g.index)).sort_index().ffill(limit=4).shift(1).reindex(g.index).to_numpy(), index=g.index)
    first, x1 = g.iloc[:half], x.iloc[:half]
    link = first.corrwith(x1)
    names = link[link.abs() >= LINK].index
    if top:
        names = link.abs().nlargest(top).index
    test, x2 = g.iloc[half:][names], x.iloc[half:]
    days = x2.abs() >= big
    if not len(names) or not days.any():
        return None, int(days.sum())
    want = np.sign(np.outer(x2[days], link[names]))
    got = test[days].to_numpy()
    seen = ~np.isnan(got) & (got != 0)
    return round(float((np.sign(got) == want)[seen].mean() * 100)), int(days.sum())


def build(today: pd.Timestamp | None = None) -> dict:
    today = today or pd.Timestamp(dt.date.today())
    g = gaps()
    rows = []
    for key, name in SERIES.items():
        if not Path(f"data_global/{key}.csv").exists():
            continue
        m = moves(key, today)
        usual = float(m.iloc[-251:-1].std())
        big = max(2 * usual, 1.0)
        move = float(m.iloc[-1])
        x = linked(g[g.index < today], m)
        hit, days = record(g[g.index < today], m, big)
        best = record(g[g.index < today], m, big, TOP)[0]
        shares = [{"symbol": s, "expected": round(float(r.slope * move), 2), "link": round(float(r.link), 2)} for s, r in x.iterrows()]
        rows.append({"name": name, "move": round(move, 2), "of": str(m.index[-1].date()), "usual": round(usual, 2), "big": abs(move) >= big,
                     "hit": hit, "best": best, "hitDays": days, "shares": sorted(shares, key=lambda s: -abs(s["expected"]))})
    rows.sort(key=lambda r: -abs(r["move"]) / r["usual"])
    return {"made": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "series": rows}


if __name__ == "__main__":
    got = build()
    OUT.write_text(json.dumps(got))
    for r in got["series"]:
        print(f"commodities: {r['name']} {r['move']:+.2f}%{' BIG' if r['big'] else ''}, {len(r['shares'])} shares linked, right {r['hit']}% (strongest {TOP}: {r['best']}%) over {r['hitDays']} big days")
