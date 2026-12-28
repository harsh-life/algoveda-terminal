# Pulse: the news, sentiment and signal pipeline

Part of Algoveda, in `src/pulse/`. Formerly the separate `marketpulse` project.

Indian stock market news, sentiment, and technicals engine feeding a "where should this business park its surplus cash" view inside the LevitateOS business dashboard (`/business/dashboard/market-pulse`).

Runs standalone, on your own machine, once a day - same pattern as `tenderpulse-bj`. It writes straight into the same Supabase project levitatelabs.online uses; the Next.js app just reads what's there.

## What it does, in order (`main.ts`)

1. **`ingestion/news_pull.ts`** - pulls Moneycontrol / Economic Times / LiveMint RSS feeds, inserts new articles into `news_articles` (dedup on `link`).
2. **`processing/watchlist_update.ts`** - sends the last 48h of headlines to Groq along with a fixed universe of ~85 valid NSE tickers (`config/nse_universe.json`) and asks which are trending right now. The `watchlist` table is the live result: Groq can only pick tickers that already exist in the universe (never invents one), a 15-stock baseline always stays active for diversified coverage, the Nifty/Sensex indices are pinned permanently, and anything not confirmed trending or baseline in 14 days gets marked inactive.
3. **`ingestion/market_data_pull.ts`** - pulls 3 months of daily OHLC from Yahoo Finance's public chart endpoint (same data `yfinance` wraps, no API key) for every currently-active watchlist ticker, upserts into `price_data`.
4. **`processing/sentiment_score.ts`** - Groq-classifies each unscored news article: ticker (only if it matches the universe), sector, sentiment (bullish/bearish/neutral), confidence, one-line summary. Writes to `sentiment_scores`.
5. **`processing/technicals.ts`** - computes RSI-14, MACD, SMA-20/50, EMA-20, Bollinger Bands, ATR-14 (via the `technicalindicators` package) from each ticker's price history, upserts into `technical_indicators`.
6. **`processing/digest.ts`** - merges the above into one row per ticker in `daily_digest`: sentiment trend, today's price change %, RSI, trend signal, and a `divergence_flag` (sentiment and price moving opposite directions - the actually-interesting signal) with a plain-language summary line.

## Setup

From the Algoveda folder: copy `.env.example` to `.env` and fill in `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `GROQ_API_KEY`. Run the SQL files in `src/pulse/db/` once in the Supabase SQL editor, starting with `schema.sql`.

## Running it daily

`npm run pulse`, or `Run_Pulse.bat` (which also writes a log to `logs/`). A single step runs with, for example, `npx tsx src/pulse/ingestion/news_pull.ts`.

## How accuracy is measured

The backtest tests every stock in the universe and prints each signal's hit rate beside the rate at which the same claim comes true on any day. A signal is useful only if it beats that. It is still not corrected for two things: the universe is today's index members, and daily 7 day outcomes overlap. Figures from before this change used the watchlist only and are not comparable.

## Notes

- All writes are idempotent (`upsert` on the natural key, or a unique constraint + insert that silently no-ops on conflict for `news_articles`) - safe to re-run the same day.
- If a Yahoo Finance or RSS request fails, that one ticker/feed is skipped and logged; the rest of the run continues.
- Reddit ingestion, option-chain data, and the charting widget are deliberately out of scope for this pass - see the original spec (the original spec, not in this folder) for the later phases if you want to extend this.
