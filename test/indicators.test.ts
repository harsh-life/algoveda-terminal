import test from "node:test";
import assert from "node:assert/strict";
import { sma, ema, rsi, atr, bollinger, adx, supertrend, priorHigh, macd } from "../src/indicators.js";
import { synthUniverse } from "./helpers.js";

test("sma matches hand calculation", () => {
  const r = sma([1, 2, 3, 4, 5], 3);
  assert.ok(Number.isNaN(r[1]));
  assert.deepEqual(r.slice(2), [2, 3, 4]);
});

test("ema seeds with SMA then recurses", () => {
  const r = ema([1, 2, 3, 4, 5], 3);
  assert.equal(r[2], 2);
  assert.equal(r[3], 3); // 4*0.5 + 2*0.5
  assert.equal(r[4], 4);
});

test("rsi is 100 on a monotone rise and 0 on a monotone fall", () => {
  const up = rsi(Array.from({ length: 40 }, (_, i) => 100 + i), 14);
  const dn = rsi(Array.from({ length: 40 }, (_, i) => 100 - i), 14);
  assert.equal(up[39], 100);
  assert.equal(dn[39], 0);
});

test("atr of constant-range bars equals the range", () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: `d${i}`, o: 100, h: 102, l: 98, c: 100, v: 1 }));
  assert.ok(Math.abs(atr(bars, 14)[29] - 4) < 1e-9);
});

test("priorHigh excludes the current bar (breakout-safe)", () => {
  const bars = [1, 2, 3, 10].map((h, i) => ({ t: `d${i}`, o: h, h, l: h - 1, c: h, v: 1 }));
  assert.equal(priorHigh(bars, 3)[3], 3);
});

test("ALL indicators are causal: truncating the future never changes past values", () => {
  const { universe } = synthUniverse(1, 3);
  const bars = universe.get("S0")!;
  const cut = 400;
  const c = bars.map((b) => b.c);
  const checks: [string, (b: typeof bars) => number[]][] = [
    ["sma", (b) => sma(b.map((x) => x.c), 20)],
    ["ema", (b) => ema(b.map((x) => x.c), 20)],
    ["rsi", (b) => rsi(b.map((x) => x.c), 14)],
    ["atr", (b) => atr(b, 14)],
    ["bb", (b) => bollinger(b.map((x) => x.c), 20, 2).lower],
    ["adx", (b) => adx(b, 14).adx],
    ["supertrend", (b) => supertrend(b, 10, 3).line],
    ["macd", (b) => macd(b.map((x) => x.c)).hist],
    ["priorHigh", (b) => priorHigh(b, 55)],
  ];
  assert.ok(c.length > cut);
  for (const [name, fn] of checks) {
    const full = fn(bars);
    const part = fn(bars.slice(0, cut));
    for (let i = 0; i < cut; i++) {
      const same = (Number.isNaN(full[i]) && Number.isNaN(part[i])) || Math.abs(full[i] - part[i]) < 1e-9;
      assert.ok(same, `${name} differs at ${i}: full=${full[i]} truncated=${part[i]}`);
    }
  }
});
