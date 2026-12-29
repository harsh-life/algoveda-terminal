"""Re-scores the overnight picks at the LAST traded price. NSE's close is a 30 minute average nobody can buy at.
Usage (repo root): python research_py/gpu/realistic.py data_history/kaggle_out/scores.npz"""
import glob
import sys

import numpy as np
import pandas as pd

COST = 0.35  # round trip per cent: fees, taxes and slippage

parts = []
for f in glob.glob("bhav/cm*.csv"):
    d = pd.read_csv(f)
    d.columns = [c.strip() for c in d.columns]
    d = d.rename(columns={"TckrSymb": "SYMBOL", "SctySrs": "SERIES", "ClsPric": "CLOSE", "LastPric": "LAST", "TradDt": "TIMESTAMP"})
    d = d[d["SERIES"].astype(str).str.strip().isin(["EQ", "BE", "BZ"])]
    parts.append(d[["SYMBOL", "TIMESTAMP", "CLOSE", "LAST"]].assign(TIMESTAMP=pd.to_datetime(d["TIMESTAMP"], format="mixed", dayfirst=True)))
px = pd.concat(parts).drop_duplicates(["SYMBOL", "TIMESTAMP"])
# how far the official close sits above the last trade: the part of the "gap" a buyer never gets
px["lift"] = px["CLOSE"] / px["LAST"].where(px["LAST"] > 0)

s = np.load(sys.argv[1])
panel = np.load("data_history/kaggle_upload/panel.npz")
ok = list(panel["cols"]).index("trade_ok")
base = pd.DataFrame({"t": panel["t"], "symbol": panel["symbol"], "gap": panel["y"], "ok": panel["X"][:, ok] > 0})
models = [k for k in s.files if k not in ("t", "symbol")]
df = pd.DataFrame({"t": s["t"], "symbol": s["symbol"], **{m: s[m] for m in models}}).merge(base, on=["t", "symbol"])
df["date"] = df["t"].to_numpy().astype("datetime64[D]").astype("datetime64[ns]")
df = df.merge(px[["SYMBOL", "TIMESTAMP", "lift"]], left_on=["symbol", "date"], right_on=["SYMBOL", "TIMESTAMP"], how="left").dropna(subset=["lift"])
df["real"] = ((1 + df["gap"] / 100) * df["lift"] - 1) * 100
df = df[df["ok"]]
print(f"{'model':13s} {'period':10s} {'at close':>9s} {'at last trade':>14s} {'after cost':>11s} {'win days':>9s} {'worst drop':>11s}")
for m in models:
    top = df.sort_values(m, ascending=False).groupby("date").head(5).groupby("date")[["gap", "real"]].mean()
    for label, g in (("2021-2023", top[top.index < "2024-01-01"]), ("2024 on", top[top.index >= "2024-01-01"])):
        net = g["real"] - COST
        eq = (1 + net / 100).cumprod()
        print(f"{m:13s} {label:10s} {g['gap'].mean():9.3f} {g['real'].mean():14.3f} {net.mean():11.3f} {(net > 0).mean() * 100:8.0f}% {(eq / eq.cummax() - 1).min() * 100:10.0f}%")
