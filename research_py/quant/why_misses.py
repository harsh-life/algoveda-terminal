"""Says why each of the forecaster's big misses probably happened. A filing, headline, bulk deal or dividend is named
when there is one. Otherwise it makes a marked guess from the market, the sector, the shares that usually move with
this one, delivery and volume, and the price before. Rewrites state/forecast_eval.json (repo root: python -m quant.why_misses).
"""
from __future__ import annotations

import json
import os
import re
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")
EVAL = Path("state/forecast_eval.json")
DULL = re.compile(r"trading window|loss of share|newspaper|analyst|investor meet|certificate|duplicate|shareholding|compliance", re.I)
def table(path: str) -> pd.DataFrame:
    return pd.read_csv(path) if Path(path).exists() else pd.DataFrame()


def headlines() -> pd.DataFrame:
    """The archive of 70+ feeds, plus what the computer read today."""
    parts = []
    old = table("data_history/tigzig/news.news_headlines.csv.gz")
    if len(old):
        parts.append(old[["published_utc", "title"]].rename(columns={"published_utc": "at"}))
    if Path("state/news.json").exists():
        parts.append(pd.DataFrame(json.loads(Path("state/news.json").read_text(encoding="utf-8")))[["at", "title"]])
    if not parts:
        return pd.DataFrame(columns=["at", "title", "t", "low"])
    n = pd.concat(parts)
    n["t"] = pd.to_datetime(n["at"], utc=True, errors="coerce", format="mixed").dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    return n.dropna(subset=["t"]).assign(low=lambda x: x["title"].astype(str).str.lower())


def limit_run(b: pd.DataFrame, i: int) -> str | None:
    """Days in a row, ending at i, that the share sat at its price limit."""
    move = b["c"].pct_change() * 100
    sign = 1 if move.iloc[i] > 0 else -1
    def stuck(k):
        end = b["h"] if sign > 0 else b["l"]
        return move.iloc[k] * sign >= 4.5 and abs(b["c"].iloc[k] - end.iloc[k]) < 0.01 and abs(b["o"].iloc[k] - b["c"].iloc[k]) < 0.01
    n = 0
    while i - n > 0 and stuck(i - n):
        n += 1
    if not n:
        return None
    side = "upper limit: buyers but no sellers" if sign > 0 else "lower limit: sellers but no buyers"
    return f"Locked at its {side}" + (f", {n} days running since {b['t'].iloc[i - n + 1]}" if n > 1 else "")


class Market:
    """Recent opens, closes and volumes of every share, for judging what else moved."""

    def __init__(self, data: str, delivery: pd.DataFrame):
        frames = {f.stem: pd.read_csv(f).tail(420).set_index("t") for f in Path(data).glob("*.csv") if f.stem != "NIFTY50"}
        self.o, self.c, self.v = (pd.DataFrame({s: d[k] for s, d in frames.items()}).sort_index() for k in "ocv")
        self.r = self.c.pct_change(fill_method=None).clip(-0.2, 0.2) * 100
        value = (self.c * self.v).rolling(20, min_periods=5).median().shift(1)
        self.value = value
        self.liquid = value >= 5e7
        universe = json.loads(Path("config/universe_751.json").read_text(encoding="utf-8"))["symbols"]
        self.sector = {x["local"]: x.get("sector") for x in universe}
        self.delivery = {s: d.set_index("t").sort_index() for s, d in delivery.groupby("symbol")} if len(delivery) else {}
        self._moves: dict = {}

    def moves(self, i: int, days: int, gap: bool) -> pd.Series:
        """Percent move of every share: the opening jump, or close to close over some days."""
        key = (i, days, gap)
        if key not in self._moves:
            now = self.o.iloc[i] if gap else self.c.iloc[i]
            self._moves[key] = ((now / self.c.iloc[i - days] - 1) * 100).clip(-60, 60)
        return self._moves[key]

    def peers(self, s: str, i: int) -> list[str]:
        """The shares whose daily moves were closest to this one's over the six months before."""
        # every share's correlation with this one at once, over the days both traded
        past = self.r.iloc[max(0, i - 120):i]
        x, y = past.to_numpy(), past[s].to_numpy()[:, None]
        both = ~np.isnan(x) & ~np.isnan(y)
        n = both.sum(axis=0)
        x, y = np.where(both, x, 0), np.where(both, y, 0)
        with np.errstate(invalid="ignore", divide="ignore"):
            top = (x * y).sum(0) - x.sum(0) * y.sum(0) / n
            close = top / np.sqrt(((x * x).sum(0) - x.sum(0) ** 2 / n) * ((y * y).sum(0) - y.sum(0) ** 2 / n))
        close = pd.Series(close, index=past.columns)[n >= 80].drop(s, errors="ignore")
        return list(close[close >= 0.4].nlargest(6).index)


def clues(m: dict, mk: Market, news: pd.DataFrame) -> list[tuple[float, str, str]]:
    """(weight, short name, sentence) for everything that could have moved the share. Heaviest first."""
    s, gap, days = m["symbol"], m["kind"] == "gap", 5 if m["kind"] == "week" else 1
    if s not in mk.c.columns or m["date"] not in mk.c.index:
        return []
    i = mk.c.index.get_loc(m["date"])
    if i < 40:
        return []
    every = mk.moves(i, days, gap)
    move = every.get(s)
    if pd.isna(move) or not move:
        return []
    sign = 1 if move > 0 else -1
    span = "opening" if gap else ("week" if days > 1 else "day")
    out: list[tuple[float, str, str]] = []

    market = every[mk.liquid.iloc[i - days]].median()
    if market * sign >= max(0.7 if gap else 1.0, 0.3 * abs(move)):
        out.append((3, "Whole market", f"the whole market moved {market:+.1f}% that {span}"))
    together = mk.peers(s, i - days + 1)
    if len(together) >= 3:
        theirs = every[together].dropna()
        mid = theirs.median()
        if mid * sign >= max(1.5, 0.3 * abs(move)) and (mid - market) * sign >= 1:
            names = ", ".join(theirs.sort_values(ascending=sign < 0).index[:3])
            out.append((3, "Moved with its group", f"shares that usually move with it went the same way, {mid:+.1f}% ({names}), so it looks like a group or industry story"))
    sector = mk.sector.get(s)
    same = [x for x, y in mk.sector.items() if y == sector and x != s and x in mk.c.columns] if sector else []
    if len(same) >= 5:
        mid = every[same].median()
        if mid * sign >= max(1.2, 0.3 * abs(move)) and (mid - market) * sign >= 0.8:
            out.append((2.5, "Sector move", f"{sector} shares as a whole moved {mid:+.1f}%"))

    usual = mk.v[s].iloc[i - days - 19:i - days + 1].median()
    heavy = mk.v[s].iloc[i - days + 1:i + 1].mean() / usual if usual > 0 else 0
    when = "over the week" if days > 1 else "that day"
    d = mk.delivery.get(s)
    taken = None
    if d is not None and m["date"] in d.index:
        k = d.index.get_loc(m["date"])
        if k >= 20:
            now, before = d.iloc[k - days + 1:k + 1], d.iloc[k - days - 19:k - days + 1]
            size = (now["qty"].sum() / now["trades"].sum()) / (before["qty"].sum() / before["trades"].sum())
            taken = (now["deliv"].mean(), before["deliv"].median(), size)
    if heavy >= 2 and taken and taken[0] >= taken[1] + 8:
        big = f", in trades {taken[2]:.1f} times the usual size" if taken[2] >= 1.3 else ""
        out.append((2, "Large investor", f"volume {when} was {heavy:.1f} times normal and {taken[0]:.0f}% was kept overnight (usually {taken[1]:.0f}%){big}: a large {'buyer' if sign > 0 else 'seller'} was probably active"))
    elif heavy >= 2 and taken and taken[0] <= taken[1] - 5:
        out.append((2, "Short-term traders", f"volume {when} was {heavy:.1f} times normal but only {taken[0]:.0f}% was kept overnight (usually {taken[1]:.0f}%): mostly quick in-and-out trading"))
    elif heavy >= 2:
        out.append((1.5, "Unusual volume", f"volume {when} was {heavy:.1f} times normal, so someone was acting on something"))

    run = (mk.c[s].iloc[i - days] / mk.c[s].iloc[i - days - 20] - 1) * 100
    if run >= 25 and sign < 0:
        out.append((2, "Profit taking", f"it had risen {run:.0f}% in the month before, so holders were probably taking profits"))
    if run <= -15 and sign > 0:
        out.append((1.5, "Bounce after a fall", f"it had fallen {-run:.0f}% in the month before, so this looks like a bounce"))
    traded = mk.value[s].iloc[i - days + 1]
    if traded < 2e7:
        out.append((1, "Thinly traded", f"only about Rs {traded / 1e7:.1f} crore of it changes hands a day, so a few orders can move it this far"))
    swing = mk.r[s].iloc[i - days - 59:i - days + 1].std() * days ** 0.5
    if not out and abs(move) <= 2 * swing:
        out.append((0.5, "Ordinary swing", f"it often moves {swing:.1f}% in a {'week' if days > 1 else 'day'}, and this was within twice that"))
    return sorted(out, key=lambda x: -x[0])


def why(m: dict, data: str, mk: Market, ann: pd.DataFrame, news: pd.DataFrame, deals: pd.DataFrame, div: pd.DataFrame) -> tuple[str, str]:
    """The sentence shown for a miss, and the short name it is counted under."""
    s, day = m["symbol"], pd.Timestamp(m["date"])
    path = Path(data, f"{s}.csv")
    if not path.exists():
        return m["reason"], "Not checked"
    b = pd.read_csv(path)
    at = b.index[b["t"] == m["date"]]
    if not len(at) or at[0] < 5:
        return m["reason"], "Not checked"
    i = int(at[0])
    week = m["kind"] == "week"
    before = pd.Timestamp(b["t"].iloc[i - (5 if week else 1)])  # a week is stamped with the day it ended
    start = before + pd.Timedelta(hours=15 if week else 9)
    end = day + pd.Timedelta(hours=9 if m["kind"] == "gap" else 16)  # an opening cannot be caused by what came after it
    found = []

    mine = ann[(ann["symbol"] == s) & ~ann["desc"].astype(str).str.contains(DULL)] if len(ann) else ann
    now = mine[(mine["t"] >= start) & (mine["t"] <= end)] if len(mine) else mine
    earlier = mine[(mine["t"] >= start - pd.Timedelta(days=10)) & (mine["t"] < start)] if len(mine) else mine

    def quote(r):
        text = str(r.text)
        # what follows the standard opening is the substance
        said = re.sub(r"^.*?has informed the Exchange (about|regarding)\s*|^.*?with respect to recent news item captioned\s*", "", text, flags=re.I)
        said = "" if said.lower().startswith(str(r.desc).lower()[:14]) else said[:150].strip()
        return f"{r.desc}{': ' + said if said else ''} ({r.t:%d %b})"

    if len(now):
        found.append("Filed " + quote(now.sort_values("t").iloc[-1]))
    lock = limit_run(b, i)
    if lock:
        found.append(lock)
    elif abs(b["c"].iloc[i - 1] / b["c"].iloc[i - 2] - 1) >= 0.07 if i >= 2 else False:
        found.append(f"It had already moved {(b['c'].iloc[i - 1] / b['c'].iloc[i - 2] - 1) * 100:+.0f}% the day before")
    if not len(now) and len(earlier):
        # a run of limit days usually started with something: the last real filing before it
        found.append("Last filing before it, " + quote(earlier.sort_values("t").iloc[-1]))

    names = ann.loc[ann["symbol"] == s, "text"].astype(str).str.extract(r"^(.{4,60}?)\s+(?:Limited|Ltd\.?)\s+has informed", expand=False).dropna() if len(ann) else []
    if len(names) and len(news):
        name = re.sub(r"^The\s+", "", names.iloc[-1]).strip()
        near = news[(news["t"] >= start - pd.Timedelta(days=5)) & (news["t"] <= end)]
        near = near[near["low"].str.contains(name.lower(), regex=False)]  # cheap first look, then whole words
        hit = near[near["low"].str.contains(rf"\b{re.escape(name.lower())}\b")]
        if len(hit):
            r = hit.sort_values("t").iloc[-1]
            found.append(f"Headline: {str(r.title)[:140]} ({r.t:%d %b})")

    if len(deals):
        last = m["date"] if m["kind"] != "gap" else str(before.date())  # deals are published after the close
        d = deals[(deals["symbol"] == s) & (deals["day"] >= str(before.date())) & (deals["day"] <= last)]
        if len(d):
            net = d.assign(v=d["qty"] * d["price"] * d["side"].map({"BUY": 1, "SELL": -1})).groupby("client")["v"].sum()
            gross = (d["qty"] * d["price"]).groupby(d["client"]).sum()
            real = net[net.abs() > 0.2 * gross].sort_values(key=abs, ascending=False)
            found.append(f"Bulk deal: {real.index[0]} {'bought' if real.iloc[0] > 0 else 'sold'} Rs {abs(real.iloc[0]) / 1e7:.1f} cr" if len(real)
                         else f"Only day-trading firms in the bulk deals ({d['client'].nunique()}), which keeps the price swinging")
    if len(div):
        x = div[(div["symbol"] == s) & (div["exDate"] == m["date"])]
        if len(x):
            found.append(f"Traded without its Rs {x['amount'].sum():g} dividend from this day")

    hints = clues(m, mk, news)
    known = [f for f in found if f.startswith(("Filed", "Headline", "Bulk deal", "Traded without"))]
    if known:
        rest = [f for f in found if f not in known]
        extra = [h[2] for h in hints[:1]]
        text = ". ".join(f.rstrip(". ") for f in known[:2] + rest[:1] + [e[0].upper() + e[1:] for e in extra])
        return f"Found: {text}".replace("\ufffd", " "), "Filing, news or deal"
    weak = [f for f in found if f.startswith(("Locked", "It had already", "Only day"))]
    older = [f for f in found if f.startswith("Last filing")]
    if weak and weak[0].startswith("Locked"):
        hints = [(2.5, "Price limit run", weak[0][0].lower() + weak[0][1:])] + hints
    if not hints:
        text = "No clue in the market, its group, its volume or our filings and headlines. Possibly a private order or news we do not collect"
        return (f"{text}. {older[0]}" if older else text), "No clue"
    sure = "medium" if sum(h[0] for h in hints[:2]) >= 3 else "low"
    text = f"Likely ({sure} confidence): " + "; also ".join(h[2] for h in hints[:2])
    return (f"{text}. {older[0]}" if older else text).replace("\ufffd", " "), hints[0][1]


def main():
    if not EVAL.exists():
        return
    out = json.loads(EVAL.read_text(encoding="utf-8"))
    state = Path("state/forecaster.json")
    notebook = json.loads(state.read_text(encoding="utf-8")).get("misses", []) if state.exists() else []
    misses = out.get("misses", [])
    symbols = {m["symbol"] for m in misses + notebook}
    ann = table("data_history/announcements.csv.gz")
    if len(ann):
        ann = ann[ann["symbol"].isin(symbols)].copy()
        ann["t"] = pd.to_datetime(ann["at"], format="mixed", dayfirst=True, errors="coerce")
    news, deals, div = headlines(), table("data_history/bulk_deals.csv.gz"), table("data_history/dividends.csv")
    data = os.environ.get("ALGOVEDA_DATA", "data500")
    delivery = table("data_history/delivery.csv.gz")
    if len(delivery):
        delivery = delivery[delivery["symbol"].isin(symbols)]
    mk = Market(data, delivery)
    for m in misses:
        m["reason"], m["group"] = why(m, data, mk, ann, news, deals, div)
    # the chart counts the whole notebook by likeliest cause
    if notebook:
        counts = pd.Series([why(m, data, mk, ann, news, deals, div)[1] for m in notebook]).value_counts()
        out.setdefault("summary", {})["reasons"] = [[k, int(n)] for k, n in counts.items()]
    EVAL.write_text(json.dumps(out), encoding="utf-8")
    print(f"looked up {len(misses)} misses")


if __name__ == "__main__":
    main()
