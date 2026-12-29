"""
python -m quant.run all            train (walk-forward, self-learning), evaluate, and forecast tomorrow
python -m quant.run train|evaluate|today
Outputs: signals/ml_scores.csv  signals/today.json  state/ml_learning.json  state/ml_eval.json  reports/tearsheet.html
"""
from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices
from .evaluate import daily_pick_returns, decile_table, summarize
from .features import build_panel, feature_columns
from .models import fit_predict, make_models, rank_target
from .portfolio import weights
from .selflearn import save_log, walk_forward

warnings.filterwarnings("ignore")


def sfx(a):
    return "" if a.target == "y_oc1" else "_" + a.target


def _cost(a):
    return a.cost_pct if a.cost_pct is not None else 0.0  # fees and taxes are not included unless asked for with --cost-pct


def _panel(a):
    prices = load_prices(min_turnover=a.min_turnover)
    n = len([s for s in prices if s != BENCH])
    if n < 20:
        raise SystemExit(f"Need at least 20 liquid symbols with 400+ bars (found {n}). Check ALGOVEDA_DATA.")
    print(f"Universe: {n} liquid symbols. Building features ...")
    return prices, build_panel(prices, a.min_turnover)


def cmd_train(a, panel):
    print(f"Walk-forward self-learning on target {a.target} (refit every {a.step} days) ...")
    scores, log = walk_forward(panel, a.target, min_train=a.min_train, step=a.step, fast=a.fast, sample_every=a.sample_every)
    Path("signals").mkdir(exist_ok=True)
    out = scores.reset_index().rename(columns={"t": "date"})
    out["date"] = out["date"].dt.strftime("%Y-%m-%d")
    out[["date", "symbol", "score"]].to_csv(f"signals/ml_scores{sfx(a)}.csv", index=False)
    scores.to_pickle(f"signals/oos_scores{sfx(a)}.pkl")
    save_log(f"state/ml_learning{sfx(a)}.json", log)
    print(f"Saved {len(out):,} out-of-sample scores and the learning log.")
    return scores


def cmd_eval(a, panel, scores):
    label = a.target
    print("\nWhat the top picks really earned, out of sample, before fees and taxes:")
    for k in (3, 5, 10):
        d = daily_pick_returns(panel, scores, k=k, label=label, cost_pct=_cost(a))
        s = summarize(d)
        if not s:
            continue
        print(f"  top {k:>2}: avg {s['avg_daily_net_pct']:+.3f}%/day net (gross {s['avg_daily_gross_pct']:+.3f}%, market {s['avg_daily_market_pct']:+.3f}%)  "
              f"win days {s['win_days_pct']:.0f}%  days>=1% {s['days_over_1pct']:.0f}%  days>=2% {s['days_over_2pct']:.0f}%  sharpe {s['sharpe']:.2f}  maxDD {s['max_drawdown_pct']:.0f}%  best {s['best_day_pct']:+.1f}% worst {s['worst_day_pct']:+.1f}%")
    d5 = daily_pick_returns(panel, scores, k=5, label=label, cost_pct=_cost(a))
    summary = summarize(d5)
    deciles = decile_table(panel, scores, label)
    print(f"\nMean next-day {a.target} % by score decile (0 = lowest score, 9 = highest):")
    print("  " + "  ".join(f"{i}:{v:+.3f}" for i, v in deciles["mean"].items()))
    json.dump({"target": label, "top5": summary, "deciles": deciles["mean"].round(4).to_dict(), "series": [{"t": str(i.date()), "net": round(float(r.net), 4), "market": round(float(r.market), 4)} for i, r in d5.iterrows()][-800:]},
              open(f"state/ml_eval{sfx(a)}.json", "w"))
    try:
        import quantstats as qs

        r = (d5["net"] / 100).rename("Algoveda top 5 picks")
        bench = (d5["market"] / 100).rename("All liquid stocks")
        Path("reports").mkdir(exist_ok=True)
        qs.reports.html(r, bench, output=f"reports/tearsheet{sfx(a)}.html", title="Daily picks, out of sample", download_filename=f"reports/tearsheet{sfx(a)}.html")
        print(f"Tearsheet: reports/tearsheet{sfx(a)}.html")
    except Exception as e:  # pragma: no cover
        print("(tearsheet skipped:", e, ")")
    return summary, deciles


def cmd_today(a, prices, panel):
    """Fit on everything labelled so far, forecast the next session, and size the picks."""
    cols = feature_columns(panel)
    didx = panel.index.get_level_values("t")
    last = didx.max()
    y = rank_target(panel[a.target])
    lab = y.notna()
    tr = panel.loc[lab.values]
    sc = panel.loc[(didx == last) & (panel["trade_ok"] > 0)]  # the same filter the track record used
    if sc.empty:
        raise SystemExit(f"No tradable stocks on {pd.Timestamp(last).date()}.")
    preds = []
    for name, mdl in make_models(0, a.fast).items():
        preds.append(pd.Series(fit_predict(mdl, tr[cols], y[lab], sc[cols]), index=sc.index).rank(pct=True))
    score = pd.concat(preds, axis=1).mean(axis=1).droplevel("t")
    ev = json.load(open(f"state/ml_eval{sfx(a)}.json")) if Path(f"state/ml_eval{sfx(a)}.json").exists() else {"deciles": {}}
    dec = ev.get("deciles", {})
    top = score.nlargest(a.k)
    ret = pd.DataFrame({s: prices[s]["c"].pct_change() for s in top.index}).tail(120)
    w = weights(ret)
    out = []
    for s, sc_ in top.items():
        decile = min(9, int(sc_ * 10))
        exp = float(dec.get(str(decile), np.nan)) if dec else float("nan")
        c = float(prices[s]["c"].iloc[-1])
        a14 = float((prices[s]["h"] - prices[s]["l"]).tail(14).mean())
        out.append({"symbol": s, "score": round(float(sc_), 3), "weight": w.get(s, 0), "last_close": round(c, 2), "expected_next_day_pct": None if np.isnan(exp) else round(exp, 3),
                    "stop": round(c - 1.5 * a14, 2), "atr14": round(a14, 2)})
    Path("signals").mkdir(exist_ok=True)
    json.dump({"asOf": str(pd.Timestamp(last).date()), "target": a.target, "picks": out, "note": "expected_next_day_pct is the historical average out-of-sample result for this score decile, not a promise"}, open(f"signals/today{sfx(a)}.json", "w"), indent=1)
    print(f"\nPicks for the session after {pd.Timestamp(last).date()}:")
    for o in out:
        print(f"  {o['symbol']:<12} score {o['score']:.2f}  weight {o['weight']:.0%}  hist. decile avg {o['expected_next_day_pct']}%  stop {o['stop']}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["all", "train", "evaluate", "today"])
    ap.add_argument("--target", default="y_oc1", choices=["y_oc1", "y_cc1", "y_gap1", "y_cc5"])
    ap.add_argument("--cost-pct", type=float, default=None, help="round trip cost in percent; default 0 (before fees and taxes)")
    ap.add_argument("--min-train", type=int, default=750)
    ap.add_argument("--step", type=int, default=126)
    ap.add_argument("--k", type=int, default=5)
    ap.add_argument("--min-turnover", type=float, default=1e7)
    ap.add_argument("--sample-every", type=int, default=3)
    ap.add_argument("--fast", action="store_true")
    a = ap.parse_args()
    Path("state").mkdir(exist_ok=True)
    prices, panel = _panel(a)
    scores = None
    if a.cmd in ("all", "train"):
        scores = cmd_train(a, panel)
    if a.cmd in ("all", "evaluate"):
        scores = scores if scores is not None else pd.read_pickle(f"signals/oos_scores{sfx(a)}.pkl")
        cmd_eval(a, panel, scores)
    if a.cmd in ("all", "today"):
        cmd_today(a, prices, panel)


if __name__ == "__main__":
    main()
