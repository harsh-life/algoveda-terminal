import { test } from "node:test";
import assert from "node:assert/strict";
import { netBulkBuying, riseWarning } from "../src/terminal/company.js";

test("a rise is warned about from 30% in 20 sessions", () => {
  const flat = Array(20).fill(100);
  assert.equal(riseWarning([...flat, 129]), null);
  assert.match(riseWarning([...flat, 140])!, /Up 40%/);
  assert.match(riseWarning([...flat, 250])!, /1 in 3/);
  assert.equal(riseWarning([100, 200]), null);
});

test("bulk buying leaves out those who sold back the same day and old deals", () => {
  const now = Date.parse("2026-12-30");
  const rows = [
    ["2026-12-29", "ABC", "HOLDER", "BUY", "100000", "500"],
    ["2026-12-29", "ABC", "DAY TRADER", "BUY", "900000", "500"],
    ["2026-12-29", "ABC", "DAY TRADER", "SELL", "900000", "501"],
    ["2026-10-01", "ABC", "HOLDER", "BUY", "100000", "500"],
  ];
  assert.equal(netBulkBuying("ABC", rows, now), 5);
});
