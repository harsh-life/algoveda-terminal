import test from "node:test";
import assert from "node:assert/strict";
import { Learner } from "../src/learning.js";
import { Engine } from "../src/engine.js";
import { flatBars } from "./helpers.js";
import type { Trade } from "../src/types.js";

const trade = (over: Partial<Trade>): Trade => ({ symbol: "A", entryDate: "2020-01-01", exitDate: "2020-02-01", entryPrice: 100, exitPrice: 100, qty: 1, pnl: 0, pnlPct: 0, costs: 0, holdDays: 31, exitReason: "stop", ...over });

test("learner vetoes a context only after real evidence of loss", () => {
  const l = new Learner({ minSamples: 20, vetoZ: 1, vetoBelow: 0, prior: 10, boost: 0.8, symbolLosses: 1e6, cooldownDays: 60, streakWindow: 12, streakBelow: -1e6 });
  const bad = (n: number) => Array.from({ length: n }, (_, i) => trade({ symbol: `S${i}`, rMultiple: -1, pnl: -1, tags: { ext: "extended" } }));
  l.sync(bad(10));
  assert.equal(l.assess("X", "2021-01-01", { ext: "extended" }).veto, false, "10 trades is not enough evidence");
  l.sync([...bad(10), ...bad(15)]); // append-only array, 25 total
  const a = l.assess("X", "2021-01-01", { ext: "extended" });
  assert.equal(a.veto, true);
  assert.equal(l.assess("X", "2021-01-01", { ext: "near" }).veto, false, "unseen contexts are never vetoed");
});

test("learner never vetoes a profitable context and sizes up with positive expectancy", () => {
  const l = new Learner();
  l.sync(Array.from({ length: 60 }, (_, i) => trade({ symbol: `S${i}`, rMultiple: 1.2, pnl: 1, tags: { adx: "strong" } })));
  const a = l.assess("X", "2021-01-01", { adx: "strong" });
  assert.equal(a.veto, false);
  assert.ok(a.sizeMult > 1 && a.sizeMult <= 1.5);
});

test("sync is idempotent and incremental", () => {
  const l = new Learner();
  const ts = [trade({ rMultiple: 1, tags: { a: "b" } })];
  l.sync(ts); l.sync(ts);
  assert.equal(l.lessons["a=b"].n, 1);
});

test("drawdown de-risking shrinks new positions", () => {
  const bars = flatBars(40, 100);
  const mk = (cfg: object) => {
    const e = new Engine({ cost: "none", slippageBps: 0, killDrawdown: 0, maxParticipation: 0, sizing: "fixed", maxPositions: 1, maxPositionPct: 1, capital: 100_000, ...cfg }, new Map([["X", bars]]));
    e.step(bars[0].t);
    e.state.peakEquity = 120_000; // equity 100k is a 16.7% drawdown from peak
    e.decide(bars[0].t, [{ symbol: "X", want: "long" }]);
    return e.state.pending[0].qty;
  };
  const plain = mk({});
  const derisked = mk({ ddDeriskStart: 0.05, ddDeriskFull: 0.25, ddDeriskFloor: 0.4 });
  assert.ok(derisked < plain * 0.8, `derisked ${derisked} vs plain ${plain}`);
});
