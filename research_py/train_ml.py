"""
Walk-forward ML signal research  ->  signals/<name>.csv  (columns: date,symbol,score)

Design rules that keep this honest:
  * Expanding-window walk-forward: a model scoring dates in block k is trained ONLY on rows from before
    block k, minus an EMBARGO of `horizon` days (the labels of the last `horizon` training rows would
    otherwise peek into the scoring period).
  * Every score in the output file is therefore genuinely out-of-sample. The first `min_train_days`
    have no score at all (the TS strategy simply stays in cash).
  * Label = cross-sectionally demeaned forward return (rank target), so the model learns relative
    strength instead of just "the whole market went up".
  * Reports information coefficient (rank IC), hit-rate and decile spread so you can see whether
    there is any signal BEFORE you backtest it.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from features import build_panel, load_prices

FEATURES_EXCLUDE = {"fwd_ret"}


def walk_forward_scores(panel: pd.DataFrame, horizon: int, min_train_days: int, step_days: int, seed: int) -> pd.Series:
    feats = [c for c in panel.columns if c not in FEATURES_EXCLUDE]
    dates = panel.index.get_level_values("t").unique().sort_values()
    # label: forward return, demeaned within each date
    y_all = panel["fwd_ret"] - panel.groupby(level="t")["fwd_ret"].transform("mean")
    out: list[pd.Series] = []
    for start in range(min_train_days, len(dates), step_days):
        test_dates = dates[start : start + step_days]
        train_end = dates[max(0, start - horizon - 1)]  # embargo
        tr = panel.index.get_level_values("t") <= train_end
        te = panel.index.get_level_values("t").isin(test_dates)
        X_tr, y_tr = panel.loc[tr, feats], y_all[tr]
        ok = y_tr.notna()
        if ok.sum() < 2000:
            continue
        model = HistGradientBoostingRegressor(
            max_depth=4, learning_rate=0.05, max_iter=200, min_samples_leaf=200, l2_regularization=1.0, random_state=seed
        )
        model.fit(X_tr[ok], y_tr[ok])
        pred = pd.Series(model.predict(panel.loc[te, feats]), index=panel.index[te])
        out.append(pred)
        print(f"  scored {test_dates[0].date()} → {test_dates[-1].date()}  (trained on {int(ok.sum()):,} rows)")
    return pd.concat(out) if out else pd.Series(dtype=float)


def evaluate(panel: pd.DataFrame, scores: pd.Series) -> None:
    df = pd.DataFrame({"score": scores, "fwd": panel["fwd_ret"]}).dropna()
    if df.empty:
        print("No scored rows to evaluate.")
        return
    ic = df.groupby(level="t").apply(lambda g: g["score"].rank().corr(g["fwd"].rank()) if len(g) > 5 else np.nan).dropna()
    print(f"\nOut-of-sample rank IC: mean {ic.mean():+.4f}  std {ic.std():.4f}  IC-IR {ic.mean() / ic.std() * np.sqrt(252 / 10):+.2f}  hit-rate {(ic > 0).mean() * 100:.1f}%  (n={len(ic)} days)")
    df["decile"] = df.groupby(level="t")["score"].transform(lambda s: pd.qcut(s.rank(method="first"), 10, labels=False, duplicates="drop"))
    spread = df.groupby("decile")["fwd"].mean() * 100
    print("Mean forward return by score decile (%):", " ".join(f"{v:+.2f}" for v in spread.values))
    print(f"Top-minus-bottom decile spread: {spread.iloc[-1] - spread.iloc[0]:+.2f}% per horizon")
    print("Interpretation: IC ≈ 0 and a flat decile profile means NO usable signal. Do not trade it.")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default="data")
    ap.add_argument("--out", default="signals/ml_scores.csv")
    ap.add_argument("--horizon", type=int, default=10, help="forward-return horizon in trading days")
    ap.add_argument("--min-train-days", type=int, default=504)
    ap.add_argument("--step-days", type=int, default=63, help="retrain every N trading days")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()

    prices = load_prices(a.data)
    if len(prices) < 6:
        raise SystemExit(f"Need >= 6 symbols with 300+ bars in {a.data} (found {len(prices)}).")
    print(f"Building features for {len(prices)} symbols ...")
    panel = build_panel(prices, a.horizon)
    print(f"Panel: {len(panel):,} rows, {panel.shape[1]} columns. Walk-forward scoring ...")
    scores = walk_forward_scores(panel, a.horizon, a.min_train_days, a.step_days, a.seed)
    evaluate(panel, scores)

    out = scores.rename("score").reset_index().rename(columns={"t": "date"})
    out["date"] = out["date"].dt.strftime("%Y-%m-%d")
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(a.out, index=False)
    print(f"\nWrote {len(out):,} out-of-sample scores to {a.out}\nBacktest them with:  npm run bot -- backtest --strategy ml_scores file={a.out}")


if __name__ == "__main__":
    main()
