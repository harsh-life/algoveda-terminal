// The live panel and the page animations, shared by the website and the dashboard on the computer.
// No style attributes: the website's security policy blocks them, so colour comes from classes.
window.Market = (() => {
  const clean = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const fmt = (v, d = 2) => Number(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
  const bucket = (p) => (p <= -3 ? "m3" : p <= -1.5 ? "m2" : p <= -0.3 ? "m1" : p < 0.3 ? "z" : p < 1.5 ? "p1" : p < 3 ? "p2" : "p3");
  const clock = (t) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

  let data = null, failed = "", asked = 0, fetcher = null, link = (s) => `#stock/${s}`, fresh = true;
  const before = new Map();

  function chart(x) {
    if (x.c.length < 2) return "";
    const W = 260, H = 66, base = x.last / (1 + x.pct / 100);
    const lo = Math.min(base, ...x.c), hi = Math.max(base, ...x.c), span = hi - lo || 1;
    // the whole session is 6 hours 15 minutes, so a morning fills only the left of the chart
    const start = x.t[0], at = (t) => Math.min(W, ((t - start) / 22500) * W), y = (v) => 3 + (1 - (v - lo) / span) * (H - 6);
    const d = x.c.map((v, i) => `${i ? "L" : "M"}${at(x.t[i]).toFixed(1)},${y(v).toFixed(1)}`).join("");
    return `<svg class="mk-chart ${x.pct < 0 ? "down" : "up"}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" data-key="${clean(x.key)}">
      <line class="mk-base" x1="0" x2="${W}" y1="${y(base).toFixed(1)}" y2="${y(base).toFixed(1)}"/>
      <path class="mk-fill" d="${d}L${at(x.t.at(-1)).toFixed(1)},${H}L0,${H}Z"/><path class="mk-line" pathLength="1" d="${d}"/>
      <line class="mk-cross" x1="-5" x2="-5" y1="0" y2="${H}"/></svg>`;
  }

  /* a small chart over whatever hours that market has traded today */
  function spark(x) {
    if (x.c.length < 2) return "";
    const lo = Math.min(...x.c), span = Math.max(...x.c) - lo || 1, from = x.t[0], hours = x.t.at(-1) - from || 1;
    const d = x.c.map((v, i) => `${i ? "L" : "M"}${(((x.t[i] - from) / hours) * 100).toFixed(1)},${(2 + (1 - (v - lo) / span) * 22).toFixed(1)}`).join("");
    return `<svg class="mk-chart mk-spark ${x.pct < 0 ? "down" : "up"}" viewBox="0 0 100 26" preserveAspectRatio="none"><path class="mk-line" pathLength="1" d="${d}"/></svg>`;
  }

  const tone = (v) => (v < 0 ? "neg" : "pos");
  const changed = (key, price) => {
    const was = before.get(key);
    before.set(key, price);
    return was === undefined || was === price ? "" : price > was ? " tick-up" : " tick-down";
  };

  /* bars from a middle line, longest move filling a half */
  function sectorBars(list) {
    const most = Math.max(0.5, ...list.map((x) => Math.abs(x.pct)));
    return [...list].sort((a, b) => b.pct - a.pct).map((x) => {
      const w = (Math.abs(x.pct) / most) * 50;
      return `<div class="mk-row"><span>${clean(x.name)}</span><svg viewBox="0 0 100 8" preserveAspectRatio="none"><line x1="50" x2="50" y1="0" y2="8"/><rect class="${x.pct < 0 ? "mk-down" : "mk-up"}" x="${(x.pct < 0 ? 50 - w : 50).toFixed(1)}" width="${w.toFixed(1)}" height="8"/></svg><em class="${tone(x.pct)}">${signed(x.pct)}</em></div>`;
    }).join("");
  }
  const movers = (list) => list.map(([s, price, p, name]) => `<a class="mk-row mk-mover${changed(`m:${s}`, price)}" href="${clean(link(s))}"><span><b>${clean(s)}</b><i>${clean(name)}</i></span><u>${fmt(price)}</u><em class="${tone(p)}">${signed(p)}</em></a>`).join("");
  const box = (title, inner, cls = "") => (inner ? `<div class="mk-box ${cls}"><h4>${title}</h4>${inner}</div>` : "");

  function body() {
    if (!data) return `<p class="mk-note">${clean(failed || "Fetching live prices…")}</p>`;
    const cards = data.indices.map((x) => `<div class="mk-index"><div class="mk-head"><span>${clean(x.name)}</span><em class="${tone(x.pct)}">${signed(x.pct)}</em></div><b class="${changed(x.key, x.last)}">${fmt(x.last)}</b>${chart(x)}<p class="mk-read" data-read="${clean(x.key)}">&nbsp;</p></div>`).join("");
    const world = (data.world ?? []).map((x) => `<div class="mk-world-one${changed(x.key, x.last)}"><div class="mk-head"><span>${clean(x.name)}</span></div><b>${fmt(x.last)}</b> <em class="${tone(x.pct)}">${signed(x.pct)}</em>${spark(x)}<i>${x.t.length ? `at ${clock(x.t.at(-1) * 1000)}` : ""}</i></div>`).join("");
    const groups = new Map(), all = [];
    let up = 0, down = 0;
    for (const [symbol, industry, name] of window.NIFTY100 ?? []) {
      const q = data.stocks[symbol];
      if (!q) continue;
      if (q[1] > 0) up++; else if (q[1] < 0) down++;
      const row = [symbol, q[0], q[1], name];
      all.push(row);
      (groups.get(industry) ?? groups.set(industry, []).get(industry)).push(row);
    }
    all.sort((a, b) => b[2] - a[2]);
    const sectors = [...groups].sort((a, b) => b[1].length - a[1].length).map(([industry, list]) => {
      const mean = list.reduce((s, x) => s + x[2], 0) / list.length;
      return `<div class="mk-sector"><h4>${clean(industry)} <em class="${tone(mean)}">${signed(mean)}</em></h4><div class="mk-tiles">${list.sort((a, b) => b[2] - a[2]).map(([s, price, p, name]) => `<a class="mk-tile ${bucket(p)}${changed(s, price)}" href="${clean(link(s))}" title="${clean(name)}: ${fmt(price)}"><b>${clean(s)}</b><span>${signed(p)}</span></a>`).join("")}</div></div>`;
    }).join("");
    const age = Date.now() - Date.parse(data.at), live = age < 20 * 60000;
    const share = up + down ? Math.round((up / (up + down)) * 100) : 0;
    return `<div class="mk-top"><span class="mk-dot${live ? " on" : ""}"></span><b>${live ? "Live" : "Indian market closed"}</b><span>${live ? `updated ${clock(data.at)}` : `last prices ${new Date(data.at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`} · from Yahoo, can lag a few minutes</span></div>
      <div class="mk-indices">${cards}</div>
      ${world ? `<h4 class="mk-title">World, currency and commodities</h4><div class="mk-world">${world}</div>` : ""}
      <div class="mk-three">${box("Sectors today", sectorBars(data.sectors ?? []))}${box("Rose most, Nifty 100", movers(all.slice(0, 8)))}${box("Fell most, Nifty 100", movers(all.slice(-8).reverse()))}</div>
      ${up + down ? `<div class="mk-breadth"><span class="pos">${up} up</span><svg viewBox="0 0 100 4" preserveAspectRatio="none"><rect class="mk-down" width="100" height="4"/><rect class="mk-up" width="${share}" height="4"/></svg><span class="neg">${down} down</span></div>
      <div class="mk-map">${sectors}</div>` : ""}`;
  }

  function paint() {
    const box = document.getElementById("market-live");
    if (!box) return;
    box.innerHTML = body();
    box.classList.toggle("enter", fresh && !!data);
    if (data) fresh = false;
  }

  async function load() {
    if (!fetcher || Date.now() - asked < 55000 || document.hidden) return;
    asked = Date.now();
    try { data = await fetcher(); failed = ""; } catch (e) { failed = e.message; }
    paint();
  }

  /** Where the panel goes in a page. Call `show` once it is in the document. */
  const html = () => `<div id="market-live">${body()}</div>`;
  function show(get, linkFor) {
    fetcher = get;
    if (linkFor) link = linkFor;
    const box = document.getElementById("market-live");
    if (box && !box.querySelector(".mk-indices")) paint();
    load();
  }
  setInterval(() => { if (document.getElementById("market-live")) load(); }, 5000);

  // the value under the pointer on an index chart
  document.addEventListener("pointermove", (e) => {
    const svg = e.target.closest?.(".mk-index .mk-chart");
    if (!svg || !data) return;
    const x = data.indices.find((i) => i.key === svg.dataset.key);
    const box = svg.getBoundingClientRect(), when = x.t[0] + ((e.clientX - box.left) / box.width) * 22500;
    let k = 0;
    while (k < x.t.length - 1 && x.t[k + 1] <= when) k++;
    const cross = svg.querySelector(".mk-cross"), px = Math.min(260, ((x.t[k] - x.t[0]) / 22500) * 260);
    cross.setAttribute("x1", px);
    cross.setAttribute("x2", px);
    svg.parentElement.querySelector(".mk-read").textContent = `${clock(x.t[k] * 1000)}  ${fmt(x.c[k])}`;
  });

  /* cards arrive one after another when a page is opened, never on the quiet redraws that follow */
  let timer = 0;
  function enter() {
    fresh = true;
    const view = document.getElementById("view");
    if (!view) return;
    view.classList.add("arriving");
    clearTimeout(timer);
    timer = setTimeout(() => view.classList.remove("arriving"), 900);
  }
  window.addEventListener("hashchange", enter);
  const view = document.getElementById("view");
  if (view) {
    const first = new MutationObserver(() => { if (view.querySelector(".card, .strip")) { first.disconnect(); enter(); } });
    first.observe(view, { childList: true, subtree: true });
  }

  return { html, show };
})();
