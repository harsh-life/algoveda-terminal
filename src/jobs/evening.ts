// The evening job: fresh prices, headlines, then the model's views for SCORE. Run by hand with `npm run evening`, or on a timer
// after `npm run schedule`. Writes a log in logs/ and a short result in state/evening.json.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir, bars, BENCH } from "../terminal/market.js";

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
fs.mkdirSync("logs", { recursive: true });
fs.mkdirSync("state", { recursive: true });

const started = new Date();
const log = path.join("logs", `evening-${new Date(started.getTime() + 19_800_000).toISOString().slice(0, 10)}.log`);
const note = (s: string) => { fs.appendFileSync(log, s); process.stdout.write(s); };
const env = { ...process.env, ALGOVEDA_DATA: dataDir() };

function run(args: string[], minutes: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, ["--import", "tsx", ...args], { env, windowsHide: true });
    const timer = setTimeout(() => { out += `\nstopped after ${minutes} minutes`; child.kill(); }, minutes * 60_000);
    const add = (b: Buffer) => { out += b.toString(); note(b.toString()); };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("error", (e) => { out += e.message; });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }); });
  });
}

const lastLine = (s: string) => s.trim().split(/\r?\n/).at(-1)?.slice(0, 200) ?? "";

note(`\n=== evening job ${started.toISOString()}, prices in ${env.ALGOVEDA_DATA} ===\n`);

const prices = await run(["src/cli.ts", "fetch", "--workers", "4"], 40);
// the download ends with "Fetched ok/total"; a run where many failed is not a success
const got = /Fetched (\d+)\/(\d+) \((\d+) failed\)/.exec(prices.out);
const pricesOk = prices.code === 0 && !!got && Number(got[1]) >= 0.9 * Number(got[2]);
const newest = bars(BENCH, 1)?.[0]?.t ?? "none";

const news = await run(["src/terminal/news.ts"], 10);
const feeds = /(\d+) of (\d+) feeds failed/.exec(news.out);
const newsOk = news.code === 0 && !!feeds && Number(feeds[1]) < Number(feeds[2]);

const steps = [
  { name: "Prices", ok: pricesOk, detail: got ? `${got[1]} of ${got[2]} updated, ${BENCH} now ends ${newest}` : lastLine(prices.out) },
  { name: "Headlines", ok: newsOk, detail: lastLine(news.out).replace(/^news: /, "") },
];
// only if a key is present; the record it builds is what SCORE measures
if (fs.existsSync(".env") && /^GEMINI_API_KEY=./m.test(fs.readFileSync(".env", "utf8"))) {
  process.env.ALGOVEDA_DATA = env.ALGOVEDA_DATA;
  try {
    const { recordEvening } = await import("../terminal/reading.js");
    steps.push({ name: "Model views", ok: true, detail: await recordEvening() });
  } catch (err) {
    steps.push({ name: "Model views", ok: false, detail: (err as Error).message.slice(0, 200) });
  }
}
fs.writeFileSync("state/evening.json", JSON.stringify({ startedAt: started.toISOString(), finishedAt: new Date().toISOString(), steps }, null, 1));
for (const s of steps) note(`${s.ok ? "OK    " : "FAILED"} ${s.name}: ${s.detail}\n`);
process.exit(steps.every((s) => s.ok) ? 0 : 1);
