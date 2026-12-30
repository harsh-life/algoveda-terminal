import test from "node:test";
import assert from "node:assert/strict";
import { line, marketMap, type Spark } from "../src/terminal/heat.js";

test("a price line keeps its own day change and drops empty bars", () => {
  const l = line({ timestamp: [1, 2, 3], close: [10, null, 12.345], fulldayPrice: 12.35, fulldayChangePercent: -0.776 })!;
  assert.deepEqual(l, { last: 12.35, pct: -0.78, t: [1, 3], c: [10, 12.35] });
  assert.equal(line({ timestamp: [1], close: [10] }), null);
});

test("the live panel asks in twenties, keeps what answered and reuses it for a minute", async () => {
  const asked: number[] = [];
  const get = async (symbols: string[]) => {
    asked.push(symbols.length);
    return Object.fromEntries(symbols.filter((s) => s !== "S3.NS").map((s) => [s, { timestamp: [100], close: [5], fulldayPrice: 5, fulldayChangePercent: 1 } as Spark]));
  };
  const shares = Array.from({ length: 45 }, (_, i) => `S${i}`);
  const first = await marketMap(shares, get, 1_000_000);
  assert.deepEqual(asked, [6, 17, 20, 20, 5]);
  assert.equal(Object.keys(first.stocks).length, 44);
  assert.equal(first.indices.length, 6);
  assert.equal(first.sectors.length + first.world.length, 17);
  assert.equal(await marketMap(shares, get, 1_030_000), first);
  assert.equal(asked.length, 5);
});
