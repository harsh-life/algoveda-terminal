import { runBacktest } from "../runner.js";
import { optimize, type Objective, type OptimizeOptions, objectiveValue } from "./optimize.js";
import { computeMetrics, type Metrics } from "../metrics.js";
import { sortedCalendar } from "../data/store.js";
import type { EquityPoint, Params, Trade, Universe } from "../types.js";

export interface WalkForwardOptions extends Omit<OptimizeOptions, "from" | "to"> {
  trainDays?: number;
  testDays?: number;
  from?: string;
  to?: string;
}

export interface WFWindow {
  trainFrom: string;
  trainTo: string;
  testFrom: string;
  testTo: string;
  params: Params;
  inSample: number;
  outOfSample: number;
  oosReturnPct: number;
  oosTrades: number;
}

export interface WalkForwardResult {
  windows: WFWindow[];
  oosCurve: EquityPoint[];
  oosTrades: Trade[];
  oosMetrics: Metrics;
  /** mean OOS score / mean IS score (1.0 = no degradation; < 0.5 = likely overfit) */
  efficiency: number;
  profitableWindowsPct: number;
}

/**
 * Anchored-free rolling walk-forward: optimise on `trainDays`, trade the next `testDays`
 * with the winning params only, then roll forward. Only the stitched out-of-sample curve counts.
 */
export function walkForward(universe: Universe, opts: WalkForwardOptions): WalkForwardResult {
  const trainDays = opts.trainDays ?? 504;
  const testDays = opts.testDays ?? 126;
  const objective: Objective = opts.objective ?? "sharpe";
  let cal = sortedCalendar(universe);
  if (opts.from) cal = cal.filter((d) => d >= opts.from!);
  if (opts.to) cal = cal.filter((d) => d <= opts.to!);
  if (cal.length < trainDays + testDays) throw new Error(`Need at least ${trainDays + testDays} trading days, have ${cal.length}`);

  const windows: WFWindow[] = [];
  const curve: EquityPoint[] = [];
  const trades: Trade[] = [];
  const capital = opts.engine?.capital ?? 1_000_000;
  let equity = capital;

  for (let s = 0; s + trainDays + testDays <= cal.length; s += testDays) {
    const trainFrom = cal[s];
    const trainTo = cal[s + trainDays - 1];
    const testFrom = cal[s + trainDays];
    const testTo = cal[Math.min(cal.length - 1, s + trainDays + testDays - 1)];

    const { rows } = optimize(universe, { ...opts, from: trainFrom, to: trainTo, top: 1 });
    const best = rows[0];
    if (!best || !Number.isFinite(best.score)) continue; // nothing viable in this window -> stay in cash

    const oos = runBacktest(universe, { ...opts, params: best.params, from: testFrom, to: testTo });
    const scale = equity / capital;
    for (const p of oos.curve) curve.push({ ...p, equity: p.equity * scale, cash: p.cash * scale });
    for (const t of oos.trades) trades.push({ ...t, pnl: t.pnl * scale });
    equity = curve[curve.length - 1].equity;

    windows.push({
      trainFrom, trainTo, testFrom, testTo,
      params: best.params,
      inSample: best.score,
      outOfSample: objectiveValue({ ...oos.metrics, trades: Math.max(oos.metrics.trades, 10) }, objective),
      oosReturnPct: oos.metrics.totalReturnPct,
      oosTrades: oos.metrics.trades,
    });
  }

  const oosMetrics = computeMetrics(curve, trades);
  const isMean = windows.length ? windows.reduce((a, w) => a + w.inSample, 0) / windows.length : NaN;
  const oosMean = windows.length ? windows.reduce((a, w) => a + (Number.isFinite(w.outOfSample) ? w.outOfSample : 0), 0) / windows.length : NaN;
  return {
    windows,
    oosCurve: curve,
    oosTrades: trades,
    oosMetrics,
    efficiency: isMean > 0 ? oosMean / isMean : NaN,
    profitableWindowsPct: windows.length ? (windows.filter((w) => w.oosReturnPct > 0).length / windows.length) * 100 : 0,
  };
}
