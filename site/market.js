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

  function body() {
    if (!data) return `<p class="mk-note">${clean(failed || "Fetching live prices…")}</p>`;
    const cards = data.indices.map((x) => `<div class="mk-index"><div class="mk-head"><span>${clean(x.name)}</span><em class="${x.pct < 0 ? "neg" : "pos"}">${signed(x.pct)}</em></div><b data-value="${clean(x.key)}">${fmt(x.last)}</b>${chart(x)}<p class="mk-read" data-read="${clean(x.key)}">&nbsp;</p></div>`).join("");
    const groups = new Map();
    let up = 0, down = 0;
    for (const [symbol, industry, name] of window.NIFTY100 ?? []) {
      const q = data.stocks[symbol];
      if (!q) continue;
      if (q[1] > 0) up++; else if (q[1] < 0) down++;
      (groups.get(industry) ?? groups.set(industry, []).get(industry)).push([symbol, q[0], q[1], name]);
    }
    const sectors = [...groups].sort((a, b) => b[1].length - a[1].length).map(([industry, list]) => {
      const mean = list.reduce((s, x) => s + x[2], 0) / list.length;
      return `<div class="mk-sector"><h4>${clean(industry)} <em class="${mean < 0 ? "neg" : "pos"}">${signed(mean)}</em></h4><div class="mk-tiles">${list.sort((a, b) => b[2] - a[2]).map(([s, price, p, name]) => {
        const moved = before.has(s) && before.get(s) !== price ? (price > before.get(s) ? " tick-up" : " tick-down") : "";
        before.set(s, price);
        return `<a class="mk-tile ${bucket(p)}${moved}" href="${clean(link(s))}" title="${clean(name)}: ${fmt(price)}"><b>${clean(s)}</b><span>${signed(p)}</span></a>`;
      }).join("")}</div></div>`;
    }).join("");
    const age = Date.now() - Date.parse(data.at), live = age < 20 * 60000;
    const share = up + down ? Math.round((up / (up + down)) * 100) : 0;
    return `<div class="mk-top"><span class="mk-dot${live ? " on" : ""}"></span><b>${live ? "Live" : "Market closed"}</b><span>${live ? `updated ${clock(data.at)}` : `last prices ${new Date(data.at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`} · from Yahoo, can lag a few minutes</span></div>
      <div class="mk-indices">${cards}</div>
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
    const svg = e.target.closest?.(".mk-chart");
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
