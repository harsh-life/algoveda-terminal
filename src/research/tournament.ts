// Every strategy and overlay on the same data, scored on an early design period and again on held-out later years.
import { runBacktest } from "../runner.js";
import { sortedCalendar } from "../data/store.js";
import type { EngineConfig } from "../engine.js";
import type { Metrics } from "../metrics.js";
import type { Bar, Params, Universe } from "../types.js";

export interface Entry { name: string; strategy: string; params?: Params; engine?: Partial<EngineConfig> }

const ranked = (name: string, params: Params = {}, engine: Partial<EngineConfig> = {}): Entry => {
  const topN = Number(params.topN ?? 20);
  return { name, strategy: "nse_momentum", params, engine: { maxPositions: topN, maxPositionPct: 0.1, sizing: "fixed", ...engine } };
};

export const ENTRIES: Entry[] = [
  ...["sma_cross", "rsi_reversion", "donchian", "supertrend", "bollinger_reversion", "macd_adx", "momentum_rotation", "trend_ensemble", "adaptive", "factor_rank"].map((s) => ({ name: s, strategy: s })),
  { name: "momentum_rotation +gate", strategy: "momentum_rotation", engine: { regimeSma: 200 } },
  { name: "momentum_rotation +dd", strategy: "momentum_rotation", engine: { ddDeriskStart: 0.08 } },
  { name: "trend_ensemble +gate", strategy: "trend_ensemble", engine: { regimeSma: 200 } },
  { name: "factor_rank +gate", strategy: "factor_rank", params: { regime: true } },
  ranked("nse_momentum"),
  ranked("nse_momentum +gate", { regime: true }),
  ranked("nse_momentum +lowvol", { wLowVol: 0.33 }),
  ranked("nse_momentum quarterly", { rebalance: "quarterly" }),
  ranked("nse_momentum half-yearly", { rebalance: "halfyearly" }),
  ranked("nse_momentum top30", { topN: 30, holdRank: 60 }),
];

export interface Row { name: string; design: Metrics; holdout: Metrics }

export function tournament(universe: Universe, bench: Bar[] | undefined, base: Partial<EngineConfig>, split: string, entries = ENTRIES, progress?: (name: string) => void, scoreBenchmark?: Bar[]): Row[] {
  const days = sortedCalendar(universe);
  const from = days[Math.min(252, days.length - 1)]; // the first year only feeds the indicators
  const before = days.filter((d) => d < split).at(-1);
  if (!before || before <= from) throw new Error(`Not enough history before ${split} to design on.`);
  return entries.map((e) => {
    progress?.(e.name);
    const run = (start: string, end?: string) => runBacktest(universe, { strategy: e.strategy, params: e.params, engine: { ...base, ...e.engine }, from: start, to: end, benchmark: bench, scoreBenchmark }).metrics;
    return { name: e.name, design: run(from, before), holdout: run(split) };
  }).sort((a, b) => b.design.sharpe - a.design.sharpe); // ranked on the design years only
}
