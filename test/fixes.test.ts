import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine.js";
import { adjustGaps } from "../src/data/store.js";
import { readReply } from "../src/sources/mcp.js";
import { rebalanceDays } from "../src/strategies/common.js";
import { zScores } from "../src/strategies/nse_momentum.js";
import { parseParticipantOi } from "../src/sources/nsefiles.js";
import { RLS } from "../src/predict/rls.js";
import { flatBars } from "./helpers.js";
import type { Universe } from "../src/types.js";

test("an impossible overnight step is removed and the newest price is kept", () => {
  const bars = [...flatBars(3, 100), ...flatBars(2, 50, "2020-02-03")];
  const out = adjustGaps(bars);
  assert.deepEqual(out.map((b) => b.c), [50, 50, 50, 50, 50]);
  assert.equal(out[0].v, 2_000_000);
});

test("the liquidity floor uses only bars up to the day being decided", () => {
  const bars = flatBars(120, 100);
  for (const b of bars.slice(0, 80)) b.v = 10; // thin at first, liquid later
  const engine = new Engine({ minTurnover: 1e7 }, new Map([["X", bars]]) as Universe);
  assert.deepEqual(engine.context(bars[60].t).symbols, []);
  assert.deepEqual(engine.context(bars[119].t).symbols, ["X"]);
});

test("no order is placed or filled below the minimum value", () => {
  const bars = flatBars(5, 100);
  const engine = new Engine({ capital: 2000, maxPositions: 1, maxPositionPct: 1, sizing: "fixed", maxParticipation: 0, minOrderValue: 5000 }, new Map([["X", bars]]) as Universe);
  engine.step(bars[0].t);
  engine.decide(bars[0].t, [{ symbol: "X", want: "long" }]);
  assert.equal(engine.state.pending.length, 0);
});

test("a stock that stops trading is written off below its last price", () => {
  const all = flatBars(60, 100);
  const universe: Universe = new Map([["X", all.slice(0, 5)], ["Y", all]]);
  const engine = new Engine({ cost: "none", slippageBps: 0, maxParticipation: 0, staleExitDays: 30 }, universe);
  for (const [i, b] of all.entries()) {
    engine.step(b.t);
    if (i === 0) engine.decide(b.t, [{ symbol: "X", want: "long" }]);
  }
  assert.equal(engine.state.trades[0].exitReason, "delisted");
  assert.equal(engine.state.trades[0].exitPrice, 70);
});

test("an MCP reply is found after a notification in the same stream", () => {
  const body = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n';
  assert.deepEqual((readReply(body) as { result: unknown }).result, { ok: true });
});

test("rebalance days follow the whole market's calendar", () => {
  const bars = flatBars(200, 100);
  const universe: Universe = new Map([["LATE", bars.slice(150)], ["ALL", bars]]);
  const count = (every: string) => bars.filter((b) => rebalanceDays(universe, every)(b.t)).length;
  assert.equal(count("monthly"), 9);
  assert.equal(count("quarterly"), 3);
  assert.equal(count("halfyearly"), 1);
});

test("z-scores are centred, and flat input gives zeros", () => {
  assert.deepEqual(zScores([5, 5, 5]), [0, 0, 0]);
  assert.ok(Math.abs(zScores([1, 2, 3]).reduce((a, b) => a + b, 0)) < 1e-12);
});

test("participant open interest is read from NSE's file layout", () => {
  const csv = '"Participant wise Open Interest",,,\nClient Type,Future Index Long,Future Index Short,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Total Short Contracts      \nFII,52097,168100,734802,988027,908317,753159,1\nTOTAL,1,1,1,1,1,1,1\n';
  assert.deepEqual(parseParticipantOi(csv).map((r) => [r.who, r.futLong, r.futShort]), [["FII", 52097, 168100]]);
});

test("the online regression stays stable when two inputs go quiet and move together", () => {
  const model = new RLS(6);
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  let worst = 0;
  for (let n = 0; n < 30_000; n++) {
    // like a market move and that move times one stock's volatility: tiny and nearly identical for long stretches
    const a = rnd(), g = rnd() < 0.999 && n % 3000 > 100 ? rnd() * 0.01 : rnd();
    const x = [1, a, rnd(), g, g * (1 + 0.1 * rnd()), rnd()];
    const y = 0.5 * a + rnd() * 0.5;
    if (n > 200) worst = Math.max(worst, Math.abs(model.predict(x) - y));
    model.update(x, y, 0.99);
  }
  assert.ok(worst < 10, `error reached ${worst}`);
});
