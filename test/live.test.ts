import { test } from "node:test";
import assert from "node:assert/strict";
import { fromNse, quoteFrom } from "../src/terminal/live.js";

const at = (s: string) => Date.parse(`${s}+05:30`);
const days = [{ t: at("2026-12-28T09:15:00"), close: 100 }, { t: at("2026-12-29T09:15:00"), close: 110 }, { t: at("2026-12-30T09:15:00"), close: 121 }];

test("no price before the open, when the source still repeats yesterday", () => {
  assert.equal(quoteFrom(110, at("2026-12-30T09:10:00"), days, at("2026-12-30T09:11:00")), null);
});

test("after the open the change is against the last finished day", () => {
  const q = quoteFrom(121, at("2026-12-30T10:00:00"), days, at("2026-12-30T10:00:05"))!;
  assert.equal(q.prev, 110);
  assert.ok(Math.abs(q.change - 10) < 1e-9);
});

test("NSE's quote counts only when stamped today", () => {
  const r = (day: string) => ({ equityResponse: [{ metaData: { previousClose: 100 }, tradeInfo: { lastPrice: 105 }, lastUpdateTime: `${day} 09:10:00` }] });
  assert.equal(fromNse(r("29-Dec-2026"), at("2026-12-30T09:12:00")), null);
  assert.ok(Math.abs(fromNse(r("30-Dec-2026"), at("2026-12-30T09:12:00"))!.change - 5) < 1e-9);
});
