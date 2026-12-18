import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine.js";
import { orderCost, COST_PRESETS } from "../src/costs.js";
import { flatBars } from "./helpers.js";
import type { Bar, Universe } from "../src/types.js";

const NOCOST = { cost: "none", slippageBps: 0, killDrawdown: 0, maxParticipation: 0 } as const;
const uni = (bars: Bar[]): Universe => new Map([["X", bars]]);

test("orders fill at the NEXT bar's open, never the signal bar's close", () => {
  const bars = flatBars(5, 100);
  bars[2] = { ...bars[2], o: 100, h: 110, l: 100, c: 110 }; // signal day closes 110
  bars[3] = { ...bars[3], o: 120, h: 125, l: 118, c: 122 }; // next open 120
  const e = new Engine({ ...NOCOST, capital: 100_000, sizing: "fixed", maxPositions: 1, maxPositionPct: 1 }, uni(bars));
  e.step(bars[0].t); e.step(bars[1].t); e.step(bars[2].t);
  e.decide(bars[2].t, [{ symbol: "X", want: "long" }]);
  e.step(bars[3].t);
  assert.equal(e.state.positions.X.entryPrice, 120);
});

test("cash accounting: equity = cash + positions, and round trip with no costs conserves P&L", () => {
  const bars = flatBars(6, 100);
  bars[3] = { ...bars[3], o: 100, h: 100, l: 100, c: 100 };
  bars[4] = { ...bars[4], o: 110, h: 110, l: 110, c: 110 };
  const e = new Engine({ ...NOCOST, capital: 100_000, sizing: "fixed", maxPositions: 1, maxPositionPct: 1 }, uni(bars));
  e.step(bars[0].t);
  e.decide(bars[0].t, [{ symbol: "X", want: "long" }]);
  e.step(bars[1].t);
  const qty = e.state.positions.X.qty;
  assert.equal(qty, 995); // floor(99.5% of cash / 100): headroom kept for fees
  assert.ok(Math.abs(e.equity() - 100_000) < 1e-6);
  e.decide(bars[3].t, [{ symbol: "X", want: "flat" }]);
  e.step(bars[4].t);
  assert.equal(e.state.trades.length, 1);
  assert.ok(Math.abs(e.state.trades[0].pnl - qty * 10) < 1e-6);
});

test("stop is gap-aware: a gap below the stop fills at the open, not the stop", () => {
  const bars = flatBars(6, 100);
  bars[3] = { ...bars[3], o: 80, h: 82, l: 78, c: 79 };
  const e = new Engine({ ...NOCOST, capital: 100_000, sizing: "fixed", maxPositions: 1, maxPositionPct: 1 }, uni(bars));
  e.step(bars[0].t);
  e.decide(bars[0].t, [{ symbol: "X", want: "long", stop: 95 }]);
  e.step(bars[1].t);
  e.step(bars[2].t);
  e.step(bars[3].t);
  assert.equal(e.state.trades[0].exitPrice, 80);
  assert.equal(e.state.trades[0].exitReason, "stop_gap");
});

test("risk sizing: 1% risk with a 5% stop buys ~20% of equity", () => {
  const bars = flatBars(5, 100);
  const e = new Engine({ ...NOCOST, capital: 1_000_000, sizing: "risk", riskPerTrade: 0.01, maxPositions: 10, maxPositionPct: 0.5 }, uni(bars));
  e.step(bars[0].t);
  e.decide(bars[0].t, [{ symbol: "X", want: "long", stop: 95 }]);
  assert.equal(e.state.pending[0].qty, 2000); // 10,000 risk / 5 per share
});

test("max positions and cash are respected; best-scored candidates win the slots", () => {
  const mk = (p: number): Bar[] => flatBars(5, p);
  const u: Universe = new Map([["A", mk(100)], ["B", mk(100)], ["C", mk(100)]]);
  const e = new Engine({ ...NOCOST, capital: 100_000, sizing: "fixed", maxPositions: 2, maxPositionPct: 1 }, u);
  const d = e.state; void d;
  e.step(mk(1)[0].t);
  e.decide(mk(1)[0].t, [{ symbol: "A", want: "long", score: 1 }, { symbol: "B", want: "long", score: 3 }, { symbol: "C", want: "long", score: 2 }]);
  assert.deepEqual(e.state.pending.map((o) => o.symbol).sort(), ["B", "C"]);
});

test("kill switch flattens and blocks re-entry during cooldown", () => {
  const bars = flatBars(40, 100);
  for (let i = 5; i < 40; i++) bars[i] = { ...bars[i], o: 60, h: 60, l: 60, c: 60 };
  const e = new Engine({ ...NOCOST, capital: 100_000, sizing: "fixed", maxPositions: 1, maxPositionPct: 1, killDrawdown: 0.2, killCooldownDays: 10 }, uni(bars));
  e.step(bars[0].t);
  e.decide(bars[0].t, [{ symbol: "X", want: "long" }]);
  for (let i = 1; i < 8; i++) e.step(bars[i].t);
  assert.equal(Object.keys(e.state.positions).length, 0, "position liquidated");
  assert.ok(e.state.haltUntil);
  e.decide(bars[7].t, [{ symbol: "X", want: "long" }]);
  assert.equal(e.state.pending.length, 0, "entries blocked during cooldown");
});

test("cost model: delivery buy of 1,00,000 incurs STT + stamp + exchange + GST", () => {
  const c = orderCost(COST_PRESETS.delivery, "buy", 100_000);
  // stt 100 + stamp 15 + exch 2.97 + sebi 0.1 + gst .18*(2.97+0.1)
  assert.ok(Math.abs(c - (100 + 15 + 2.97 + 0.1 + 0.18 * 3.07)) < 1e-6);
  assert.ok(orderCost(COST_PRESETS.delivery, "sell", 100_000) > 100 + 15.93);
  assert.equal(orderCost(COST_PRESETS.none, "buy", 1e6), 0);
});
