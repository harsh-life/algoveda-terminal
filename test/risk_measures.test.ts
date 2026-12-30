import { test } from "node:test";
import assert from "node:assert/strict";
import { alike, changes, sortino, worstFall } from "../src/terminal/risk.js";

test("worst fall is from a high to a later low", () => {
  assert.equal(worstFall([50, 100, 60, 120, 110]), -40);
  assert.equal(worstFall([1, 2, 3]), 0);
});

test("sortino is positive for a steady riser, negative for a faller, and needs enough days", () => {
  const wave = (drift: number) => Array.from({ length: 100 }, (_, i) => drift + (i % 2 ? 0.01 : -0.01));
  assert.ok(sortino(wave(0.003)) > 0);
  assert.ok(sortino(wave(-0.003)) < 0);
  assert.ok(Number.isNaN(sortino([0.01, -0.01])));
});

test("alike is 1 for the same moves and -1 for opposite ones", () => {
  const a = changes([100, 102, 99, 105, 104]);
  assert.ok(Math.abs(alike(a, a) - 1) < 1e-9);
  assert.ok(Math.abs(alike(a, a.map((x) => -x)) + 1) < 1e-9);
});
