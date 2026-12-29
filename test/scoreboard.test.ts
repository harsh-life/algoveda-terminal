import { test } from "node:test";
import assert from "node:assert/strict";
import { combine, score } from "../src/terminal/scoreboard.js";

test("a strategy passes only after six months ahead of the Nifty with a small drop", () => {
  assert.equal(score(125, 20, 5, -5).verdict, "testing");
  assert.equal(score(126, 6, 5, -5).verdict, "pass");
  assert.equal(score(126, 5, 5, -5).verdict, "fail");
  assert.equal(score(10, 2, 0, -15.1).verdict, "fail"); // a deep drop fails at once
});

test("parts of one strategy add up over the days they all have", () => {
  assert.deepEqual(combine([[{ t: "a", equity: 1 }, { t: "b", equity: 2 }], [{ t: "b", equity: 3 }]]), [{ t: "b", equity: 5 }]);
});
