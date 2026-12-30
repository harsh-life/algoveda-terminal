"""The weekly forward test of the GPU model: a list is recorded before anyone knows how it will do.

ALGOVEDA_DATA=data_bhav python -m quant.weekly_picks          (repo root; run at the weekend)
ALGOVEDA_DATA=data_bhav python -m quant.weekly_picks score    only re-score the lists already recorded

1. Brings prices, delivery figures and filings up to date from NSE.
2. Sends the table to a private Kaggle dataset and runs gpu/picks on a GPU (about 10 minutes of quota).
3. Records the 20 easily traded stocks it rates highest in state/model_picks.json. Lists are never changed.
4. Scores them: each is bought at the first open after the day it was recorded, held 21 trading days,
   charged 0.6%, and the lists running at one time share the money equally. Writes state/model_session.json.
"""
from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices
from .features import LABELS, build_panel

warnings.filterwarnings("ignore")
HOLD, TOP, COST, TRADED, START = 21, 20, 0.006, 1e8, 100_000
USER, DATASET, KERNEL = "levitatelabs", "algoveda-picks-panel", "algoveda-gpu-picks"
UPLOAD, OUTPUT = Path("data_history/kaggle_picks"), Path("data_history/kaggle_picks_out")
LOG, SESSION = Path("state/model_picks.json"), Path("state/model_session.json")
PENDING = Path("state/weekly_pending.json")


def run(*cmd, check=True):
    print(">", " ".join(cmd), flush=True)
    env = {**__import__("os").environ, "PYTHONPATH": "research_py", "PYTHONIOENCODING": "utf-8"}
    r = subprocess.run(cmd, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", shell=cmd[0] == "npx" and sys.platform == "win32")
    print("\n".join((r.stdout + r.stderr).strip().splitlines()[-4:]), flush=True)
    if check and r.returncode:
        raise SystemExit(f"stopped: {' '.join(cmd)} failed")
    return r.stdout


def refresh():
    files = [dt.datetime.strptime(f.name[2:11], "%d%b%Y").date() for f in Path("bhav").glob("cm*.csv")]
    start = max(files) - dt.timedelta(days=7)
    # a day asked for before NSE had published it was remembered as a holiday: ask again
    for n in range((dt.date.today() - start).days + 1):
        Path(f"bhav/.none_{start + dt.timedelta(n)}").unlink(missing_ok=True)
    run(sys.executable, "-m", "quant.bhav_download", str(start))
    run("npx", "tsx", "src/cli.ts", "history", "dividends", check=False)
    run(sys.executable, "-m", "quant.bhav_build")
    run(sys.executable, "-m", "quant.delivery")
    from .events import fetch
    fetch(update=True)


def export():
    sys.path.insert(0, "research_py/gpu")
    from extras import extras

    prices = load_prices(min_turnover=1e7)
    panel = build_panel(prices, 1e7)
    panel = panel[[c for c in panel.columns if c not in LABELS]].astype("float32")
    ahead = pd.concat([pd.DataFrame({"symbol": s, "t": p.index, "d21": (p["c"].shift(-21) / p["o"].shift(-1) - 1) * 100}) for s, p in prices.items() if s != BENCH])
    move = ahead.set_index(["t", "symbol"])["d21"].reindex(panel.index).to_numpy("float32")
    t = panel.index.get_level_values("t").to_numpy("datetime64[D]").astype("int32")
    symbol = panel.index.get_level_values("symbol").to_numpy(str)
    names, E = extras(t, symbol)
    last = pd.Timestamp(panel.index.get_level_values("t").max())
    newest = t == t.max()
    if (dt.date.today() - last.date()).days > 5:
        raise SystemExit(f"stopped: newest prices are from {last.date()}, too old for a forward test")
    if np.isfinite(E[newest, 0]).mean() < 0.5:
        raise SystemExit("stopped: delivery figures for the newest day are missing")
    UPLOAD.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(UPLOAD / "panel.npz", X=panel.to_numpy("float32"), E=E, t=t, symbol=symbol, cols=np.array(list(panel.columns)), d21=move)
    (UPLOAD / "dataset-metadata.json").write_text(json.dumps({"title": DATASET, "id": f"{USER}/{DATASET}", "licenses": [{"name": "other"}]}))
    print(f"table: {len(t):,} rows to {last.date()}, {int(newest.sum())} stocks on the newest day", flush=True)
    return last


def wait(what, args, good, minutes):
    for _ in range(minutes * 2):
        out = run("kaggle", *args, check=False)
        if good in out:
            return
        if "ERROR" in out or "CANCEL" in out:
            raise SystemExit(f"stopped: the Kaggle {what} failed")
        time.sleep(30)
    raise SystemExit(f"stopped: the Kaggle {what} was not ready after {minutes} minutes")


def rate(last):
    if "ready" in run("kaggle", "datasets", "status", f"{USER}/{DATASET}", check=False):
        run("kaggle", "datasets", "version", "-p", str(UPLOAD), "-m", str(last.date()), "-d")
    else:
        run("kaggle", "datasets", "create", "-p", str(UPLOAD))
    time.sleep(60)  # the new version takes a moment to replace the old one's "ready"
    wait("dataset", ["datasets", "status", f"{USER}/{DATASET}"], "ready", 30)
    run("kaggle", "kernels", "push", "-p", "research_py/gpu/picks")
    # Kaggle can keep a run queued for hours: note it, so a later `collect` can pick the result up
    PENDING.write_text(json.dumps({"date": str(last.date())}))
    time.sleep(60)
    wait("run", ["kernels", "status", f"{USER}/{KERNEL}"], "COMPLETE", 90)
    return fetched(last)


def fetched(last):
    run("kaggle", "kernels", "output", f"{USER}/{KERNEL}", "-p", str(OUTPUT), "-o")
    z = np.load(OUTPUT / "picks.npz")
    rated = str(np.datetime64(int(z["t"]), "D"))
    if rated != str(last.date()):
        raise SystemExit(f"stopped: Kaggle rated {rated}, not {last.date()} (it read an older dataset)")
    return pd.Series(z["p"], index=z["symbol"].astype(str))


def collect():
    """Records the list of a run that finished after the script had stopped waiting for it."""
    if not PENDING.exists():
        return
    last = pd.Timestamp(json.loads(PENDING.read_text())["date"])
    log = json.loads(LOG.read_text()) if LOG.exists() else []
    if not (log and log[-1]["date"] >= str(last.date())):
        status = run("kaggle", "kernels", "status", f"{USER}/{KERNEL}", check=False)
        if "COMPLETE" not in status:
            return print(f"the run for {last.date()} has not finished yet")
        record(last, fetched(last))
    PENDING.unlink()


def risky_on(day, file=Path("state/crash.json")):
    """The crash model's riskiest third, as src/strategies/crash_risk.ts reads it: only for the few days after its date."""
    try:
        got = json.loads(file.read_text())
        age = (day - pd.Timestamp(got["asOf"])).days
        return set(got["third"]) if 0 <= age <= 5 else set()
    except (OSError, ValueError, KeyError):
        return set()


def record(last, scores):
    prices = load_prices(min_turnover=1e7)
    traded = [s for s in scores.index if s in prices and (prices[s]["c"] * prices[s]["v"]).loc[:last].tail(60).median() >= TRADED
              and prices[s].index.max() == last and prices[s]["c"].iloc[-1] >= 20]
    risky = risky_on(last)
    if not risky:
        print("no fresh crash list: nothing is left out on its account", flush=True)
    picks = scores[[s for s in traded if s not in risky]].nlargest(TOP).index.tolist()
    log = json.loads(LOG.read_text()) if LOG.exists() else []
    log.append({"date": str(last.date()), "recorded": str(dt.date.today()), "picks": picks})
    LOG.write_text(json.dumps(log))
    print(f"recorded for {last.date()}: {', '.join(picks)}", flush=True)


def account(log, close, opens, nifty):
    """Daily worth of the lists. Each starts at the first open after it was recorded."""
    days = close.index
    close = close.ffill()
    lists = []
    for item in log:
        after = np.flatnonzero(days > pd.Timestamp(item["recorded"]))
        if len(after):
            # a share that costs more than one pick's money cannot be bought, so it is not scored either
            part, asof = START / len(item["picks"]), close.loc[:item["date"]].iloc[-1]
            lists.append((int(after[0]), [s for s in item["picks"] if s in close.columns and not asof[s] > part]))
    if not lists:
        return None
    first = lists[0][0]
    worth, curve, marks = float(START), [], []
    for i in range(first, len(days)):
        moves = []
        for k, names in lists:
            if not k <= i < k + HOLD:
                continue
            base = opens.iloc[i][names].fillna(close.iloc[i - 1][names]) if i == k else close.iloc[i - 1][names]
            r = float((close.iloc[i][names] / base - 1).mean())
            moves.append(r - (COST if i == k else 0))
        worth *= 1 + (float(np.mean(moves)) if moves else 0.0)
        curve.append((days[i], worth))
    k, names = lists[-1]
    bought = opens.iloc[k][names].fillna(close.iloc[k][names])
    price = close.iloc[-1][names]
    marks = [{"symbol": s, "qty": int(worth / len(names) // price[s]), "bought": round(float(bought[s]), 2), "price": round(float(price[s]), 2),
              "gain": round(float((price[s] - bought[s]) * (worth / len(names) // price[s]))), "gainPct": round(float(price[s] / bought[s] - 1) * 100, 2)}
             for s in names if np.isfinite(price[s])]
    values = np.array([v for _, v in curve])
    drop = float((values / np.maximum.accumulate(np.maximum(values, START)) - 1).min() * 100)
    base = nifty.loc[:days[first]].iloc[-2] if len(nifty.loc[:days[first]]) > 1 else nifty.iloc[0]
    return {"curve": curve, "worth": worth, "drop": drop, "nifty": float(nifty.loc[:days[-1]].iloc[-1] / base - 1) * 100, "positions": marks, "lists": len(lists)}


def waiting(entry, close):
    """The list as orders: an equal share of the money for each, at the close of the day it was made."""
    upto, part = close.loc[:entry["date"]], START / len(entry["picks"])
    out = []
    for s in entry["picks"]:
        seen = upto[s].dropna() if s in upto else []
        price = float(seen.iloc[-1]) if len(seen) else None
        qty = int(part // price) if price else 0
        out.append({"symbol": s, "side": "buy", "decidedOn": entry["date"], "price": price, "qty": qty, "value": qty * price if price else None, "reason": "One of the model's 20 picks this week" if qty else "Not bought: one share costs more than this pick's money"})
    return out


def score():
    log = json.loads(LOG.read_text()) if LOG.exists() else []
    if not log:
        return
    prices = load_prices(min_turnover=1e7)
    close = pd.DataFrame({s: p["c"] for s, p in prices.items() if s != BENCH}).sort_index()
    opens = pd.DataFrame({s: p["o"] for s, p in prices.items() if s != BENCH}).reindex(close.index)
    a = account(log, close, opens, prices[BENCH]["c"])
    # until the first list is bought the test shows as waiting
    session = {"name": "model", "startedOn": log[0]["date"], "lastDate": str(close.index[-1].date()), "start": START, "equity": START, "ret": 0,
               "nifty": 0, "worst": 0, "curve": [], "days": 0, "positions": [], "cash": START, "trades": 0,
               "pending": waiting(log[-1], close)}
    if a:
        entered = pd.Timestamp(log[-1]["recorded"]) < close.index[-1]
        session.update(startedOn=str(a["curve"][0][0].date()), equity=round(a["worth"]), ret=(a["worth"] / START - 1) * 100, nifty=a["nifty"],
                       worst=a["drop"], curve=[[str(d.date()), round(v)] for d, v in a["curve"][-250:]], days=len(a["curve"]), positions=a["positions"],
                       cash=0, pending=[] if entered else session["pending"])
    SESSION.write_text(json.dumps(session))
    print(f"scored {a['lists'] if a else 0} of {len(log)} lists: {session['ret']:.2f}% against Nifty {session['nifty']:.2f}%", flush=True)


def main():
    Path("state").mkdir(exist_ok=True)
    if sys.argv[1:] == ["collect"]:
        collect()
    elif sys.argv[1:] != ["score"]:
        refresh()
        last = export()
        log = json.loads(LOG.read_text()) if LOG.exists() else []
        if log and log[-1]["date"] >= str(last.date()):
            print(f"a list for {log[-1]['date']} is already recorded")
        else:
            record(last, rate(last))
            PENDING.unlink(missing_ok=True)
    score()
    run("npx", "tsx", "src/sync/snapshot.ts", check=False)


if __name__ == "__main__":
    main()
