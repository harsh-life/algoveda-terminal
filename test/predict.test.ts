import test from "node:test";
import assert from "node:assert/strict";
import { RLS } from "../src/predict/rls.js";
import { Forecaster } from "../src/predict/forecaster.js";
import { predictBacktest, tradable, DEFAULT_PREDICT } from "../src/predict/run.js";
import { synthUniverse } from "./helpers.js";
import type { Bar, Universe } from "../src/types.js";

test("RLS recovers a known linear rule from noisy samples", () => {
  const truth = [0.5, -1.2, 2, 0.1];
  const m = new RLS(4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5) * 2;
  for (let i = 0; i < 4000; i++) {
    const x = [1, rnd(), rnd(), rnd()];
    m.update(x, truth.reduce((a, w, k) => a + w * x[k], 0) + rnd() * 0.1, 0.9999);
  }
  truth.forEach((w, k) => assert.ok(Math.abs(m.w[k] - w) < 0.05, `weight ${k}: ${m.w[k]} vs ${w}`));
});

test("RLS ignores broken samples instead of poisoning its weights", () => {
  const m = new RLS(3);
  m.update([1, 0.5, -0.5], 1, 0.999);
  const before = Array.from(m.w);
  m.update([1, NaN, 0], 2, 0.999);
  m.update([1, 0, 0], Infinity, 0.999);
  assert.deepEqual(Array.from(m.w), before);
});

test("forecasts made on day t do not change if later days are cut off", () => {
  const { universe, bench } = synthUniverse(10, 3, 5);
  const days = [...universe.values()][0].map((b) => b.t);
  const cut = days[600];
  const trunc: Universe = new Map([...universe].map(([s, b]) => [s, b.filter((x) => x.t <= cut)]));
  const run = (u: Universe, b: Bar[], last: string) => {
    const f = new Forecaster(u, b);
    let out: number[] = [];
    for (const d of days.filter((x) => x <= last)) {
      f.observe(d);
      if (d === last) out = f.forecast(d, true).map((x) => x.gapPct);
      else f.forecast(d, false);
    }
    return out;
  };
  const full = run(universe, bench, cut);
  const part = run(trunc, bench.filter((x) => x.t <= cut), cut);
  assert.ok(full.length > 0);
  assert.deepEqual(full, part);
});

test("backtest replay scores each forecast only against the next day", () => {
  const { universe, bench } = synthUniverse(40, 4, 9);
  const o = { ...DEFAULT_PREDICT, warmup: 300, minTurnover: 0, minPrice: 0, circuitFilter: false, fundFilter: false };
  const r = predictBacktest(universe, bench, o);
  assert.ok(r.rows.length > 300);
  // on random synthetic prices there should be no real edge: ranking skill near zero
  const ic = r.rows.reduce((a, x) => a + x.ic, 0) / r.rows.length;
  assert.ok(Math.abs(ic) < 0.05, `rank IC ${ic} should be near zero on random data`);
});

test("tradability filter rejects a stock locked at its upper limit", () => {
  const bars: Bar[] = Array.from({ length: 30 }, (_, i) => ({ t: `2024-01-${String(i + 1).padStart(2, "0")}`, o: 100, h: 101, l: 99, c: 100, v: 1e7 }));
  bars[29] = { t: "2024-02-01", o: 105, h: 105, l: 105, c: 105, v: 1e7 };
  assert.equal(tradable(bars, 28, DEFAULT_PREDICT), true);
  assert.equal(tradable(bars, 29, DEFAULT_PREDICT), false);
  assert.equal(tradable(bars.map((b) => ({ ...b, c: 10, h: 10, l: 10, o: 10 })), 28, DEFAULT_PREDICT), false);
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tripCost, fundLike, loadGlobals } from "../src/predict/run.js";

test("trading cost rises as a stock gets less liquid", () => {
  const mk = (v: number): Bar[] => Array.from({ length: 30 }, (_, i) => ({ t: `2024-02-${String(i + 1).padStart(2, "0")}`, o: 100, h: 100, l: 100, c: 100, v }));
  const withCosts = { ...DEFAULT_PREDICT, sizeCost: true, baseCostPct: 0.2 }; // costs are off by default
  const thin = tripCost(mk(5e5), 29, withCosts); // Rs 5 crore a day
  const deep = tripCost(mk(5e7), 29, withCosts); // Rs 500 crore a day
  assert.ok(thin > deep, `${thin} should exceed ${deep}`);
  assert.ok(deep >= 0.2);
  assert.equal(tripCost(mk(5e5), 29, DEFAULT_PREDICT), 0, "no charges unless asked for");
});

test("index funds and commodity funds are recognised, companies are not", () => {
  for (const s of ["NIFTYBEES", "GOLDBEES", "HDFCSML250", "AXISILVER", "MON100"]) assert.equal(fundLike(s), true, s);
  for (const s of ["RELIANCE", "INFY", "PCJEWELLER", "TTML", "M_M"]) assert.equal(fundLike(s), false, s);
});

test("related global markets are blended into one block", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "glob-"));
  fs.writeFileSync(path.join(dir, "DAX.csv"), "t,c\n2024-01-01,100\n2024-01-02,102\n");
  fs.writeFileSync(path.join(dir, "FTSE.csv"), "t,c\n2024-01-01,100\n2024-01-02,100\n");
  fs.writeFileSync(path.join(dir, "GOLD.csv"), "t,c\n2024-01-01,100\n2024-01-02,101\n");
  const g = loadGlobals(dir);
  const eu = g.find((x) => x.name === "EUROPE")!;
  assert.ok(eu, "Europe block exists");
  assert.ok(Math.abs(eu.ret.get("2024-01-03")! - 1) < 1e-9, "average of +2% and 0% is +1%");
  assert.equal(eu.ret.get("2024-01-02"), undefined, "Europe closes after India, so a day's move is not known until the next day");
  assert.ok(!g.some((x) => x.name === "DAX"), "members are not repeated on their own");
});

test("the forecaster keeps its expert weights valid while learning", () => {
  const { universe, bench } = synthUniverse(30, 3, 21);
  const days = [...universe.values()][0].map((b) => b.t);
  const f = new Forecaster(universe, bench);
  for (const d of days) { f.observe(d); f.forecast(d, false); }
  const w = f.expertW;
  assert.ok(Math.abs(w[0] + w[1] - 1) < 1e-9, "weights add to 1");
  assert.ok(w.every((v) => v >= 0.1 - 1e-9 && v <= 0.9 + 1e-9), "no expert is ever fully switched off");
});
