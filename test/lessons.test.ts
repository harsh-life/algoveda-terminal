import test from "node:test";
import assert from "node:assert/strict";
import { LESSONS } from "../src/terminal/lessons.js";
import { functionList, parseCommand } from "../src/terminal/functions.js";

test("each lesson has its own name and only points at commands that exist", () => {
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, LESSONS.length);
  const known = (s: string) => ["TCS", "INFY", "SBIN", "NIFTY"].includes(s);
  for (const l of LESSONS) for (const c of l.see) assert.doesNotThrow(() => parseCommand(c, known), `${l.id}: ${c}`);
  assert.ok(functionList().some((f) => f.code === "LEARN"));
});

test("LEARN with a stock explains that stock, with a word it is a topic", () => {
  const known = (s: string) => s === "TCS";
  assert.deepEqual(parseCommand("TCS LEARN", known), { code: "LEARN", symbol: "TCS", args: [] });
  assert.deepEqual(parseCommand("LEARN delivery", known), { code: "LEARN", args: ["delivery"] });
});

test("every lesson is filled in and the levels run from basics to advanced", () => {
  for (const l of LESSONS) assert.ok(l.id && l.level && l.group && l.title && l.what && l.how && l.example && l.mistake && l.see.length && l.ask[0] && l.ask[1], l.id);
  assert.equal(LESSONS[0].level, "1 Basics");
  assert.equal(LESSONS.at(-1)!.level, "6 What we found");
});
