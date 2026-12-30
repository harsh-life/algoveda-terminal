"use strict";
/* The strip of live figures above every page, the countdown to the open, and live prices for what is held or waiting. */
(() => {
  const box = document.createElement("div");
  box.id = "live";
  document.querySelector("#view").before(box);
  box.innerHTML = '<div id="live-strip" class="card mute">Asking the exchange...</div><div id="live-held"></div>';
  let data = null, problem = "";

  const india = () => new Date(Date.now() + 19800000);
  const index = (name, x) => `<span><b>${name}</b> ${x ? `${x.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })} <span class="${cls(x.change)}">${x.points > 0 ? "+" : ""}${x.points.toFixed(0)} (${pct(x.change)})</span>${x.asOf && /^\d\d:\d\d$/.test(x.asOf) ? ` <span class="mute">at ${x.asOf}</span>` : ""}` : '<span class="mute">from 9:15</span>'}</span>`;

  function strip() {
    const el = document.querySelector("#live-strip");
    if (!data) { el.textContent = problem || "Asking the exchange..."; return; }
    const t = india(), seconds = t.getUTCHours() * 3600 + t.getUTCMinutes() * 60 + t.getUTCSeconds(), left = 9 * 3600 + 15 * 60 - seconds;
    const count = data.tradingDay && left > 0 && left <= 600 ? `<span class="pill a" style="font-size:15px">Opens in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</span>` : "";
    el.className = "card";
    el.innerHTML = `<div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:14px">${index("NIFTY 50", data.nifty)}${index("SENSEX", data.sensex)}${count}<span class="mute">${esc(data.tradingDay ? data.message : "No trading today")}${problem ? ` · ${esc(problem)}` : ""}</span></div>`;
  }

  function held() {
    const el = document.querySelector("#live-held"), page = location.hash.slice(1) || "home";
    if (!data || !["home", "paper"].includes(page)) { el.innerHTML = ""; return; }
    const price = (s) => data.quotes[s];
    el.innerHTML = data.groups.filter((g) => g.holdings.length || g.waiting.length).map((g) => {
      const rows = g.holdings.map((h) => {
        const q = price(h.symbol);
        return `<tr><td class="sym">${esc(h.symbol)}</td><td>${h.qty}</td><td>${num(h.paid)}</td><td>${q ? num(q.price) : "from 9:15"}</td><td class="${cls(q?.change)}">${q ? pct(q.change) : ""}</td><td class="${cls(q ? q.price - h.paid : 0)}">${q ? inr((q.price - h.paid) * h.qty) : ""}</td></tr>`;
      }).join("");
      const waiting = g.waiting.map((o) => {
        const q = price(o.symbol);
        return `<tr><td class="sym">${esc(o.symbol)}</td><td>${o.qty}</td><td class="mute">waiting to ${esc(o.side)}</td><td>${q ? num(q.price) : "from 9:15"}</td><td class="${cls(q?.change)}">${q ? pct(q.change) : ""}</td><td></td></tr>`;
      }).join("");
      const gain = g.holdings.reduce((a, h) => a + (price(h.symbol) ? (price(h.symbol).price - h.paid) * h.qty : 0), 0);
      return `<div class="card tscroll" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>Live: ${esc(g.name)}</b>${g.holdings.length ? `<span class="${cls(gain)}">${inr(gain)} on what is held</span>` : ""}</div>
        <table><tr><th>Stock</th><th>Shares</th><th>Bought at</th><th>Now</th><th>Today</th><th>Gain</th></tr>${rows}${waiting}</table><p class="mute">${esc(g.note)}</p></div>`;
    }).join("");
  }

  async function load() {
    if (document.hidden) return;
    try {
      const r = await (await fetch("/api/live")).json();
      if (r.error) throw new Error(r.error);
      data = r;
      problem = "";
    } catch { problem = "Live prices did not arrive; trying again"; }
    strip();
    held();
  }
  window.addEventListener("hashchange", held);
  document.addEventListener("visibilitychange", load);
  setInterval(load, 10000);
  setInterval(strip, 1000);
  load();
})();
