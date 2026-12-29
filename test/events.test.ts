import { test } from "node:test";
import assert from "node:assert/strict";
import { sortEvents } from "../src/terminal/events.js";

const story = (title: string) => ({ source: "x", title, link: title, at: "2026-12-29T00:00:00Z" });

test("headlines are sorted into events, with expert views kept apart", () => {
  const out = sortEvents([story("US strikes on Cuba add to caution"), story("Cuba strike: analysts expect oil to stay calm"), story("FII limit in PSU banks may rise to 49%")]);
  const war = out.find((t) => t.name === "War and geopolitics")!;
  assert.equal(war.count, 2);
  assert.equal(war.latest.length, 1);
  assert.equal(war.experts.length, 1);
  assert.ok(out.some((t) => t.name === "Foreign money" && t.count === 1));
});
