// Company accounts, futures positioning, bonds and currencies in more depth. All from free sources.
import fs from "node:fs";
import { bars, nseSymbol } from "./market.js";
import { col, f, fileSymbol, need, p, table, text, type Block, type Column, type Fn } from "./kit.js";
import { getJson } from "../sources/http.js";
import { fred } from "../sources/open.js";
import { derivatives, participantOi, type Contract } from "../sources/nsefiles.js";

/* ---------- company accounts ---------- */
const ITEMS = {
  income: [["OperatingRevenue", "Sales"], ["GrossProfit", "Gross profit"], ["NormalizedEBITDA", "Profit before interest, tax and wear"], ["EBIT", "Profit before interest and tax"], ["InterestExpense", "Interest paid"], ["PretaxIncome", "Profit before tax"], ["NetIncome", "Net profit"]],
  balance: [["TotalAssets", "Total assets"], ["StockholdersEquity", "Shareholders' money"], ["TotalDebt", "Debt"], ["CashAndCashEquivalents", "Cash"], ["CurrentAssets", "Due to come in within a year"], ["CurrentLiabilities", "Due to be paid within a year"], ["AccountsReceivable", "Owed by customers"], ["Inventory", "Unsold stock"], ["OrdinarySharesNumber", "Shares, crore"]],
  cash: [["OperatingCashFlow", "Cash from the business"], ["CapitalExpenditure", "Spent on plant and equipment"], ["FreeCashFlow", "Cash left over"], ["CashDividendsPaid", "Dividends paid"]],
} as const;

export type Year = { date: string; currency: string } & Record<string, number | string>;

/** Yahoo's list, one entry to a figure, turned into one record to a period, oldest first. */
export function periods(result: Record<string, unknown>[], kind: "annual" | "quarterly"): Year[] {
  const by = new Map<string, Year>();
  for (const series of result) {
    const type = (series.meta as { type: string[] }).type[0];
    if (!type.startsWith(kind)) continue;
    for (const x of (series[type] ?? []) as ({ asOfDate: string; currencyCode?: string; reportedValue: { raw: number } } | null)[]) {
      if (!x) continue;
      const row = by.get(x.asOfDate) ?? by.set(x.asOfDate, { date: x.asOfDate, currency: x.currencyCode ?? "INR" }).get(x.asOfDate)!;
      row[type.slice(kind.length)] = x.reportedValue.raw;
    }
  }
  return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

const n = (y: Year | undefined, key: string) => (y && typeof y[key] === "number" ? (y[key] as number) : NaN);
const growth = (now: number, then: number) => (then > 0 ? (now / then - 1) * 100 : NaN);

/** Things in the accounts worth a second look. Lenders are left out: their cash and debt mean something else. */
export function accountFlags(years: Year[]): string[] {
  const now = years.at(-1), before = years.at(-2);
  if (!now || !Number.isFinite(n(now, "CurrentAssets"))) return [];
  const sales = growth(n(now, "OperatingRevenue"), n(before, "OperatingRevenue"));
  const out: string[] = [];
  if (n(now, "NetIncome") > 0 && n(now, "OperatingCashFlow") < 0) out.push("Reports a profit, but the business lost cash.");
  if (n(now, "StockholdersEquity") < 0) out.push("Owes more than it owns.");
  if (n(now, "EBIT") / n(now, "InterestExpense") < 2) out.push("Profit covers interest less than twice.");
  if (growth(n(now, "TotalDebt"), n(before, "TotalDebt")) > sales + 20) out.push("Debt is growing much faster than sales.");
  if (growth(n(now, "AccountsReceivable"), n(before, "AccountsReceivable")) > sales + 20) out.push("Money owed by customers is growing much faster than sales.");
  if (growth(n(now, "OrdinarySharesNumber"), n(before, "OrdinarySharesNumber")) > 5) out.push("Many new shares issued (check it was not a bonus or split).");
  return out;
}

async function accounts(symbol: string): Promise<Record<string, unknown>[]> {
  const keys = Object.values(ITEMS).flat().flatMap(([k]) => [`annual${k}`, `quarterly${k}`]).join(",");
  const url = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}.NS?type=${keys}&period1=1420000000&period2=${Math.floor(Date.now() / 1000)}`;
  const r = await getJson<{ timeseries: { result: Record<string, unknown>[] } }>("yahoo-accounts", url, 12 * 3600);
  return r.timeseries?.result ?? [];
}

const FA: Fn = {
  code: "FA", aliases: ["FIN"], usage: "TCS FA  or  TCS FA QTR", help: "Company accounts: sales, profit, debt, cash, ratios and warning signs", symbol: true,
  run: async ({ symbol, args }) => {
    const s = nseSymbol(need(symbol));
    const quarterly = args.some((a) => a.toUpperCase() === "QTR");
    const result = await accounts(s);
    const years = periods(result, "annual"), quarters = periods(result, "quarterly");
    const show = quarterly ? quarters : years;
    if (!show.length) throw new Error(`No accounts found for ${s}`);
    const rupees = show.at(-1)!.currency === "INR";
    const unit = rupees ? 1e7 : 1e6;
    const unitName = rupees ? "Rs crore" : `${show.at(-1)!.currency} million`;
    const columns: Column[] = [col("item", unitName, "text"), ...show.map((y) => col(y.date, `${quarterly ? "Quarter" : "Year"} to ${y.date}`, "text"))];
    const amount = (v: number, key: string) => (!Number.isFinite(v) ? "" : (v / (key === "OrdinarySharesNumber" ? 1e7 : unit)).toLocaleString("en-IN", { maximumFractionDigits: key === "OrdinarySharesNumber" ? 2 : 0 }));
    const sheet = (title: string, items: readonly (readonly [string, string])[]) =>
      table(columns, items.map(([key, label]) => ({ item: label, ...Object.fromEntries(show.map((y) => [y.date, amount(n(y, key), key)])) })).filter((r) => Object.values(r).slice(1).some(Boolean)), title);
    const pct = (a: number, b: number) => (b > 0 ? p((a / b) * 100, 1).replace("+", "") : "");
    const times = (a: number, b: number) => (b > 0 && Number.isFinite(a) ? (a / b).toFixed(2) : "");
    const back = quarterly ? 4 : 1;
    const ratios: [string, (y: Year, i: number) => string][] = [
      [quarterly ? "Sales growth on the same quarter a year before" : "Sales growth", (y, i) => { const g = growth(n(y, "OperatingRevenue"), n(show[i - back], "OperatingRevenue")); return Number.isFinite(g) ? p(g, 1) : ""; }],
      ["Operating margin", (y) => pct(n(y, "EBIT"), n(y, "OperatingRevenue"))],
      ["Net margin", (y) => pct(n(y, "NetIncome"), n(y, "OperatingRevenue"))],
      ["Return on shareholders' money", (y) => (quarterly ? "" : pct(n(y, "NetIncome"), n(y, "StockholdersEquity")))],
      ["Return on capital used", (y) => (quarterly ? "" : pct(n(y, "EBIT"), n(y, "TotalAssets") - n(y, "CurrentLiabilities")))],
      ["Debt for each rupee of shareholders' money", (y) => times(n(y, "TotalDebt"), n(y, "StockholdersEquity"))],
      ["Due in within a year, for each rupee due out", (y) => times(n(y, "CurrentAssets"), n(y, "CurrentLiabilities"))],
      ["Times profit covers interest", (y) => times(n(y, "EBIT"), n(y, "InterestExpense"))],
      ["Cash from the business for each rupee of profit", (y) => times(n(y, "OperatingCashFlow"), n(y, "NetIncome"))],
    ];
    const close = bars(fileSymbol(s), 1)?.[0]?.c ?? NaN;
    const latest = years.at(-1), shares = n(latest, "OrdinarySharesNumber"), worth = close * shares;
    const lastFour = quarters.slice(-4);
    const fourInARow = lastFour.length === 4 && Date.parse(lastFour[3].date) - Date.parse(lastFour[0].date) < 300 * 864e5;
    const sum = (key: string) => (fourInARow ? lastFour.reduce((a, q) => a + n(q, key), 0) : NaN);
    const profit = Number.isFinite(sum("NetIncome")) ? sum("NetIncome") : n(latest, "NetIncome");
    const value: Block[] = rupees && Number.isFinite(worth) ? [{ type: "stats", items: [
      { label: "Market value", value: `Rs ${Math.round(worth / 1e7).toLocaleString("en-IN")} cr`, note: `stored close ${f(close)}` },
      { label: "Price / earnings", value: profit > 0 ? f(worth / profit, 1) : "loss", note: Number.isFinite(sum("NetIncome")) ? "last four quarters" : `year to ${latest?.date}` },
      { label: "Price / book", value: f(worth / n(latest, "StockholdersEquity"), 2), note: "against shareholders' money" },
      { label: "Price / sales", value: f(worth / n(latest, "OperatingRevenue"), 2), note: `year to ${latest?.date}` },
      { label: "Cash left over / market value", value: pct(n(latest, "FreeCashFlow"), worth) || "n/a" },
    ] }] : [];
    const flags = accountFlags(years);
    return { title: `${s} accounts, ${quarterly ? "quarterly" : "yearly"}`, symbol: fileSymbol(s), asOf: show.at(-1)!.date, source: "Yahoo Finance, unofficial and free: check the company's filing before relying on a figure", blocks: [
      ...value,
      ...flags.map((x) => text(`⚠ ${x}`)),
      ...(!flags.length && Number.isFinite(n(latest, "CurrentAssets")) ? [text("None of the six accounting warning signs in the latest year. That is not a clean bill of health.")] : []),
      table(columns, ratios.map(([label, get]) => ({ item: label, ...Object.fromEntries(show.map((y, i) => [y.date, get(y, i)])) })).filter((r) => Object.values(r).slice(1).some(Boolean)), "Ratios"),
      sheet("Profit and loss", ITEMS.income),
      sheet("What it owns and owes", ITEMS.balance),
      sheet("Cash", ITEMS.cash),
    ] };
  },
};

/* ---------- futures and who holds them ---------- */
/** What a futures price and its open contracts did together. */
export function buildUp(priceChange: number, oiChange: number): string {
  if (!priceChange || !oiChange) return "";
  return oiChange > 0 ? (priceChange > 0 ? "new buyers" : "new sellers") : priceChange > 0 ? "sellers closing" : "buyers closing";
}

function futureRows(list: Contract[]) {
  return list.map((c) => {
    const days = Math.max(1, (Date.parse(c.expiry) - Date.parse(c.date)) / 864e5);
    const price = c.volume ? c.close : c.settle;
    const basis = (price / c.underlying - 1) * 100;
    const chg = c.prev > 0 ? (price / c.prev - 1) * 100 : NaN;
    return { symbol: c.symbol, expiry: c.expiry, price, chg, basis, carry: (basis * 365) / days, oi: c.oi, oichg: c.oiChange, oipct: c.oi - c.oiChange > 0 ? (c.oiChange / (c.oi - c.oiChange)) * 100 : NaN, volume: c.volume, what: buildUp(chg, c.oiChange) };
  });
}
const FUT_COLS: Column[] = [col("symbol", "Name", "sym"), col("expiry", "Expiry", "text"), col("price", "Price"), col("chg", "Day", "pct"), col("basis", "Over share price", "pct"), col("carry", "Same, a year", "pct"), col("oi", "Open contracts", "int"), col("oipct", "Change", "pct"), col("what", "Reading", "text")];

const FUT: Fn = {
  code: "FUT", aliases: ["FUTURES"], usage: "FUT  or  TCS FUT", help: "Futures: price gap to the share, open contracts, and what large players hold", symbol: true,
  run: async ({ symbol }) => {
    const all = await derivatives();
    const date = all[0]?.date;
    const source = "NSE futures and options file, end of day";
    if (symbol) {
      const name = nseSymbol(symbol) === "NIFTY50" ? "NIFTY" : nseSymbol(symbol);
      const mine = all.filter((c) => c.symbol === name && c.kind === "FUT" && c.expiry > c.date).sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
      if (!mine.length) throw new Error(`${name} has no futures on NSE`);
      return { title: `${name} futures`, symbol, asOf: date, source, blocks: [table(FUT_COLS, futureRows(mine)), text("A reading says who opened or closed, not that they are right.")] };
    }
    // the nearest expiry of each name, where most of the trading is
    const near = new Map<string, Contract>();
    for (const c of all) if (c.kind === "FUT" && c.expiry > c.date && (!near.has(c.symbol) || c.expiry < near.get(c.symbol)!.expiry)) near.set(c.symbol, c);
    const rows = futureRows([...near.values()]).filter((r) => r.volume > 500 && Number.isFinite(r.oipct));
    const by = (key: "oipct" | "carry", dir: 1 | -1) => [...rows].sort((a, b) => dir * (b[key] - a[key])).slice(0, 12);
    const names: Record<string, string> = { Client: "Individuals and others", DII: "Indian institutions", FII: "Foreign investors", Pro: "Brokers' own money" };
    const held = await participantOi(1).then((d) => d[0].rows.map((r) => ({ who: names[r.who], long: r.futLong, short: r.futShort, share: (r.futLong / (r.futLong + r.futShort)) * 100, net: r.futLong - r.futShort })), () => []);
    return { title: "Futures", asOf: date, source, blocks: [
      ...(held.length ? [table([col("who", "Who", "text"), col("long", "Index futures bought", "int"), col("short", "Index futures sold", "int"), col("share", "Bought, % of their total"), col("net", "Net", "int")], held, "Index futures held, by type of trader")] : [text("The file of who holds what did not arrive.")]),
      table(FUT_COLS, by("oipct", 1), "Open contracts rising fastest"),
      table(FUT_COLS, by("carry", 1), "Futures furthest above the share"),
      table(FUT_COLS, by("carry", -1), "Futures furthest below the share"),
    ] };
  },
};

/* ---------- bonds ---------- */
/** Yield and sensitivity of a bond paying twice a year, per 100 of face value. */
export function bondMath(coupon: number, years: number, price: number) {
  const flows = Array.from({ length: Math.ceil(years * 2) }, (_, i) => {
    const t = years - (Math.ceil(years * 2) - 1 - i) / 2;
    return { t, amount: coupon / 2 + (i === Math.ceil(years * 2) - 1 ? 100 : 0) };
  });
  const worth = (y: number) => flows.reduce((a, x) => a + x.amount / (1 + y / 2) ** (2 * x.t), 0);
  let low = -0.5, high = 2;
  for (let i = 0; i < 100; i++) { const mid = (low + high) / 2; if (worth(mid) > price) low = mid; else high = mid; }
  const y = (low + high) / 2;
  const duration = flows.reduce((a, x) => a + (x.t * x.amount) / (1 + y / 2) ** (2 * x.t), 0) / worth(y);
  return { yield: y * 100, duration, modified: duration / (1 + y / 2), up: worth(y + 0.01) - price, down: worth(y - 0.01) - price };
}

const TEN_YEAR: [string, string][] = [["INDIRLTLT01STM", "India"], ["DGS10", "United States"], ["IRLTLT01GBM156N", "Britain"], ["IRLTLT01DEM156N", "Germany"], ["IRLTLT01JPM156N", "Japan"]];

const BOND: Fn = {
  code: "BOND", aliases: ["BONDS"], usage: "BOND  or  BOND 7.1 10 98.5", help: "Ten year government yields, and the sums for one bond (coupon, years, price)",
  run: async ({ args }) => {
    const [coupon, years, price] = args.map(Number);
    if (args.length) {
      if (!(coupon >= 0) || !(years > 0 && years <= 50) || !(price > 0)) throw new Error("Give coupon, years left and price per 100, for example BOND 7.1 10 98.5");
      const m = bondMath(coupon, years, price);
      return { title: `${coupon}% bond, ${years} years, at ${price}`, source: "worked out here, coupons twice a year", blocks: [{ type: "stats", items: [
        { label: "Yield to the end", value: `${f(m.yield)}%`, note: "a year, if held to the end and paid in full" },
        { label: "Modified duration", value: f(m.modified), note: "rough % price move for 1% move in yields" },
        { label: "If yields rise 1%", value: f(m.up), note: "price change per 100" },
        { label: "If yields fall 1%", value: p(m.down).replace("%", ""), note: "price change per 100" },
      ] }] };
    }
    const got = await Promise.allSettled(TEN_YEAR.map(([id]) => fred(id, 800)));
    const rows = got.flatMap((r, i) => {
      if (r.status !== "fulfilled" || !r.value.length) return [];
      const d = r.value, last = d.at(-1)!;
      const ago = d.filter((x) => Date.parse(x.t) <= Date.parse(last.t) - 365 * 864e5).at(-1);
      return [{ country: TEN_YEAR[i][1], now: last.v, on: last.t, year: ago ? Math.round((last.v - ago.v) * 100) : NaN }];
    });
    const india = got[0].status === "fulfilled" ? got[0].value : [];
    return { title: "Government bond yields, ten years", source: "FRED (St. Louis Fed); monthly averages except the United States", blocks: [
      table([col("country", "Country", "text"), col("now", "Yield %"), col("year", "Change in a year, bps", "int"), col("on", "As of", "text")], rows),
      ...(india.length ? [{ type: "line" as const, title: "India ten year", points: india }] : []),
      text("Type BOND coupon years price to work out one bond. A rise in yields means a fall in bond prices."),
    ] };
  },
};

/* ---------- currencies ---------- */
const PAIRS: [string, string][] = [["USDINR", "INR=X"], ["EURINR", "EURINR=X"], ["GBPINR", "GBPINR=X"], ["JPYINR", "JPYINR=X"], ["AEDINR", "AEDINR=X"], ["EURUSD", "EURUSD=X"], ["GBPUSD", "GBPUSD=X"], ["USDJPY", "JPY=X"], ["USDCNY", "CNY=X"], ["DOLLAR INDEX", "DX-Y.NYB"]];

async function fxDays(code: string): Promise<{ t: string; v: number }[]> {
  const r = await getJson<{ chart: { result: { timestamp: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] } }>("yahoo-fx", `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}?range=2y&interval=1d`, 900);
  const x = r.chart.result[0];
  return x.timestamp.flatMap((t, i) => { const v = x.indicators.quote[0].close[i]; return v ? [{ t: new Date(t * 1000).toISOString().slice(0, 10), v }] : []; });
}

export function fxReading(d: { v: number }[]) {
  const v = d.map((x) => x.v), last = v.at(-1)!;
  const change = (back: number) => (v.length > back ? (last / v[v.length - 1 - back] - 1) * 100 : NaN);
  const moves = v.slice(-61).slice(1).map((x, i) => Math.log(x / v.slice(-61)[i]));
  const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
  const average = v.slice(-200).reduce((a, b) => a + b, 0) / Math.min(200, v.length);
  return { rate: last, day: change(1), week: change(5), month: change(21), year: change(252), swing: Math.sqrt(moves.reduce((a, x) => a + (x - mean) ** 2, 0) / (moves.length - 1)) * Math.sqrt(252) * 100, trend: (last / average - 1) * 100 };
}

const FXX: Fn = {
  code: "FXX", aliases: ["CUR"], usage: "FXX  or  FXX EURINR", help: "Currency pairs: moves, swing and trend, and a two year chart",
  run: async ({ args }) => {
    const typed = args.join("").toUpperCase().replace("/", "");
    const one = typed ? PAIRS.find(([name]) => name.replace(" ", "") === typed) ?? [typed, `${typed}=X`] as [string, string] : null;
    if (one && !/^[A-Z ]{6,12}$/.test(one[0])) throw new Error("Name a pair by its two codes, for example FXX EURINR");
    const list = one ? [one] : PAIRS;
    const got = await Promise.allSettled(list.map(([, code]) => fxDays(code)));
    const rows = got.flatMap((r, i) => (r.status === "fulfilled" && r.value.length > 60 ? [{ pair: list[i][0], ...fxReading(r.value), d: r.value }] : []));
    if (!rows.length) throw new Error(one ? `No prices for ${one[0]}` : "The currency source did not answer");
    return { title: one ? one[0] : "Currencies, in more depth", asOf: rows[0].d.at(-1)!.t, source: "Yahoo Finance, unofficial, may be delayed", blocks: [
      table([col("pair", "Pair", "text"), col("rate", "Rate"), col("day", "Day", "pct"), col("week", "Week", "pct"), col("month", "Month", "pct"), col("year", "Year", "pct"), col("swing", "Swing a year, %"), col("trend", "Against 200 day average", "pct")], rows),
      { type: "line", title: `${rows[0].pair}, two years`, points: rows[0].d },
    ] };
  },
};

/* ---------- shares that have shot up ---------- */
interface Risky { symbol: string; name: string; level: string; danger: number; price: number; up20: number; crore: number; flags: string[] }
const VERDICT: Record<string, string> = { avoid: "Avoid", "very high": "Very high risk", high: "High risk" };
const RISKY: Fn = {
  code: "RISKY", aliases: ["PUMP", "PUMPS"], usage: "RISKY  or  QUICKHEAL RISKY", help: "Shares up 30% or more in 20 days: how dangerous each is, and why",
  run: ({ symbol }) => {
    let saved: { asOf: string; stocks: Risky[] };
    try { saved = JSON.parse(fs.readFileSync("state/pumps.json", "utf8")); } catch { throw new Error("Not checked yet. Open the Risky shares page and press Check again."); }
    const found = symbol ? saved.stocks.filter((s) => s.symbol === symbol) : saved.stocks;
    const rows = found.map((s) => ({ ...s, verdict: VERDICT[s.level] ?? s.level, why: s.flags.join("; ") || "none beyond the rise" }));
    return { title: symbol ? `${symbol} · risk` : "Risky shares", symbol, asOf: saved.asOf, source: "NSE daily files; danger is rated against past rises since 2019", blocks: [
      ...(rows.length ? [table([col("symbol", "Share", "text"), col("verdict", "Verdict", "text"), col("danger", "Danger of 100"), col("price", "Price"), col("up20", "Up in 20 days, %"), col("crore", "Rs crore a day"), col("why", "Warning signs", "text")], rows)] : [text(`${symbol} has not risen 30% in 20 days, so it is not on the list.`)]),
      text("A sharp rise does not prove manipulation, and a low danger score is not a reason to buy. The Risky shares page has each share's chart, filings and deals."),
    ] };
  },
};

export const DEEP: Fn[] = [FA, FUT, BOND, FXX, RISKY];
