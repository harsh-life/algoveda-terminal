"use strict";
/* Algoveda for the phone. Orders, prices, alerts on sells and the account live in the online database, which works
   with every computer off. The research lists are whatever the computer last sent. Practice money only. */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (n, d = 2) => (n == null || !isFinite(n) ? "–" : Number(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v, d = 0) => (v == null || !isFinite(v) ? "–" : `${v < 0 ? "-" : ""}₹${num(Math.abs(v), d)}`);
const signed = (v, d = 0) => (v > 0 ? "+" : "") + rs(v, d);
const pct = (n) => (n == null || !isFinite(n) ? "–" : `${n > 0 ? "+" : ""}${Number(n).toFixed(2)}%`);
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "mute");
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const FEE = 0.0012;

const ICONS = {
  home: "M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6", portfolio: "M4 7h16v13H4zM9 7V4h6v3M4 12h16", trade: "M7 4v13M3 13l4 4 4-4M17 20V7M13 11l4-4 4 4",
  ideas: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.9.7 1.5 1.4 1.5 2.1h4c0-.7.6-1.4 1.5-2.1A6 6 0 0 0 12 3z", news: "M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5",
};
const icon = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const TABS = [["home", "Home"], ["portfolio", "Portfolio"], ["trade", "Trade"], ["ideas", "Ideas"], ["news", "News"]];

let tab = "home", part = "holdings", token = "", data = null, stocks = null, board = null, loading = false, query = "";
let acct = { account: null, orders: [], quotes: {}, history: [], watch: [] };

/* ---------- kept on the phone ---------- */
// the research is locked with a key made from the password; the phone keeps only that key, which cannot be read back
function store(mode, run) {
  return new Promise((done, fail) => {
    const open = indexedDB.open("algoveda", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => { const q = run(open.result.transaction("keys", mode).objectStore("keys")); q.onsuccess = () => done(q.result); q.onerror = () => fail(q.error); };
  });
}
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const baseKey = (secret) => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveKey"]);
async function unlock(row, base) {
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: bytes(row.salt), iterations: 600000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const zipped = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(row.iv) }, key, bytes(row.data));
  return new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

/* ---------- the database ---------- */
async function ask(path, options) {
  const { url, key } = window.ALGOVEDA;
  try { return await fetch(url + path, { ...options, headers: { apikey: key, "Content-Type": "application/json", ...options.headers }, signal: AbortSignal.timeout(45000) }); }
  catch { throw new Error("No connection. Check the internet."); }
}
async function session(grant, body) {
  const res = await ask(`/auth/v1/token?grant_type=${grant}`, { method: "POST", headers: {}, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(res.status === 429 ? "Too many tries. Wait a minute." : grant === "password" ? "Wrong username or password." : "signed-out");
  const answer = await res.json();
  token = answer.access_token;
  localStorage.setItem("refresh", answer.refresh_token);
  return answer;
}
let renewing = null;
const renew = () => (renewing ??= session("refresh_token", { refresh_token: localStorage.getItem("refresh") }).finally(() => (renewing = null)));
async function api(path, body) {
  if (!token) await renew();
  const send = () => ask(`/rest/v1/${path}`, { method: body ? "POST" : "GET", cache: "no-store", headers: { Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  let res = await send();
  if (res.status === 401) { await renew(); res = await send(); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `The database answered ${res.status}.`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const rpc = (fn, args = {}) => api(`rpc/${fn}`, args);

async function signIn(user, password) {
  const name = user.trim().toLowerCase();
  const answer = await session("password", { email: `${name}@algoveda.example.com`, password });
  const own = `${name}\n${password}`, sealed = answer.user?.app_metadata?.key;
  const secret = sealed ? await unlock(sealed, await baseKey(own)) : own;
  const key = await baseKey(secret);
  await store("readwrite", (s) => s.put(key, "data"));
}
function signOut() {
  localStorage.removeItem("refresh");
  store("readwrite", (s) => s.clear()).catch(() => {});
  token = ""; data = null; closeSheet(); showSignIn();
}

async function loadAccount() {
  await rpc("paper_refresh").catch(() => {});
  const [account, orders, quotes, history, watch] = await Promise.all([
    api("paper_account?select=*&id=eq.1"), api("paper_orders?select=*&order=id.desc&limit=1000"), api("paper_quotes?select=*"),
    api("paper_history?select=*&order=day&market=eq.in"), api("paper_watch?select=symbol"),
  ]);
  const ours = (x) => !x.symbol.startsWith("US:");
  acct = { account: account[0], orders: orders.filter(ours), quotes: Object.fromEntries(quotes.map((q) => [q.symbol, q])), history, watch: watch.filter(ours).map((w) => w.symbol) };
  board = await rpc("live_board").catch(() => board);
}
async function loadResearch() {
  const [rows, listed, base] = await Promise.all([api("site_snapshot?select=*&id=eq.1"), stocks ? null : rpc("stocks_all").catch(() => []), store("readonly", (s) => s.get("data"))]);
  if (listed) stocks = listed.map(([symbol, name, close, move]) => ({ symbol, name, close, move }));
  if (rows[0] && base) data = { ...(await unlock(rows[0], base).catch(() => ({}))), sentAt: rows[0].updated_at };
}

/* ---------- the figures ---------- */
const priceOf = (s) => Number(acct.quotes[s]?.price ?? stocks?.find((x) => x.symbol === s)?.close);
const moveOf = (s) => { const q = acct.quotes[s]; return q?.prev > 0 ? (q.price / q.prev - 1) * 100 : stocks?.find((x) => x.symbol === s)?.move; };
const nameOf = (s) => stocks?.find((x) => x.symbol === s)?.name ?? "";
function book() {
  const seen = new Map();
  for (const o of acct.orders.filter((o) => o.status === "filled").sort((a, b) => a.filled_at.localeCompare(b.filled_at) || a.id - b.id)) {
    const x = seen.get(o.symbol) ?? { symbol: o.symbol, bought: 0, paid: 0, sold: 0, got: 0, held: 0, cost: 0, booked: 0, sale: null };
    const value = o.qty * o.price, fee = Number(o.charges);
    if (o.side === "buy") { x.bought += o.qty; x.paid += value + fee; x.held += o.qty; x.cost += value + fee; }
    else if (x.held > 0) { const was = (x.cost / x.held) * o.qty; x.sold += o.qty; x.got += value; x.booked += value - fee - was; x.cost -= was; x.held -= o.qty; x.sale = o; }
    seen.set(o.symbol, x);
  }
  const all = [...seen.values()].map((x) => {
    const price = priceOf(x.symbol) || (x.held ? x.cost / x.held : 0), value = x.held * price, open = x.held ? value - x.cost : 0;
    const move = moveOf(x.symbol), today = x.held && isFinite(move) ? value - value / (1 + move / 100) : 0;
    return { ...x, price, value, open, total: x.booked + open, today };
  });
  const holdings = all.filter((x) => x.held > 0).sort((a, b) => b.value - a.value);
  const cash = Number(acct.account?.cash ?? 0), start = Number(acct.account?.start ?? 0), invested = holdings.reduce((s, x) => s + x.value, 0);
  return { all: all.sort((a, b) => b.total - a.total), holdings, cash, start, invested, worth: cash + invested, today: holdings.reduce((s, x) => s + x.today, 0) };
}
const waiting = () => acct.orders.filter((o) => o.status === "open");

/* ---------- pieces ---------- */
function spark(values, height = 120) {
  if (values.length < 2) return '<p class="mute">The chart appears after two days of figures.</p>';
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const line = values.map((v, i) => `${((i / (values.length - 1)) * 600).toFixed(1)},${(height - 8 - ((v - lo) / span) * (height - 16)).toFixed(1)}`).join(" ");
  return `<svg class="spark" viewBox="0 0 600 ${height}" preserveAspectRatio="none"><polyline points="${line}" stroke="var(--${values.at(-1) >= values[0] ? "up" : "down"})" vector-effect="non-scaling-stroke"/></svg>`;
}
const row = (symbol, sub, right, rightSub) => `<button class="row" data-stock="${esc(symbol)}"><span><b>${esc(symbol)}</b><small>${sub}</small></span><span class="r"><b>${right}</b><small>${rightSub}</small></span></button>`;
const list = (rows, empty) => (rows.length ? `<div class="card list">${rows.join("")}</div>` : `<div class="card empty">${empty}</div>`);
const priceRow = (s) => row(s, esc(nameOf(s)), rs(priceOf(s), 2), `<span class="${cls(moveOf(s))}">${pct(moveOf(s))}</span>`);
const holdingRow = (h) => row(h.symbol, `${h.held} × ${num(h.price)}`, rs(h.value), `<span class="${cls(h.open)}">${signed(h.open)} (${pct((h.value / h.cost - 1) * 100)})</span>`);

/* ---------- the five screens ---------- */
const SCREENS = {
  home() {
    const b = book(), total = b.worth - b.start;
    const index = (name, x) => `<div class="card"><span class="label">${name}</span><b>${x ? num(x.price, 0) : "–"}</b><span class="${cls(x?.change)}">${x ? pct(x.change) : ""}</span></div>`;
    return `<div class="card hero"><span class="label">Account value</span><div class="big" data-count="${b.worth}">${rs(b.worth)}</div><span class="${cls(total)}">${signed(total)} (${pct((b.worth / b.start - 1) * 100)}) all time</span>${spark(acct.history.map((h) => Number(h.equity)), 90)}</div>
      <div class="split"><div class="card"><span class="label">Today</span><b class="${cls(b.today)}">${signed(b.today)}</b></div><div class="card"><span class="label">Cash</span><b>${rs(b.cash)}</b></div></div>
      <div class="split">${index("Nifty", board?.nifty)}${board?.sensex ? index("Sensex", board.sensex) : `<div class="card"><span class="label">Sensex</span><span class="mute" style="display:block;margin-top:4px">Not answering just now</span></div>`}</div>
      ${waiting().length ? `<button class="card row" data-go="portfolio:orders"><span><b>${waiting().length} orders waiting</b><small>They fill by themselves in market hours</small></span><span class="r">›</span></button>` : ""}
      <h2>Biggest moves in your shares today</h2>${list([...b.holdings].sort((x, y) => Math.abs(y.today) - Math.abs(x.today)).slice(0, 5).map((h) => row(h.symbol, `${h.held} share${h.held === 1 ? "" : "s"}`, `<span class="${cls(h.today)}">${signed(h.today)}</span>`, pct(moveOf(h.symbol)))), "You hold nothing yet. Open Trade to buy.")}
      <button class="btn ghost" data-signout>Sign out</button>`;
  },
  portfolio() {
    const b = book();
    const seg = `<div class="seg">${[["holdings", "Holdings"], ["profit", "Profit"], ["orders", "Orders"]].map(([id, t]) => `<button data-part="${id}" class="${part === id ? "on" : ""}">${t}</button>`).join("")}</div>`;
    if (part === "profit") {
      const booked = b.all.reduce((s, x) => s + x.booked, 0), open = b.all.reduce((s, x) => s + x.open, 0);
      return `${seg}<div class="card hero"><span class="label">Profit on all shares</span><div class="big ${cls(booked + open)}">${signed(booked + open)}</div>Taken by selling ${signed(booked)} · still open ${signed(open)}</div>
        ${list(b.all.map((x) => { const q = acct.quotes[x.symbol], sameDay = q?.prev > 0 && q.market_at && (!x.sale || day(x.sale.filled_at) === day(q.market_at));
          return row(x.symbol, `bought ${x.bought}${x.sold ? ` · sold ${x.sold}` : ""}${sameDay ? `<br>day high ${pct((q.high / q.prev - 1) * 100)}, now ${pct((q.price / q.prev - 1) * 100)}${x.sale ? `, you sold at ${pct((x.sale.price / q.prev - 1) * 100)}` : ""}` : ""}`, `<span class="${cls(x.total)}">${signed(x.total, 2)}</span>`, pct((x.total / x.paid) * 100)); }), "Nothing bought yet.")}`;
    }
    if (part === "orders") {
      const done = acct.orders.filter((o) => o.status !== "open").slice(0, 40);
      const what = (o) => `${o.side === "buy" ? "Buy" : "Sell"} ${o.qty}${o.kind === "market" ? "" : ` at ${num(o.trigger)}`}${o.note && o.status === "open" ? ` · ${esc(o.note)}` : ""}`;
      return `${seg}<h2>Waiting</h2>${list(waiting().map((o) => `<div class="row"><span><b>${esc(o.symbol)}</b><small>${what(o)}</small></span><button class="pill neg" style="border:0;color:var(--down);padding:8px 14px" data-cancel="${o.id}">Cancel</button></div>`), "No order is waiting.")}
        <h2>History</h2>${list(done.map((o) => row(o.symbol, `${what(o)} · ${ago(o.filled_at ?? o.created_at)}`, o.price ? num(o.price) : "–", `<span class="${o.status === "filled" ? "pos" : "mute"}">${esc(o.status === "rejected" ? o.note : o.status)}</span>`)), "Nothing yet.")}`;
    }
    return `${seg}${list(b.holdings.map(holdingRow), "You hold nothing yet.")}${b.holdings.length ? '<button class="btn" data-exits="all">Sell all of these at a percentage</button>' : ""}`;
  },
  trade() {
    const q = query.trim().toUpperCase();
    const hits = q ? (stocks ?? []).filter((x) => x.symbol.startsWith(q) || x.name.toUpperCase().includes(q)).slice(0, 25) : [];
    return `<input id="search" placeholder="Search any share" value="${esc(query)}" autocomplete="off" autocapitalize="characters">
      <div id="found" class="gap">${q ? list(hits.map((x) => priceRow(x.symbol)), "No share by that name.") : `<h2>Watchlist</h2>${list(acct.watch.map(priceRow), "Search for a share, then tap Watch.")}<h2>Your shares</h2>${list(book().holdings.map((h) => priceRow(h.symbol)), "Nothing held.")}`}</div>`;
  },
  ideas() {
    const p = data?.picks, leaders = data?.leaders?.rows ?? [];
    const names = (title, items, note) => (items?.length ? `<h2>${title}</h2>${note ? `<p class="mute" style="margin:0 4px 8px">${note}</p>` : ""}${list(items.slice(0, 10).map((s) => priceRow(typeof s === "string" ? s : s.symbol)), "")}` : "");
    return `<div class="card"><b>Lists from your computer</b><p class="mute">${data?.sentAt ? `Last sent ${ago(data.sentAt)}.` : "Nothing sent yet."} None of them is proven to make money after costs.</p></div>
      ${names("May rise", p?.rise, p?.asOf ? `Made from prices to ${esc(p.asOf)}. A watch list.` : "")}${names("May open higher", p?.opening)}${names("May fall hard", p?.fall, "Higher risk of a large fall the next day.")}${names("Steady risers", leaders)}`;
  },
  news() {
    const chips = (i) => [...(i.up ?? []).map((e) => `<span class="pill pos">▲ ${esc(e.symbol)}</span>`), ...(i.down ?? []).map((e) => `<span class="pill neg">▼ ${esc(e.symbol)}</span>`)].join("");
    const link = (url, html, klass) => (/^https:\/\//i.test(url ?? "") ? `<a class="${klass}" href="${esc(url)}">${html}</a>` : `<div class="${klass}">${html}</div>`);
    const mine = new Set(book().holdings.map((h) => h.symbol));
    const filings = [...(data?.filings ?? [])].sort((a, b) => mine.has(b.symbol) - mine.has(a.symbol));
    return `<h2>Stories that may move shares</h2>${(data?.impacts ?? []).slice(0, 25).map((i) => link(i.link ?? i.url, `<span class="label">${ago(i.at)}</span><p><b>${esc(i.title)}</b></p>${chips(i)}`, "card") ).join("") || '<div class="card empty">No stories yet.</div>'}
      <h2>Company filings</h2>${filings.length ? `<div class="card list">${filings.slice(0, 40).map((f) => link(f.link, `<span><b>${esc(f.symbol)}</b>${mine.has(f.symbol) ? ' <span class="pill warn">you hold it</span>' : ""}<small>${esc(f.kind)} · ${ago(f.at)}</small><small>${esc(String(f.text).slice(0, 140))}</small></span>`, "row")).join("")}</div>` : '<div class="card empty">No filings yet.</div>'}`;
  },
};

function render(animate = false) {
  if (!acct.account) return;
  const view = $("#view"), active = document.activeElement?.id;
  view.classList.toggle("in", animate);
  view.innerHTML = SCREENS[tab]();
  $("#title").textContent = TABS.find((t) => t[0] === tab)[1] === "Home" ? "Algoveda" : TABS.find((t) => t[0] === tab)[1];
  $("#sub").textContent = board?.message ?? "Practice money only";
  $("#tabs").hidden = $("#refresh").hidden = false;
  $("#tabs").innerHTML = TABS.map(([id, label]) => `<button data-go="${id}" class="${tab === id ? "on" : ""}">${icon(ICONS[id])}${label}</button>`).join("");
  if (active === "search") { const s = $("#search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}
function showSignIn(message = "") {
  $("#tabs").hidden = $("#refresh").hidden = true;
  $("#title").textContent = ""; $("#sub").textContent = "";
  $("#view").className = "in";
  $("#view").innerHTML = `<div class="gate"><div class="logo">${icon("M3 18l6-6 4 3 8-9M15 6h6v6")}</div><h3>Practise before<br>you pay for it.</h3><p class="mute">Sign in once. Nothing here places a real order.</p></div>
    <form id="login"><label for="u">Username</label><input id="u" autocomplete="username" autocapitalize="none" required><label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required>
    <button class="btn gap">Sign in</button><p class="neg gap" id="why">${esc(message)}</p></form>`;
}
const skeleton = () => ($("#view").innerHTML = '<div class="skel" style="height:190px"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div>');
function toast(text) {
  const t = $("#toast");
  t.textContent = text; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 4500);
}
async function reload(research = false, animate = false) {
  if (loading) return;
  loading = true; $("#refresh").classList.add("busy");
  try {
    await loadAccount();
    if (research || !data) await loadResearch().catch((e) => toast(e.message));
    // redrawing under someone's fingers would lose what they are typing
    if (document.activeElement?.tagName !== "INPUT") render(animate);
  } catch (e) {
    if (e.message === "signed-out") signOut(); else toast(e.message);
  } finally { loading = false; $("#refresh").classList.remove("busy"); }
}

/* ---------- one share ---------- */
let open = "";
function closeSheet() { open = ""; $("#sheet").hidden = $("#shade").hidden = true; }
function sheet(html) { $("#sheet").innerHTML = `<div class="grab"></div>${html}`; $("#sheet").hidden = $("#shade").hidden = false; }
function exitsForm(symbols) {
  return `<h2>Sell by itself at a percentage</h2><div class="two"><div><label>When up %</label><input id="x-target" type="number" inputmode="decimal" step="0.5" value="2"></div><div><label>Stop-loss when down %</label><input id="x-stop" type="number" inputmode="decimal" step="0.5" placeholder="none"></div></div>
    <button class="btn gap" data-set-exits="${esc(symbols)}">Set</button><button class="btn ghost gap" data-clear-exits="${esc(symbols)}">Remove</button>`;
}
async function openStock(symbol) {
  open = symbol;
  const draw = (bars) => {
    const h = book().holdings.find((x) => x.symbol === symbol), watched = acct.watch.includes(symbol);
    sheet(`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><div><h1>${esc(symbol)}</h1><p class="mute">${esc(nameOf(symbol))}</p></div><button class="pill" style="border:0;color:var(--text);padding:8px 14px" data-watch="${esc(symbol)}">${watched ? "★ Watching" : "☆ Watch"}</button></div>
      <div class="big gap">${rs(priceOf(symbol), 2)}</div><span class="${cls(moveOf(symbol))}">${pct(moveOf(symbol))} today</span>
      ${bars ? spark(bars.slice(-120).map((r) => r[1])) : '<div class="skel gap" style="height:120px"></div>'}
      ${h ? `<div class="card gap"><span class="label">You hold ${h.held}</span><p>Bought at ${num(h.cost / h.held)} · <span class="${cls(h.open)}">${signed(h.open, 2)}</span></p></div>` : ""}
      <label>Number of shares</label><input id="qty" type="number" inputmode="numeric" min="1" value="${h ? h.held : 1}">
      <div class="two"><div><label>Buy: sell when up %</label><input id="target" type="number" inputmode="decimal" placeholder="none"></div><div><label>Buy: stop-loss %</label><input id="stop" type="number" inputmode="decimal" placeholder="none"></div></div>
      <div class="two gap"><button class="btn" data-order="buy">Buy</button><button class="btn sell" data-order="sell" ${h ? "" : "disabled"}>Sell</button></div>
      ${h ? exitsForm(symbol) : ""}`);
  };
  draw(null);
  const [quote, bars] = await Promise.all([rpc("paper_quote", { s: symbol }).catch(() => null), rpc("paper_bars", { s: symbol }).catch(() => [])]);
  if (quote?.symbol) acct.quotes[quote.symbol] = quote;
  if (open === symbol && !["qty", "target", "stop", "x-target", "x-stop"].includes(document.activeElement?.id)) draw(bars ?? []);
}
/** A question in the sheet's own style; resolves true when agreed. */
function confirmAsk(text) {
  return new Promise((done) => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;background:#000b;z-index:8;display:flex;align-items:flex-end;padding:14px";
    box.innerHTML = `<div class="card" style="width:100%;animation:up .25s"><p style="white-space:pre-line">${esc(text)}</p><div class="two gap"><button class="btn ghost">Cancel</button><button class="btn">Yes</button></div></div>`;
    box.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b || e.target === box) { box.remove(); done(!!b && !b.classList.contains("ghost")); } });
    document.body.append(box);
  });
}
async function act(run) {
  try { const said = await run(); if (said) toast(said); closeSheet(); await reload(); }
  catch (e) { toast(e.message); }
}
async function setExits(which, clear) {
  const symbols = which === "all" ? book().holdings.map((h) => h.symbol) : [which];
  const target = clear ? null : Number($("#x-target").value) || null, stop = clear ? null : Number($("#x-stop").value) || null;
  if (!clear && !target && !stop) return toast("Enter a percentage first.");
  const now = book().holdings.filter((h) => symbols.includes(h.symbol)).filter((h) => { const up = (h.price / (h.cost / h.held) - 1) * 100; return (target && up >= target) || (stop && up <= -stop); });
  const text = clear ? `Remove automatic selling for ${which === "all" ? "all your shares" : which}?` : `${which === "all" ? `All ${symbols.length} shares` : which}: ${[target && `sell when ${target}% up`, stop && `stop-loss ${stop}% down`].filter(Boolean).join(", ")}.${now.length ? `\n\nAlready past the mark, so these sell at once: ${now.map((h) => h.symbol).join(", ")}` : ""}`;
  if (!(await confirmAsk(text))) return;
  act(async () => { let said = ""; for (const s of symbols) said = await rpc("paper_exits", { p_symbol: s, p_target: target, p_stop: stop }); return symbols.length === 1 ? said : "Done."; });
}

/* ---------- what you press ---------- */
$("#shade").addEventListener("click", closeSheet);
$("#refresh").innerHTML = icon("M20 11a8 8 0 1 0-2 6M20 4v7h-7");
$("#refresh").addEventListener("click", () => reload(true, true));
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.go) { const [to, sub] = d.go.split(":"); tab = to; if (sub) part = sub; render(true); scrollTo(0, 0); }
  else if (d.part) { part = d.part; render(true); }
  else if (d.stock) openStock(d.stock);
  else if (d.signout !== undefined) { if (await confirmAsk("Sign out of this phone?")) signOut(); }
  else if (d.cancel) { if (await confirmAsk("Cancel this order?")) act(async () => { await rpc("paper_cancel", { p_id: Number(d.cancel) }); return "Order cancelled."; }); }
  else if (d.watch) { const on = !acct.watch.includes(d.watch); await rpc("paper_star", { p_symbol: d.watch, p_on: on }).catch((x) => toast(x.message)); acct.watch = on ? [...acct.watch, d.watch] : acct.watch.filter((s) => s !== d.watch); b.textContent = on ? "★ Watching" : "☆ Watch"; render(); }
  else if (d.exits) sheet(exitsForm("all"));
  else if (d.setExits) setExits(d.setExits, false);
  else if (d.clearExits) setExits(d.clearExits, true);
  else if (d.order) {
    const symbol = open, qty = Math.floor(Number($("#qty").value)), buy = d.order === "buy";
    if (!(qty >= 1)) return toast("Enter a number of shares.");
    const target = buy ? Number($("#target").value) || null : null, stop = buy ? Number($("#stop").value) || null : null;
    const value = qty * priceOf(symbol);
    if (await confirmAsk(`${buy ? "Buy" : "Sell"} ${qty} ${symbol}, about ${rs(value)} plus ${rs(value * FEE, 2)} charges?${target ? `\nSells when ${target}% up.` : ""}${stop ? `\nStop-loss ${stop}% down.` : ""}\nPractice money.`))
      act(() => rpc("paper_place", { p_symbol: symbol, p_side: d.order, p_qty: qty, p_target: target, p_stop: stop }));
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id !== "search") return;
  query = e.target.value;
  render();
});
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "login") return;
  e.preventDefault();
  const button = e.target.querySelector("button");
  button.disabled = true; button.textContent = "Signing in…"; $("#why").textContent = "";
  try { await signIn($("#u").value, $("#p").value); document.activeElement?.blur(); skeleton(); await reload(true, true); }
  catch (x) { showSignIn(x.message); }
});
/** The phone's back button: closes what is open first. Answers false when the app may close. */
window.goBack = () => { if (open || !$("#sheet").hidden) { closeSheet(); return true; } if (tab !== "home" && acct.account) { tab = "home"; render(true); return true; } return false; };

setInterval(() => { if (!document.hidden && acct.account && $("#sheet").hidden && token) reload(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && acct.account) reload(); });
if (localStorage.getItem("refresh")) { skeleton(); reload(true, true); } else showSignIn();
