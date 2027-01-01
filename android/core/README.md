# The phone's own jobs

Kotlin rewrite of the computer's research jobs, so that the phone can run them. Not part of the app yet.

| Python | Kotlin | State |
|---|---|---|
| `quant/intraday.py` `panel()` | `Panel.kt` | matches on made-up and real files |
| `quant/short_open.py` `bhav()` | `Files.kt` | matches on the real files |
| the CSV folders | `Store.kt` | the phone's own packed price history, one file a day; figures read back exactly |
| LightGBM training and scoring | | next |
| morning list, downloads, schedule | | after that |

`.github/workflows/core.yml` runs the Python and the Kotlin on the same made-up files and fails on any difference.

`Panel.stream` holds a few shares' prices at a time and hands on each row as it is made, so the phone does not need the whole history in memory.
