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
    const b = data.breadth;
    const share = b ? b.down / (b.up + b.down) : 0;
    const mood = b ? `<span title="Of the 500 largest shares, against yesterday's close"><b>${b.up}</b> <span class="pos">up</span> <b>${b.down}</b> <span class="neg">down</span></span>${share >= 0.8 ? ` <span class="pill r" title="Most shares are falling. In 2024-26 such days did not, on average, keep falling after the first hour, so this is not a reason to sell in a hurry">broad selloff</span>` : ""}` : "";
    el.innerHTML = `<div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:14px">${index("NIFTY 50", data.nifty)}${index("SENSEX", data.sensex)}${mood}${count}<span class="mute">${esc(data.tradingDay ? data.message : "No trading today")}${problem ? ` · ${esc(problem)}` : ""}</span></div>`;
  }

  function held() {
    const el = document.querySelector("#live-held"), page = location.hash.slice(1) || "home";
    if (!data || !["home", "paper"].includes(page)) { el.innerHTML = ""; return; }
    const price = (s) => data.quotes[s];
    const today = india().toISOString().slice(0, 10);
    // redrawn every few seconds: each short scrolling table keeps the reader's place
    const places = [...el.children].map((c) => c.scrollTop);
    el.innerHTML = dayTest() + data.groups.filter((g) => g.holdings.length || g.waiting.length).map((g) => {
      let gain = 0, owned = 0;
      const line = (symbol, qty, bought, state, q) => {
        const made = bought && q ? (q.price - bought) * qty : null;
        if (made != null) { gain += made; owned++; }
        const weak = data.weak?.includes(symbol) ? ` <span class="pill r" title="On this morning's list of shares the model expects to fall today">expected to fall</span>` : "";
        const crash = data.crash?.tenth.includes(symbol) ? ` <span class="pill r" title="The crash model puts it in the riskiest tenth for a 15% fall within five days">high crash risk</span>`
          : data.crash?.third.includes(symbol) ? ` <span class="pill a" title="The crash model puts it in the riskiest third for a 15% fall within five days">crash risk</span>` : "";
        const soon = data.crash?.next.includes(symbol) ? ` <span class="pill r" title="Among the 20 shares rated likeliest to fall 8% or more on the next trading day">may fall hard</span>` : "";
        const avoid = data.crash?.avoid?.includes(symbol) ? ` <span class="pill a" title="In the tenth the model expects to trail the typical share most over five days. In past testing that tenth did 0.7% to 1% worse than the average share. Not a sell order">avoid for now</span>` : "";
        return `<tr><td class="sym">${esc(symbol)}${weak}${soon}${crash}${avoid}</td><td>${qty}</td><td>${bought ? num(bought) : ""}${state ? ` <span class="mute">${state}</span>` : ""}</td><td>${q ? num(q.price) : "from 9:15"}</td><td class="${cls(q?.change)}">${q ? pct(q.change) : ""}</td><td class="${cls(made)}">${made == null ? "" : inr(made)}</td></tr>`;
      };
      const rows = g.holdings.map((h) => line(h.symbol, h.qty, h.paid, "", price(h.symbol))).join("");
      // a test's order decided before today was filled by this morning's opening, though it is only booked at 7 pm
      const waiting = g.waiting.map((o) => {
        const q = price(o.symbol), filled = o.decidedOn && o.decidedOn < today && q?.open;
        if (!o.qty) return line(o.symbol, 0, 0, "not bought: one share costs more than its slice", q);
        if (filled && o.side === "buy") return line(o.symbol, o.qty, q.open, "at today's open", q);
        if (filled) return line(o.symbol, o.qty, 0, `sold at the open, ${num(q.open)}`, q);
        return line(o.symbol, o.qty, 0, `waiting to ${esc(o.side)}`, q);
      }).join("");
      return `<div class="card tscroll" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>Live: ${esc(g.name)}</b>${owned ? `<span class="${cls(gain)}">${inr(gain)} now</span>` : ""}</div>
        <table><tr><th>Stock</th><th>Shares</th><th>Bought at</th><th>Now</th><th>Today</th><th>Gain</th></tr>${rows}${waiting}</table><p class="mute">${esc(g.note)}</p></div>`;
    }).join("");
    [...el.children].forEach((c, i) => (c.scrollTop = places[i] ?? 0));
  }

  /** The automatic day-trading test: what was ordered this morning and where each order stands. */
  function dayTest() {
    const d = data.daytrade;
    const head = `<div class="card tscroll" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>Automatic day-trading test</b>`;
    const about = `<p class="mute">Pretend money; no order goes to a broker. At 8:15 the model writes up to 10 sell limit orders, 2% above the last close. A share that opens there is sold, then bought back ${d?.stopPct ?? 3}% higher as a stop, or else at the close. It assumes your broker allows the short sale.</p>`;
    if (!d) return `${head}<span>Rs 10,000</span></div><p>First orders are written at 8:15 on the next trading morning.</p>${about}</div>`;
    const today = india().toISOString().slice(0, 10);
    let open = 0;
    const rows = d.orders.map((o) => {
      const q = o.day === today ? data.quotes[o.symbol] : null;
      let state = o.status, sold = o.sold, now = o.bought, made = o.status === "waiting" ? null : o.pnl;
      if (o.status === "waiting" && q?.open) {
        if (q.open < o.limit) { state = "not filled: opened below"; made = 0; }
        else {
          const stop = q.open * (1 + d.stopPct / 100), hit = q.high >= stop;
          sold = q.open; now = hit ? stop * (1 + d.stopWorsePct / 100) : q.price;
          state = hit ? "stopped out" : "sold short, open";
          made = o.qty * (sold - now) - o.qty * sold * d.costPct / 100;
          open += made;
        }
      }
      return `<tr><td class="sym">${esc(o.symbol)}</td><td>${o.qty}</td><td>${num(o.limit)}</td><td>${sold ? num(sold) : ""}</td><td>${now ? num(now) : ""}</td><td>${esc(state)}</td><td class="${cls(made)}">${made == null ? "" : inr(made)}</td></tr>`;
    }).join("");
    return `${head}<span>Rs ${num(d.balance + open)} <span class="${cls(d.balance + open - d.start)}">${inr(d.balance + open - d.start)}</span></span></div>
      ${d.orders.length ? `<p class="mute">Orders of ${esc(d.orders[0].day)}</p><table><tr><th>Stock</th><th>Shares</th><th>Sell at or above</th><th>Sold</th><th>Bought back</th><th>State</th><th>Result</th></tr>${rows}</table>` : ""}
      <p>Finished trades: ${d.trades}, won ${d.won}${d.days ? `, worst day ${inr(d.worstDay)}` : ""}</p>${about}</div>`;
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
