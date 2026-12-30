import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { riskyOn } from "../src/strategies/crash_risk";

test("the crash list counts only for the days just after it", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "crash-")), "crash.json");
  fs.writeFileSync(file, JSON.stringify({ asOf: "2026-12-29", third: ["SBC"] }));
  assert.ok(riskyOn("2026-12-30", file).has("SBC"));
  assert.equal(riskyOn("2026-12-28", file).size, 0); // before it was known
  assert.equal(riskyOn("2027-01-10", file).size, 0); // too old
  assert.equal(riskyOn("2026-12-30", `${file}.none`).size, 0);
});
