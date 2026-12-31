"use strict";
/* The terminal: one to four panels, each with its own command line. Uses the chart helpers in app.js. */
const Term = (() => {
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem("algoveda." + k)); localStorage.setItem("algoveda." + k, JSON.stringify(v)); } catch { return null; } };
  let panels = store("panels") ?? [{ cmd: "HELP" }, { cmd: "MOST" }];
  let count = store("count") ?? 1;
  let watch = store("watch") ?? [];
  let alerts = store("alerts") ?? "";
  const told = new Set();
  let active = 0;
  let lists = null;

  const short = (v) => (v >= 1e7 ? (v / 1e7).toFixed(1) + " cr" : v >= 1e5 ? (v / 1e5).toFixed(1) + " L" : String(Math.round(v)));

  /** Date in your own time zone, with the time for anything from the last day. */
  function when(at) {
    const d = new Date(at);
    if (!at || isNaN(d)) return "";
    return Date.now() - d < 864e5 && d <= Date.now() ? d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("en-CA");
  }

  function cell(value, kind) {
    if (value === null || value === undefined || value === "" || (typeof value === "number" && !isFinite(value))) return '<td class="mute">-</td>';
    if (kind === "sym") return `<td class="sym"><a data-go="${esc(value)}">${esc(value)}</a></td>`;
    if (kind === "pct") return `<td class="${cls(value)}">${pct(value, 2)}</td>`;
    if (kind === "int") return `<td>${Math.round(value).toLocaleString("en-IN")}</td>`;
    if (kind === "num") return `<td>${typeof value === "number" ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : esc(value)}</td>`;
    return `<td class="txt">${esc(value)}</td>`;
  }

  function block(b) {
    const title = b.title ? `<h3>${esc(b.title)}</h3>` : "";
    if (b.type === "text") return `<p class="tnote">${esc(b.text)}</p>`;
    if (b.type === "stats") return `<div class="tstats">${b.items.map((s) => `<div><span>${esc(s.label)}</span><b class="${s.tone === undefined ? "" : cls(s.tone)}">${esc(s.value)}</b><em>${esc(s.note ?? "")}</em></div>`).join("")}</div>`;
    if (b.type === "news") return `${title}<ul class="story">${b.items.map((n) => `<li><div class="when">${esc(when(n.at))}<br><span class="mute">${esc(n.source.replace(/_/g, " "))}</span></div><div>${/^https?:\/\//i.test(n.link) ? `<a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title)}</div></li>`).join("")}</ul>`;
    if (b.type === "line") {
      const big = Math.max(...b.points.map((p) => p.v));
      const fmt = b.unit === "shares" ? short : (v) => (big >= 1000 ? Math.round(v).toLocaleString("en-IN") : v.toFixed(1));
      const tip = b.unit === "shares" ? (p) => `<b>${esc(p.t)}</b><div>${short(p.v)} shares</div>` : b.legend ? (p) => `<b>${esc(p.t)}</b><div>${esc(b.legend[0])} ${num(p.v)}</div><div class="mute">${esc(b.legend[1])} ${num(p.v2)}</div>` : null;
      return `${title}<div data-start="${b.range ?? 0}">${lineChart(b.points, { fmt, val: (v) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 }), legend: b.legend ?? null, tip, levels: b.levels ?? [] })}</div>`;
    }
    if (b.type === "table") {
      if (!b.rows.length) return `${title}<p class="tnote">Nothing to show.</p>`;
      return `${title}<div class="tscroll"><table><tr>${b.columns.map((c) => `<th class="${c.kind === "text" ? "txt" : ""}">${esc(c.label)}</th>`).join("")}</tr>${b.rows.map((r) => `<tr>${b.columns.map((c) => cell(r[c.key], c.kind)).join("")}</tr>`).join("")}</table></div>`;
    }
    return "";
  }

  /** Buy and Sell beside the company's name: the same practice account as the website and the phone. */
  function tradeBar(title, symbol, qty, said) {
    const bar = document.createElement("form");
    bar.className = "tradebar";
    bar.innerHTML = `<span class="mute held"></span><span class="tsaid"></span><input data-qty type="number" min="1" step="1" placeholder="Shares" aria-label="Shares" required><button class="tbuy" value="buy">Buy</button><button class="tsell" value="sell">Sell</button>`;
    bar.querySelector("[data-qty]").value = qty ?? "";
    bar.querySelector(".tsaid").textContent = said ?? "";
    title.append(bar);
    const holding = async () => {
      try {
        const mine = (await (await fetch("/api/paper")).json()).manual?.holdings?.find((h) => h.symbol === symbol);
        bar.querySelector(".held").textContent = mine ? `You hold ${mine.qty}` : "Practice money";
      } catch { /* the order buttons still work */ }
    };
    void holding();
    bar.addEventListener("submit", async (e) => {
      e.preventDefault();
      const note = bar.querySelector(".tsaid"), side = e.submitter?.value, buttons = bar.querySelectorAll("button");
      if (!side) return;
      buttons.forEach((b) => (b.disabled = true)); // one press, one order
      note.textContent = "Sending...";
      try {
        const answer = await (await fetch("/api/paper", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "order", symbol, side, qty: bar.querySelector("[data-qty]").value }) })).json();
        note.textContent = answer.error ?? (answer.note || "Order placed");
        note.className = `tsaid ${answer.error ? "neg" : ""}`;
        if (!answer.error) bar.querySelector("[data-qty]").value = "";
      } catch { note.textContent = "The server is not answering."; }
      buttons.forEach((b) => (b.disabled = false));
      void holding();
    });
  }

  const el = (i) => document.querySelector(`.panel[data-i="${i}"]`);

  function focus(i) {
    active = i;
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("on", +p.dataset.i === i));
  }

  async function run(i, raw, remember = true, quiet = false) {
    const p = panels[i];
    clearTimeout(p.timer);
    let cmd = raw.trim() || "HELP";
    const words = cmd.toUpperCase().split(/\s+/);
    // The watchlist lives in the browser: W with names replaces it, W alone shows it.
    if (words[0] === "W" || words[0] === "WATCH") {
      if (words.length > 1) { watch = words.slice(1); store("watch", watch); }
      cmd = ["W", ...watch].join(" ");
    }
    // Alerts live in the browser too: new rules are added, CLEAR empties the list.
    if (words[0] === "ALRT" || words[0] === "ALERT") {
      const more = words.slice(1).join(" ");
      const rules = (s) => [...s.matchAll(/([A-Z][A-Z0-9_&-]*)\s*(>=|<=|>|<)\s*(\d+(?:\.\d+)?)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
      if (more === "CLEAR") { alerts = ""; told.clear(); }
      else if (more) alerts = [...new Set([...rules(alerts), ...rules(more)])].join(" ");
      store("alerts", alerts);
      cmd = `ALRT ${alerts}`.trim();
      if (more && window.Notification && Notification.permission === "default") Notification.requestPermission();
    }
    const box = el(i);
    if (!box) return;
    const body = box.querySelector(".pbody");
    const top = body.scrollTop;
    if (!quiet) body.innerHTML = '<p class="tnote">Working...</p>';
    const ticket = (p.ticket = (p.ticket ?? 0) + 1);
    let r;
    try {
      r = await (await fetch(`/api/fn?q=${encodeURIComponent(cmd)}&sym=${encodeURIComponent(p.symbol ?? "")}`)).json();
    } catch { r = { error: "The server is not answering. Is Algoveda still running?" }; }
    if (p.ticket !== ticket) return;
    if (r.error) {
      // A failed automatic update keeps what is on screen and tries again.
      if (quiet) { box.querySelector(".pfoot").textContent = `Update failed, showing the last answer. ${r.error}`; schedule(i, cmd, 60); }
      else body.innerHTML = `<p class="tnote neg">${esc(r.error)}</p>`;
      return;
    }
    if (remember) p.history = [cmd, ...(p.history ?? []).filter((c) => c !== cmd)].slice(0, 30);
    p.cmd = cmd;
    p.at = -1;
    if (r.symbol) p.symbol = r.symbol;
    const title = box.querySelector(".ptitle"), typed = title.querySelector("[data-qty]")?.value, said = title.dataset.symbol === r.symbol ? title.querySelector(".tsaid")?.textContent : "";
    title.innerHTML = `<b>${esc(r.code)}</b> ${esc(r.title)}`;
    title.dataset.symbol = r.symbol ?? "";
    if (r.symbol && !/^(NIFTY|SENSEX|BANKNIFTY)/.test(r.symbol)) tradeBar(title, r.symbol, quiet ? typed : "", said);
    box.querySelector(".pfoot").textContent = `${r.asOf ? "As of " + r.asOf + " · " : ""}${r.source}${r.refresh ? ` · updates every ${r.refresh} seconds` : ""}`;
    if (!quiet) box.querySelector("input").value = "";
    box.querySelector("input").placeholder = p.symbol ? `${p.symbol} loaded. Type a function or a stock` : "Type a stock or a function, then Enter";
    body.innerHTML = r.blocks.map(block).join("");
    body.scrollTop = quiet ? top : 0;
    for (const a of r.alerts ?? []) {
      if (told.has(a)) continue;
      told.add(a);
      if (window.Notification && Notification.permission === "granted") new Notification("Algoveda price alert", { body: a });
    }
    wireCharts(body);
    body.querySelectorAll('[data-start]:not([data-start="0"])').forEach((d) => d.querySelector(`[data-range="${d.dataset.start}"]`)?.click());
    store("panels", panels.map(({ cmd, symbol }) => ({ cmd, symbol })));
    if (r.refresh) schedule(i, cmd, r.refresh);
  }

  /** Live panels fetch again by themselves, but not while the tab is hidden or the terminal is closed. */
  function schedule(i, cmd, seconds) {
    panels[i].timer = setTimeout(() => {
      if (!el(i)) return;
      if (document.hidden) schedule(i, cmd, seconds);
      else run(i, cmd, false, true);
    }, seconds * 1000);
  }

  const panelHtml = (i) => `<div class="panel" data-i="${i}">
    <div class="pcmd"><span>${i + 1}</span><input list="tlist" spellcheck="false" autocomplete="off"><button type="button" data-run>GO</button></div>
    <div class="ptitle"></div><div class="pbody"></div><div class="pfoot"></div></div>`;

  async function mount(root) {
    while (panels.length < count) panels.push({ cmd: ["HELP", "MOST", "SEC", "DATA"][panels.length] });
    active = Math.min(active, count - 1);
    root.innerHTML = `<div class="tbar">
        <span class="tkeys">${["LEARN", "GP", "MON", "MOST", "SEC", "EQS", "MOOD", "FII", "JUMP", "SCORE", "POI", "PRED", "WEI", "YC", "FX", "CN", "WN", "ANN", "OMON", "DLV", "DEALS", "COT", "CRD", "CBRT", "ECFC", "NA", "RISK", "ALRT", "FCST", "PORT", "DATA", "HELP"].map((c) => `<button type="button" data-key="${c}">${c}</button>`).join("")}</span>
        <span>Panels ${[1, 2, 4].map((n) => `<button type="button" data-count="${n}" class="${n === count ? "on" : ""}">${n}</button>`).join("")}</span>
      </div>
      <div class="panels n${count}">${Array.from({ length: count }, (_, i) => panelHtml(i)).join("")}</div>
      <datalist id="tlist"></datalist>`;
    root.querySelectorAll("[data-count]").forEach((b) => b.addEventListener("click", () => { count = +b.dataset.count; store("count", count); mount(root); }));
    root.querySelectorAll("[data-key]").forEach((b) => b.addEventListener("click", () => run(active, b.dataset.key)));
    root.querySelectorAll(".panel").forEach((box) => {
      const i = +box.dataset.i, input = box.querySelector("input");
      box.addEventListener("mousedown", () => focus(i));
      input.addEventListener("focus", () => focus(i));
      box.querySelector("[data-run]").addEventListener("click", () => run(i, input.value));
      box.addEventListener("click", (e) => { const a = e.target.closest("[data-go]"); if (a) run(i, `${a.dataset.go} DES`); });
      input.addEventListener("keydown", (e) => {
        const h = panels[i].history ?? [];
        if (e.key === "Enter") run(i, input.value);
        else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && h.length) {
          e.preventDefault();
          panels[i].at = Math.max(-1, Math.min(h.length - 1, (panels[i].at ?? -1) + (e.key === "ArrowUp" ? 1 : -1)));
          input.value = panels[i].at < 0 ? "" : h[panels[i].at];
        }
      });
    });
    focus(active);
    for (let i = 0; i < count; i++) run(i, panels[i].cmd ?? "HELP", false);
    lists ??= await (await fetch("/api/list")).json();
    const options = document.getElementById("tlist");
    if (options) options.innerHTML = [...lists.functions.map((f) => `<option value="${esc(f.code)}">${esc(f.help)}</option>`), ...lists.symbols.map((s) => `<option value="${esc(s)}"></option>`)].join("");
    el(active)?.querySelector("input").focus();
  }

  document.addEventListener("keydown", (e) => {
    if (!document.querySelector(".panels")) return;
    if (e.altKey && /^[1-4]$/.test(e.key) && +e.key <= count) { e.preventDefault(); el(+e.key - 1).querySelector("input").focus(); }
    else if (e.key === "/" && !e.target.closest("input, textarea")) { e.preventDefault(); el(active).querySelector("input").focus(); }
  });

  /** A company clicked elsewhere in the dashboard: show it in the panel in use. */
  function open(symbol) {
    while (panels.length <= active) panels.push({});
    Object.assign(panels[active], { cmd: `${symbol} DES`, symbol });
    location.hash = "terminal";
  }

  /** A command picked on the Learn page: run it in the panel in use. */
  function command(cmd) {
    while (panels.length <= active) panels.push({});
    panels[active].cmd = cmd;
    location.hash = "terminal";
  }

  return { mount, open, command };
})();
