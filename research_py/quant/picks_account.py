"""Do the GPU model's daily picks make money when traded? Buy the top N at the next open, sell H days later.

ALGOVEDA_DATA=data_bhav python -m quant.picks_account
Every start day is tried (H of them) and averaged, so no lucky start can carry a result. Variants are chosen
on 2023-24 and then checked on 2025-26. A stock that stops trading is sold at its last price.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .data import BENCH, load_prices

COST = 0.6  # % for a round trip
SCORES = "data_history/kaggle_extra/scores_extra.npz"


def main():
    z = np.load(SCORES, allow_pickle=True)
    prices = load_prices(min_turnover=1e7)
    day = pd.to_datetime(z["t"].astype("datetime64[D]"))
    symbol = z["symbol"].astype(str)
    close = pd.DataFrame({s: p["c"] for s, p in prices.items()}).sort_index()
    opens = pd.DataFrame({s: p["o"] for s, p in prices.items()}).reindex(close.index)
    days = close.index
    bench = close[BENCH]
    strong = bench > bench.rolling(200).mean()
    vol = close.pct_change(fill_method=None).rolling(60).std()
    last = close.ffill()  # a stock that stopped trading keeps its last price

    def run(key, horizon, n, gate, calm, first, final):
        s = pd.DataFrame({"t": day, "symbol": symbol, "p": z[key]}).dropna()
        s = s[s["symbol"].isin(close.columns) & (s["t"] >= first) & (s["t"] <= final)]
        if calm:  # leave out the most jumpy third of that day's stocks
            v = vol.stack().rename("v")
            s = s.join(v, on=["t", "symbol"])
            s = s[s["v"] <= s.groupby("t")["v"].transform("quantile", 2 / 3)]
        picks = {d: g.nlargest(n, "p")["symbol"].tolist() for d, g in s.groupby("t")}
        cal = days[(days >= first) & (days <= final)]
        results = []
        for start in range(horizon):
            money, peak, worst, wins, trades = 1.0, 1.0, 0.0, 0, 0
            for i in range(start, len(cal) - horizon, horizon):
                d = cal[i]
                k = days.get_loc(d)
                if d not in picks or (gate and not strong.loc[d]):
                    continue  # stays in cash
                names = picks[d]
                r = (last.iloc[k + horizon][names] / opens.iloc[k + 1][names] - 1).dropna() * 100 - COST
                if not len(r):
                    continue
                money *= 1 + r.mean() / 100
                wins += int((r > 0).sum())
                trades += len(r)
                peak = max(peak, money)
                worst = min(worst, money / peak - 1)
            years = (len(cal) - start) / 250
            results.append(((money ** (1 / years) - 1) * 100, worst * 100, wins / max(trades, 1) * 100))
        a = np.array(results)
        return {"year": a[:, 0].mean(), "low": a[:, 0].min(), "high": a[:, 0].max(), "drop": a[:, 1].mean(), "win": a[:, 2].mean()}

    def index(first, final):
        b = bench[(bench.index >= first) & (bench.index <= final)]
        return ((b.iloc[-1] / b.iloc[0]) ** (250 / len(b)) - 1) * 100, (b / b.cummax() - 1).min() * 100

    periods = {"chosen on 2023-24": ("2023-01-01", "2024-12-31"), "checked on 2025-26": ("2025-01-01", "2026-12-31")}
    for name, (a, b) in periods.items():
        print(f"{name}: Nifty {index(a, b)[0]:.1f}% a year, worst drop {index(a, b)[1]:.0f}%")
    print(f"\n{'model':11s} {'hold':>4s} {'n':>3s} {'gate':>5s} {'calm':>5s} | " + " | ".join(f"{p:^38s}" for p in periods))
    rows = []
    for key, horizon in (("beat5_new", 5), ("beat21_new", 21), ("up5_new", 5), ("beat21_old", 21)):
        for n in (5, 20):
            for gate, calm in ((False, False), (True, False), (False, True), (True, True)):
                out = [run(key, horizon, n, gate, calm, a, b) for a, b in periods.values()]
                rows.append((key, horizon, n, gate, calm, out))
                print(f"{key:11s} {horizon:4d} {n:3d} {gate!s:>5s} {calm!s:>5s} | " + " | ".join(
                    f"{o['year']:6.1f}% ({o['low']:5.0f} to {o['high']:4.0f}) drop {o['drop']:4.0f} win {o['win']:2.0f}" for o in out), flush=True)
    best = max(rows, key=lambda r: r[5][0]["year"] / max(-r[5][0]["drop"], 5))
    print(f"\nbest on 2023-24 for return against drop: {best[:5]}\nthen on 2025-26: {best[5][1]}")


if __name__ == "__main__":
    main()
