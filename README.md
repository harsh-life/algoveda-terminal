# AlgoBot

Offline algorithmic-trading **research and paper-trading engine** for Indian equities.
TypeScript core (fast, event-driven, tested) + optional Python research layer (ML signals).
Everything runs from local CSV files; the only network call is the optional `fetch`.

> Research tooling, not investment advice. It places **no real orders** — there is deliberately no
> broker connection. Paper-trade for a long time before risking money, and never trust a backtest
> you haven't stress-tested.

## Quick start

```bash
npm install
npm run bot -- gen                       # synthetic offline market (to test the machinery)
# or real data (needs internet once):   npm run bot -- fetch
npm run bot -- compare                   # every strategy side by side
npm run bot -- backtest --strategy trend_ensemble --report     # -> reports/trend_ensemble.html
npm test
```

## What makes it trustworthy

| Concern | How it's handled |
|---|---|
| Lookahead bias | Signals form on bar *t*'s close, fill at bar *t+1*'s open. Indicators are causal, and **a test re-runs every strategy with the future truncated and requires identical decisions**. |
| Unrealistic fills | Slippage (bps), gap-aware stops (a gap below the stop fills at the open), stop wins if stop & target hit the same bar, liquidity cap (% of 20-day volume). |
| Costs | Indian delivery/intraday models: STT, stamp duty, exchange & SEBI fees, GST, DP charge. Presets in `src/costs.ts`; `stress` re-runs at 2x–5x. |
| Overfitting | `optimize` reports **neighbour stability** (plateau vs lucky spike); `walkforward` reports only stitched out-of-sample results + efficiency; `montecarlo` bootstraps the equity path. |
| Blow-ups | Position sizing by risk (ATR stop), per-position cap, max positions, portfolio **drawdown kill-switch** with cooldown, optional benchmark regime filter. |
| Dirty data | Loader sorts, de-dupes, repairs OHLC and drops impossible bars. Yahoo data is split/dividend-adjusted. |

## Commands

```
gen | fetch | info                         data
strategies | backtest | compare           research
optimize k=a,b,c ... --objective sharpe   grid search with stability
walkforward --train 504 --test 126        rolling out-of-sample
montecarlo --paths 2000                   path uncertainty
stress                                    cost/slippage stress
signals --strategy S                      what to do at the next open
paper init|run|status [name] ...          persistent paper-trading session
```

Common flags: `--symbols A,B --from --to --capital --max-positions --sizing risk|fixed|volTarget --risk 0.01 --cost delivery|intraday|none --slippage 5 --kill 0.25 --regime-sma 200`.
Strategy parameters are passed as `k=v`, e.g. `backtest --strategy donchian entryN=40 exitN=15`.

## Strategies

`sma_cross`, `rsi_reversion`, `donchian`, `supertrend`, `bollinger_reversion`, `macd_adx`,
`momentum_rotation` (cross-sectional), `trend_ensemble` (6 votes), `ml_scores` (external model), `buy_hold`.
Add one by creating a `StrategyDef` in `src/strategies/` — return `Decision`s from `onBar`; the engine does sizing, fills, stops and costs.

## Daily paper-trading loop

```bash
npm run bot -- fetch                                  # refresh data (online)
npm run bot -- paper init mybook --strategy momentum_rotation   # once
npm run bot -- paper run mybook                       # every evening: fills yesterday's orders, queues tomorrow's
npm run bot -- paper status mybook
```
State is saved atomically in `state/`; the replay is deterministic.

## Python ML layer (optional)

```bash
pip install -r research_py/requirements.txt
python research_py/train_ml.py                        # walk-forward gradient boosting -> signals/ml_scores.csv
npm run bot -- backtest --strategy ml_scores
```
Scores are produced with an expanding window **and an embargo**, so every score is out-of-sample. The script prints rank-IC and decile spread first — if IC ≈ 0 there is no signal; don't trade it.

## Honest limitations

* Daily bars only (no intraday / order book). Long-only (Indian cash equities can't be shorted overnight).
* Survivorship bias: the default universe is today's Nifty 50 — past results flatter reality. Use point-in-time constituents for serious work.
* Synthetic data (`gen`) has no real edge; it only proves the plumbing.
* Going live needs a broker adapter, order-state reconciliation, and SEBI-compliant algo registration — intentionally out of scope.

---

## Measured results (read the caveats)

Method: parameters chosen on **2016–2022 only**; **2023-01 → 2026-12 was run once as an untouched hold-out**.
Costs (STT, stamp, GST, DP), 5 bps slippage, liquidity cap and 6% cash yield are all included.

| Strategy / universe | Hold-out CAGR | Hold-out max DD | Sharpe | Nifty 50 (same period) |
|---|---|---|---|---|
| `trend_ensemble`, Nifty 100 (large caps) | 15.9% | -24.6% | 0.62 | 9.2% CAGR, -15.8% DD, Sharpe 0.26 |
| `trend_ensemble`, Nifty 500 | 35.6% | -23.8% | 1.39 | |
| ↳ `--profile balanced` (+graded de-risk) | 33.7% | **-21.1%** | 1.38 | |
| ↳ `--profile defensive` (+vol target) | 28.4% | **-19.2%** | 1.26 | |
| `momentum_rotation`, 575 stocks, 8 names | 37.2% | -33.7% | 1.27 | |
| ↳ `--profile aggressive` | 29.3% | -23.7% | 1.15 | |
| `momentum_rotation`, Nifty 100 only | 7.7% | -22.5% | 0.15 | ≈ no edge over the index |

### Why you must NOT expect the big numbers forward
* **Survivorship bias.** The universe is *today's* NSE constituents; stocks that were delisted or fell out of the indices are missing. The wider the universe (more small/micro-caps), the bigger the inflation. The large-cap rows are the most trustworthy; 35–40% CAGR is not a forecast.
* **2023–26 was a small/mid-cap bull market**, which flatters trend/momentum on broad universes.
* The honest large-cap estimate is roughly **index return + 5–7%/yr with a similar-sized drawdown**, and only if the regime resembles the test period.

### What was tried and rejected (so you don't repeat it)
Market-regime entry filter (hurt return, didn't cut drawdown) · tighter 3-ATR stops (hurt) · symbol cooldown after losses and
losing-streak risk brake (each cost ~2% CAGR) · ML scores on synthetic data (correctly found no signal).
What worked: **graded drawdown de-risking** (cut hold-out max drawdown 2–10 pts for ~2–8 pts of CAGR) and, in-sample, volatility targeting.

### Learning ("self-improvement")
`--strategy adaptive base=trend_ensemble [lessons=state/lessons.json]` tags every entry with its context (trend strength, extension,
RSI, volatility, regime, relative strength), studies its own closed trades, vetoes contexts proven to lose (needs ≥25 trades and
a confidence bound below 0R) and sizes by learned expectancy. `learn --to DATE` pre-trains on the past; `lessons` shows what it learned.
Measured effect is small (≈ +0.7% CAGR, within noise) — it is a safety net against repeating a proven mistake, not a profit engine.

### Universe
`universe` builds `config/universe.json` from NSE lists (751 unique stocks by default; `--index all` adds every listing, mostly
illiquid). `fetch --missing --workers 4` resumes downloads. `--min-turnover` (default ₹1 cr/day) screens out untradeable names.

## Dashboard and one-click start

Double click `Start_AlgoBot.bat`. It installs what is missing on first run, picks the biggest price folder, and opens http://localhost:4177.
Tabs: Tonight (shortlist), Track record, What it learned, Practice portfolio, Prices. Buttons on each tab run the downloads, the learning round and the paper portfolio update. Nothing places real orders.

## Python research layer (`research_py/quant`)

numpy, pandas, TA-Lib, scikit-learn, LightGBM, XGBoost, SciPy, statsmodels, PyPortfolioOpt, quantstats.
`python -m quant.run all --fast --sample-every 4` runs a walk-forward loop: every 126 days it trains several models, keeps the one with the best recent rank-IC, weights past misses higher, and shortens its memory when the market has drifted. Tests: `python -m pytest research_py/tests` (feature causality, purge gap) and `npm test`.

### Measured, out of sample, 2020 to 2026, 687 liquid stocks, next open to next close, 0.15% round trip cost

| Picks per day | Average net per day | Days at +1% or more | Days at +2% or more | Max drawdown |
|---|---|---|---|---|
| top 3 | +0.03% | 15% | 7% | -63% |
| top 5 | -0.02% | 13% | 5% | -72% |
| top 10 | -0.05% | 9% | 3% | -76% |

The score ranks stocks correctly (average next day move climbs from -0.42% in the lowest tenth to +0.02% in the highest), but the average stock loses about 0.15% between open and close in this data, so a long-only daily pick list does not make money after costs. A steady 1 to 2% a day was not reached, and no result here supports expecting it.

## Overnight gap results and fine tuning (latest)

Idea: buy near the close, sell at the next open, only stocks a retail order could really fill (20 day turnover of Rs 5 crore or more, price Rs 20 or more, not locked at a price limit), 0.25% round trip cost.

| Method | Average per day (net) | Winning days | Days at +1% | Deepest drop |
|---|---|---|---|---|
| Online regression forecaster, top 5 (`predict`) | +0.28% | 64% | 20% | -25% |
| Tree models, top 5, 2020 to 2026 | +0.43% | 76% | 22% | -34% |
| Tree models, top 5, hold-out 2024 onward | +0.35% | 71% | 15% | -10% |

What made the numbers look better than they were: stocks locked at their upper circuit gap up again the next morning but a buy order never fills there. Filtering them cut the first result from +1.5% a day to about +0.3%.

Fine tuning (`python -m quant.tune`): conviction gates, volatility tilts, score weighting and pool size were tried on 2020 to 2023 only. None beat plain top 5 by more than noise, so the plain version is kept. Concentrating into fewer names raises the worst day (down to -22%) without a better average.

Data check: Yahoo opens match NSE official opens (median difference 0.000%, tested on 12 stocks with `jugaad-data`). The overnight gain and intraday fade shows up in NSE's own prices. Survivorship is the remaining problem: the universe is today's listed stocks, and the average stock gains about 0.2% a day overnight here, which is not a believable long-run figure. Expect real results below these.

Reaching 1% a day was not achieved. Leverage would scale returns and drawdowns together and add funding cost, so it is not built in.

## Libraries installed (Python)

Data: yfinance, nselib, jugaad-data, pandas-datareader, alpha_vantage, finnhub-python (free key needed, set `FINNHUB_API_KEY`; US focused).
Modelling: scikit-learn, LightGBM, XGBoost, statsmodels, arch, hmmlearn, optuna, shap, tsfresh, feature-engine.
Portfolio and risk: PyPortfolioOpt, skfolio, riskfolio-lib, quantstats, empyrical-reloaded, pyfolio-reloaded, alphalens-reloaded.
Backtesting and indicators: vectorbt, backtesting.py, TA-Lib, ta.
All 25 imports were checked together after install. The bot's own pipeline currently uses the modelling, portfolio and TA-Lib ones; the rest are available for research.

## Blending the two forecasters (`python -m quant.blend`)

Average of the daily rank from the tree models and the online regression (their ranks correlate at 0.56, so they see different things). Top 5, after 0.25% costs, tradable stocks only.

| Weight on trees | Hold-out 2024 onward, avg per day | Worst day | Deepest drop | Excess over average stock |
|---|---|---|---|---|
| 0% (regression only) | +0.20% | -11.5% | -21% | +0.02% |
| 50% | +0.35% | -6.8% | -11% | +0.17% |
| 100% (trees only) | +0.33% | -8.9% | -10% | +0.15% |

The blend is a small gain in average and a smaller worst day, not a step change. The last column is the more honest edge: what the picks earned beyond the average tradable stock, which strips out part of the survivorship lift. About +0.15% a day, so well under 1%.

## Survivorship-free check (`bhav_download`, `bhav_build`)

`python -m quant.bhav_download` pulls NSE's daily bhavcopy for every trading day since 2019 (all stocks that traded, delisted ones included). `python -m quant.bhav_build` turns them into `data_bhav/`, chaining NSE's own adjusted previous close so splits and bonuses do not create fake gaps. Index funds, gold and silver funds and symbols failing a previous-close consistency check are dropped (296 symbols); their open prices in the bhavcopy are not reliable (NIFTYBEES showed a made-up +1% a day gap). Then `ALGOBOT_DATA=data_bhav npx tsx src/cli.ts predict --min-turnover 5e7`.

Result (2021 to 2026, 1,128 liquid stocks, top 5 overnight picks, 0.25% cost): about +0.28% a day net, 68% winning days, deepest drop -41%. The Yahoo universe over the same years gave the same average, so survivorship in the price file was not what produced the edge.

Weaknesses that remain: the NSE close is the average of the last 30 minutes, so you cannot buy exactly at it; a stock suspended before delisting shows no final loss; some funds with unusual names may still slip through the filter (HDFCSML250 was picked); slippage in small stocks is larger than a flat 0.25%. The close to close variant shows +0.9% a day in this data and is not believed: it has not been checked for the same data problems.

## Stronger learning, more data, realistic costs (latest)

**Two memories, one that learns which to trust.** The forecaster now runs a long-memory expert (about a year) and a short-memory expert (about a month). Each day, after the results arrive, it measures how well each ranked the stocks, smooths that, and shifts weight toward the better one (never below 10%). The Learning tab shows the current split.

**Realistic costs.** Each stock is charged its own round trip cost: 0.20% fees and taxes plus slippage that grows as turnover shrinks (about 0.03% to 0.30% a side). Picks are ranked by expected gain after their own cost, so thin stocks need a bigger edge. Funds and index trackers are excluded, and realised moves are capped at 20%, the NSE band, because larger numbers in the data are unadjusted corporate actions (they had produced a fake +1% a day next-day-close result, now gone: it measures about -0.06% a day).

**Global overnight data** (`python -m quant.global_data`, free, via yfinance, 26 series): US stocks (S&P, Nasdaq, Nasdaq 100, Dow, Russell), Europe (DAX, FTSE, CAC, Euro Stoxx 50), Asia (Nikkei, Hang Seng, Shanghai, KOSPI, ASX, Taiwan, Straits Times), oil (WTI, Brent), gold, silver, US VIX, India VIX, Bank Nifty, USD/INR, dollar index, US 10 year. Related markets are averaged into one block each. US and Europe close before the next Indian open, so none of it looks ahead.
GIFT Nifty: no free history exists on Yahoo under any ticker tried, so it is not included and could not be tested.

What it did (2021 to 2026, survivorship-free universe, top 5 overnight picks, size-aware costs):

| | Average per day, net | Deepest drop |
|---|---|---|
| Stock features only | +0.231% | -24% |
| Plus global overnight data | +0.243% | -22% |
| Plus "stay in cash unless expected gain is 0.2% or more" (90% of days traded) | +0.279% | -7% |

Global data does not help pick between stocks (a US move lifts all stocks alike). It helps with the market as a whole: predicted and real average opening gap correlate at 0.41. The gate threshold was read from the same history, so treat the -7% as optimistic.

**Not done, and why.** News sentiment: no free per-stock news archive, so it cannot be backtested; it could only be logged from today onward. Fundamentals: free sources give today's snapshot, not what was known at each past date, so using them in a backtest would leak the future.
