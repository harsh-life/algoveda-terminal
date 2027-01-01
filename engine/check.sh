#!/bin/sh
# Run inside the phone's Linux: do Node, Python, the model libraries and the dashboard itself work there?
set -e
cd /opt/algoveda
echo "node $(node -v)"
kaggle --version
node --import tsx -e "import('./engine/scheduler.mjs').then((m) => console.log('scheduler ok: ' + m.JOBS.length + ' jobs'))"
python - <<'PY'
import numpy as np, pandas, scipy, sklearn, lightgbm, xgboost, talib, yfinance
x = np.random.default_rng(0).random((20000, 20))
m = lightgbm.LGBMRegressor(n_estimators=100, verbose=-1).fit(x, x[:, 0])
print(f"python ok: lightgbm {lightgbm.__version__} trained, error {abs(m.predict(x) - x[:, 0]).mean():.4f}; xgboost {xgboost.__version__}; sklearn {sklearn.__version__}")
PY
node --import tsx dashboard/server.mjs > /tmp/dashboard.log 2>&1 &
server=$!
python - <<'PY'
import time, urllib.request
for i in range(90):
    try:
        page = urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:4177/", headers={"Cookie": "av=" + __import__("os").environ["ALGOVEDA_TOKEN"]}), timeout=5).read()
        print(f"dashboard ok: {len(page)} bytes after {i}s")
        break
    except Exception as e:
        last = e
        time.sleep(1)
else:
    print("dashboard failed:", last, open("/tmp/dashboard.log").read()[-600:])
    raise SystemExit(1)
PY
kill $server
