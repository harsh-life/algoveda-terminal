import { test } from "node:test";
import assert from "node:assert/strict";
import { accountView, type CloudOrder } from "../src/sync/account.js";

test("the dashboard works out holdings from the same orders as the website", () => {
  const order = (id: number, side: "buy" | "sell", qty: number, price: number, status = "filled"): CloudOrder =>
    ({ id, side, qty, price, status, symbol: "X", kind: "market", trigger: null, charges: 1, note: null, created_at: "2026-12-29T05:00:00Z", filled_at: `2026-12-29T05:0${id}:00Z` });
  const v = accountView({ start: 1000, cash: 800 }, [order(2, "sell", 1, 120), order(1, "buy", 3, 100), order(3, "buy", 1, 90, "open")], new Map([["X", 110]]));
  assert.equal(v.holdings[0].qty, 2);
  assert.ok(Math.abs(v.holdings[0].paid - 301 / 3) < 1e-9);
  assert.equal(v.equity, 1020);
  assert.equal(v.open.length, 1);
});
