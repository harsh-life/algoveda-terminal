import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { holder, take } from "../src/jobs/lock.js";

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lock-")), "evening.lock");

test("a second run cannot take a lock that a live one holds", () => {
  const f = file();
  assert.equal(take(f), true);
  assert.equal(take(f), false);
  assert.equal(holder(f)?.pid, process.pid);
});

test("a lock left by a dead run, or from before a restart, is taken over", () => {
  const f = file();
  fs.writeFileSync(f, JSON.stringify({ pid: 999_999_999, since: new Date().toISOString() }));
  assert.equal(holder(f), null);
  assert.equal(take(f), true);
  fs.writeFileSync(f, JSON.stringify({ pid: process.pid, since: "2020-01-01T00:00:00Z" }));
  assert.equal(holder(f), null);
});
