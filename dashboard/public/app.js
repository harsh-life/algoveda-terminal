"use strict";
/* Icons are drawn by hand as simple strokes. No icon packs. */
const I = {
  mark: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 24.5c4-.5 5.5-6 8.5-6s3.2 4 6 4 3.5-9.5 9.5-14.5"/><path d="M22.5 8.5H28v5.5"/><path d="M4 28.5h24" opacity=".35"/></svg>',
  today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><path d="M12 12l6.5-6.5M16.5 5.5h2v2"/></svg>',
  results: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V9.5M10 20V5M15 20v-8M20 20v-5"/><path d="M3.5 20.5h18"/></svg>',
  learn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5h11a2 2 0 012 2V20H7a2 2 0 01-2-2V4.5z"/><path d="M8.5 9h6M8.5 12.5h6M8.5 16h3.5"/><path d="M18 8.5h1.6a.9.9 0 01.9.9V19"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5a2 2 0 012-2h11.5a1.5 1.5 0 011.5 1.5v2"/><path d="M4 8.5V17a2 2 0 002 2h12.5a1.5 1.5 0 001.5-1.5v-6.5a1.5 1.5 0 00-1.5-1.5H6a2 2 0 01-2-2"/><circle cx="16.3" cy="14.2" r="1.1"/></svg>',
  data: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8V6"/><path d="M5 12v6c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-6"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 12a7.5 7.5 0 01-13 5.1"/><path d="M4.5 12a7.5 7.5 0 0113-5.1"/><path d="M17.5 3.5v3.8h-3.8M6.5 20.5v-3.8h3.8"/></svg>',
  brain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M12 7.5C12 5.6 10.4 4.5 8.8 4.8 6.9 5.1 6 6.8 6.6 8.3 5.3 9 4.9 10.7 5.8 11.8 5 12.9 5.3 14.5 6.5 15.2c-.1 1.7 1.2 3.2 2.9 3 1.3-.1 2.6-.6 2.6-2.2"/><path d="M12 7.5c0-1.9 1.6-3 3.2-2.7 1.9.3 2.8 2 2.2 3.5 1.3.7 1.7 2.4.8 3.5.8 1.1.5 2.7-.7 3.4.1 1.7-1.2 3.2-2.9 3-1.3-.1-2.6-.6-2.6-2.2"/></svg>',
  cash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="6.5" width="17" height="11" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M7 9.5v.01M17 14.5v.01"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l9 15.5H3L12 4z"/><path d="M12 10v4.2M12 17.2v.01"/></svg>',
  empty: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="9" width="34" height="30" rx="4"/><path d="M13 29l7-7 5 5 10-11"/><path d="M13 35h22" opacity=".4"/></svg>',
};
const TABS = [
  ["today", "Tonight", I.today],
  ["results", "Track record", I.results],
  ["learning", "What it learned", I.learn],
  ["portfolio", "Practice portfolio", I.wallet],
  ["data", "Prices", I.data],
];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pct = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : (n > 0 ? "+" : "") + n.toFixed(d) + "%");
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "mute");
const inr = (n) => (n == null ? "n/a" : "Rs " + Math.round(n).toLocaleString("en-IN"));
const num = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : n.toFixed(d));

let S = null;
let busy = false;

function stat(icon, label, value, note, c = "") {
  return `<div class="card stat"><div class="label">${icon}${esc(label)}</div><div class="num ${c}">${value}</div><div class="note">${note}</div></div>`;
}
function empty(msg, action) {
  return `<div class="card empty">${I.empty}<div>${msg}</div>${action ?? ""}</div>`;
}

function lineChart(points, { w = 760, h = 220, base = null, color = "#1d4f8f", fmt = (v) => v.toFixed(1) } = {}) {
  if (!points.length) return "";
  const vals = points.map((p) => p.v);
  let lo = Math.min(...vals, base ?? Infinity), hi = Math.max(...vals, base ?? -Infinity);
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = { l: 52, r: 10, t: 10, b: 22 };
  const x = (i) => pad.l + (i / Math.max(1, points.length - 1)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
  const grid = [0, 0.5, 1].map((q) => { const v = lo + (hi - lo) * q; return `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="#e3e6ea"/><text x="4" y="${y(v) + 4}">${fmt(v)}</text>`; }).join("");
  const baseLine = base != null ? `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(base)}" y2="${y(base)}" stroke="#8a93a0" stroke-dasharray="4 4"/>` : "";
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="100%">${grid}${baseLine}<path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/><text x="${pad.l}" y="${h - 4}">${points[0].t ?? ""}</text><text x="${w - pad.r - 66}" y="${h - 4}">${points[points.length - 1].t ?? ""}</text></svg>`;
}

function barChart(items, { w = 520, h = 190 } = {}) {
  const vals = items.map((i) => i.v);
  const m = Math.max(0.0001, ...vals.map((v) => Math.abs(v)));
  const pad = { l: 8, r: 8, t: 14, b: 26 };
  const bw = (w - pad.l - pad.r) / items.length;
  const zero = pad.t + (h - pad.t - pad.b) / 2;
  const bars = items.map((it, k) => {
    const hh = (Math.abs(it.v) / m) * ((h - pad.t - pad.b) / 2 - 4);
    const yy = it.v >= 0 ? zero - hh : zero;
    return `<rect x="${pad.l + k * bw + 5}" y="${yy}" width="${bw - 10}" height="${Math.max(1, hh)}" rx="0" fill="${it.v >= 0 ? "#0b7a3b" : "#c0272d"}"/><text x="${pad.l + k * bw + bw / 2}" y="${h - 8}" text-anchor="middle">${esc(it.label)}</text>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="100%"><line x1="${pad.l}" x2="${w - pad.r}" y1="${zero}" y2="${zero}" stroke="#8a93a0"/>${bars}</svg>`;
}

/* ---------- views ---------- */
﻿function viewToday() {
  const F = S.forecast, G = S.gap, t = S.today;
  if (!F.today && !t && !G.today) return empty("No shortlist yet. Run the evening routine to pull prices, forecast tomorrow's openings and build the list.", `<p><button class="primary" data-job="daily">${I.refresh}Run the evening routine</button></p>`);
  const fe = F.eval?.table?.gap5;
  const rows = (F.today?.byGap ?? []).slice(0, 10).map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${num(p.close)}</td><td><span class="${cls(p.gapPct)}">${pct(p.gapPct)}</span> <span class="mute">(range ${pct(p.gapPct - p.gapBand, 1)} to ${pct(p.gapPct + p.gapBand, 1)})</span></td><td>${p.hitRate == null ? "n/a" : Math.round(p.hitRate * 100) + "%"}</td><td>${num(p.close * (1 + p.gapPct / 100))}</td></tr>`).join("");
  const gp = G.today?.picks ?? [];
  const second = gp.map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${num(p.last_close)}</td><td>${num(p.score)}</td><td>${Math.round(p.weight * 100)}%</td></tr>`).join("");
  const agree = new Set((F.today?.byGap ?? []).slice(0, 15).map((p) => p.symbol));
  const both = gp.filter((p) => agree.has(p.symbol)).map((p) => p.symbol);
  return `
  <div class="grid g4">
    ${stat(I.calendar, "Based on prices up to", esc(F.today?.asOf ?? t?.asOf ?? G.today?.asOf ?? "n/a"), "The idea: buy near the close, sell at the next open")}
    ${fe ? stat(I.cash, "Typical day, top 5 openings", `<span class="${cls(fe.avgNetPct)}">${pct(fe.avgNetPct, 3)}</span>`, "On days it had not seen. Before fees and taxes. See the warning on Track record") : ""}
    ${fe ? stat(I.today, "Days that reached +1%", num(fe.daysOver1Pct, 0) + "%", `Days that reached +2%: ${num(fe.daysOver2Pct, 0)}%`) : ""}
    ${fe ? stat(I.warn, "Worst day so far", `<span class="neg">${pct(fe.worstPct, 1)}</span>`, `Deepest drop from a peak ${num(fe.maxDrawdownPct, 0)}%`) : ""}
  </div>
  ${F.today?.call ? `<div class="note-box" style="border-left-color:${F.today.call === "trade" ? "var(--gain)" : "var(--loss)"};background:${F.today.call === "trade" ? "var(--gainbg)" : "var(--lossbg)"}"><b>${F.today.call === "trade" ? "Tonight looks worth trading." : "Tonight, stay in cash."}</b> The top five are expected to open about ${pct(F.today.exp5, 2)} higher, and the bot only trades when that is at least ${pct(F.today.gatePct, 1)}. The whole market is expected to open ${pct(F.today.expectedMarketGap, 2)}.</div>` : ""}
  <h2>Stocks most likely to open higher</h2>
  <p class="hint">Only stocks you could really trade: enough volume, price above Rs 20, and not locked at a price limit. The range is where the opening move landed 80% of the time in similar past cases.</p>
  <div class="card">${rows ? `<table><tr><th>Stock</th><th>Last close</th><th>Expected opening move</th><th>Right so far</th><th>Rough open</th></tr>${rows}</table>` : '<div class="empty">No forecast yet.</div>'}</div>
  ${gp.length ? `<h2>A second opinion</h2><p class="hint">A different method (several tree models, retrained every few months) on the same question. ${both.length ? `Both methods like: <b>${esc(both.join(", "))}</b>.` : "The two lists do not overlap tonight."}</p>
  <div class="card"><table><tr><th>Stock</th><th>Last close</th><th>Score</th><th>Share of money</th></tr>${second}</table></div>` : ""}
  <div class="note-box">Plain truth: these are estimates, and they are wrong often. Most gaps are tiny and a few are big surprises. Nothing here has ever earned a steady 1% to 2% a day once costs and untradeable stocks are removed. The Track record tab shows what it really did.</div>`;
}

function approachRow(name, s, note) {
  if (!s) return "";
  return `<tr><td>${esc(name)}<div class="mute" style="font-size:12px">${esc(note)}</div></td><td class="${cls(s.avgNetPct)}">${pct(s.avgNetPct, 3)}</td><td>${num(s.winDaysPct, 0)}%</td><td>${num(s.daysOver1Pct, 0)}%</td><td>${num(s.daysOver2Pct, 0)}%</td><td class="neg">${pct(s.worstPct, 1)}</td><td class="neg">${num(s.maxDrawdownPct, 0)}%</td></tr>`;
}
const fromMl = (e) => e && e.top5 ? { avgNetPct: e.top5.avg_daily_net_pct, winDaysPct: e.top5.win_days_pct, daysOver1Pct: e.top5.days_over_1pct, daysOver2Pct: e.top5.days_over_2pct, worstPct: e.top5.worst_day_pct, maxDrawdownPct: e.top5.max_drawdown_pct } : null;

function viewResults() {
  const F = S.forecast.eval, G = S.gap.eval, E = S.eval;
  if (!F && !G && !E) return empty("No track record yet. It appears after the bot has replayed your price history.", `<p><button class="primary" data-job="forecast">${I.brain}Replay history now</button></p>`);
  const t = F?.table ?? {};
  const main = t.gap5;
  let curve = [];
  if (F) { let eq = 100; curve = F.series.map((r) => ({ t: r.t, v: (eq *= 1 + r.gap5 / 100) })); }
  const dec = E ? Object.entries(E.deciles).map(([k, v]) => ({ label: String(+k + 1), v })) : [];
  return `
  ${main ? `<div class="grid g4">
    ${stat(I.cash, "Average per day, top 5 openings", `<span class="${cls(main.avgNetPct)}">${pct(main.avgNetPct, 3)}</span>`, `The average stock did ${pct(F.marketAvgGapPct, 3)}`)}
    ${stat(I.today, "Winning days", num(main.winDaysPct, 0) + "%", `Days at +1%: ${num(main.daysOver1Pct, 0)}%, at +2%: ${num(main.daysOver2Pct, 0)}%`)}
    ${stat(I.warn, "Biggest drop from a peak", `<span class="neg">${num(main.maxDrawdownPct, 0)}%</span>`, `Worst single day ${pct(main.worstPct, 1)}`)}
    ${stat(I.results, "How well it ranks stocks", num(F.rankIc, 3), `Rank score. 0 is a coin toss. Seen over ${F.days} days`)}
  </div>` : ""}
  <div class="note-box"><b>Read this before trusting any number.</b> The picks were also tested on a full NSE record that includes stocks later delisted, and the result held (about +0.3% a day). Three weaknesses remain. The official closing price is an average of the last half hour, so buying exactly at it is not possible. Stocks that were suspended before delisting show no final loss. And these figures are before fees, taxes and slippage, which together can take a large part of a gain this small.</div>
  ${curve.length ? `<h2>If you had followed the opening picks every day</h2><p class="hint">Starts at 100. Each evening buy the top 5 near the close and sell at the next open. Before fees and taxes. Only days the model had not learned from.</p><div class="card">${lineChart(curve, { base: 100 })}</div>` : ""}
  ${F?.gate ? `<h2>Staying out on weak days</h2><p class="hint">The bot trades only when the expected gain is above a bar. Overnight news from the US, Europe and Asia helps it spot weak mornings (its guess for the whole market's opening matched the real one with a correlation of ${num(F.marketCorr, 2)}).</p>
  <div class="card"><table><tr><th>Trade only if expected gain is at least</th><th>Days traded</th><th>Average per day</th><th>Winning days</th><th>Deepest drop</th></tr>${F.gate.map((g) => `<tr><td>${g.threshold <= -9 ? "Always trade" : pct(g.threshold, 1)}</td><td>${num(g.tradedPct, 0)}%</td><td class="${cls(g.avgPerDay)}">${pct(g.avgPerDay, 3)}</td><td>${num(g.winPct, 0)}%</td><td class="neg">${num(g.maxDrawdownPct, 0)}%</td></tr>`).join("")}</table></div>` : ""}
  <h2>Every approach, side by side</h2>
  <p class="hint">All on days the bot had not trained on, all before fees and taxes, all limited to stocks that could really be traded.</p>
  <div class="card"><table><tr><th>Approach</th><th>Average day</th><th>Winning days</th><th>Days at +1%</th><th>Days at +2%</th><th>Worst day</th><th>Deepest drop</th></tr>
    ${approachRow("Opening gap, top 3", t.gap3, "Buy near close, sell at open. Self-correcting model")}
    ${approachRow("Opening gap, top 5", t.gap5, "Same, spread over 5")}
    ${approachRow("Opening gap, top 10", t.gap10, "Same, spread over 10")}
    ${approachRow("Opening gap, tree models, top 5", fromMl(G), "Several models, retrained every few months")}
    ${approachRow("Next day close, top 5", t.day5, "Buy near close, sell next close")}
    ${approachRow("Same day trade, top 5", fromMl(E), "Buy next open, sell next close")}
  </table></div>
  ${dec.length ? `<div class="grid g2"><div><h2>Does a higher score mean a better day?</h2><p class="hint">Same day trade. Tenths of stocks from lowest score (1) to highest (10).</p><div class="card">${barChart(dec)}</div></div>
  <div><h2>Reading the table</h2><div class="card"><p>Ranking is real: the bottom tenth does much worse than the top tenth.</p><p>But the average stock loses money between open and close in this data, so buying the open and selling the close does not pay. The money, if any, is in the overnight gap, and that is also where survivorship in the data hurts most.</p></div></div></div>` : ""}
  ${S.reports.includes("tearsheet_y_gap1.html") ? `<p><a class="btn" href="/reports/tearsheet_y_gap1.html" target="_blank">${I.results}Open the full report</a></p>` : S.reports.includes("tearsheet.html") ? `<p><a class="btn" href="/reports/tearsheet.html" target="_blank">${I.results}Open the full report</a></p>` : ""}`;
}

function viewLearning() {
  const F = S.forecast.eval, sm = F?.summary;
  const diary = (L, title) => {
    if (!L.length) return "";
    const items = L.slice().reverse().map((b) => {
      const others = Object.entries(b.val_ic).filter(([k]) => k !== b.champion).map(([k, v]) => `${k} ${num(v, 3)}`).join(", ");
      return `<li><div class="when">${esc(b.from)}<br><span class="mute">to ${esc(b.to)}</span></div><div><b>Trusted ${esc(b.champion)}</b> (score ${num(b.val_ic[b.champion], 3)} on its recent test). Others: ${esc(others)}.${b.drifted ? ` <span class="pill a">Market changed</span> It dropped old history.` : ` Market looked familiar (change score ${num(b.drift_psi, 2)}).`}</div></li>`;
    }).join("");
    return `<h2>${title}</h2><div class="card"><ul class="story">${items}</ul></div>`;
  };
  if (!sm && !S.learning.length && !S.gap.learning.length) return empty("Nothing learned yet. Every lesson gets written down here.", `<p><button class="primary" data-job="forecast">${I.brain}Start learning</button></p>`);
  const reasons = sm ? sm.reasons.slice(0, 6).map(([r, n]) => `<tr><td>${esc(r)}</td><td>${n}</td></tr>`).join("") : "";
  const misses = F ? F.misses.slice(0, 8).map((m) => `<tr><td>${esc(m.date)}</td><td class="sym">${esc(m.symbol)}</td><td>${m.kind === "gap" ? "Opening" : "Week"}</td><td>${pct(m.predicted, 2)}</td><td class="${cls(m.actual)}">${pct(m.actual, 2)}</td><td style="text-align:left">${esc(m.reason)}</td></tr>`).join("") : "";
  return `${sm ? `
  <h2>Does it beat just guessing?</h2>
  <p class="hint">Every forecast is graded against what really happened before the bot learns from it. Then the weights move toward the miss, each stock gets its own correction, and if errors jump the memory shortens.</p>
  <div class="grid g4">
    ${stat(I.brain, "Opening forecast error", num(sm.gapMae, 3) + "%", `Guessing no move gives ${num(sm.gapMaeBaseline, 3)}%. Lower is better`, sm.gapMae < sm.gapMaeBaseline ? "pos" : "neg")}
    ${stat(I.today, "Week direction right", num(sm.weekHitRate * 100, 1) + "%", `${sm.weekSamples.toLocaleString("en-IN")} calls. 50% is a coin toss`)}
    ${stat(I.learn, "Memory", esc(sm.memory), "It shortens when errors jump")}
    ${sm.expertWeights ? stat(I.results, "Which memory it trusts today", num(sm.expertWeights[1] * 100, 0) + "% short", `${num(sm.expertWeights[0] * 100, 0)}% long. It moves toward whichever has ranked stocks better lately`) : ""}
    ${stat(I.results, "What moved most", esc(sm.topShifts[0]?.name ?? "n/a"), "The input it changed its mind about most")}
  </div>
  <div class="note-box">It ranks stocks well but does not size moves better than a plain guess, so treat the expected percentage as a ranking hint, not a price target.</div>
  <div class="grid g2"><div><h2>What it got wrong, and why</h2><p class="hint">Reasons it gives for its worst misses.</p><div class="card"><table><tr><th>Reason</th><th>Times</th></tr>${reasons}</table></div></div>
  <div><h2>Latest misses</h2><p class="hint">Largest recent gaps between forecast and result.</p><div class="card"><table><tr><th>Day</th><th>Stock</th><th>Kind</th><th>Said</th><th>Got</th><th>Reason</th></tr>${misses}</table></div></div></div>` : ""}
  ${diary(S.gap.learning, "Tree models: how they changed their mind, opening forecasts")}
  ${diary(S.learning, "Tree models: same day trades")}
  <p class="hint">Every few months the tree models try several methods, test them on days they kept aside, and trust the best. They study their own past mistakes harder next round and shorten their memory if the market has changed.</p>`;
}

function viewPortfolio() {
  if (!S.paper.length) return empty("No practice portfolio yet. It follows the bot's rules with pretend money so you can watch it before trusting it.", `<p><code>npm run bot -- paper init practice --profile balanced</code></p>`);
  return S.paper.map((p) => {
    const ret = p.start ? (p.equity / p.start - 1) * 100 : 0;
    const pos = p.positions.map((x) => `<tr><td class="sym">${esc(x.symbol)}</td><td>${x.qty}</td><td>${num(x.entryPrice)}</td><td>${x.stop ? num(x.stop) : "none"}</td><td>${esc(x.entryDate)}</td></tr>`).join("");
    const pend = p.pending.map((o) => `<tr><td class="sym">${esc(o.symbol)}</td><td>${o.side === "buy" ? "Buy" : "Sell"}</td><td>${o.side === "buy" ? o.qty : "all"}</td><td>${esc(o.reason ?? "")}</td></tr>`).join("");
    return `<h2>${esc(p.name)}</h2><p class="hint">Rules: ${esc(p.strategy)}. Started ${esc(p.startedOn)}, last updated ${esc(p.lastDate ?? "n/a")}.</p>
    <div class="grid g4">${stat(I.wallet, "Worth now", inr(p.equity), `Started with ${inr(p.start)}`)}${stat(I.results, "Change", `<span class="${cls(ret)}">${pct(ret)}</span>`, `${p.trades} finished trades`)}${stat(I.cash, "Cash", inr(p.cash), "Not invested")}</div>
    <div class="card" style="margin-top:14px">${lineChart(p.curve, { fmt: (v) => (v / 1e5).toFixed(1) + "L" })}</div>
    <div class="grid g2" style="margin-top:14px"><div class="card"><b>Holding</b><table><tr><th>Stock</th><th>Shares</th><th>Bought at</th><th>Stop</th><th>Since</th></tr>${pos || '<tr><td colspan="5" class="mute">Nothing held right now</td></tr>'}</table></div>
    <div class="card"><b>Waiting for the next open</b><table><tr><th>Stock</th><th>Action</th><th>Shares</th><th>Why</th></tr>${pend || '<tr><td colspan="4" class="mute">No orders waiting</td></tr>'}</table></div></div>`;
  }).join("");
}

function viewData() {
  const d = S.data;
  return `<div class="grid g4">${stat(I.data, "Stocks stored", String(d.symbols), "Daily prices kept on this computer")}${stat(I.calendar, "Latest price date", esc(d.lastBar ?? "none"), "Refresh to pull newer days")}</div>
  <p class="hint" style="margin-top:14px">Folder: ${esc(d.dir)}</p>
  <div class="note-box">Downloading all prices takes a while and is the only step that needs the internet. Learning, forecasting and the practice portfolio all run offline from these files.</div>`;
}

const VIEWS = {
  today: ["Tonight", "Stocks to look at before tomorrow's open", viewToday, ["daily", "forecast", "picks"]],
  results: ["Track record", "What the picks really earned on days the bot had not trained on", viewResults, []],
  learning: ["What it learned", "A diary of how the bot changes its mind", viewLearning, ["forecast", "learn"]],
  portfolio: ["Practice portfolio", "Pretend money, real rules", viewPortfolio, ["paper"]],
  data: ["Prices", "The history everything is built from", viewData, ["refresh"]],
};
const JOB_LABEL = { daily: [I.calendar, "Run the evening routine"], forecast: [I.brain, "Replay and forecast"], refresh: [I.refresh, "Download fresh prices"], learn: [I.brain, "Learn and rebuild"], picks: [I.today, "Rebuild tonight's list"], paper: [I.wallet, "Update practice portfolio"] };

function render() {
  const key = (location.hash || "#today").slice(1);
  const v = VIEWS[key] ?? VIEWS.today;
  $("#title").textContent = v[0];
  $("#subtitle").textContent = v[1];
  $("#nav").innerHTML = TABS.map(([k, label, icon]) => `<a href="#${k}" class="${k === key ? "on" : ""}">${icon}${label}</a>`).join("");
  $("#actions").innerHTML = v[3].map((j) => `<button data-job="${j}" ${busy ? "disabled" : ""} class="${j === "daily" || j === "learn" ? "primary" : ""}">${JOB_LABEL[j][0]}${JOB_LABEL[j][1]}</button>`).join("");
  $("#view").innerHTML = S ? v[2]() : '<div class="card empty">Loading...</div>';
}

async function load() {
  S = await (await fetch("/api/summary")).json();
  render();
}

async function runJob(name) {
  const bar = $("#jobbar");
  const r = await (await fetch("/api/job", { method: "POST", body: JSON.stringify({ name }) })).json();
  if (r.error) { bar.hidden = false; bar.textContent = r.error; return; }
  busy = true; render();
  bar.hidden = false;
  const poll = async () => {
    const j = await (await fetch(`/api/job?id=${r.id}`)).json();
    bar.innerHTML = `<b>${esc(j.label)}</b> ${j.status === "running" ? "(still working, this can take a few minutes)" : j.status === "done" ? "Finished." : "Something went wrong, see below."}<pre>${esc(j.log.slice(-1800))}</pre>`;
    if (j.status === "running") return setTimeout(poll, 1500);
    busy = false;
    await load();
  };
  poll();
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-job]");
  if (b && !busy) runJob(b.dataset.job);
});
window.addEventListener("hashchange", render);
$("#brand").innerHTML = `${I.mark.replace("<svg", '<svg width="30" height="30"')}<span>AlgoBot</span>`;
load();
setInterval(() => { if (!busy) load(); }, 60000);
