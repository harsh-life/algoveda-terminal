"use strict";
/* What the website has beyond the five screens: warnings, company figures, the risky list, the track record, the
   lessons and the headline search. Everything here is used by app.js, which loads after this file. */

/* ---------- warnings ---------- */
const flagsOf = (s) => data?.intel?.risk?.[s] ?? [];
const riskyOf = (s) => data?.risky?.stocks?.find((x) => x.symbol === s);
const LEVEL = { avoid: "Avoid", "very high": "Very high risk", high: "High risk" };
/* the models' tags, the same ones the computer's dashboard shows. Looked up in sets: the lists are long */
let tagged = null, taggedFrom = null;
function tagSets() {
  if (taggedFrom !== data?.warnings) {
    taggedFrom = data?.warnings;
    tagged = Object.fromEntries(["third", "tenth", "avoid", "next", "weak"].map((k) => [k, new Set(taggedFrom?.[k] ?? [])]));
  }
  return tagged;
}
/** [word shown beside the share, what it means], worst first. */
function tags(s) {
  const x = tagSets(), out = [];
  if (!x) return out;
  if (x.weak.has(s) && data.warnings.weakDay === day(Date.now())) out.push([t("expected to fall"), t("On this morning's list of shares the model expects to fall today.")]);
  if (x.next.has(s)) out.push([t("may fall hard"), t("Among the 20 shares rated likeliest to fall 8% or more on the next trading day.")]);
  if (x.tenth.has(s)) out.push([t("high crash risk"), t("In the riskiest tenth for a 15% fall within five days.")]);
  else if (x.third.has(s)) out.push([t("crash risk"), t("In the riskiest third for a 15% fall within five days.")]);
  if (x.avoid.has(s)) out.push([t("avoid for now"), t("In the tenth expected to trail the typical share over five days. In past testing it did 0.7% to 1% worse than average.")]);
  return out;
}
/** The tags in a line under a share's name; nothing for a share with none. */
const tagLine = (s) => { const x = tags(s); return x.length ? `<small class="neg">${x.map((y) => y[0]).join(" · ")}</small>` : ""; };
/** Everything known to be wrong with a share: the models' tags first, then the company's flags in their own words. */
const warnings = (s) => [...tags(s).map((x) => x[1]), ...flagsOf(s).map((f) => f[1]), ...(riskyOf(s)?.flags ?? [])];
/** The same in a line, for Home: the tags' words, and the company's flags. */
const briefly = (s) => [...tags(s).map((x) => x[0]), ...flagsOf(s).map((f) => f[1]), ...(riskyOf(s)?.flags ?? [])].slice(0, 3).join(" · ");
const serious = (s) => flagsOf(s)[0]?.[0] === "high" || !!riskyOf(s) || tags(s).length > 0;
function warnBlock(s) {
  const list = warnings(s), r = riskyOf(s);
  if (!list.length && !r) return "";
  return `<h2 class="neg">${t("Warnings")}${r ? ` · ${t(LEVEL[r.level] ?? "High risk")}` : ""}</h2>
    ${r ? `<p class="fact">${t("Up {0}% in 20 trading days. Danger {1} of 100.", r.up20, r.danger)}</p>` : ""}
    ${list.map((w) => `<p class="fact">⚠ ${esc(w)}</p>`).join("")}`;
}

/* ---------- a share in more detail ---------- */
const companies = new Map();
/** Company figures, asked for once a share and kept. */
function companyFacts(s) {
  if (!companies.has(s)) {
    companies.set(s, null);
    api(`stock_facts?symbol=eq.${encodeURIComponent(s)}&select=at,body`).then((r) => { companies.set(s, r?.[0] ?? false); if (open === s) redrawStock(); }, () => companies.delete(s));
  }
  return companies.get(s);
}
function companyBlock(s) {
  const f = companyFacts(s);
  if (!f) return "";
  const b = f.body ?? {}, cr = (v) => (v == null ? null : t("{0} Cr", num(v / 1e7, 0))), of = (v) => (v == null ? null : pct(v * 100)), n = (v, d) => (v == null ? null : num(v, d));
  const items = [["Market value", cr(b.marketCap)], ["Price to earnings", n(b.trailingPE, 1)], ["Expected price to earnings", n(b.forwardPE, 1)], ["Price to book", n(b.priceToBook, 2)],
    ["Profit per share", n(b.trailingEps, 2)], ["Dividend a year", b.dividendYield == null ? null : `${num(b.dividendYield)}%`], ["Return on owners' money", of(b.returnOnEquity)], ["Profit on sales", of(b.profitMargins)],
    ["Sales growth", of(b.revenueGrowth)], ["Profit growth", of(b.earningsGrowth)], ["Debt to owners' money", b.debtToEquity == null ? null : `${num(b.debtToEquity, 0)}%`], ["Cash held", cr(b.totalCash)], ["Debt", cr(b.totalDebt)],
    ["Held by insiders", of(b.heldPercentInsiders)], ["Held by institutions", of(b.heldPercentInstitutions)]].filter(([, v]) => v != null);
  const results = b.results?.length
    ? `<h2>${t("Quarterly results")}</h2><div class="scroll"><table><tr><th></th>${b.quarters.map((q) => `<th>${esc(q)}</th>`).join("")}</tr>${b.results.map(([label, v]) => `<tr><td>${esc(label)}</td>${v.map((x) => `<td>${x == null ? "–" : label === "Profit per share" ? num(x) : num(x / 1e7, 0)}</td>`).join("")}</tr>`).join("")}</table></div><p class="mute" style="font-size:12px">${t("In crore rupees, except per share.")}</p>` : "";
  return `${items.length || b.about ? `<h2>${t("The company")}</h2>` : ""}${b.about ? `<details class="fold"><summary>${t("What it does")}</summary><p>${esc(b.about)}${b.about.length >= 700 ? "…" : ""}</p></details>` : ""}
    <div class="facts">${items.map(([k, v]) => `<div><span>${t(k)}</span><b>${v}</b></div>`).join("")}</div>${results}
    ${items.length ? `<p class="mute gap" style="font-size:12px">${t("Company figures from Yahoo Finance, collected {0}. Check the company's own filings before relying on one.", ago(f.at))}</p>` : ""}`;
}
/** What the daily closes say about how it has moved. Descriptions of the past, not forecasts. */
function trendBlock(all) {
  if (all.length < 20) return "";
  const close = all.map((r) => r[1]), last = close.at(-1);
  const since = (n) => (close.length > n ? (last / close.at(-1 - n) - 1) * 100 : null);
  const average = (n) => (close.length >= n ? close.slice(-n).reduce((a, v) => a + v, 0) / n : null);
  const moves = close.slice(-15).map((v, i, a) => v - a[i - 1]).slice(1);
  const up = moves.reduce((a, m) => a + Math.max(m, 0), 0), down = moves.reduce((a, m) => a + Math.max(-m, 0), 0), rsi = up + down ? (up / (up + down)) * 100 : 50;
  const cells = [["1 week", since(5)], ["3 months", since(63)], ["3 years", since(756)]].map(([k, v]) => [t(k), pct(v), cls(v)]);
  for (const n of [50, 200]) { const a = average(n); cells.push([t("{0} day average", n), a == null ? "–" : rs(a, 2), a == null ? "" : cls(last - a)]); }
  cells.push([word("rsi", t("RSI, 14 days")), num(rsi, 0), ""]);
  return `<h2>${t("How it has moved")}</h2><div class="facts">${cells.map(([k, v, c]) => `<div><span>${k}</span><b class="${c}">${v}</b></div>`).join("")}</div>`;
}

/* ---------- the risky list ---------- */
function riskyScreen() {
  const r = data?.risky;
  if (!r?.stocks?.length) return `<p class="empty">${t("No list yet. Your computer sends it.")}</p>`;
  return `<p class="mute gap" style="font-size:13px">${t("Shares up 30% or more in 20 trading days, prices of {0}. A sharp rise does not prove manipulation.", esc(r.asOf))}</p>
    <div>${r.stocks.map((x) => row(x.symbol, esc(x.flags.slice(0, 2).join("; ") || x.name), `<span class="${x.level === "high" ? "" : "neg"}">${t(LEVEL[x.level] ?? "High risk")}</span>`, `+${x.up20}% · ${rs(x.price, 2)}`)).join("")}</div>
    <p class="mute gap" style="font-size:12.5px">${t("A share marked Avoid may not be possible to sell when you want to.")}</p>`;
}

/* ---------- the track record ---------- */
let calls = null, callsAt = 0;
function loadCalls() {
  if (Date.now() - callsAt < 300000) return;
  callsAt = Date.now();
  api("paper_calls?select=symbol,dir,at,price,later&order=at.desc&limit=600").then((r) => { calls = r; if (tab === "ideas") render(); }, () => { callsAt = 0; });
}
/** News calls are judged by day, since calls made on one day tend to be right or wrong together. */
function newsScore() {
  const days = new Map();
  for (const c of calls ?? []) {
    if (c.later == null || !(Number(c.price) > 0) || Number(c.later) === Number(c.price) || c.symbol.startsWith("US:")) continue;
    const d = days.get(c.at.slice(0, 10)) ?? [0, 0];
    d[0] += Math.sign(c.later - c.price) === c.dir ? 1 : 0;
    d[1]++;
    days.set(c.at.slice(0, 10), d);
  }
  const rates = [...days.values()].map(([r, n]) => r / n), count = [...days.values()].reduce((s, d) => s + d[1], 0);
  const mean = rates.reduce((a, b) => a + b, 0) / (rates.length || 1);
  const se = rates.length > 1 ? Math.sqrt(rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1) / rates.length) : 1;
  return { calls: count, days: rates.length, mean: mean * 100, verdict: count < 300 || rates.length < 30 ? "testing" : mean - 2 * se > 0.5 ? "pass" : "fail" };
}
const BOTS = { stocks: "Momentum stock picker", mix: "Stocks, gold and cash mix", lowloss: "Low-loss mix", highwin: "Small-gain seller", split: "Four-day split picker", model: "Weekly GPU model" };
const VERDICT = { pass: ["Passed", "pos"], fail: ["Failed", "neg"], testing: ["Testing", "mute"] };
function recordScreen() {
  loadCalls();
  const sessions = (data?.overview?.sessions ?? []).filter((s) => s.score);
  const line = (title, sub, right, verdict) => `<div class="row"><span><b>${title}</b><small>${sub}</small></span><span class="r"><b>${right}</b><small class="${VERDICT[verdict][1]}">${t(VERDICT[verdict][0])}</small></span></div>`;
  const n = newsScore();
  return `<p class="mute gap" style="font-size:13px">${t("Before real money, a strategy needs 6 months of practice trading, to be ahead of the Nifty after charges, and never more than 15% below its best.")}</p>
    <h2>${t("Strategies on practice money")}</h2>${list(sessions.map((s) => line(esc(BOTS[s.name] ? t(BOTS[s.name]) : t("Strategy test: {0}", s.name)), `${t("Nifty")} ${pct(s.nifty)} · ${t("worst drop {0}%", num(s.worst, 1))}<br>${esc(s.score.why)}`, `<span class="${cls(s.ret)}">${pct(s.ret)}</span>`, s.score.verdict)), t("Nothing sent yet."))}
    <h2>${t("Are the news calls right?")}</h2>${calls === null ? '<div class="skel"></div>' : line(t("{0} calls checked against a later close", n.calls), t("A coin gets 50%. Judged after 300 calls over 30 days; {0} days so far.", n.days), n.calls ? `${Math.round(n.mean)}%` : "–", n.verdict)}`;
}

/* ---------- the lessons ---------- */
let level = "";
const opened = new Set();
const doneLessons = () => { try { return JSON.parse(localStorage.getItem("lessons")) ?? []; } catch { return []; } };
function learnScreen() {
  const all = data?.learn?.lessons;
  if (!all?.length) return `<p class="empty">${t("No lessons yet. Your computer sends them.")}</p>`;
  const levels = [...new Set(all.map((l) => l.level))], now = levels.includes(level) ? level : levels[0], done = doneLessons();
  const part = (label, v) => (v ? `<p><b>${t(label)}</b> ${esc(v)}</p>` : "");
  return `<p class="mute gap" style="font-size:13px">${t("{0} of {1} lessons understood", done.filter((id) => all.some((l) => l.id === id)).length, all.length)}</p>
    <div class="chips">${levels.map((v) => `<button class="chip ${v === now ? "on" : ""}" data-level="${esc(v)}">${esc(v)}</button>`).join("")}</div>
    ${all.filter((l) => l.level === now).map((l) => `<details class="fold" data-lesson="${esc(l.id)}" ${opened.has(l.id) ? "open" : ""}><summary>${done.includes(l.id) ? "✓ " : ""}${esc(l.title)}</summary><p>${esc(l.what)}</p>${part("How it works:", l.how)}${part("Example:", l.example)}${part("What we measured:", l.found)}${part("Common mistake:", l.mistake)}${l.ask ? `<details><summary>${t("Check yourself:")} ${esc(l.ask[0])}</summary><p>${esc(l.ask[1])}</p></details>` : ""}<button class="chip gap ${done.includes(l.id) ? "on" : ""}" data-done="${esc(l.id)}">${t("I have understood this")}</button></details>`).join("")}`;
}
function toggleDone(id) {
  const done = doneLessons();
  localStorage.setItem("lessons", JSON.stringify(done.includes(id) ? done.filter((x) => x !== id) : [...done, id]));
}

/* ---------- past headlines ---------- */
let past = "", pastRows = null, pastAsked = 0;
function pastList() {
  if (pastRows === null) return "";
  if (pastRows === false) return `<p class="empty">${t("The search did not answer. Type again to retry.")}</p>`;
  return list(pastRows.map((r) => link(r.url, `<small>${esc(r.publisher)} · ${shortDay(r.at)}</small><b>${esc(r.title)}</b>`)), t("No headline found."));
}
/** Asks once typing pauses, and only the newest question's answer is shown. */
function searchPast(text) {
  past = text;
  const mine = ++pastAsked;
  setTimeout(async () => {
    if (mine !== pastAsked) return;
    const wanted = text.replace(/[*%_(),"\\]/g, " ").trim();
    let rows = null;
    if (wanted.length >= 3) {
      try { rows = await api(`news_archive?select=at,publisher,title,url&title=ilike.${encodeURIComponent(`*${wanted}*`)}&order=at.desc&limit=40`); }
      catch { rows = false; }
    }
    if (mine !== pastAsked) return;
    pastRows = rows;
    const box = $("#past-rows");
    if (box) box.innerHTML = pastList();
  }, 350);
}
