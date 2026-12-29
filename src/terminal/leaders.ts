// The ranking the `stocks` profile buys from, worked out on the newest prices, so it can be seen on the dashboard.
import { listSymbols, readBars } from "../data/store.js";
import { closes, realisedVol, sma } from "../indicators.js";
import { zScores } from "../strategies/nse_momentum.js";
import { BENCH, dataDir } from "./market.js";

const MIN_TURNOVER = 1e8;
const CALM_WEIGHT = 0.33;
let cache: { at: number; body: ReturnType<typeof build> } | null = null;

function build() {
  const dir = dataDir();
  const bench = readBars(BENCH, dir) ?? [];
  const last = bench.at(-1)?.t ?? "";
  const bc = closes(bench);
  const rows: { symbol: string; close: number; ret6: number; ret12: number; swing: number; offHigh: number; turnover: number; a: number; b: number; vol: number }[] = [];
  for (const symbol of listSymbols(dir)) {
    if (symbol === BENCH) continue;
    const bars = readBars(symbol, dir);
    if (!bars || bars.length < 253) continue;
    // a stock that stopped trading must not stay on the list on old prices
    if (Date.parse(last) - Date.parse(bars[bars.length - 1].t) > 7 * 864e5) continue;
    const turnover = bars.slice(-60).map((x) => x.c * x.v).sort((x, y) => x - y)[30];
    if (turnover < MIN_TURNOVER) continue;
    const c = closes(bars);
    const i = c.length - 1;
    const vol = realisedVol(c, 252)[i];
    if (!(vol > 0 && c[i - 126] > 0 && c[i - 252] > 0)) continue;
    const r6 = c[i] / c[i - 126] - 1, r12 = c[i] / c[i - 252] - 1;
    rows.push({ symbol, close: c[i], ret6: r6 * 100, ret12: r12 * 100, swing: vol * 100, offHigh: (c[i] / Math.max(...c.slice(-252)) - 1) * 100, turnover: turnover / 1e7, a: r6 / vol, b: r12 / vol, vol });
  }
  const za = zScores(rows.map((r) => r.a)), zb = zScores(rows.map((r) => r.b)), zv = zScores(rows.map((r) => -r.vol));
  const top = rows
    .map((r, k) => ({ ...r, score: (1 - CALM_WEIGHT) * (za[k] + zb[k]) / 2 + CALM_WEIGHT * zv[k] }))
    .sort((x, y) => y.score - x.score)
    .slice(0, 30)
    .map(({ a, b, vol, ...r }) => r);
  return { asOf: last, ranked: rows.length, falling: bc.length >= 200 && bc[bc.length - 1] < sma(bc, 200)[bc.length - 1], rows: top };
}

/** Reading every price file takes a few seconds, so the answer is kept for ten minutes. */
export function leaders() {
  if (!cache || Date.now() - cache.at > 10 * 60_000) cache = { at: Date.now(), body: build() };
  return cache.body;
}
