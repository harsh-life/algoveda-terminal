// The phone's version of the Windows tasks in scripts/schedule.ps1: keeps the dashboard running and starts each job
// at the same time of day. Times are India's (the app sets TZ). One job at a time, since a phone has less memory.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const node = (...a) => [process.execPath, ["--import", "tsx", ...a]];
const has = (file, pattern) => fs.existsSync(file) && pattern.test(fs.readFileSync(file, "utf8"));
const keys = () => has(".env", /^SUPABASE_SERVICE_ROLE_KEY=./m);
const weekday = (d) => d >= 1 && d <= 5;

// from: when it is due; until: the last minute a missed run still makes sense
export const JOBS = [
  { id: "news-db", name: "News database", from: "08:00", until: "23:59", days: () => true, ready: keys, run: () => node("src/pulse/main.ts") },
  { id: "us", name: "US data", from: "08:15", until: "23:59", days: () => true, ready: keys, run: () => node("src/sync/us.ts", "--fresh") },
  { id: "morning", name: "Morning record", from: "08:15", until: "08:50", days: weekday, ready: () => fs.existsSync("bhav") && fs.readdirSync("bhav").length > 0, run: () => ["/bin/sh", ["engine/morning.sh"]] },
  { id: "weekly", name: "Weekly model test", from: "10:00", until: "23:59", days: (d) => d === 6, ready: () => fs.existsSync(".kaggle/kaggle.json") || fs.existsSync(".kaggle/access_token"), run: () => ["python", ["-u", "-m", "quant.weekly_picks"]], env: { ALGOVEDA_DATA: "data_bhav" } },
  { id: "evening", name: "Evening job", from: "19:00", until: "23:59", days: () => true, ready: () => true, run: () => node("src/jobs/evening.ts") },
];

const RECORD = "state/phone_schedule.json";
const record = () => { try { return JSON.parse(fs.readFileSync(RECORD, "utf8")); } catch { return {}; } };
const save = (id, entry) => fs.writeFileSync(RECORD, JSON.stringify({ ...record(), [id]: { ...record()[id], ...entry } }, null, 1));
const two = (n) => String(n).padStart(2, "0");
const today = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** The jobs that should start now, oldest due time first. */
export function due(now, done = record(), jobs = JOBS) {
  const clock = `${two(now.getHours())}:${two(now.getMinutes())}`;
  return jobs.filter((j) => j.days(now.getDay()) && clock >= j.from && clock <= j.until && done[j.id]?.day !== today(now) && j.ready());
}

let busy = false;
function tick() {
  if (busy) return;
  const job = due(new Date())[0];
  if (!job) return;
  busy = true;
  // written before it runs, so a run cut short by the phone is not started over and over
  save(job.id, { day: today(new Date()), name: job.name, started: new Date().toISOString(), ended: null, ok: null });
  const log = fs.openSync(`logs/phone-${job.id}.log`, "w");
  const [cmd, args] = job.run();
  console.log(`${job.name}: started`);
  const done = (ok) => { save(job.id, { ended: new Date().toISOString(), ok }); console.log(`${job.name}: ${ok ? "finished" : "failed"}`); fs.closeSync(log); busy = false; };
  const child = spawn(cmd, args, { stdio: ["ignore", log, log], env: { ...process.env, PYTHONPATH: "research_py", PYTHONIOENCODING: "utf-8", ...job.env } });
  child.once("error", () => done(false));
  child.once("exit", (code) => done(code === 0));
}

/** Keeps the dashboard up: it is started again if it stops. */
function dashboard() {
  const child = spawn(...node("dashboard/server.mjs"), { stdio: "inherit" });
  child.once("exit", () => setTimeout(dashboard, 30_000));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.chdir(fileURLToPath(new URL("..", import.meta.url)));
  fs.mkdirSync("state", { recursive: true });
  fs.mkdirSync("logs", { recursive: true });
  dashboard();
  setInterval(tick, 30_000);
  tick();
}
