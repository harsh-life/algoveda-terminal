"""Download NSE daily bhavcopy files (every stock that traded each day, including ones delisted later).
Resumable: files already present are skipped. Weekends and holidays simply have no file."""
from __future__ import annotations
import datetime as dt
import io
import sys
import urllib.request
import warnings
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

warnings.filterwarnings("ignore")
from jugaad_data.nse import bhavcopy_save

OUT = Path("bhav")
ZIP = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{:%Y%m%d}_F_0000.csv.zip"


def zipped(d: dt.date, f: Path) -> None:
    """The exchange's own zip, which can be out before the file the library asks for."""
    req = urllib.request.Request(ZIP.format(d), headers={"User-Agent": "Mozilla/5.0"})
    with zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(req, timeout=30).read())) as z:
        f.write_bytes(z.read(z.namelist()[0]))


def one(d: dt.date):
    f = OUT / f"cm{d.strftime('%d%b%Y')}bhav.csv"
    if f.exists() or (OUT / f".none_{d}").exists():
        return d, "have"
    try:
        bhavcopy_save(d, str(OUT))
        return d, "ok"
    except Exception:
        try:
            zipped(d, f)
            return d, "ok"
        except Exception as e:
            # holidays return an error; remember them so a rerun is quick. A recent day may only be late
            if (dt.date.today() - d).days > 7:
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
