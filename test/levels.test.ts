import { test } from "node:test";
import assert from "node:assert/strict";
import { levels } from "../src/terminal/levels.js";

const bar = (c: number) => ({ h: c + 1, l: c - 1, c });
/** Swings between two prices, several times over. */
const swings = (low: number, high: number) => Array.from({ length: 120 }, (_, i) => bar(low + ((high - low) * (20 - Math.abs((i % 40) - 20))) / 20));

test("levels are the turning prices either side of the last close", () => {
  const got = levels([...swings(100, 120), bar(110)]);
  assert.deepEqual(got.map((l) => [l.kind, l.v]), [["resistance", 121], ["support", 99]]);
});

test("a price that only rose has nothing to show", () => {
  assert.deepEqual(levels(Array.from({ length: 100 }, (_, i) => bar(100 + i))), []);
});

test("one flat spell at a price is one visit, not several turns", () => {
  const flat = [...Array.from({ length: 30 }, (_, i) => bar(100 + i)), ...Array.from({ length: 4 }, () => bar(140)), ...Array.from({ length: 30 }, (_, i) => bar(129 - i))];
  assert.deepEqual(levels(flat), []);
});
