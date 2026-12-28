// Local dashboard server. No dependencies. Started by Start_Algoveda.bat.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runCommand, symbolList, functionList } from "../src/terminal/functions.ts";
import { dataDir } from "../src/terminal/market.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const PORT = Number(process.env.ALGOVEDA_PORT ?? 4177);
process.chdir(root);
const DATA = dataDir();
process.env.ALGOVEDA_DATA = DATA;

const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch { return null; } };

function dataStatus() {
  if (!fs.existsSync(DATA)) return { dir: DATA, symbols: 0, lastBar: null };
  const files = fs.readdirSync(DATA).filter((f) => f.endsWith(".csv"));
  let last = "";
  for (const f of files.slice(0, 40)) {
    const txt = fs.readFileSync(path.join(DATA, f), "utf8").trimEnd();
    const d = txt.slice(txt.lastIndexOf("\n") + 1).split(",")[0];
    if (d > last) last = d;
  }
  return { dir: DATA, symbols: files.length, lastBar: last || null };
}

function paperSessions() {
  const dir = path.join(root, "state");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.startsWith("paper_") && f.endsWith(".json")).map((f) => {
    const s = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const curve = s.state.equityCurve;
    return {
      name: s.name, strategy: s.strategy, startedOn: s.startedOn, lastDate: s.state.lastDate, cash: s.state.cash,
      equity: curve.length ? curve[curve.length - 1].equity : null, start: curve.length ? curve[0].equity : null,
      positions: Object.values(s.state.positions), pending: s.state.pending, trades: s.state.trades.length,
      curve: curve.slice(-400).map((p) => ({ t: p.t, v: p.equity })),
    };
  });
}

function summary() {
  const evalData = read("state/ml_eval.json");
  return {
    data: dataStatus(),
    today: read("signals/today.json"),
    eval: evalData,
    gap: { today: read("signals/today_y_gap1.json"), eval: read("state/ml_eval_y_gap1.json"), learning: (read("state/ml_learning_y_gap1.json") ?? []).slice(-14) },
    forecast: { eval: read("state/forecast_eval.json"), today: read("signals/forecast_today.json") },
    learning: (read("state/ml_learning.json") ?? []).slice(-14),
    paper: paperSessions(),
    reports: fs.existsSync(path.join(root, "reports")) ? fs.readdirSync(path.join(root, "reports")).filter((f) => f.endsWith(".html")) : [],
    serverTime: new Date().toISOString(),
  };
}

// ---- background jobs (one at a time) ----
const jobs = new Map();
let running = null;
const py = process.platform === "win32" ? "python" : "python3";
const env = { ...process.env, ALGOVEDA_DATA: DATA, PYTHONPATH: path.join(root, "research_py"), PYTHONIOENCODING: "utf-8" };
const tsx = (...a) => ({ cmd: "npx", args: ["tsx", "src/cli.ts", ...a] });
const quant = (...a) => ({ cmd: py, args: ["-u", "-m", "quant.run", ...a] });
const paperSteps = () => {
  const have = fs.existsSync(path.join(root, "state", "paper_practice.json"));
  return have ? [tsx("paper", "run", "practice")] : [tsx("paper", "init", "practice", "--profile", "balanced"), tsx("paper", "run", "practice")];
};
const JOBS = {
  news: { label: "Getting headlines", steps: () => [{ cmd: "npx", args: ["tsx", "src/terminal/news.ts"] }] },
  refresh: { label: "Downloading fresh prices", steps: () => [tsx("fetch", "--workers", "4")] },
  learn: { label: "Learning from the latest results", steps: () => [quant("all", "--fast", "--sample-every", "4"), quant("all", "--target", "y_gap1", "--fast", "--sample-every", "4")] },
  picks: { label: "Building tonight's shortlist", steps: () => [quant("today", "--fast"), quant("today", "--target", "y_gap1", "--fast")] },
  forecast: { label: "Forecasting tomorrow's openings", steps: () => [tsx("predict")] },
  paper: { label: "Updating the practice portfolio", steps: paperSteps },
  daily: { label: "Evening routine: prices, forecasts, shortlist, practice portfolio", steps: () => [tsx("fetch", "--workers", "4"), tsx("predict"), quant("today", "--fast"), quant("today", "--target", "y_gap1", "--fast"), ...paperSteps()] },
};

function startJob(name) {
  const def = JOBS[name];
  if (!def) return { error: "Unknown task" };
  if (running) return { error: "Another task is still running" };
  const id = `${name}-${Date.now()}`;
  const job = { id, name, label: def.label, status: "running", log: "", started: Date.now() };
  jobs.set(id, job);
  running = id;
  const add = (b) => { job.log = (job.log + b.toString()).slice(-6000); };
  const steps = def.steps();
  const next = (i) => {
    if (i >= steps.length) { job.status = "done"; job.ended = Date.now(); running = null; return; }
    const st = steps[i];
    add(`\n> ${st.cmd} ${st.args.join(" ")}\n`);
    const child = spawn(st.cmd, st.args, { cwd: root, env, shell: process.platform === "win32" });
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("close", (code) => (code === 0 ? next(i + 1) : (job.status = "failed", job.ended = Date.now(), running = null)));
    child.on("error", (e) => { job.status = "failed"; add(`\n${e.message}`); running = null; });
  };
  next(0);
  return { id };
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const send = (code, body, type = "application/json; charset=utf-8") => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(body); };
  // Only this computer's own pages may talk to the server.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) return send(403, "Forbidden", "text/plain");
  if (req.method === "POST" && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return send(403, "Forbidden", "text/plain");
  if (url.pathname === "/api/list") return send(200, JSON.stringify({ symbols: symbolList(), functions: functionList() }));
  if (url.pathname === "/api/fn") {
    runCommand(url.searchParams.get("q") ?? "", url.searchParams.get("sym") || undefined)
      .then((r) => send(200, JSON.stringify(r)), (e) => send(200, JSON.stringify({ error: e.message })));
    return;
  }
  if (url.pathname === "/api/summary") return send(200, JSON.stringify(summary()));
  if (url.pathname === "/api/job" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { try { send(200, JSON.stringify(startJob(JSON.parse(body || "{}").name))); } catch { send(400, JSON.stringify({ error: "Bad request" })); } });
    return;
  }
  if (url.pathname === "/api/job") {
    const j = jobs.get(url.searchParams.get("id") ?? "");
    return j ? send(200, JSON.stringify(j)) : send(404, JSON.stringify({ error: "No such task" }));
  }
  if (url.pathname.startsWith("/reports/")) {
    const f = path.join(root, "reports", path.basename(url.pathname));
    return fs.existsSync(f) ? send(200, fs.readFileSync(f), "text/html; charset=utf-8") : send(404, "Not found", "text/plain");
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(here, "public", path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(path.join(here, "public")) || !fs.existsSync(file)) return send(404, "Not found", "text/plain");
  send(200, fs.readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Algoveda is running at http://localhost:${PORT}  (close this window to stop it)`);
  console.log(`Price data folder: ${DATA}`);
}).on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Algoveda may already be open at http://localhost:${PORT}` : e.message);
  process.exit(1);
});
