import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { maxPain, unzipOne } from "../src/sources/nsefiles.js";
import { impliedVol, optionValue } from "../src/terminal/analytics.js";
import { parseHoldings, tailRisk } from "../src/terminal/risk.js";
import { scoreCalls } from "../src/terminal/reading.js";
import { expectedRatio } from "../src/terminal/check.js";
import { writeBars } from "../src/data/store.js";
import { finishedBars } from "../src/data/yahoo.js";
import { generateMarket } from "../src/data/synthetic.js";
import { indicatorRows } from "../src/pulse/processing/technicals.js";
import { compileFilter } from "../src/terminal/screen.js";
import { functionList, parseCommand, runCommand } from "../src/terminal/functions.js";
import { matching } from "../src/terminal/news.js";
import { callTool, isReadOnly } from "../src/sources/mcp.js";
import { indianDate } from "../src/sources/open.js";
import { parseAlerts, toolArgs } from "../src/terminal/online.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "algoveda-"));
const { stocks, index } = generateMarket({ symbols: ["AAA", "BBB", "CCC"], years: 3, seed: 7 });
for (const [s, b] of Object.entries(stocks)) writeBars(s, b, dir);
writeBars("NIFTY50", index, dir);
process.env.ALGOVEDA_DATA = dir;
process.env.ALGOVEDA_OFFLINE = "1";
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("filter language: comparisons, logic, arithmetic and text", () => {
  const run = (f: string) => compileFilter(f, ["rsi", "close", "sma200", "sector"])({ rsi: 25, close: 110, sma200: 100, sector: "Healthcare" });
  assert.ok(run("rsi < 30 and close > sma200"));
  assert.ok(run("close > sma200 * 1.05 and not (rsi > 50)"));
  assert.ok(run('sector ~ "health" or rsi > 90'));
  assert.ok(!run("close - sma200 > 50"));
});

test("filter language refuses unknown names and never runs code", () => {
  for (const bad of ["process", "rsi < 30; 1", "constructor.constructor", "rsi <", "(rsi < 30"]) assert.throws(() => compileFilter(bad, ["rsi"]), bad);
});

test("a command can name the stock before or after the function", () => {
  const known = (s: string) => ["TCS", "INFY", "W"].includes(s);
  assert.deepEqual(parseCommand("tcs gp", known), { code: "GP", symbol: "TCS", args: [] });
  assert.deepEqual(parseCommand("GP TCS", known), { code: "GP", symbol: "TCS", args: [] });
  assert.deepEqual(parseCommand("infy", known), { code: "DES", symbol: "INFY", args: [] });
  assert.equal(parseCommand("W DES", known).code, "DES");
  assert.throws(() => parseCommand("nonsense words", known));
});

test("every price function answers on real files, and the loaded stock carries over", async () => {
  for (const q of ["AAA DES", "AAA GP", "AAA HP 10", "MOST", "SEC", "EQS rsi > 0", "COMP AAA BBB", "AAA TA", "AAA SIZE 500000", "RISK AAA:10 BBB:5", "SCORE", "AAA BT supertrend", "SIG", "W AAA BBB", "DATA", "HELP", "STRAT", "CN"]) {
    const r = await runCommand(q);
    assert.ok(r.blocks.length > 0, q);
    assert.ok(r.source, q);
  }
  assert.equal((await runCommand("GP", "BBB")).symbol, "BBB");
  await assert.rejects(runCommand("GP"), /stock first/);
  assert.ok(functionList().length >= 18);
});

test("headline matching needs the company name or the symbol in capitals", () => {
  const s = (title: string) => ({ source: "x", title, link: "https://x", at: "2026-01-01" });
  const all = [s("Infosys wins a deal"), s("INFY slips"), s("infy lowercase"), s("Markets close flat")];
  assert.equal(matching(all, "INFY", "Infosys Limited").length, 2);
});

test("pipeline indicators are causal", () => {
  const rows = stocks.AAA.slice(-300).map((b) => ({ date: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));
  const full = indicatorRows("AAA", rows);
  const cut = indicatorRows("AAA", rows.slice(0, 260));
  assert.deepEqual(cut, full.slice(0, cut.length));
});

test("online functions fail plainly when there is no network, with no stand in figures", async () => {
  for (const q of ["AAA Q", "MON", "MOOD", "ANN", "FII", "WN", "FX", "ECO", "MF index", "CRYPTO", "AAA GIP", "YC", "REG", "EVTS", "NIFTY OMON", "DLV", "DEALS", "SHP", "COT", "CBRT", "CRD", "FRED UNRATE", "ECFC", "NA", "AAA BRIEF"]) await assert.rejects(runCommand(q), /offline/, q);
});

test("MCP tools that could change something are refused", async () => {
  for (const bad of ["place_order", "cancel_order", "force_gc", "create_gtt", "modify_order", "execute", "run_code", "write_file"]) assert.equal(isReadOnly(bad), false, bad);
  for (const good of ["cm_get_stock_quote", "get_top_by_volume", "nse_get_gainers", "get_market_breadth"]) assert.equal(isReadOnly(good), true, good);
  await assert.rejects(callTool("nse-eod", "force_gc"), /read only/);
});

test("tool arguments are typed from the tool's own schema", () => {
  const schema = { properties: { symbol: { type: "string" }, days: { type: "integer" }, symbols: { type: "array" }, date: { type: "string" } }, required: ["symbol", "date"] };
  assert.deepEqual(toolArgs(["symbol=TCS", "days=60", "symbols=TCS,INFY"], schema), { symbol: "TCS", days: 60, symbols: ["TCS", "INFY"], date: "" });
  assert.deepEqual(toolArgs('indexName="Nifty Bank"'.split(" ")), { indexName: "Nifty Bank" });
});

test("Indian dates from NSE and SEBI are read as Indian time", () => {
  assert.equal(indianDate("28-Dec-2026 22:04:17"), "2026-12-28T16:34:17.000Z");
  assert.equal(indianDate("28 Dec, 2026"), "2026-12-27T18:30:00.000Z");
  assert.equal(indianDate("soon"), "");
});

test("alerts are read from plain text, and a stored price never counts as a live hit", async () => {
  assert.deepEqual(parseAlerts("tcs > 4000 M&M<=900.5 nonsense"), [{ symbol: "TCS", op: ">", level: 4000 }, { symbol: "M&M", op: "<=", level: 900.5 }]);
  const r = await runCommand("ALRT AAA > 0");
  assert.deepEqual(r.alerts, []);
  const t = r.blocks[0];
  assert.ok(t.type === "table" && t.rows[0].state === "reached on stored price");
});

test("the command line tools read the same price folder as the terminal", () => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "-e", 'import("./src/data/store.ts").then((m) => console.log(m.DATA_DIR))'], { env: { ...process.env, ALGOVEDA_DATA: dir } });
  assert.equal(out.toString().trim(), path.resolve(dir));
});

test("a day still trading is not stored as a close", () => {
  const bars = ["2026-12-25", "2026-12-28"].map((t) => ({ t, o: 1, h: 1, l: 1, c: 1, v: 1 }));
  assert.equal(finishedBars(bars, Date.parse("2026-12-28T11:00:00+05:30")).length, 1);
  assert.equal(finishedBars(bars, Date.parse("2026-12-28T19:00:00+05:30")).length, 2);
});

test("splits, bonus issues and dividends explain the gap to NSE's unadjusted prices", () => {
  const official = [{ date: "2026-12-18", close: 59100 }, { date: "2026-12-23", close: 3270 }];
  const split = [{ exDate: "2026-12-23", actionType: "BONUS", purpose: "Bonus 3:1", adjustmentFactor: 0.25 }, { exDate: "2026-12-23", actionType: "SPLIT", purpose: "Split", adjustmentFactor: 0.2 }];
  assert.ok(Math.abs(expectedRatio("2026-12-18", split, official) - 0.05) < 1e-9);
  assert.equal(expectedRatio("2026-12-23", split, official), 1);
  const dividend = [{ exDate: "2026-12-22", actionType: "DIVIDEND", purpose: "Interim Dividend - Rs 5 Per Share", adjustmentFactor: 1 }];
  assert.ok(Math.abs(expectedRatio("2026-12-18", dividend, [{ date: "2026-12-21", close: 186.5 }]) - (1 - 5 / 186.5)) < 1e-9);
});

test("the zip reader and max pain give known answers", () => {
  const body = Buffer.from("a,b\n1,2\n");
  const packed = zlib.deflateRawSync(body);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(1, 26);
  const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(31 + packed.length, 16);
  assert.equal(unzipOne(Buffer.concat([local, Buffer.from("x"), packed, entry, end])).toString(), body.toString());
  assert.equal(maxPain([{ kind: "CE", strike: 100, oi: 10 }, { kind: "PE", strike: 110, oi: 10 }, { kind: "CE", strike: 120, oi: 1 }, { kind: "PE", strike: 100, oi: 1 }]), 100);
  assert.deepEqual(parseCommand("nifty omon 2", () => false), { code: "OMON", args: ["NIFTY", "2"] });
});

test("implied volatility recovers the volatility that priced the option", () => {
  for (const [kind, strike] of [["CE", 105], ["PE", 95]] as const) {
    const { price } = optionValue(kind, 100, strike, 30 / 365, 0.25, 0.06);
    assert.ok(Math.abs(impliedVol(kind, price, 100, strike, 30 / 365, 0.06) - 0.25) < 1e-4);
  }
  assert.ok(Number.isNaN(impliedVol("CE", 0.001, 100, 50, 0.1, 0.06)));
});

test("tail risk and typed holdings", () => {
  const r = tailRisk([...Array(95).fill(1), -1, -2, -3, -4, -5]);
  assert.deepEqual(r, { var: 1, shortfall: 3, worst: -5 });
  assert.deepEqual(parseHoldings(["m&m:5", "junk", "TCS:2.5"]), [{ symbol: "M_M", qty: 5 }, { symbol: "TCS", qty: 2.5 }]);
});

test("a view is scored against what the price did later, and no view is not counted", () => {
  const history = () => ["a", "b", "c", "d", "e", "f"].map((t, i) => ({ t, c: 100 + i }));
  const call = { made: "", asOf: "a", symbol: "X", confidence: 50, close: 100, model: "m", from: "asked" };
  const [up, down, none] = scoreCalls([{ ...call, view: "up" }, { ...call, view: "down" }, { ...call, view: "none" }], history);
  assert.equal(up.right, true); assert.equal(down.right, false); assert.equal(none.right, null);
  assert.equal(scoreCalls([{ ...call, asOf: "f", view: "up" }], history).length, 0);
});
