"""Condenses every TigZig dataset into state/library.json for the website (repo root: python -m quant.library).

For each dataset: what it is and its newest rows. For each company: its insider trades, takeover and pledge
filings, related party dealings, sustainability report and announcements. For funds: returns and holdings.
Files are kept in data_history/tigzig and downloaded again only when TigZig has newer ones, and worked through
again only when they have changed.
"""
from __future__ import annotations

import datetime as dt
import json
import time
import urllib.request
import warnings
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

warnings.filterwarnings("ignore")
BASE = "https://api.tigzig.com"
DIR, OUT = Path("data_history/tigzig"), Path("state/library.json")
ROWS, COLS = 150, 14
VERSION = 1  # raise it when what is made from a file changes, so that kept results are made again
# bundles repeat the other tables; full fund price history is asked for fund by fund instead
SKIP = {"vigil.all_tables", "tremor.all_tables", "cricket.all_tables", "cricket.ball_by_ball", "mf.nav_history"}
HIDE = ("record_id", "seq_id", "seq_num", "pan", "xbrl_url", "filing_url", "application_no", "isin2", "tigzig_fund_code", "sebi_fund_code", "amfi_ssd_fund_id", "did", "pid")


def get(url: str, tries: int = 3) -> bytes:
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "algoveda"})
            return urllib.request.urlopen(req, timeout=600).read()
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(20 * (attempt + 1))


def catalogue() -> list[dict]:
    out = []
    for app in ("vigil", "tremor", "mf", "sif", "cricket", "news"):
        out += [{**d, "app": app} for d in json.loads(get(f"{BASE}/downloads/{app}"))["datasets"]]
    return out


def fetch(d: dict) -> Path | None:
    files = d.get("files", [])
    pick = next((f for fmt in ("csv.gz", "csv") for f in files if f["format"] == fmt), None)
    if not pick:
        return None
    path = DIR / f"{d['id']}.{pick['format']}"
    made = pick.get("generated_at")
    age = time.time() - path.stat().st_mtime if path.exists() else None
    stale = age is None or (made and path.stat().st_mtime < dt.datetime.fromisoformat(made.replace("Z", "+00:00")).timestamp())
    # the very large files change little, and cricket and US presidential filings are not Indian market data:
    # once a week is enough for all of them
    weekly = (pick.get("size_bytes") or 0) > 20e6 or d.get("app") == "cricket" or "trump" in d["id"]
    if stale and not (age is not None and weekly and age < 6 * 86400):
        try:
            data = get(pick["url"])
        except Exception as e:
            if age is None:
                raise
            print(f"  {d['id']}: not downloaded today ({type(e).__name__}), using the copy from before", flush=True)
            return path
        # written aside and then renamed, so that a run stopped halfway never leaves half a file that looks new
        part = path.with_name(path.name + ".part")
        part.write_bytes(data)
        part.replace(path)
    return path


def before(name: str, empty):
    """What the last library held, for a part that could not be made today: better than sending nothing."""
    try:
        return json.loads(OUT.read_text(encoding="utf-8"))[name]
    except (OSError, ValueError, KeyError):
        return empty


def cached(name: str, inputs: list[Path], make):
    """What make() gave last time, as long as the files it read are the same. Delete the cache folder to start over."""
    key = [VERSION, [[p.name, p.stat().st_size, int(p.stat().st_mtime)] for p in inputs]]
    file = DIR / "cache" / f"{name}.json"
    try:
        old = json.loads(file.read_text(encoding="utf-8"))
        if old["key"] == key:
            return old["value"]
    except (OSError, ValueError, KeyError):
        pass
    value = make()
    file.parent.mkdir(exist_ok=True)
    file.write_text(json.dumps({"key": key, "value": value}), encoding="utf-8")
    return value


def condensed(path: Path) -> dict:
    """What the website shows of one dataset: its newest rows."""
    frame, total = newest(path, ROWS)
    frame = frame[[c for c in frame.columns if c not in HIDE and not c.endswith("_pan") and frame[c].notna().any()][:COLS]]
    return {"cols": list(frame.columns), "rows": cells(frame), "total": total}


def date_column(cols) -> str | None:
    for want in ("date_of_rating", "trading_date", "published_utc", "broadcast_datetime", "broadcast_ts", "broadcast_dt", "broadcast_date", "month_end", "fortnight_end", "nav_date", "date", "month", "aaum_quarter_end", "start_date", "match_date", "sync_date"):
        if want in cols:
            return want
    return next((c for c in cols if "date" in c.lower()), None)


def when(s: pd.Series) -> pd.Series:
    return pd.to_datetime(s, errors="coerce", format="mixed", utc=True)


def chunks(path: Path):
    return pd.read_csv(path, chunksize=100_000, low_memory=False, dtype=str, on_bad_lines="skip")


def newest(path: Path, keep: int):
    """The newest rows of a file of any size, and how many it has."""
    best, total, col = None, 0, None
    for c in chunks(path):
        total += len(c)
        col = col or date_column(list(c.columns))
        if col:
            c = c.assign(_d=when(c[col]))
            best = pd.concat([best, c]) if best is not None else c
            best = best.sort_values("_d", ascending=False, na_position="last").head(keep)
        else:
            best = c.head(keep) if best is None else best
    return (best.drop(columns="_d", errors="ignore") if best is not None else pd.DataFrame()), total


def cells(frame: pd.DataFrame) -> list[list[str]]:
    return [["" if pd.isna(v) else str(v)[:140] for v in row] for row in frame.itertuples(index=False, name=None)]


def per_symbol(path: Path, cols: list[str], keep: int) -> dict[str, list]:
    best = None
    for c in chunks(path):
        key = c["current_symbol"].fillna(c["symbol"]) if "current_symbol" in c else c["symbol"]
        col = date_column(list(c.columns))
        c = c.assign(_s=key, _d=when(c[col]))[["_s", "_d", *[x for x in cols if x in c.columns]]]
        best = pd.concat([best, c]) if best is not None else c
        best = best.sort_values("_d", ascending=False).groupby("_s").head(keep)
    return {s: cells(g.drop(columns=["_s", "_d"])) for s, g in best.groupby("_s")}


def companies(paths: dict[str, Path]) -> dict[str, dict]:
    out: dict[str, dict] = {}

    def put(kind, data):
        for symbol, value in data.items():
            out.setdefault(symbol, {})[kind] = value

    put("insider", per_symbol(paths["vigil.insider_trading"], ["broadcast_datetime", "acq_name", "person_category", "transaction_type", "no_of_securities", "sec_value", "after_pct"], 6))
    put("takeover", per_symbol(paths["vigil.sast_disclosures"], ["broadcast_datetime", "acquirer_name", "acq_sale_type", "pct_acquired", "pct_sold", "pct_after"], 5))
    put("pledge", per_symbol(paths["vigil.encumbrance_events"], ["event_date_from", "promoter_name", "event_type", "encumbrance_type", "event_pct", "post_event_encumb_pct", "lender_name"], 5))
    put("news", per_symbol(paths["vigil.corp_announcements"], ["broadcast_ts", "category", "summary", "attachment_url"], 5))

    # related party dealings: the latest period, in all and with whom most
    best = None
    for c in chunks(paths["vigil.rpt_transactions"]):
        c = c.assign(_s=c["current_symbol"].fillna(c["symbol"]), _d=when(c["period_end_date"]), amount=pd.to_numeric(c["amount_during_period"], errors="coerce"))
        c = c[["_s", "_d", "counter_party", "transaction_type", "amount"]].dropna(subset=["_d", "amount"])
        best = pd.concat([best, c]) if best is not None else c
        best = best[best["_d"] == best.groupby("_s")["_d"].transform("max")]
    for symbol, g in best.groupby("_s"):
        top = g.groupby(["counter_party", "transaction_type"])["amount"].sum().nlargest(6)
        out.setdefault(symbol, {})["related"] = {"period": str(g["_d"].max().date()), "crore": round(g["amount"].sum() / 1e7, 1), "top": [[a, b, round(v / 1e7, 1)] for (a, b), v in top.items()]}

    esg = pd.read_csv(paths["vigil.brsr_companies"])
    wanted = {"report_year": "Report year", "revenue": "Revenue (Rs)", "total_workforce": "Workforce", "perm_emp_fem_pct": "Women among permanent staff %", "board_female_pct": "Women on the board %",
              "emp_wage_gap": "Pay gap, staff %", "tr_total": "Staff turnover %", "comp_health_safety": "Health and safety complaints", "posh_filed": "Harassment complaints", "export_pct": "Exports, % of sales", "countries_served": "Countries served"}
    for _, r in esg.iterrows():
        out.setdefault(r["symbol"], {})["esg"] = [[label, str(r[c])] for c, label in wanted.items() if c in r and pd.notna(r[c])]
    return out


def funds(paths: dict[str, Path]) -> dict:
    """The 200 largest direct share and mixed funds: returns from their daily prices, and what they hold."""
    s = pd.read_csv(paths["mf.scheme_details_latest"], low_memory=False)
    s = s[(s["is_active"] == True) & s["category_group_clean"].isin(["Equity Scheme", "Hybrid Scheme"]) & (s["scheme_plan"] == "Direct")]  # noqa: E712
    s = s[s["scheme_name"].str.contains("growth", case=False) & ~s["scheme_name"].str.contains("idcw|dividend|bonus", case=False)]
    s = s.assign(aum=pd.to_numeric(s["amfi_daily_fund_aum_cr_all_plans"], errors="coerce")).sort_values("aum", ascending=False).drop_duplicates("fund_name_latest").head(200)
    nav = {}
    since = (dt.date.today() - dt.timedelta(days=5 * 366 + 20)).isoformat()
    codes = [str(int(c)) for c in s["scheme_code"]]
    for i in range(0, len(codes), 20):
        reply = get(f"{BASE}/mf/v1/nav?schemes={','.join(codes[i:i + 20])}&since={since}&format=csv").decode("utf-8", "replace")
        import io
        t = pd.read_csv(io.StringIO(reply), comment="#")
        for code, g in t.groupby("scheme_code"):
            nav[str(int(code))] = g.set_index(pd.to_datetime(g["date"]))["nav"].sort_index()
        time.sleep(1)

    def gain(series, days, yearly):
        start = series[series.index <= series.index[-1] - pd.Timedelta(days=days)]
        if not len(start):
            return None
        r = series.iloc[-1] / start.iloc[-1]
        return round(float((r ** (365 / days) - 1 if yearly else r - 1) * 100), 2)

    holdings = pd.read_csv(paths["mf.portfolio_holdings"], low_memory=False)
    holdings = holdings[holdings["month_end"] == holdings["month_end"].max()]
    rows = []
    for r in s.itertuples():
        series = nav.get(str(int(r.scheme_code)))
        if series is None or len(series) < 2:
            continue
        rows.append([int(r.scheme_code), r.fund_name_latest, str(r.category_sub).replace(" Fund", ""), round(float(r.aum or 0)), round(float(series.iloc[-1]), 2),
                     gain(series, 30, False), gain(series, 182, False), gain(series, 365, False), gain(series, 1095, True), gain(series, 1825, True)])
    held = {name: [[str(a.nse_symbol if pd.notna(a.nse_symbol) else ""), str(a.security_name)[:60], round(float(a.pct_of_fund), 2)] for a in g.sort_values("pct_of_fund", ascending=False).head(25).itertuples()]
            for name, g in holdings.groupby("fund_name")}
    return {"rows": rows, "holdings": held, "month": str(holdings["month_end"].max())}


def cricket(paths: dict[str, Path]) -> list:
    out = []
    for key, path in paths.items():
        if not key.startswith("cricket.ball_by_ball_"):
            continue
        head = list(pd.read_csv(path, nrows=1).columns)
        bat = next((c for c in ("batter", "striker") if c in head), None)
        runs = next((c for c in ("runs_batter", "runs_off_bat", "batter_runs") if c in head), None)
        kind = next((c for c in ("wicket_type", "wicket_kind", "dismissal_kind") if c in head), None)
        if not (bat and runs and "bowler" in head and kind):
            print(f"  cricket leaders skipped for {key}: columns are {head[:25]}")
            continue
        r = pd.read_csv(path, usecols=[bat, runs, "bowler", kind], low_memory=False)
        scorers = r.groupby(bat)[runs].sum().nlargest(10)
        takers = r[r[kind].notna() & ~r[kind].isin(["run out", "retired hurt", "retired out", "obstructing the field"])].groupby("bowler").size().nlargest(10)
        out.append({"name": key.replace("cricket.ball_by_ball_", "").replace("_", " "), "runs": [[a, int(b)] for a, b in scorers.items()], "wickets": [[a, int(b)] for a, b in takers.items()]})
    return out


def main():
    DIR.mkdir(parents=True, exist_ok=True)
    sets, paths = [], {}
    listed = catalogue()
    # the server is slow to send, so four are asked for at a time
    with ThreadPoolExecutor(4) as pool:
        asked = {d["id"]: pool.submit(fetch, d) for d in listed if d["id"] not in SKIP}
    for d in listed:
        meta = {"id": d["id"], "app": d["app"], "title": d["title"], "about": d.get("description", "")[:400], "by": d.get("publisher", ""), "covers": d.get("coverage", ""),
                "files": [[f["format"], f["url"]] for f in d.get("files", [])][:3], "cols": [], "rows": [], "total": d.get("row_count")}
        if d["id"] not in SKIP:
            try:
                path = asked[d["id"]].result()
                if path:
                    paths[d["id"]] = path
                    meta.update(cached(d["id"], [path], lambda: condensed(path)))
            except Exception as e:
                meta["about"] = f"Could not be read today. {meta['about']}"
                print(f"  {d['id']}: {type(e).__name__}: {str(e)[:120]}", flush=True)
        sets.append(meta)
        print(f"{d['id']}: {len(meta['rows'])} of {meta['total']}", flush=True)
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(), "datasets": sets}
    for name, make in (("companies", companies), ("funds", funds), ("cricket", cricket)):
        try:
            # fund returns come from the network, so only the other two can be kept
            used = [p for k, p in sorted(paths.items()) if k.startswith("vigil." if name == "companies" else "cricket.")]
            out[name] = make(paths) if name == "funds" else cached(name, used, lambda: make(paths))
        except Exception as e:
            print(f"  {name} not built: {type(e).__name__}: {str(e)[:200]}", flush=True)
            out[name] = before(name, {} if name != "cricket" else [])
    OUT.write_text(json.dumps(out), encoding="utf-8")
    print(f"library: {len(sets)} datasets, {len(out['companies'])} companies, {len(out['funds'].get('rows', []))} funds, {OUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
