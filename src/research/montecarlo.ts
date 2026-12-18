import { dailyReturns } from "../metrics.js";
import { makeRng } from "../util/rng.js";
import { quantile } from "../util/stats.js";
import type { EquityPoint } from "../types.js";

export interface MonteCarloResult {
  paths: number;
  horizonDays: number;
  finalReturnPct: { p5: number; p25: number; p50: number; p75: number; p95: number };
  maxDrawdownPct: { p50: number; p95: number; worst: number };
  probLossPct: number;
  probDrawdownOver20Pct: number;
  probDrawdownOver30Pct: number;
}

/**
 * Stationary-ish block bootstrap of the strategy's own daily returns. It answers "how different could
 * the path have been with the same edge?" - not "what will happen". Blocks keep short-term autocorrelation.
 */
export function monteCarlo(curve: EquityPoint[], opts: { paths?: number; blockDays?: number; horizonDays?: number; seed?: number } = {}): MonteCarloResult {
  const r = dailyReturns(curve);
  if (r.length < 30) throw new Error("Need at least 30 daily returns for Monte Carlo");
  const paths = opts.paths ?? 2000;
  const block = Math.max(1, opts.blockDays ?? 10);
  const horizon = opts.horizonDays ?? r.length;
  const rng = makeRng(opts.seed ?? 7);

  const finals: number[] = [];
  const dds: number[] = [];
  for (let p = 0; p < paths; p++) {
    let eq = 1;
    let peak = 1;
    let maxDD = 0;
    let n = 0;
    while (n < horizon) {
      const start = rng.int(r.length);
      for (let k = 0; k < block && n < horizon; k++, n++) {
        eq *= 1 + r[(start + k) % r.length];
        peak = Math.max(peak, eq);
        maxDD = Math.min(maxDD, eq / peak - 1);
      }
    }
    finals.push((eq - 1) * 100);
    dds.push(maxDD * 100);
  }
  finals.sort((a, b) => a - b);
  dds.sort((a, b) => a - b); // most negative first
  return {
    paths,
    horizonDays: horizon,
    finalReturnPct: { p5: quantile(finals, 0.05), p25: quantile(finals, 0.25), p50: quantile(finals, 0.5), p75: quantile(finals, 0.75), p95: quantile(finals, 0.95) },
    maxDrawdownPct: { p50: quantile(dds, 0.5), p95: quantile(dds, 0.05), worst: dds[0] },
    probLossPct: (finals.filter((x) => x < 0).length / paths) * 100,
    probDrawdownOver20Pct: (dds.filter((x) => x < -20).length / paths) * 100,
    probDrawdownOver30Pct: (dds.filter((x) => x < -30).length / paths) * 100,
  };
}
