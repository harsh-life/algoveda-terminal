import { test } from "node:test";
import assert from "node:assert/strict";
import { settle, type Account } from "../src/terminal/manual.js";

const bars = () => [{ t: "2026-01-01", o: 100, h: 110, l: 90, c: 105, v: 1 }, { t: "2026-01-02", o: 120, h: 130, l: 110, c: 125, v: 1 }];
const account = (over: Partial<Account>): Account => ({ start: 10_000, cash: 10_000, holdings: {}, open: [], done: [], nextId: 1, ...over });

test("a practice order fills at the next day's open, never the day it was placed", () => {
  const a = account({ open: [{ id: 1, symbol: "X", side: "buy", qty: 10, placed: "2026-01-01" }] });
  settle(a, bars);
  assert.equal(a.done[0].price, 120);
  assert.ok(Math.abs(a.cash - (10_000 - 1200 * 1.0015)) < 1e-9);
  assert.equal(a.holdings.X.qty, 10);
});

test("a practice order waits while there is no later price, and is refused without the cash", () => {
  const a = account({ cash: 100, open: [{ id: 1, symbol: "X", side: "buy", qty: 10, placed: "2026-01-02" }, { id: 2, symbol: "X", side: "buy", qty: 10, placed: "2026-01-01" }] });
  settle(a, bars);
  assert.deepEqual(a.open.map((o) => o.id), [1]);
  assert.equal(a.done[0].price, null);
  assert.equal(a.cash, 100);
});
