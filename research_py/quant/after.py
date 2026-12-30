"""What has happened before to shares that did what these did? Base rates from every NSE share since 2019."""
import warnings

import numpy as np
import pandas as pd

from .pumps import table

warnings.filterwarnings("ignore")
d = table()
g = d.groupby("s")
d["day"] = d["r"]
d["vol1"] = d["qty"] / g["qty"].rolling(20, min_periods=10).median().reset_index(level=0, drop=True)
for c in ("night", "o", "c", "cum"):
    d[f"n_{c}"] = g[c].shift(-1)
d["gap"] = (d["n_night"] - 1) * 100
d["rest"] = (d["n_c"] / d["n_o"] - 1) * 100
d["next5"] = (np.exp(g["cum"].shift(-5) - (d["n_cum"] - np.log(d["n_c"] / d["n_o"]))) - 1) * 100
d = d[(d["turnover"] >= 1e7) & (d["prev"] >= 20) & d["rest"].notna()]


def show(name: str, m: pd.Series) -> None:
    x = d[m]
    print(f"{name:52s} {len(x):6d} cases | next open {x.gap.mean():+.2f}% (down {(x.gap < 0).mean() * 100:.0f}%) | open to close {x.rest.mean():+.2f}% (down {(x.rest < 0).mean() * 100:.0f}%) | 5 days {x.next5.mean():+.2f}%", flush=True)


rally = (d["day"] >= np.log(1.08)) & (d["vol1"] >= 3)
show("any share, any day", d["rest"].notna())
show("up 8%+ on 3x volume", rally)
show("  then opened 2%+ lower: rest of that day", rally & (d["gap"] <= -2))
show("  then opened higher: rest of that day", rally & (d["gap"] > 0))
show("any share opening 2%+ lower: rest of that day", d["gap"] <= -2)
show("opened 8%+ lower", d["gap"] <= -8)

today = ["SCPL", "NRAIL", "IVALUE", "INDOTECH", "BAJAJHCARE", "AONESTEELS", "MONOMARK", "SKYWAYS", "SHALPAINTS", "SMT", "HEGAM", "MKJEWELS", "SYNCOMF"]
full = table()
print("\nthe weak list before today (to 29 Dec):")
for s in today:
    h = full[full["s"] == s].tail(1)
    if len(h):
        r = h.iloc[0]
        vol = full[full["s"] == s]["qty"].tail(21)
        pc = lambda v: "new" if pd.isna(v) else f"{np.expm1(v) * 100:+.0f}%"
        print(f"  {s:11s} last day {pc(r.r)}  5 days {pc(r.ret5)}  20 days {pc(r.ret20)}  60 days {pc(r.ret60)}  volume {vol.iloc[-1] / vol.iloc[:-1].median():.1f}x  from year's high {pc(r.from_high)}")
