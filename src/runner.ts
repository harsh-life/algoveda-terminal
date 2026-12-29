import { Engine, type EngineConfig } from "./engine.js";
import { computeMetrics, type Metrics } from "./metrics.js";
import { getStrategy, mergeParams } from "./strategies/index.js";
import { sortedCalendar } from "./data/store.js";
import type { Bar, EngineState, EquityPoint, Params, Trade, Universe } from "./types.js";

export interface BacktestOptions {
  strategy: string;
  params?: Params;
  engine?: Partial<EngineConfig>;
  from?: string;
  to?: string;
  benchmark?: Bar[];
  /** index the result is compared with, if not the one the strategy reads (one that includes dividends) */
  scoreBenchmark?: Bar[];
  /** liquidate open positions on the last bar so every trade is accounted for */
  closeAtEnd?: boolean;
}

export interface BacktestResult {
  strategy: string;
  params: Params;
  config: EngineConfig;
  curve: EquityPoint[];
  trades: Trade[];
  metrics: Metrics;
  benchmarkCurve?: { t: string; equity: number }[];
  state: EngineState;
}

export function benchmarkCurve(bench: Bar[] | undefined, dates: string[], capital: number): { t: string; equity: number }[] | undefined {
  if (!bench || !dates.length) return undefined;
  const set = new Set(dates);
  const rows = bench.filter((b) => set.has(b.t));
  if (!rows.length) return undefined;
  const base = rows[0].c;
  return rows.map((b) => ({ t: b.t, equity: (capital * b.c) / base }));
}

export function runBacktest(universe: Universe, opts: BacktestOptions): BacktestResult {
  const def = getStrategy(opts.strategy);
  const params = mergeParams(def, opts.params);
  const strat = def.create(params, universe, opts.benchmark);
  const engine = new Engine(opts.engine ?? {}, universe, opts.benchmark);

  const dates = sortedCalendar(universe).filter((d) => (!opts.from || d >= opts.from) && (!opts.to || d <= opts.to));
  for (const date of dates) {
    engine.step(date);
    engine.decide(date, strat.onBar(engine.context(date)));
  }
  if (dates.length && opts.closeAtEnd !== false) engine.closeAll(dates[dates.length - 1]);

  const bc = benchmarkCurve(opts.scoreBenchmark ?? opts.benchmark, dates, engine.cfg.capital);
  const metrics = computeMetrics(engine.state.equityCurve, engine.state.trades, { benchmark: bc, totalCosts: engine.state.totalCosts });
  return { strategy: def.name, params, config: engine.cfg, curve: engine.state.equityCurve, trades: engine.state.trades, metrics, benchmarkCurve: bc, state: engine.state };
}
