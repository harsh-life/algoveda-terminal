import test from "node:test";
import assert from "node:assert/strict";
import { STRATEGIES } from "../src/strategies/index.js";
import { Engine } from "../src/engine.js";
import { runBacktest } from "../src/runner.js";
import { sortedCalendar } from "../src/data/store.js";
import { synthUniverse } from "./helpers.js";
import { monteCarlo } from "../src/research/montecarlo.js";
import { optimize } from "../src/research/optimize.js";
import { makeRng } from "../src/util/rng.js";
import type { Universe } from "../src/types.js";

const { universe, bench } = synthUniverse(10, 5, 5);

function truncate(u: Universe, last: string): Universe {
  return new Map([...u].map(([s, b]) => [s, b.filter((x) => x.t <= last)]));
}

for (const name of Object.keys(STRATEGIES).filter((n) => n !== "ml_scores")) {
  test(`NO LOOKAHEAD: ${name} decisions are identical with and without future data`, () => {
    const cal = sortedCalendar(universe);
    for (const k of [0.45, 0.7, 0.9]) {
      const date = cal[Math.floor(cal.length * k)];
      const def = STRATEGIES[name];
      const full = def.create(def.defaults, universe, bench).onBar(new Engine({}, universe, bench).context(date));
      const cutU = truncate(universe, date);
      const part = def.create(def.defaults, cutU, bench.filter((b) => b.t <= date)).onBar(new Engine({}, cutU, bench.filter((b) => b.t <= date)).context(date));
      const norm = (d: typeof full) => JSON.stringify(d.map((x) => ({ s: x.symbol, w: x.want, stop: x.stop && +x.stop.toFixed(6), sc: x.score && +x.score.toFixed(6) })).sort((a, b) => a.s.localeCompare(b.s)));
      assert.equal(norm(full), norm(part), `${name} used future information at ${date}`);
    }
  });
}

test("backtests are deterministic", () => {
  const a = runBacktest(universe, { strategy: "trend_ensemble", benchmark: bench });
  const b = runBacktest(universe, { strategy: "trend_ensemble", benchmark: bench });
  assert.equal(a.metrics.endEquity, b.metrics.endEquity);
  assert.equal(a.trades.length, b.trades.length);
});

test("final equity reconciles with cash + trade P&L after closeAtEnd", () => {
  const r = runBacktest(universe, { strategy: "donchian", benchmark: bench });
  const pnl = r.trades.reduce((s, t) => s + t.pnl, 0);
  assert.ok(Math.abs(r.metrics.endEquity - (r.config.capital + pnl)) < 1, `equity ${r.metrics.endEquity} vs ${r.config.capital + pnl}`);
  assert.equal(Object.keys(r.state.positions).length, 0);
});

test("harsher costs never improve results", () => {
  const cheap = runBacktest(universe, { strategy: "rsi_reversion", engine: { cost: "none", slippageBps: 0 } });
  const dear = runBacktest(universe, { strategy: "rsi_reversion", engine: { cost: "delivery", slippageBps: 20 } });
  assert.ok(dear.metrics.endEquity <= cheap.metrics.endEquity);
});

test("optimizer returns ranked rows with stability", () => {
  const { rows, tested } = optimize(universe, { strategy: "sma_cross", grid: { fast: [10, 20], slow: [80, 120], stopAtr: [3] }, objective: "sharpe" });
  assert.ok(tested >= 4);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].score >= rows[i].score || !Number.isFinite(rows[i].score));
});

test("monte carlo: percentiles are ordered and seeded runs repeat", () => {
  const r = runBacktest(universe, { strategy: "trend_ensemble", benchmark: bench });
  const a = monteCarlo(r.curve, { paths: 300, seed: 3 });
  const b = monteCarlo(r.curve, { paths: 300, seed: 3 });
  assert.deepEqual(a, b);
  assert.ok(a.finalReturnPct.p5 <= a.finalReturnPct.p50 && a.finalReturnPct.p50 <= a.finalReturnPct.p95);
  assert.ok(a.maxDrawdownPct.worst <= a.maxDrawdownPct.p50);
});

test("rng is reproducible", () => {
  assert.equal(makeRng(1).next(), makeRng(1).next());
});
