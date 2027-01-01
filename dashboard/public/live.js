"use strict";
/* The strip of live figures above every page, the countdown to the open, and live prices for what is held or waiting. */
(() => {
  const box = document.createElement("div");
  box.id = "live";
  document.querySelector("#view").before(box);
  box.innerHTML = '<div id="live-strip" class="card mute">Asking the exchange...</div><div id="live-held"></div>';
  const tables = box.querySelector("#live-held");
  let data = null, problem = "";
  // selling from the table: the first press asks, the second within a few seconds sends
  let asked = "", askedAt = 0, sending = "", said = "";
  const sellable = (symbol, qty) => `<button type="button" class="tsell" data-sell="${esc(symbol)}" data-qty="${qty}" ${sending ? "disabled" : ""}>${sending === symbol ? "Selling..." : asked === symbol && Date.now() - askedAt < 5000 ? `Sell all ${qty}?` : "Sell"}</button>`;
  box.querySelector("#live-strip").addEventListener("click", (e) => {
    const a = e.target.closest("[data-index]");
    if (a) { e.preventDefault(); Term.command(`${a.dataset.index} GIP`); render(); }
  });
  tables.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-sell]");
    if (!b || sending) return;
    const symbol = b.dataset.sell, qty = b.dataset.qty;
    if (asked !== symbol || Date.now() - askedAt >= 5000) { asked = symbol; askedAt = Date.now(); said = ""; return held(); }
    asked = ""; sending = symbol; held();
    try {
      const r = await (await fetch("/api/paper", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "order", symbol, side: "sell", qty }) })).json();
      said = r.error ?? (r.note || `Sell order for ${qty} ${symbol} placed`);
    } catch { said = "The server is not answering, so nothing may have been sold. Check before pressing again."; }
    sending = "";
    held();
    load(true);
  });

  const india = () => new Date(Date.now() + 19800000);
  const index = (name, x) => `<span><a href="#terminal" data-index="${name === "SENSEX" ? "SENSEX" : "NIFTY50"}" title="Today's chart"><b>${name}</b></a> ${x ? `${x.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })} <span class="${cls(x.change)}">${x.points > 0 ? "+" : ""}${x.points.toFixed(0)} (${pct(x.change)})</span>${x.asOf && /^\d\d:\d\d$/.test(x.asOf) ? ` <span class="mute">at ${x.asOf}</span>` : ""}` : '<span class="mute">from 9:15</span>'}</span>`;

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
    const el = tables, page = location.hash.slice(1) || "home";
    // holdings and orders live on the portfolio page, under what that page itself shows
    const view = document.querySelector("#view");
    if (el.previousElementSibling !== view) view.after(el);
    if (!data || page !== "paper") { el.innerHTML = ""; return; }
    const tab = window.PART.paper;
    const price = (s) => data.quotes[s];
    const today = india().toISOString().slice(0, 10);
    // redrawn every few seconds: each short scrolling table keeps the reader's place
    const places = [...el.children].map((c) => c.scrollTop);
    const shown = data.groups.filter((g) => {
      const own = g.name === "your account";
      if (tab === "account") return own && g.holdings.length;
      if (tab === "bots") return !own && (g.holdings.length || g.waiting.length);
      return tab === "orders" && !own && g.waiting.length;
    });
    el.innerHTML = (tab === "day" || tab === "orders" ? autoTrader() + (tab === "day" ? dayTest() : "") : "") + shown.map((g) => {
      let gain = 0, owned = 0;
      const mine = g.name === "your account";
      const line = (symbol, qty, bought, state, q, sell = false) => {
        const made = bought && q ? (q.price - bought) * qty : null;
        if (made != null) { gain += made; owned++; }
        const weak = data.weak?.includes(symbol) ? ` <span class="pill r" title="On this morning's list of shares the model expects to fall today">expected to fall</span>` : "";
        const crash = data.crash?.tenth.includes(symbol) ? ` <span class="pill r" title="The crash model puts it in the riskiest tenth for a 15% fall within five days">high crash risk</span>`
          : data.crash?.third.includes(symbol) ? ` <span class="pill a" title="The crash model puts it in the riskiest third for a 15% fall within five days">crash risk</span>` : "";
        const soon = data.crash?.next.includes(symbol) ? ` <span class="pill r" title="Among the 20 shares rated likeliest to fall 8% or more on the next trading day">may fall hard</span>` : "";
        const avoid = data.crash?.avoid?.includes(symbol) ? ` <span class="pill a" title="In the tenth the model expects to trail the typical share most over five days. In past testing that tenth did 0.7% to 1% worse than the average share. Not a sell order">avoid for now</span>` : "";
        return `<tr><td class="sym">${esc(symbol)}${weak}${soon}${crash}${avoid}</td><td>${qty}</td><td>${bought ? num(bought) : ""}${state ? ` <span class="mute">${state}</span>` : ""}</td><td>${q ? num(q.price) : "from 9:15"}</td><td class="${cls(q?.change)}">${q ? pct(q.change) : ""}</td><td class="${cls(made)}">${made == null ? "" : inr(made)}</td>${mine ? `<td>${q ? inr(q.price * qty) : ""}</td><td class="${cls(made)}">${made == null ? "" : pct((made / (bought * qty)) * 100)}</td>` : ""}${mine ? `<td>${sell ? sellable(symbol, qty) : ""}</td>` : ""}</tr>`;
      };
      const rows = tab === "orders" ? "" : g.holdings.map((h) => line(h.symbol, h.qty, h.paid, "", price(h.symbol), true)).join("");
      // a test's order decided before today was filled by this morning's opening, though it is only booked at 7 pm
      const waiting = g.waiting.map((o) => {
        const q = price(o.symbol), filled = o.decidedOn && o.decidedOn < today && q?.open;
        if (!o.qty) return line(o.symbol, 0, 0, "not bought: one share costs more than its slice", q);
        if (filled && o.side === "buy") return line(o.symbol, o.qty, q.open, "at today's open", q);
        if (filled) return line(o.symbol, o.qty, 0, `sold at the open, ${num(q.open)}`, q);
        return line(o.symbol, o.qty, 0, `waiting to ${esc(o.side)}`, q);
      }).join("");
      return `<div class="card tscroll" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>${tab === "orders" ? "Orders: " : "Live: "}${esc(g.name)}</b>${owned ? `<span class="${cls(gain)}">${inr(gain)} now</span>` : ""}</div>
        <table><tr><th>Stock</th><th>Shares</th><th>Bought at</th><th>Now</th><th>Today</th><th>Gain</th>${mine ? "<th>Value</th><th>Gain %</th><th></th>" : ""}</tr>${rows}${waiting}</table>${mine && said ? `<p>${esc(said)}</p>` : ""}<p class="mute">${esc(g.note)}</p></div>`;
    }).join("");
    [...el.children].forEach((c, i) => (c.scrollTop = places[i] ?? 0));
  }

  const RULES = {
  fall: ["Bought after a sharp fall at the open"], volume: ["Bought a breakout on heavy volume"], news: ["", "Sold short on news and heavy volume"], weak: ["", "Sold short the weakest at 11:00"],
  gap: ["Bought after a gap down", "Sold short after a gap up"], break15: ["Bought a 15-minute breakout", "Sold short a 15-minute breakdown"], break30: ["Bought a 30-minute breakout", "Sold short a 30-minute breakdown"],
  vwap10: ["Bought on the 10:00 average-price signal", "Sold short on the 10:00 average-price signal"], vwap11: ["Bought on the 11:00 average-price signal", "Sold short on the 11:00 average-price signal"], vwap13: ["Bought on the 13:00 average-price signal", "Sold short on the 13:00 average-price signal"],
  };
  const ruleName = (x) => RULES[x.rule]?.[x.side === 1 ? 0 : 1] || x.rule;
  /** The automatic trader in the online database: it trades every minute of the day with its own pretend money. */
  function autoTrader() {
    const b = data.bot;
    if (!b) return "";
    const rows = b.trades.map((x) => `<tr><td class="sym">${esc(x.symbol)}</td><td>${esc(ruleName(x))}</td><td>${x.qty}</td><td>${num(x.entry)}</td><td>${num(x.open ? x.last : x.exit)}</td><td>${x.open ? `open, stop ${num(x.stop)}` : esc(x.why)}</td><td class="${cls(x.pnl)}">${inr(x.pnl)}</td></tr>`).join("");
    return `<div class="card tscroll" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>Automatic trader, live${b.active ? "" : " (switched off)"}</b><span>Rs ${num(b.balance)} <span class="${cls(b.today)}">${inr(b.today)} today</span></span></div>
      <p class="mute">${esc(b.note ?? "")}</p>
      ${b.learner ? `<p>Learner: taught by ${num(b.learner.signals)} past signals. Today it saw ${b.learner.today} and passed over ${b.learner.passed}${b.learner.passedAvg == null ? "" : `, which would so far have averaged ${pct(b.learner.passedAvg)}`}.</p>` : ""}
      ${rows ? `<table><tr><th>Stock</th><th>Why</th><th>Shares</th><th>In at</th><th>Now / out</th><th>State</th><th>Result</th></tr>${rows}</table>` : "<p>No trade yet today.</p>"}
      <p class="mute">Pretend money; no order goes to a broker. Runs in the database every minute, so it trades with this computer off. It buys or sells only when it expects a gain after costs; at most Rs ${num(b.perTrade)} a trade and no new trades after losing Rs ${num(b.dayLoss)} in a day. In tests on past days it did not earn.</p></div>`;
  }

  /** The automatic day-trading test: what was ordered this morning and where each order stands. */
  function dayTest() {
    const d = data.daytrade;
    const head = `<div class="card tscroll" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>Automatic day-trading test</b>`;
    const about = `<p class="mute">Pretend money; no order goes to a broker. At 8:15 the model writes up to 10 sell limit orders at the last close (2% above it for the orders of 31 December). A share that opens there is sold, then bought back ${d?.stopPct ?? 3}% higher as a stop, or else at the close. It assumes your broker allows the short sale.</p>`;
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

  async function load(now) {
    if (document.hidden && now !== true) return;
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
  window.addEventListener("partchange", held);
  document.addEventListener("visibilitychange", load);
  setInterval(load, 10000);
  setInterval(strip, 1000);
  load();
})();
