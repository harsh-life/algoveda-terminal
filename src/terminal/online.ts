// Functions that need the internet. Every one names its source and time, and fails loudly rather than
// showing stand in figures.
import { bars, companyNames, nseSymbol } from "./market.js";
import { col, f, fileSymbol, need, p, table, text, type Block, type Column, type Fn } from "./kit.js";
import { callTool, listTools, servers } from "../sources/mcp.js";
import { expectedRatio, type Action } from "./check.js";
import { amfiSchemes, coins, disasters, fearGreed, feedGroup, fiiDii, fxHistory, gdelt, googleNews, nseFilings, quakes, treasuryYields, worldBank, yahooChart } from "../sources/open.js";

const NSE = "NSE MCP (official), for information only";
type Obj = Record<string, unknown>;

export interface Quote {
  updatedAt: string;
  stock: { symbol: string; series: string; openPrice: number; highPrice: number; lowPrice: number; preClosePrice: number; lastTradedPrice: number; change: number; perChange: number; volume: number; value: number; fiftyTwoWeekHigh: number; fiftyTwoWeekLow: number; perChange30d: number; latestTimestamp: string };
}

export async function liveQuote(symbol: string): Promise<Quote> {
  const q = await callTool<Quote>("nse-live", "cm_get_stock_quote", { symbol: nseSymbol(symbol) }, 60);
  if (!q?.stock?.lastTradedPrice) throw new Error(`NSE has no live quote for ${nseSymbol(symbol)}`);
  return q;
}

export function quoteBlock({ stock: s }: Quote): Block {
  return { type: "stats", items: [
    { label: "NSE last", value: f(s.lastTradedPrice), note: `${p(s.perChange)} on the day, at ${s.latestTimestamp} IST`, tone: s.perChange },
    { label: "Day range", value: `${f(s.lowPrice)} to ${f(s.highPrice)}`, note: `opened ${f(s.openPrice)}, was ${f(s.preClosePrice)}` },
    { label: "Volume today", value: s.volume.toLocaleString("en-IN"), note: `value ${f(s.value, 1)} cr` },
    { label: "52 week range", value: `${f(s.fiftyTwoWeekLow, 0)} to ${f(s.fiftyTwoWeekHigh, 0)}`, note: `30 days ${p(s.perChange30d)}` },
  ] };
}

/** Turns any tool answer into tables and figures, so that every MCP tool can be shown. */
export function show(value: unknown, title = "", depth = 0): Block[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    if (!value.length) return [text(`${title || "Answer"}: nothing returned`)];
    if (typeof value[0] !== "object") return [text(`${title ? title + ": " : ""}${value.join(", ")}`)];
    const rows = value.slice(0, 200) as Obj[];
    const keys = Object.keys(rows[0]).filter((k) => typeof rows[0][k] !== "object").slice(0, 10);
    const columns: Column[] = keys.map((k) => col(k, k, /^symbol$/i.test(k) ? "sym" : typeof rows[0][k] === "number" ? "num" : "text"));
    return [table(columns, rows.map((r) => ({ ...r, ...(typeof r.symbol === "string" ? { symbol: fileSymbol(r.symbol) } : {}) })), title || undefined)];
  }
  if (typeof value !== "object") return [text(`${title ? title + ": " : ""}${String(value)}`)];
  const entries = Object.entries(value as Obj);
  const plain = entries.filter(([, v]) => v !== null && typeof v !== "object");
  const long = plain.filter(([, v]) => String(v).length > 40);
  const stats = plain.filter((e) => !long.includes(e));
  const out: Block[] = [];
  if (title && stats.length) out.push(text(title));
  if (stats.length) out.push({ type: "stats", items: stats.map(([k, v]) => ({ label: k, value: typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : String(v) })) });
  out.push(...long.map(([k, v]) => text(`${k}: ${String(v)}`)));
  if (depth < 3) for (const [k, v] of entries) if (v && typeof v === "object") out.push(...show(v, title ? `${title} / ${k}` : k, depth + 1));
  return out;
}

/** "symbol=TCS days=60" or, for one value with spaces, indexName="Nifty Bank". */
export function toolArgs(words: string[], schema: { properties?: Record<string, { type?: string }>; required?: string[] } = {}): Obj {
  const out: Obj = {};
  for (const m of words.join(" ").matchAll(/(\w+)=("[^"]*"|\[[^\]]*\]|\S+)/g)) {
    const [, key, raw] = m;
    const type = schema.properties?.[key]?.type;
    const value = raw.replace(/^"|"$/g, "");
    if (type === "array") out[key] = value.replace(/^\[|\]$/g, "").split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
    else out[key] = (type === "integer" || type === "number") && value !== "" && Number.isFinite(Number(value)) ? Number(value) : value;
  }
  // These servers want every text parameter present, empty meaning "the default".
  for (const key of schema.required ?? []) if (!(key in out) && schema.properties?.[key]?.type === "string") out[key] = "";
  return out;
}

export function parseAlerts(input: string) {
  return [...input.toUpperCase().matchAll(/([A-Z][A-Z0-9_&-]*)\s*(>=|<=|>|<)\s*(\d+(?:\.\d+)?)/g)].slice(0, 20).map((m) => ({ symbol: m[1], op: m[2], level: Number(m[3]) }));
}

const COUNTRIES = ["IND", "USA", "CHN", "JPN", "DEU", "GBR"];
const MACRO: [string, string][] = [
  ["NY.GDP.MKTP.KD.ZG", "GDP growth %"],
  ["FP.CPI.TOTL.ZG", "Inflation %"],
  ["SL.UEM.TOTL.ZS", "Unemployment %"],
  ["BN.CAB.XOKA.GD.ZS", "Current account, % of GDP"],
  ["GC.DOD.TOTL.GD.ZS", "Central government debt, % of GDP"],
];

const filingsFor = <T extends { company: string }>(list: T[], symbol?: string) => {
  if (!symbol) return list;
  const norm = (s: string) => s.toLowerCase().replace(/\b(limited|ltd)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
  const name = companyNames()[symbol];
  if (!name) throw new Error(`No company name known for ${symbol}. Run the Get headlines task once.`);
  return list.filter((x) => norm(x.company) === norm(name));
};

export const ONLINE: Fn[] = [
  {
    code: "Q", aliases: ["LIVE"], usage: "TCS Q", help: "Live quote from NSE, delayed 1 to 3 minutes", symbol: true,
    run: async ({ symbol }) => {
      const s = need(symbol);
      const q = await liveQuote(s);
      const local = bars(s, 1)?.[0];
      return { title: `${s} quote`, symbol: s, asOf: `${q.stock.latestTimestamp} IST`, source: NSE, refresh: 60, blocks: [quoteBlock(q),
        ...(local ? [text(`Newest price stored on this computer: ${f(local.c)} on ${local.t}.`)] : [])] };
    },
  },
  {
    code: "MON", usage: "MON", help: "Live NSE indices, biggest movers in the Nifty",
    run: async () => {
      const [idx, mv] = await Promise.all([
        callTool<{ nseTimestamp: string; indices: Record<string, { indexName: string; last: number; percChange: number; open: number; high: number; low: number }[]> }>("nse-live", "cm_get_live_indices", { group: "", nameFilter: "" }),
        callTool<{ gainers: Obj[]; losers: Obj[] }>("nse-live", "nse_get_market_movers", { indexName: "NIFTY", limit: 10 }),
      ]);
      const cols = [col("indexName", "Index", "text"), col("last", "Last"), col("percChange", "Day", "pct"), col("open", "Open"), col("high", "High"), col("low", "Low")];
      const movers = [col("symbol", "Stock", "sym"), col("ltp", "Last"), col("perChange", "Day", "pct"), col("turnover", "Turnover", "text")];
      const tidy = (list: Obj[]) => list.map((r) => ({ ...r, symbol: fileSymbol(String(r.symbol)) }));
      return { title: "Market monitor", asOf: `${idx.nseTimestamp} IST`, source: NSE, refresh: 60, blocks: [
        table(movers, tidy(mv.gainers), "Nifty risers"), table(movers, tidy(mv.losers), "Nifty fallers"),
        ...["broad", "sectoral"].flatMap((g) => (idx.indices[g] ? [table(cols, idx.indices[g], `${g} indices`)] : [])),
      ] };
    },
  },
  {
    code: "MOOD", usage: "MOOD", help: "Breadth, India VIX and Nifty valuation, from NSE",
    run: async () => {
      type Breadth = { up: number; down: number; up_pct: number; reading: string };
      type Ratio = { current: number; median: number; min: number; max: number; percentile: number };
      const [mood, val] = await Promise.all([
        callTool<{ date: string; benchmarks: Record<string, { close: number; change_pct: number }>; index_breadth: Breadth; stock_breadth: Breadth; india_vix?: { level: number; change_1d_pct: number; vs_1m_ago?: { change_pct: number } } }>("nse-eod", "get_market_mood", { date: "" }, 900),
        callTool<{ pe: Ratio; pb: Ratio; div_yield_pct: Ratio }>("nse-eod", "get_index_valuation", { indexName: "Nifty 50", months: 12, date: "" }, 900),
      ]);
      const breadth = (label: string, b: Breadth) => ({ label, value: `${b.up} up, ${b.down} down`, note: `${b.reading}, ${b.up_pct}% rose`, tone: b.up_pct - 50 });
      const vix = mood.india_vix;
      return { title: "Market mood", asOf: mood.date, source: NSE, blocks: [
        { type: "stats", items: [
          breadth("Stocks", mood.stock_breadth), breadth("Indices", mood.index_breadth),
          ...(vix ? [{ label: "India VIX", value: f(vix.level), note: `${p(vix.change_1d_pct)} on the day, ${p(vix.vs_1m_ago?.change_pct ?? NaN)} in a month` }] : []),
        ] },
        table([col("name", "Benchmark", "text"), col("close", "Close"), col("change_pct", "Day", "pct")], Object.entries(mood.benchmarks).map(([name, v]) => ({ name, ...v }))),
        table([col("name", "Nifty 50, past year", "text"), col("current", "Now"), col("median", "Median"), col("min", "Lowest"), col("max", "Highest"), col("percentile", "Days below now, %")],
          [{ name: "Price to earnings", ...val.pe }, { name: "Price to book", ...val.pb }, { name: "Dividend yield %", ...val.div_yield_pct }]),
      ] };
    },
  },
  {
    code: "VAL", usage: "VAL Nifty Bank", help: "P/E, P/B and dividend yield of an NSE index against its past year",
    run: async ({ args }) => {
      const indexName = args.join(" ") || "Nifty 50";
      const val = await callTool<{ date?: string }>("nse-eod", "get_index_valuation", { indexName, months: 12, date: "" }, 900);
      return { title: `${indexName} valuation`, asOf: val.date, source: NSE, blocks: show(val) };
    },
  },
  {
    code: "CACT", usage: "INFY CACT", help: "Dividends, splits and bonus issues of one stock, from NSE", symbol: true,
    run: async ({ symbol }) => {
      const s = need(symbol);
      const to = new Date().toISOString().slice(0, 10);
      const r = await callTool<{ actions?: Obj[] }>("nse-eod", "get_corporate_actions", { symbol: nseSymbol(s), fromDate: `${Number(to.slice(0, 4)) - 5}${to.slice(4)}`, toDate: to }, 3600);
      return { title: `${s} corporate actions`, symbol: s, source: NSE, blocks: [
        table([col("exDate", "Ex date", "text"), col("actionType", "Type", "text"), col("purpose", "Purpose", "text")], [...(r.actions ?? [])].reverse()),
      ] };
    },
  },
  {
    code: "CHK", aliases: ["VERIFY"], usage: "SBIN CHK", help: "Check the stored prices against NSE's own figures", symbol: true,
    run: async ({ symbol }) => {
      const s = need(symbol);
      const today = new Date().toISOString().slice(0, 10);
      const [r, ca] = await Promise.all([
        callTool<{ data?: { date: string; close: number }[] }>("nse-eod", "get_stock_history", { symbol: nseSymbol(s), months: 3, endDate: "" }, 900),
        callTool<{ actions?: Action[] }>("nse-eod", "get_corporate_actions", { symbol: nseSymbol(s), fromDate: `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`, toDate: today }, 3600),
      ]);
      const official = r.data ?? [];
      if (!official.length) throw new Error(`NSE returned no history for ${nseSymbol(s)}`);
      const actions = ca.actions ?? [];
      const local = new Map((bars(s, 120) ?? []).map((b) => [b.t, b.c]));
      const both = official.filter((d) => local.has(d.date));
      let adjusted = 0;
      const off = both.flatMap((d) => {
        const stored = local.get(d.date)!;
        if (Math.abs(stored / d.close - 1) <= 0.005) return [];
        const expected = d.close * expectedRatio(d.date, actions, official);
        if (Math.abs(stored / expected - 1) <= 0.01) { adjusted++; return []; }
        return [{ date: d.date, stored, nse: d.close, expected, diff: (stored / expected - 1) * 100 }];
      });
      const newestLocal = [...local.keys()].at(-1) ?? "";
      const missing = official.filter((d) => d.date > newestLocal).length;
      const used = actions.filter((a) => a.exDate > official[0].date);
      return { title: `${s}: stored prices against NSE`, symbol: s, asOf: official.at(-1)!.date, source: NSE, blocks: [
        { type: "stats", items: [
          { label: "Days compared", value: String(both.length) },
          { label: "Unexplained differences", value: String(off.length), tone: off.length ? -1 : 1 },
          { label: "Explained by adjustments", value: String(adjusted), note: "splits, bonus issues and dividends" },
          { label: "Missing here", value: String(missing), note: `stored prices end ${newestLocal || "nowhere"}`, tone: missing ? -1 : 1 },
        ] },
        ...(off.length ? [table([col("date", "Date", "text"), col("stored", "Stored"), col("expected", "Expected"), col("nse", "NSE as traded"), col("diff", "Difference", "pct")], off.reverse())] : []),
        ...(used.length ? [table([col("exDate", "Ex date", "text"), col("purpose", "Action", "text")], used as unknown as Obj[], "Actions taken into account")] : []),
      ] };
    },
  },
  {
    code: "ANN", usage: "ANN  or  INFY ANN", help: "Company announcements filed with NSE", symbol: true,
    run: async ({ symbol }) => {
      const items = filingsFor(await nseFilings("Online_announcements"), symbol).slice(0, 100);
      return { title: symbol ? `${symbol} announcements` : "Latest announcements", symbol, source: "NSE announcements feed", refresh: 300,
        blocks: items.length ? [{ type: "news", items }] : [text("Nothing from this company among the latest filings in the feed.")] };
    },
  },
  {
    code: "SHP", usage: "SHP  or  TCS SHP", help: "Latest shareholding filings: promoter and public share", symbol: true,
    run: async ({ symbol }) => {
      const items = filingsFor(await nseFilings("Shareholding_Pattern"), symbol).slice(0, 80);
      return { title: symbol ? `${symbol} shareholding` : "Shareholding filings", symbol, source: "NSE shareholding feed",
        blocks: items.length ? [text("PR_AND_PRGRP is the promoters' share and PUBLIC_VAL the public's, in per cent."), { type: "news", items }] : [text("No recent shareholding filing from this company in the feed.")] };
    },
  },
  {
    code: "EVTS", aliases: ["CAL"], usage: "EVTS", help: "Coming board meetings and ex dates",
    run: async () => {
      const [meet, act] = await Promise.all([nseFilings("Board_Meetings"), nseFilings("Corporate_action")]);
      return { title: "Events", source: "NSE feeds", blocks: [{ type: "news", title: "Ex dates", items: act.slice(0, 40) }, { type: "news", title: "Board meetings", items: meet.slice(0, 40) }] };
    },
  },
  {
    code: "FII", aliases: ["FLOWS"], usage: "FII", help: "What foreign and Indian institutions bought and sold",
    run: async () => {
      const rows = (await fiiDii()).map((r) => ({ who: r.category, buy: Number(r.buyValue), sell: Number(r.sellValue), net: Number(r.netValue), date: r.date }));
      if (!rows.length) throw new Error("nse-website: no figures returned");
      return { title: "Institutional flows", asOf: rows[0].date, source: "NSE website, cash market, rupees crore", blocks: [
        { type: "stats", items: rows.map((r) => ({ label: `${r.who} net`, value: `${r.net > 0 ? "+" : ""}${r.net.toLocaleString("en-IN")} cr`, tone: r.net })) },
        table([col("who", "Who", "text"), col("buy", "Bought, cr"), col("sell", "Sold, cr"), col("net", "Net, cr")], rows),
      ] };
    },
  },
  {
    code: "WN", aliases: ["WORLD"], usage: "WN  or  WN oil prices", help: "World news, or a search of world news by words",
    run: async ({ args }) => {
      if (args.length) {
        const words = args.join(" ");
        let from = "GDELT, last 3 days", note = "";
        const items = await gdelt(words).catch(async (e: Error) => {
          from = "Google News, last 14 days";
          note = `GDELT did not answer, so these are from Google News. ${e.message}`;
          return googleNews(words);
        });
        return { title: `World news: ${words}`, source: from, blocks: [...(note ? [text(note)] : []), items.length ? { type: "news", items } : text("Nothing found.")] };
      }
      const [news, big, alerts] = await Promise.all([feedGroup("world"), quakes().catch(() => []), disasters().catch(() => [])]);
      return { title: "World news", source: "public RSS feeds, USGS, GDACS", refresh: 300, blocks: [
        ...(news.failed.length ? [text(`Did not answer: ${news.failed.join(", ")}`)] : []),
        ...(big.length ? [{ type: "news" as const, title: "Earthquakes of magnitude 6 and over this week", items: big.map((q) => ({ at: new Date(q.time).toISOString(), source: "USGS", title: `M${q.mag.toFixed(1)} ${q.place}`, link: q.url })) }] : []),
        ...(alerts.length ? [{ type: "news" as const, title: "Disaster alerts", items: alerts }] : []),
        { type: "news", title: "Headlines", items: news.items.slice(0, 80) },
      ] };
    },
  },
  {
    code: "REG", aliases: ["GOV"], usage: "REG", help: "Releases from the RBI, SEBI, government and US Federal Reserve",
    run: async () => {
      const news = await feedGroup("official");
      return { title: "Official releases", source: "the bodies' own RSS feeds", refresh: 600, blocks: [
        ...(news.failed.length ? [text(`Did not answer: ${news.failed.join(", ")}`)] : []),
        { type: "news", items: news.items.slice(0, 80) },
      ] };
    },
  },
  {
    code: "FX", usage: "FX", help: "Rupee against major currencies, ECB reference rates",
    run: async () => {
      const { rates } = await fxHistory(380);
      const days = Object.keys(rates).sort();
      const inr = (d: string, c: string) => (c === "USD" ? rates[d].INR : rates[d].INR / rates[d][c]);
      const last = days.at(-1)!;
      const change = (c: string, back: number) => (days.length > back ? (inr(last, c) / inr(days[days.length - 1 - back], c) - 1) * 100 : NaN);
      const rows = ["USD", ...Object.keys(rates[last]).filter((c) => c !== "INR")].map((c) => ({ pair: `${c}/INR`, rate: inr(last, c), day: change(c, 1), month: change(c, 21), year: change(c, 250) }));
      return { title: "Currencies", asOf: last, source: "Frankfurter (European Central Bank), rupees per one unit", blocks: [
        table([col("pair", "Pair", "text"), col("rate", "Rate"), col("day", "Day", "pct"), col("month", "1 month", "pct"), col("year", "1 year", "pct")], rows),
        { type: "line", title: "USD/INR", points: days.map((t) => ({ t, v: rates[t].INR })) },
      ] };
    },
  },
  {
    code: "ECO", aliases: ["ECST"], usage: "ECO", help: "Growth, inflation and jobs for the large economies",
    run: async () => {
      const data = await Promise.all(MACRO.map(async ([id, label]) => ({ label, values: await worldBank(id, COUNTRIES) })));
      const rows = data.map((d) => ({ label: d.label, ...Object.fromEntries(COUNTRIES.map((c) => { const v = d.values.find((x) => x.countryiso3code === c); return [c, v?.value != null ? `${v.value.toFixed(1)} (${v.date})` : ""]; })) }));
      return { title: "Economies", source: "World Bank, newest yearly figure with its year", blocks: [table([col("label", "Measure", "text"), ...COUNTRIES.map((c) => col(c, c, "text"))], rows)] };
    },
  },
  {
    code: "MF", usage: "MF parag parikh flexi", help: "Mutual fund NAVs by name, from AMFI",
    run: async ({ args }) => {
      if (!args.length) return { title: "Mutual funds", source: "AMFI", blocks: [text("Type words from the scheme name, for example MF nifty index direct growth")] };
      const words = args.map((a) => a.toLowerCase());
      const hits = (await amfiSchemes()).filter((s) => { const full = `${s.name} ${s.plan} ${s.option}`.toLowerCase(); return words.every((w) => full.includes(w)); });
      return { title: `Funds: ${args.join(" ")}`, source: "AMFI daily NAV file", blocks: [
        text(`${hits.length} schemes match${hits.length > 100 ? ", showing 100" : ""}.`),
        table([col("name", "Scheme", "text"), col("plan", "Plan", "text"), col("option", "Option", "text"), col("nav", "NAV"), col("date", "Date", "text")], hits.slice(0, 100) as unknown as Obj[]),
      ] };
    },
  },
  {
    code: "CRYPTO", aliases: ["XBT"], usage: "CRYPTO", help: "Largest crypto coins in rupees",
    run: async () => {
      const rows = (await coins()).map((c) => ({ name: c.name, price: c.current_price, day: c.price_change_percentage_24h, cap: c.market_cap / 1e7, volume: c.total_volume / 1e7 }));
      const mood = (await fearGreed().catch(() => null))?.data[0];
      return { title: "Crypto", source: "CoinGecko and alternative.me", refresh: 120, blocks: [
        ...(mood ? [{ type: "stats" as const, items: [{ label: "Fear and greed", value: mood.value, note: `${mood.value_classification}, out of 100` }] }] : []),table([col("name", "Coin", "text"), col("price", "Price, Rs"), col("day", "24 hours", "pct"), col("cap", "Market value, cr", "int"), col("volume", "24h volume, cr", "int")], rows)] };
    },
  },
  {
    code: "GIP", usage: "TCS GIP", help: "Today's price through the day, in five minute steps", symbol: true,
    run: async ({ symbol }) => {
      const s = need(symbol);
      const c = await yahooChart(`${nseSymbol(s)}.NS`, "1d", "5m", 60);
      if (c.points.length < 2) throw new Error(`No trades yet today for ${s}`);
      const ist = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 16).replace("T", " ");
      return { title: `${s} intraday`, symbol: s, asOf: `${ist(c.time)} IST`, source: "Yahoo Finance, unofficial, may be delayed", refresh: 60, blocks: [
        { type: "line", points: c.points.map((x) => ({ t: ist(x.time), v: x.close })) },
        { type: "line", title: "Volume", points: c.points.map((x) => ({ t: ist(x.time), v: x.volume })), unit: "shares" },
      ] };
    },
  },
  {
    code: "YC", aliases: ["GC"], usage: "YC", help: "US government bond yields by maturity, and the 10 year less 2 year gap",
    run: async () => {
      const { maturities, days } = await treasuryYields();
      const [now, week, month] = [days[0], days[5] ?? days.at(-1)!, days[21] ?? days.at(-1)!];
      const rows = maturities.filter((m) => Number.isFinite(now.yields[m])).map((m) => ({ m, now: now.yields[m], week: week.yields[m], month: month.yields[m], move: Math.round((now.yields[m] - month.yields[m]) * 100) }));
      return { title: "US yield curve", asOf: now.date, source: "US Treasury, per cent a year", blocks: [
        table([col("m", "Maturity", "text"), col("now", "Now"), col("week", "A week ago"), col("month", "A month ago"), col("move", "Month move, bps", "int")], rows),
        { type: "line", title: "10 year less 2 year", points: [...days].reverse().map((d) => ({ t: d.date, v: Math.round((d.yields["10 Yr"] - d.yields["2 Yr"]) * 100) / 100 })).filter((x) => Number.isFinite(x.v)) },
      ] };
    },
  },
  {
    code: "ALRT", aliases: ["ALERT"], usage: "ALRT TCS > 4000", help: "Price alerts, checked every minute while the panel is open",
    run: async ({ args }) => {
      const rules = parseAlerts(args.join(" "));
      if (!rules.length) return { title: "Price alerts", source: "terminal", blocks: [text("Set alerts like ALRT TCS > 4000 INFY < 1500. ALRT alone shows them, ALRT CLEAR removes them. They are checked only while this panel is open.")] };
      const rows = await Promise.all(rules.map(async ({ symbol, op, level }) => {
        let last = NaN, from = "";
        try { const q = await liveQuote(symbol); last = q.stock.lastTradedPrice; from = `NSE ${q.stock.latestTimestamp.slice(11, 16)}`; }
        catch { const b = bars(fileSymbol(symbol), 1)?.[0]; last = b?.c ?? NaN; from = b ? `stored close ${b.t}` : "no price"; }
        const hit = op === ">" ? last > level : op === "<" ? last < level : op === ">=" ? last >= level : last <= level;
        return { symbol: fileSymbol(symbol), rule: `${op} ${level}`, last, state: hit && !from.startsWith("stored") ? "REACHED" : hit ? "reached on stored price" : "waiting", from };
      }));
      return { title: "Price alerts", source: NSE, refresh: 60, alerts: rows.filter((r) => r.state === "REACHED").map((r) => `${r.symbol} ${r.rule}, now ${r.last}`), blocks: [
        table([col("symbol", "Stock", "sym"), col("rule", "Alert when", "text"), col("last", "Last"), col("state", "State", "text"), col("from", "Price from", "text")], rows),
      ] };
    },
  },
  {
    code: "MCP", usage: "MCP nse-eod get_volatility symbol=TCS days=60", help: "Every connected MCP server and tool, run by name",
    run: async ({ args }) => {
      const [name, tool, ...rest] = args;
      if (!name) return { title: "MCP servers", source: "config/mcp.json", blocks: [
        table([col("name", "Server", "text"), col("about", "What it gives", "text")], servers() as unknown as Obj[]),
        text("MCP <server> lists its tools. MCP <server> <tool> name=value runs one. Only tools that read can be run."),
      ] };
      const server = name.toLowerCase();
      const tools = await listTools(server);
      if (!tool) return { title: `${server} tools`, source: server, blocks: [table([col("name", "Tool", "text"), col("args", "Takes", "text"), col("about", "What it does", "text")],
        tools.map((t) => ({ name: t.name, args: Object.keys(t.inputSchema?.properties ?? {}).join(", "), about: (t.description ?? "").replace(/\s+/g, " ").slice(0, 160) })))] };
      const found = tools.find((t) => t.name.toLowerCase() === tool.toLowerCase());
      if (!found) throw new Error(`${server} has no read only tool called ${tool}`);
      const answer = await callTool(server, found.name, toolArgs(rest, found.inputSchema));
      return { title: `${server}: ${found.name}`, source: server.startsWith("nse-") ? NSE : server, blocks: show(answer) };
    },
  },
];
