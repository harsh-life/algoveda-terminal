import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve("dashboard");
const files = [path.join(dir, "server.mjs"), ...fs.readdirSync(path.join(dir, "public")).map((f) => path.join(dir, "public", f)), path.resolve("Start_Algoveda.bat")];

test("dashboard copy has no em dashes or en dashes", () => {
  for (const f of files) assert.ok(!/[\u2013\u2014]/.test(fs.readFileSync(f, "utf8")), `${path.basename(f)} contains a long dash`);
});

test("dashboard copy avoids AI buzzwords and assistant features", () => {
  const banned = /\b(AI|A\.I\.|artificial intelligence|smart|intelligent|GPT|LLM|chatbot|assistant|copilot|sparkle|machine learning)\b/i;
  for (const f of files) assert.ok(!banned.test(fs.readFileSync(f, "utf8")), `${path.basename(f)} has banned wording`);
});

test("dashboard uses hand drawn svg icons, not emoji or icon packs", () => {
  const app = fs.readFileSync(path.join(dir, "public", "app.js"), "utf8");
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(app), "emoji found");
  assert.ok(!/font-?awesome|material-icons|lucide|feather/i.test(fs.readFileSync(path.join(dir, "public", "index.html"), "utf8")));
  assert.ok((app.match(/<svg/g) ?? []).length >= 10);
});

test("a single bat file starts the dashboard", () => {
  const bat = fs.readFileSync(path.resolve("Start_Algoveda.bat"), "utf8");
  assert.ok(bat.includes("dashboard\\server.mjs"));
});
