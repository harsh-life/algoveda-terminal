"""This week's list: the monthly "beats the typical stock" model, with the settings tested in gpu/extra.

Learns from every day whose 21 day result is already known and rates the stocks of the newest day.
"""
import glob

import numpy as np
import pandas as pd
import torch
from torch import nn
from xgboost import XGBClassifier

assert torch.cuda.device_count(), "no GPU in this session"
z = np.load(glob.glob("/kaggle/input/**/panel.npz", recursive=True)[0])
cols = [str(c) for c in z["cols"]]
X, day = z["X"], z["t"]
X = X[:, [i for i, c in enumerate(cols) if c != "trade_ok"]]
data = np.concatenate([X, z["E"]], 1)
data[~np.isfinite(data)] = np.nan
days = np.unique(day)
dayno = np.searchsorted(days, day)
move = z["d21"]
label = ((move - pd.Series(move).groupby(day).transform("median").to_numpy()) > 0).astype("int8")
train = np.where(np.isfinite(move) & (dayno < len(days) - 23) & (dayno % 2 == 0))[0]
test = np.where(day == days[-1])[0]
assert len(train) > 100_000 and len(test) > 300, f"too little data: {len(train)} to learn from, {len(test)} to rate"


def net_predict(data, label, train, test, device, seed):
    torch.manual_seed(seed)
    sample = data[train[::20]]
    mean, sd = np.nan_to_num(np.nanmean(sample, 0)), np.nanstd(sample, 0)
    sd[~(sd > 0)] = 1
    prep = lambda i: torch.from_numpy(np.clip(np.nan_to_num((data[i] - mean) / sd), -5, 5).astype("float32")).to(device)
    A, y = prep(train), torch.from_numpy(label[train].astype("float32")).to(device)
    model = nn.Sequential(nn.Linear(A.shape[1], 256), nn.GELU(), nn.Dropout(0.3), nn.Linear(256, 128), nn.GELU(), nn.Dropout(0.3),
                          nn.Linear(128, 1)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=0.05)
    for _ in range(4):
        order = torch.randperm(len(y), device=device)
        for i in range(0, len(y), 4096):
            j = order[i:i + 4096]
            opt.zero_grad()
            nn.functional.binary_cross_entropy_with_logits(model(A[j]).squeeze(1), y[j]).backward()
            opt.step()
    model.eval()
    with torch.no_grad():
        return torch.sigmoid(model(prep(test)).squeeze(1)).cpu().numpy()


out = []
for seed in (1, 2, 3):
    m = XGBClassifier(n_estimators=700, max_depth=4 + seed, learning_rate=0.01, min_child_weight=300, subsample=0.7,
                      colsample_bytree=0.6, reg_lambda=10.0, tree_method="hist", device="cuda", random_state=seed)
    m.fit(data[train], label[train])
    out.append(m.predict_proba(data[test])[:, 1])
    out.append(net_predict(data, label, train, test, torch.device("cuda"), seed))
    print("fitted", seed, flush=True)
np.savez_compressed("picks.npz", t=days[-1], symbol=z["symbol"][test], p=np.mean(out, 0))
print(f"rated {len(test)} stocks")
