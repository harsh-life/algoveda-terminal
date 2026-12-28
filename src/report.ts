import fs from "node:fs";
import path from "node:path";
import { drawdownSeries, monthlyReturns } from "./metrics.js";
import type { BacktestResult } from "./runner.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "—");

function lineChart(series: { label: string; color: string; pts: { t: string; v: number }[] }[], opts: { height?: number; pct?: boolean } = {}): string {
  const W = 900;
  const H = opts.height ?? 260;
  const pad = { l: 56, r: 12, t: 12, b: 24 };
  const all = series.flatMap((s) => s.pts.map((p) => p.v)).filter(Number.isFinite);
  if (!all.length) return "";
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const span = hi - lo || 1;
  const n = Math.max(...series.map((s) => s.pts.length));
  const x = (i: number, len: number) => pad.l + (i / Math.max(1, len - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / span) * (H - pad.t - pad.b);
  const paths = series.map((s) => `<polyline fill="none" stroke="${s.color}" stroke-width="1.6" points="${s.pts.map((p, i) => `${x(i, s.pts.length).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")}"/>`).join("");
  const grid = [0, 0.25, 0.5, 0.75, 1].map((q) => {
    const v = lo + span * q;
    return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="#e5e7eb"/><text x="4" y="${y(v) + 4}" font-size="10" fill="#6b7280">${opts.pct ? f(v, 0) + "%" : (v / 1e5).toFixed(1) + "L"}</text>`;
  }).join("");
  const first = series[0].pts[0]?.t ?? "";
  const last = series[0].pts[series[0].pts.length - 1]?.t ?? "";
  const legend = series.map((s, i) => `<text x="${pad.l + 8 + i * 140}" y="${H - 6}" font-size="11" fill="${s.color}">■ ${esc(s.label)}</text>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${grid}${paths}<text x="${pad.l}" y="${H - 18}" font-size="10" fill="#6b7280">${first}</text><text x="${W - pad.r - 60}" y="${H - 18}" font-size="10" fill="#6b7280">${last}</text>${legend}</svg>`;
}

function monthlyTable(curve: { t: string; equity: number }[]): string {
  const m = monthlyReturns(curve);
  const years = [...new Set(Object.keys(m).map((k) => k.slice(0, 4)))];
  const cell = (v: number | undefined) => {
    if (v === undefined) return "<td></td>";
    const a = Math.min(1, Math.abs(v) / 0.08);
    const bg = v >= 0 ? `rgba(22,163,74,${0.12 + a * 0.6})` : `rgba(220,38,38,${0.12 + a * 0.6})`;
    return `<td style="background:${bg}">${(v * 100).toFixed(1)}</td>`;
  };
  const rows = years.map((y) => `<tr><th>${y}</th>${Array.from({ length: 12 }, (_, i) => cell(m[`${y}-${String(i + 1).padStart(2, "0")}`])).join("")}</tr>`).join("");
  return `<table class="mt"><tr><th></th>${["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"].map((x) => `<th>${x}</th>`).join("")}</tr>${rows}</table>`;
}

export function renderReport(r: BacktestResult, extra?: { title?: string; notes?: string[] }): string {
  const m = r.metrics;
  const eq = r.curve.map((p) => ({ t: p.t, v: p.equity }));
  const series = [{ label: r.strategy, color: "#2563eb", pts: eq }];
  if (r.benchmarkCurve) series.push({ label: "Benchmark (buy & hold)", color: "#9ca3af", pts: r.benchmarkCurve.map((p) => ({ t: p.t, v: p.equity })) });
  const dd = drawdownSeries(r.curve).map((v, i) => ({ t: r.curve[i].t, v: v * 100 }));
  const kv = (k: string, v: string) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  const b = m.benchmark;
  const trades = [...r.trades].slice(-150).reverse();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(extra?.title ?? "Algoveda report")}</title><style>
body{font:14px/1.45 system-ui,Segoe UI,sans-serif;margin:0;background:#f8fafc;color:#111827}main{max-width:980px;margin:0 auto;padding:24px}
h1{margin:0 0 4px}h2{margin:28px 0 8px;font-size:16px}.sub{color:#6b7280;margin-bottom:16px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:16px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}.kv{display:flex;justify-content:space-between;border-bottom:1px dashed #e5e7eb;padding:3px 0}.kv span{color:#6b7280}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{padding:4px 6px;text-align:right;border-bottom:1px solid #f1f5f9}th:first-child,td:first-child{text-align:left}
.mt td,.mt th{text-align:center;padding:3px}.pos{color:#15803d}.neg{color:#b91c1c}.warn{background:#fffbeb;border-color:#fde68a}
</style></head><body><main>
<h1>${esc(extra?.title ?? r.strategy)}</h1><div class="sub">${m.startDate} → ${m.endDate} · ${f(m.years, 1)} years · params ${esc(JSON.stringify(r.params))}</div>
<div class="card warn"><b>Read this first.</b> Backtests are simulations on historical data. Costs and slippage are modelled but real fills differ; past results do not predict future returns. This is research tooling, not investment advice.</div>
<div class="card"><div class="grid">
${kv("Start capital", inr(m.startEquity))}${kv("End capital", inr(m.endEquity))}${kv("Total return", f(m.totalReturnPct) + "%")}${kv("CAGR", f(m.cagrPct) + "%")}
${kv("Sharpe", f(m.sharpe))}${kv("Sortino", f(m.sortino))}${kv("Max drawdown", f(m.maxDrawdownPct) + "%")}${kv("Calmar", f(m.calmar))}
${kv("Ann. volatility", f(m.annVolPct) + "%")}${kv("Time in market", f(m.exposurePct, 0) + "%")}${kv("Trades", String(m.trades))}${kv("Win rate", f(m.winRatePct, 1) + "%")}
${kv("Profit factor", f(m.profitFactor))}${kv("Expectancy/trade", f(m.expectancyPct) + "%")}${kv("Avg R", m.avgR === null ? "—" : f(m.avgR))}${kv("Avg hold (days)", f(m.avgHoldDays, 1))}
${kv("Avg win", f(m.avgWinPct) + "%")}${kv("Avg loss", f(m.avgLossPct) + "%")}${kv("Costs paid", inr(m.totalCosts))}${kv("Cost drag", f(m.costDragPct) + "% of capital")}
${b ? kv("Benchmark return", f(b.totalReturnPct) + "%") + kv("Alpha (ann.)", f(b.alphaPct) + "%") + kv("Beta", f(b.beta)) + kv("Info ratio", f(b.infoRatio)) : ""}
</div></div>
<h2>Equity curve</h2><div class="card">${lineChart(series)}</div>
<h2>Drawdown</h2><div class="card">${lineChart([{ label: "Drawdown %", color: "#dc2626", pts: dd }], { height: 160, pct: true })}</div>
<h2>Monthly returns (%)</h2><div class="card">${monthlyTable(r.curve)}</div>
${extra?.notes?.length ? `<h2>Notes</h2><div class="card">${extra.notes.map((n) => `<p>${esc(n)}</p>`).join("")}</div>` : ""}
<h2>Last ${trades.length} trades</h2><div class="card"><table><tr><th>Symbol</th><th>Entry</th><th>Exit</th><th>Qty</th><th>Entry ₹</th><th>Exit ₹</th><th>Net P&amp;L</th><th>%</th><th>R</th><th>Days</th><th>Exit reason</th></tr>
${trades.map((t) => `<tr><td>${esc(t.symbol)}</td><td>${t.entryDate}</td><td>${t.exitDate}</td><td>${t.qty}</td><td>${f(t.entryPrice)}</td><td>${f(t.exitPrice)}</td><td class="${t.pnl >= 0 ? "pos" : "neg"}">${inr(t.pnl)}</td><td>${f(t.pnlPct * 100)}</td><td>${t.rMultiple === undefined ? "" : f(t.rMultiple)}</td><td>${t.holdDays}</td><td>${esc(t.exitReason)}</td></tr>`).join("")}
</table></div></main></body></html>`;
}

export function writeReport(r: BacktestResult, file: string, extra?: Parameters<typeof renderReport>[1]) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, renderReport(r, extra));
  return path.resolve(file);
}
