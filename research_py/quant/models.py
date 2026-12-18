"""Model zoo. Every model predicts the cross-sectional RANK of the target (robust to fat tails and market-wide moves)."""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.impute import SimpleImputer

try:
    from lightgbm import LGBMRegressor
except Exception:  # pragma: no cover
    LGBMRegressor = None
try:
    from xgboost import XGBRegressor
except Exception:  # pragma: no cover
    XGBRegressor = None


def make_models(seed: int = 0, fast: bool = False) -> dict[str, object]:
    n = 150 if fast else 300
    zoo: dict[str, object] = {}
    if LGBMRegressor is not None:
        zoo["lightgbm"] = LGBMRegressor(n_estimators=n, learning_rate=0.03, num_leaves=31, min_child_samples=300, subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=5.0, random_state=seed, n_jobs=-1, verbose=-1)
    if XGBRegressor is not None:
        zoo["xgboost"] = XGBRegressor(n_estimators=n, learning_rate=0.03, max_depth=5, min_child_weight=50, subsample=0.7, colsample_bytree=0.7, reg_lambda=5.0, tree_method="hist", random_state=seed, n_jobs=-1)
    zoo["hist_gb"] = HistGradientBoostingRegressor(max_iter=n, learning_rate=0.05, max_depth=5, min_samples_leaf=300, l2_regularization=5.0, random_state=seed)
    zoo["ridge"] = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), Ridge(alpha=2000.0))
    return zoo


def rank_target(y: pd.Series) -> pd.Series:
    """Cross-sectional percentile rank per date, centred on 0."""
    return y.groupby(level="t").rank(pct=True) - 0.5


def fit_predict(model, X_tr: pd.DataFrame, y_tr: pd.Series, X_te: pd.DataFrame, w: np.ndarray | None = None) -> np.ndarray:
    try:
        model.fit(X_tr, y_tr, **({"sample_weight": w} if w is not None and not hasattr(model, "steps") else {}))
    except TypeError:
        model.fit(X_tr, y_tr)
    return model.predict(X_te)


def rank_ic(pred: pd.Series, actual: pd.Series) -> float:
    df = pd.DataFrame({"p": pred, "a": actual}).dropna()
    if df.empty:
        return float("nan")
    ics = df.groupby(level="t").apply(lambda g: g["p"].rank().corr(g["a"].rank()) if len(g) > 8 else np.nan)
    return float(ics.mean())
