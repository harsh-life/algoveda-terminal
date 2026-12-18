import { runBacktest, type BacktestOptions } from "../runner.js";
import { getStrategy, mergeParams } from "../strategies/index.js";
import type { Metrics } from "../metrics.js";
import type { Bar, Params, Universe } from "../types.js";

export type Objective = "sharpe" | "calmar" | "cagr" | "sortino" | "profitFactor";

export function objectiveValue(m: Metrics, obj: Objective): number {
  // Strategies with too few trades get no credit: a lucky 3-trade run is noise, not edge.
  if (m.trades < 10) return -Infinity;
  const v = obj === "cagr" ? m.cagrPct : obj === "profitFactor" ? Math.min(m.profitFactor, 10) : m[obj];
  return Number.isFinite(v) ? v : -Infinity;
}

export function cartesian(grid: Record<string, number[]>): Params[] {
  let combos: Params[] = [{}];
  for (const [k, vals] of Object.entries(grid)) combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [k]: v })));
  return combos;
}

export interface GridRow {
  params: Params;
  score: number;
  metrics: Metrics;
  /** mean score of immediate grid neighbours: high = a plateau, low = a lucky spike */
  stability: number;
}

export interface OptimizeOptions extends Omit<BacktestOptions, "params"> {
  grid?: Record<string, number[]>;
  base?: Params;
  objective?: Objective;
  top?: number;
}

export function optimize(universe: Universe, opts: OptimizeOptions): { rows: GridRow[]; tested: number } {
  const def = getStrategy(opts.strategy);
  const grid = opts.grid ?? def.grid;
  if (!grid) throw new Error(`${def.name} has no default grid; pass --grid k=v1,v2 ...`);
  const objective = opts.objective ?? "sharpe";
  const combos = cartesian(grid).filter((c) => (def.validate ? def.validate(mergeParams(def, { ...opts.base, ...c })) : true));

  const scored = combos.map((c) => {
    const params = mergeParams(def, { ...opts.base, ...c });
    const r = runBacktest(universe, { ...opts, params, closeAtEnd: true });
    return { combo: c, params, metrics: r.metrics, score: objectiveValue(r.metrics, objective) };
  });

  // neighbour stability: combos that differ in exactly one parameter by one grid step
  const keys = Object.keys(grid);
  const posOf = (c: Params) => keys.map((k) => grid[k].indexOf(c[k] as number));
  const byPos = new Map(scored.map((s) => [posOf(s.combo).join("|"), s]));
  const rows: GridRow[] = scored.map((s) => {
    const pos = posOf(s.combo);
    const neigh: number[] = [];
    keys.forEach((_, d) => {
      for (const step of [-1, 1]) {
        const q = [...pos];
        q[d] += step;
        const n = byPos.get(q.join("|"));
        if (n && Number.isFinite(n.score)) neigh.push(n.score);
      }
    });
    const stability = neigh.length ? neigh.reduce((a, b) => a + b, 0) / neigh.length : NaN;
    return { params: s.params, score: s.score, metrics: s.metrics, stability };
  });
  rows.sort((a, b) => b.score - a.score);
  return { rows: rows.slice(0, opts.top ?? rows.length), tested: combos.length };
}
