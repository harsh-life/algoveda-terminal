"use strict";
// Read-only view of what your computer sent. Nothing can be changed from here.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : n.toFixed(d));
const pct = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : (n > 0 ? "+" : "") + n.toFixed(d) + "%");
const rs = (v) => (v == null ? "n/a" : (v < 0 ? "-" : "") + "Rs " + Math.abs(Math.round(v)).toLocaleString("en-IN"));
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "mute");
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000)); return m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
const link = (url, text) => (/^https?:\/\//i.test(url ?? "") ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
const table = (heads, rows) => (rows.length ? `<table><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.join("")}</table>` : '<p class="mute">Nothing here.</p>');
const stat = (label, value, note) => `<div class="card stat"><div class="label">${esc(label)}</div><div class="num">${value}</div><div class="note">${note}</div></div>`;

let data = null, sentAt = null, password = sessionStorage.getItem("algoveda") ?? "";

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function open(row) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: bytes(row.salt), iterations: 600000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const zipped = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(row.iv) }, key, bytes(row.data));
  return new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

async function load() {
  const { url, key } = window.ALGOVEDA;
  const res = await fetch(`${url}/rest/v1/site_snapshot?select=*&id=eq.1`, { headers: { apikey: key }, cache: "no-store" });
  if (!res.ok) throw new Error(`The database answered ${res.status}.`);
  const [row] = await res.json();
  if (!row) throw new Error("Nothing has been sent yet. Start the dashboard on your computer, or run npm run sync.");
  if (row.updated_at === sentAt) return;
  try { data = await open(row); } catch { throw new Error("Wrong username or password."); }
  sentAt = row.updated_at;
}

const VIEWS = {
  home: ["Overview", () => {
    const o = data.overview, m = o.market;
    const sessions = o.sessions.map((s) => `<div class="card"><b>${esc(s.name)}</b> <span class="mute">${rs(s.equity)}, <span class="${cls(s.ret)}">${pct(s.ret)}</span>, prices to ${esc(s.lastDate)}</span>
      ${table(["Holding", "Shares", "Bought at", "Last", "Gain"], s.positions.map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${p.qty}</td><td>${num(p.bought)}</td><td>${num(p.price)}</td><td class="${cls(p.gain)}">${rs(p.gain)}</td></tr>`))}
      ${s.pending.length ? `<h3 class="sub-h">Waiting for the next open</h3>${table(["Stock", "Order", "Shares", "About"], s.pending.map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${esc(p.side)}</td><td>${p.qty}</td><td>${rs(p.value)}</td></tr>`))}` : ""}</div>`).join("");
    return `${o.warnings.map((w) => `<div class="note-box bad"><b>${esc(w.symbol)}: ${esc(w.kind)}.</b> ${esc(w.text)}</div>`).join("")}
      <div class="grid g4">${m ? stat("Nifty 50", num(m.close, 0), `<span class="${cls(m.day)}">${pct(m.day)}</span> on ${esc(m.asOf)}`) + stat("Market filter", m.vsAvg < 0 ? "Cash" : "Invest", `${num(Math.abs(m.vsAvg), 1)}% ${m.vsAvg < 0 ? "below" : "above"} the 200 day average`) : ""}${stat("News mood", o.mood.tone > 0.05 ? "Positive" : o.mood.tone < -0.05 ? "Negative" : "Mixed", `${o.mood.count} headlines. Not a price signal`)}</div>
      <h2>Practice portfolios</h2><div class="grid g2">${sessions}</div>
      <h2>How well can it predict?</h2><div class="card tscroll"><table class="score"><tr><th>Idea</th><th class="wrap">What happened</th><th>Verdict</th></tr>${(o.scorecard?.rows ?? []).map((r) => `<tr><td>${esc(r.what)}</td><td class="wrap">${esc(r.result)}</td><td>${esc(r.verdict)}</td></tr>`).join("")}</table></div>`;
  }],
  paper: ["Your own trades", () => {
    const m = data.manual;
    return `<div class="grid g4">${stat("Worth now", rs(m.equity), `started with ${rs(m.start)}`)}${stat("Cash", rs(m.cash), "not invested")}</div>
      <p class="hint">Place orders on the dashboard on your computer.</p>
      <div class="card">${table(["Stock", "Shares", "Paid", "Last", "Gain"], m.holdings.map((h) => `<tr><td class="sym">${esc(h.symbol)}</td><td>${h.qty}</td><td>${num(h.paid)}</td><td>${num(h.price)}</td><td class="${cls(h.gain)}">${rs(h.gain)}</td></tr>`))}</div>
      <h2>Waiting</h2><div class="card">${table(["Stock", "Order", "Shares", "Placed"], m.open.map((o) => `<tr><td class="sym">${esc(o.symbol)}</td><td>${esc(o.side)}</td><td>${o.qty}</td><td>${esc(o.placed)}</td></tr>`))}</div>`;
  }],
  news: ["News", () => {
    const e = data.events, items = e.brief?.items ?? [];
    return `<h2>Briefing</h2><p class="hint">${e.brief ? `Written by Gemini from headlines ${ago(e.brief.at)}. It can be wrong.` : "Not written yet."}</p>
      <div class="grid g2">${items.map((i) => `<div class="card"><b>${esc(i.event)}</b><p>${esc(i.happened)}</p><p><b>Could mean:</b> ${esc(i.effect)}</p><p><span class="pos">May help:</span> ${esc(i.helped)}<br><span class="neg">May hurt:</span> ${esc(i.hurt)}</p><p><b>Experts:</b> ${esc(i.experts)}</p>${i.sources.map((s) => `<div>${link(s.link, s.title)}</div>`).join("")}</div>`).join("")}</div>
      <h2>Company filings</h2><div class="card"><ul class="story">${data.filings.map((f) => `<li><span class="mute">${ago(f.at)}</span><span><b>${esc(f.symbol)}</b> ${esc(f.kind)}: ${link(f.link, f.text)}</span></li>`).join("")}</ul></div>
      <h2>Events by kind</h2><div class="grid g2">${e.themes.map((t) => `<div class="card"><b>${esc(t.name)}</b> <span class="mute">${t.count}</span><ul class="story">${[...t.experts, ...t.latest].map((s) => `<li><span class="mute">${ago(s.at)}</span><span>${link(s.link, s.title)}</span></li>`).join("")}</ul></div>`).join("")}</div>`;
  }],
  leaders: ["Momentum leaders", () => `<div class="note-box">These have already risen. It is not a forecast.</div><div class="card tscroll">${table(["Stock", "Close", "6 months", "12 months", "Yearly swing"], data.leaders.rows.map((r, i) => `<tr><td class="sym">${i + 1}. ${esc(r.symbol)}</td><td>${num(r.close)}</td><td>${pct(r.ret6, 0)}</td><td>${pct(r.ret12, 0)}</td><td>${num(r.swing, 0)}%</td></tr>`))}</div>`],
};

function render() {
  if (!data) return;
  const name = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "home";
  $("#login").hidden = true;
  $("#title").textContent = VIEWS[name][0];
  $("#subtitle").textContent = `Sent from your computer ${ago(sentAt)}`;
  $("#nav").innerHTML = Object.entries(VIEWS).map(([k, v]) => `<a href="#${k}" class="${k === name ? "on" : ""}">${v[0]}</a>`).join("");
  $("#view").innerHTML = VIEWS[name][1]();
}

async function start() {
  if (!password) return;
  try { await load(); sessionStorage.setItem("algoveda", password); render(); }
  catch (e) { if (e.message === "Wrong username or password.") { password = ""; sessionStorage.removeItem("algoveda"); } $("#message").textContent = e.message; }
}
$("#login").addEventListener("submit", (e) => { e.preventDefault(); password = `${$("#username").value.trim()}\n${$("#password").value}`; $("#message").textContent = "Opening..."; start(); });
window.addEventListener("hashchange", render);
setInterval(start, 60000);
start();
