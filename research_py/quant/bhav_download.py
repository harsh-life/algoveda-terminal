"""Download NSE daily bhavcopy files (every stock that traded each day, including ones delisted later).
Resumable: files already present are skipped. Weekends and holidays simply have no file."""
from __future__ import annotations
import datetime as dt
import sys
import warnings
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

warnings.filterwarnings("ignore")
from jugaad_data.nse import bhavcopy_save

OUT = Path("bhav")


def one(d: dt.date):
    f = OUT / f"cm{d.strftime('%d%b%Y')}bhav.csv"
    if f.exists() or (OUT / f".none_{d}").exists():
        return d, "have"
    try:
        bhavcopy_save(d, str(OUT))
        return d, "ok"
    except Exception as e:
        # holidays return an error; remember them so a rerun is quick
        (OUT / f".none_{d}").write_text(str(e)[:80])
        return d, "none"


def main():
    start = dt.date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else dt.date(2019, 1, 1)
    end = dt.date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else dt.date.today()
    OUT.mkdir(exist_ok=True)
    days = [start + dt.timedelta(n) for n in range((end - start).days + 1) if (start + dt.timedelta(n)).weekday() < 5]
    done = ok = 0
    with ThreadPoolExecutor(6) as ex:
        for d, s in ex.map(one, days):
            done += 1
            ok += s in ("ok", "have")
            if done % 100 == 0:
                print(f"{done}/{len(days)} days processed, {ok} files", flush=True)
    print(f"finished: {ok} trading day files in {OUT}", flush=True)


if __name__ == "__main__":
    main()
