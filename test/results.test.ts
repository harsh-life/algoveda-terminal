import { test } from "node:test";
import assert from "node:assert/strict";
import { stockResults, type CloudOrder } from "../src/sync/account.js";

const order = (id: number, side: "buy" | "sell", qty: number, price: number, day: string): CloudOrder =>
  ({ id, side, qty, price, status: "filled", symbol: "X", kind: "market", trigger: null, charges: 1, note: null, created_at: `${day}T05:00:00Z`, filled_at: `${day}T05:00:0${id}Z` });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("profit on a share is split into what was sold and what is still held, after charges", () => {
  const [r] = stockResults([order(1, "buy", 10, 100, "2026-12-29"), order(2, "sell", 4, 102, "2026-12-30")], new Map([["X", { price: 105, prev: 101, high: 108, market_at: "2026-12-31T10:00:00Z" }]]),
    () => [{ t: "2026-12-29", h: 101, c: 100 }, { t: "2026-12-30", h: 110, c: 104 }]);
  near(r.booked, 4 * 102 - 1 - 4 * 100.1);
  near(r.open, 6 * 105 - 6 * 100.1);
  near(r.total, r.booked + r.open);
  assert.equal(r.held, 6);
  // the day of the sale, from the exchange's figures: it went on to 10% up after being sold at 2% up
  assert.equal(r.day!.date, "2026-12-30");
  near(r.day!.high!, 10);
  near(r.day!.close, 4);
  near(r.day!.sold!, 2);
});

test("before the evening download the day comes from the live quote, and never from another day", () => {
  const quote = new Map([["X", { price: 105, prev: 100, high: 107, market_at: "2026-12-31T10:00:00Z" }]]);
  const [held] = stockResults([order(1, "buy", 1, 100, "2026-12-31")], quote);
  near(held.day!.high!, 7);
  assert.equal(held.day!.final, false);
  const [sold] = stockResults([order(1, "buy", 1, 100, "2026-12-29"), order(2, "sell", 1, 101, "2026-12-30")], quote);
  assert.equal(sold.day, null);
});
