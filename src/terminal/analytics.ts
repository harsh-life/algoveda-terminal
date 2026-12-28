// Screens built from NSE's daily files, official statistics and the stored prices.
import { bars, nseSymbol, snapshot, latestDate, BENCH, ret, type Row } from "./market.js";
import { col, f, fileSymbol, need, p, table, text, type Block, type Fn } from "./kit.js";
import { derivatives, delivery, deals, maxPain } from "../sources/nsefiles.js";
import { cftc, fred, imf } from "../sources/open.js";
import { adx, atr, bollinger, closes, macd, rsi, sma, supertrend } from "../indicators.js";

type Obj = Record<string, unknown>;
const REPORTS = "NSE daily report files, end of day";

// Black and Scholes, used only to turn a traded option price into the volatility it implies.
const cdf = (x: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp((-x * x) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - d : d; };
export function optionValue(kind: "CE" | "PE", spot: number, strike: number, years: number, vol: number, rate: number) {
  const d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * years) / (vol * Math.sqrt(years));
  const d2 = d1 - vol * Math.sqrt(years);
  const k = strike * Math.exp(-rate * years);
  return kind === "CE" ? { price: spot * cdf(d1) - k * cdf(d2), delta: cdf(d1) } : { price: k * cdf(-d2) - spot * cdf(-d1), delta: cdf(d1) - 1 };
}
export function impliedVol(kind: "CE" | "PE", price: number, spot: number, strike: number, years: number, rate: number): number {
  let lo = 0.01, hi = 5;
  if (!(price > optionValue(kind, spot, strike, years, lo, rate).price) || price >= optionValue(kind, spot, strike, years, hi, rate).price) return NaN;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (optionValue(kind, spot, strike, years, mid, rate).price > price) hi = mid; else lo = mid; }
  return (lo + hi) / 2;
}
const INDIA_RATE = 0.0575; // overnight money, for implied volatility; small changes barely move the result

const COT: [string, string][] = [["088691", "Gold"], ["084691", "Silver"], ["085692", "Copper"], ["067651", "Crude oil (WTI)"], ["023651", "Natural gas"], ["13874A", "S&P 500 E-mini"], ["043602", "US 10 year note"], ["099741", "Euro"], ["097741", "Japanese yen"]];

const RATES: [string, string][] = [["DFF", "US federal funds, effective"], ["ECBDFR", "ECB deposit rate"], ["IUDSOIA", "UK overnight (SONIA)"], ["IRSTCI01JPM156N", "Japan call money, monthly"], ["IRSTCI01INM156N", "India call money, monthly"]];

const STRESS: [string, string][] = [["BAMLH0A0HYM2", "US high yield spread %"], ["BAMLC0A0CM", "US investment grade spread %"], ["VIXCLS", "US VIX"], ["T10YIE", "US 10 year breakeven inflation %"], ["T10Y3M", "US 10 year less 3 month %"], ["NFCI", "US financial conditions (above 0 is tight)"], ["DTWEXBGS", "Broad dollar index"], ["DCOILBRENTEU", "Brent crude, dollars"]];

/** Latest value and the value about `days` calendar days earlier. */
function back(series: { t: string; v: number }[], days: number): number {
  const at = new Date(Date.parse(series.at(-1)!.t) - days * 864e5).toISOString().slice(0, 10);
  return series.filter((x) => x.t <= at).at(-1)?.v ?? NaN;
}

async function seriesTable(list: [string, string][]) {
  const got = await Promise.allSettled(list.map(([id]) => fred(id, 420)));
  const rows = got.flatMap((r, i) => (r.status === "fulfilled" && r.value.length ? [{ name: list[i][1], date: r.value.at(-1)!.t, now: r.value.at(-1)!.v, month: back(r.value, 30), year: back(r.value, 365), id: list[i][0] }] : []));
  if (!rows.length) throw (got[0] as PromiseRejectedResult).reason;
  return { rows, got, missing: list.length - rows.length };
}

const SERIES_COLS = [col("name", "Series", "text"), col("now", "Latest"), col("month", "A month before"), col("year", "A year before"), col("date", "As of", "text"), col("id", "FRED code", "text")];

export const ANALYTICS: Fn[] = [
  {
    code: "OMON", aliases: ["OPT"], usage: "NIFTY OMON  or  TCS OMON 2", help: "Option chain, open interest, put call ratio and max pain (end of day)", symbol: true,
    run: async ({ symbol, args }) => {
      const which = Number(args.find((a) => /^\d{1,2}$/.test(a)) ?? 1);
      const typed = args.find((a) => !/^\d{1,2}$/.test(a))?.toUpperCase() ?? symbol ?? "NIFTY";
      const name = typed === BENCH ? "NIFTY" : nseSymbol(typed);
      const all = (await derivatives()).filter((c) => c.symbol === name);
      if (!all.length) throw new Error(`${name} has no futures or options on NSE`);
      const date = all[0].date;
      const options = all.filter((c) => c.kind !== "FUT");
      const expiries = [...new Set(options.map((c) => c.expiry))].sort();
      const expiry = expiries[Math.min(expiries.length, Math.max(1, which)) - 1];
      const chain = options.filter((c) => c.expiry === expiry);
      const spot = chain[0].underlying;
      const total = (kind: string, key: "oi" | "volume") => chain.filter((c) => c.kind === kind).reduce((s, c) => s + c[key], 0);
      const strikes = [...new Set(chain.map((c) => c.strike))].sort((a, b) => a - b);
      const near = strikes.reduce((best, s, i) => (Math.abs(s - spot) < Math.abs(strikes[best] - spot) ? i : best), 0);
      const at = (strike: number, kind: string) => chain.find((c) => c.strike === strike && c.kind === kind);
      // a contract that did not trade keeps a stale close, so the settlement price is shown for it
      const price = (c?: { volume: number; close: number; settle: number }) => (c ? (c.volume ? c.close : c.settle) : NaN);
      const rows = strikes.slice(Math.max(0, near - 12), near + 13).map((k) => {
        const ce = at(k, "CE"), pe = at(k, "PE");
        const years = Math.max(1, (Date.parse(expiry) - Date.parse(date)) / 864e5) / 365;
        const greek = (kind: "CE" | "PE", c?: { volume: number; close: number }) => {
          if (!c?.volume) return { iv: NaN, delta: NaN }; // no trade, no honest implied volatility
          const iv = impliedVol(kind, c.close, spot, k, years, INDIA_RATE);
          return { iv: iv * 100, delta: Number.isFinite(iv) ? optionValue(kind, spot, k, years, iv, INDIA_RATE).delta : NaN };
        };
        const g = greek("CE", ce), h = greek("PE", pe);
        return { coi: ce?.oi, cchg: ce?.oiChange, civ: g.iv, cd: g.delta, cp: price(ce), strike: k, pp: price(pe), pd: h.delta, piv: h.iv, pchg: pe?.oiChange, poi: pe?.oi };
      });
      const futures = all.filter((c) => c.kind === "FUT").sort((a, b) => (a.expiry < b.expiry ? -1 : 1)).map((c) => ({ expiry: c.expiry, close: c.close, basis: (c.close / c.underlying - 1) * 100, oi: c.oi, chg: c.oiChange }));
      const local = fileSymbol(name);
      return { title: `${name} options, expiry ${expiry}`, symbol: bars(local, 1) ? local : undefined, asOf: date, source: REPORTS, blocks: [
        { type: "stats", items: [
          { label: "Underlying", value: f(spot) },
          { label: "Put call ratio", value: f(total("PE", "oi") / total("CE", "oi")), note: `by volume ${f(total("PE", "volume") / total("CE", "volume"))}` },
          { label: "Max pain", value: f(maxPain(chain), 0), note: "strike where option writers would pay least" },
          { label: "Call open interest", value: total("CE", "oi").toLocaleString("en-IN") },
          { label: "Put open interest", value: total("PE", "oi").toLocaleString("en-IN") },
        ] },
        table([col("coi", "Call OI", "int"), col("cchg", "OI change", "int"), col("civ", "Call IV %"), col("cd", "Delta"), col("cp", "Call"), col("strike", "Strike"), col("pp", "Put"), col("pd", "Delta"), col("piv", "Put IV %"), col("pchg", "OI change", "int"), col("poi", "Put OI", "int")], rows, "Chain around the underlying"),
        table([col("expiry", "Expiry", "text"), col("close", "Close"), col("basis", "Over spot", "pct"), col("oi", "Open interest", "int"), col("chg", "OI change", "int")], futures, "Futures"),
        text(`Expiries: ${expiries.slice(0, 8).map((e, i) => `${i + 1}: ${e}`).join(", ")}. Add the number for a later one, for example ${name} OMON 2.`),
      ] };
    },
  },
  {
    code: "DLV", usage: "DLV  or  TCS DLV", help: "Share of traded volume actually taken for delivery", symbol: true,
    run: async ({ symbol }) => {
      const all = await delivery();
      const asOf = all[0]?.date;
      const cols = [col("symbol", "Stock", "sym"), col("close", "Close"), col("chg", "Day", "pct"), col("pct", "Delivered %"), col("delivered", "Delivered shares", "int"), col("turnover", "Turnover, cr")];
      const row = (d: (typeof all)[number]) => ({ ...d, symbol: fileSymbol(d.symbol), chg: (d.close / d.prev - 1) * 100 });
      if (symbol) {
        const mine = all.filter((d) => d.symbol === nseSymbol(symbol));
        if (!mine.length) throw new Error(`${symbol} is not in the latest delivery file`);
        return { title: `${symbol} delivery`, symbol, asOf, source: REPORTS, blocks: [table(cols, mine.map(row))] };
      }
      const liquid = all.filter((d) => d.turnover >= 50 && Number.isFinite(d.pct));
      const by = (dir: 1 | -1) => [...liquid].sort((a, b) => dir * (b.pct - a.pct)).slice(0, 20).map(row);
      return { title: "Delivery", asOf, source: `${REPORTS}, stocks trading 50 crore or more`, blocks: [table(cols, by(1), "Most taken for delivery"), table(cols, by(-1), "Mostly day trading")] };
    },
  },
  {
    code: "DEALS", aliases: ["BLOCK"], usage: "DEALS  or  TCS DEALS", help: "Today's bulk and block deals: who traded large lots", symbol: true,
    run: async ({ symbol }) => {
      const all = await deals();
      const list = symbol ? all.filter((d) => d.symbol === nseSymbol(symbol)) : all;
      const cols = [col("symbol", "Stock", "sym"), col("kind", "Type", "text"), col("side", "Side", "text"), col("client", "Client", "text"), col("qty", "Shares", "int"), col("price", "Price"), col("value", "Value, cr")];
      return { title: symbol ? `${symbol} large deals` : "Bulk and block deals", symbol, asOf: all[0]?.date, source: REPORTS, blocks: [
        list.length ? table(cols, list.map((d) => ({ ...d, symbol: fileSymbol(d.symbol), value: (d.qty * d.price) / 1e7 })).sort((a, b) => b.value - a.value).slice(0, 150)) : text("No bulk or block deal reported for this in the latest files."),
      ] };
    },
  },
  {
    code: "TA", aliases: ["TECH", "BETA"], usage: "TCS TA", help: "Technical readings and beta against the Nifty", symbol: true,
    run: ({ symbol }) => {
      const s = need(symbol);
      const b = bars(s, 400);
      if (!b || b.length < 60) throw new Error(`Not enough stored history for ${s}`);
      const c = closes(b), last = c.at(-1)!;
      const m = macd(c), bb = bollinger(c), dm = adx(b), st = supertrend(b);
      const range = atr(b).at(-1)!;
      const bench = new Map((bars(BENCH, 400) ?? []).map((x) => [x.t, x.c]));
      const days = b.filter((x) => bench.has(x.t)).slice(-253);
      const rs = days.slice(1).map((x, i) => [x.c / days[i].c - 1, bench.get(x.t)! / bench.get(days[i].t)! - 1]);
      const mean = (k: number) => rs.reduce((a, r) => a + r[k], 0) / rs.length;
      const [ms, mb] = [mean(0), mean(1)];
      let cov = 0, vs = 0, vb = 0;
      for (const [x, y] of rs) { cov += (x - ms) * (y - mb); vs += (x - ms) ** 2; vb += (y - mb) ** 2; }
      const avg = (n: number) => sma(c, n).at(-1)!;
      const line = (name: string, value: number, reading: string) => ({ name, value, reading });
      const rows = [
        line("RSI 14", rsi(c).at(-1)!, rsi(c).at(-1)! >= 70 ? "above 70, stretched upward" : rsi(c).at(-1)! <= 30 ? "below 30, stretched downward" : "between 30 and 70"),
        line("MACD histogram", m.hist.at(-1)!, m.hist.at(-1)! > 0 ? "above its signal line" : "below its signal line"),
        line("Bollinger %B", bb.pctB.at(-1)!, bb.pctB.at(-1)! > 1 ? "above the upper band" : bb.pctB.at(-1)! < 0 ? "below the lower band" : "inside the bands"),
        line("ADX 14", dm.adx.at(-1)!, `${dm.adx.at(-1)! >= 25 ? "trending" : "no clear trend"}, ${dm.plusDI.at(-1)! > dm.minusDI.at(-1)! ? "buyers ahead" : "sellers ahead"}`),
        line("Supertrend", st.line.at(-1)!, st.dir.at(-1)! > 0 ? "uptrend, this is the line below" : "downtrend, this is the line above"),
        line("ATR 14", range, `${f((range / last) * 100, 1)}% of the price on a typical day`),
        ...[20, 50, 200].map((n) => line(`${n} day average`, avg(n), Number.isFinite(avg(n)) ? `price ${p((last / avg(n) - 1) * 100, 1)} from it` : "not enough history")),
      ];
      return { title: `${s} technicals`, symbol: s, asOf: b.at(-1)!.t, source: "stored prices", blocks: [
        { type: "stats", items: [
          { label: "Close", value: f(last), note: `${p(ret(b, 1))} on the day` },
          { label: "Beta to Nifty", value: f(cov / vb), note: `over ${rs.length} days` },
          { label: "Correlation", value: f(cov / Math.sqrt(vs * vb)) },
        ] },
        table([col("name", "Reading", "text"), col("value", "Value"), col("reading", "Meaning", "text")], rows),
        { type: "line", title: "Close and 50 day average", points: b.slice(-252).map((x, i) => ({ t: x.t, v: x.c, v2: sma(c, 50)[b.length - Math.min(252, b.length) + i] || undefined })), legend: ["Close", "50 day average"] },
      ] };
    },
  },
  {
    code: "RV", aliases: ["PEERS"], usage: "TCS RV", help: "A stock against others in its sector", symbol: true,
    run: ({ symbol }) => {
      const s = need(symbol);
      const all = snapshot();
      const me = all.find((r) => r.symbol === s);
      if (!me?.sector) throw new Error(`No sector is known for ${s}`);
      const date = latestDate(all);
      const peers = all.filter((r) => r.sector === me.sector && r.date === date).sort((a, b) => b.turnover - a.turnover);
      const list = [me, ...peers.filter((r) => r.symbol !== s).slice(0, 20)];
      const median = (k: keyof Row) => { const v = peers.map((r) => r[k] as number).filter(Number.isFinite).sort((a, b) => a - b); return v[Math.floor(v.length / 2)] ?? NaN; };
      const cols = [col("symbol", "Stock", "sym"), col("close", "Close"), col("r1m", "1 month", "pct"), col("r3m", "3 months", "pct"), col("r1y", "1 year", "pct"), col("fromhigh", "From high", "pct"), col("rsi", "RSI"), col("vol", "Volatility %"), col("turnover", "Turnover, cr")];
      const mid: Obj = Object.fromEntries(cols.slice(1).map((c) => [c.key, c.key === "close" ? NaN : median(c.key as keyof Row)]));
      return { title: `${s} against ${me.sector}`, symbol: s, asOf: date, source: `stored prices, ${peers.length} stocks in the sector. Price measures only, no valuation ratios`, blocks: [table(cols, [...(list as unknown as Obj[]), { ...mid, symbol: "MEDIAN" }])] };
    },
  },
  {
    code: "COT", usage: "COT", help: "How large speculators are positioned in US futures, weekly",
    run: async () => {
      const got = await Promise.allSettled(COT.map(async ([code, name]) => {
        const r = await cftc(code);
        const net = Number(r.noncomm_positions_long_all) - Number(r.noncomm_positions_short_all);
        return { name, net, move: Number(r.change_in_noncomm_long_all) - Number(r.change_in_noncomm_short_all), share: (net / Number(r.open_interest_all)) * 100, oi: Number(r.open_interest_all), date: r.report_date_as_yyyy_mm_dd.slice(0, 10) };
      }));
      const rows = got.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      if (!rows.length) throw (got[0] as PromiseRejectedResult).reason;
      return { title: "Speculator positions", asOf: rows[0].date, source: "US CFTC Commitments of Traders, futures only", blocks: [table([col("name", "Market", "text"), col("net", "Net long contracts", "int"), col("move", "Change in a week", "int"), col("share", "Net, % of open interest", "pct"), col("oi", "Open interest", "int"), col("date", "As of", "text")], rows)] };
    },
  },
  {
    code: "CBRT", aliases: ["RATES"], usage: "CBRT", help: "Central bank and overnight rates",
    run: async () => {
      const { rows, missing } = await seriesTable(RATES);
      return { title: "Policy and overnight rates", source: "FRED (St. Louis Fed), per cent a year", blocks: [...(missing ? [text(`${missing} series did not answer.`)] : []), table(SERIES_COLS, rows), text("Monthly series lag by a month or more. The date beside each figure is when it applies.")] };
    },
  },
  {
    code: "CRD", aliases: ["STRESS"], usage: "CRD", help: "Credit spreads, volatility and financial conditions",
    run: async () => {
      const { rows, got, missing } = await seriesTable(STRESS);
      const spread = got[0].status === "fulfilled" ? got[0].value : [];
      return { title: "Credit and stress", source: "FRED (St. Louis Fed)", blocks: [...(missing ? [text(`${missing} series did not answer.`)] : []), table(SERIES_COLS, rows), ...(spread.length ? [{ type: "line", title: "US high yield spread %", points: spread } as Block] : [])] };
    },
  },
  {
    code: "FRED", usage: "FRED CPIAUCSL", help: "Any series from the St. Louis Fed database, by its code",
    run: async ({ args }) => {
      const id = args[0]?.toUpperCase();
      if (!id || !/^[A-Z0-9_]+$/.test(id)) return { title: "FRED series", source: "FRED", blocks: [text("Give a series code, for example FRED DGS10, FRED UNRATE or FRED DEXINUS. CBRT and CRD list more codes.")] };
      const data = await fred(id, 3650);
      if (!data.length) throw new Error(`FRED has no series ${id}`);
      return { title: id, asOf: data.at(-1)!.t, source: "FRED (St. Louis Fed), last ten years", blocks: [
        { type: "stats", items: [{ label: "Latest", value: data.at(-1)!.v.toLocaleString("en-IN"), note: data.at(-1)!.t }, { label: "A year before", value: f(back(data, 365)) }] },
        { type: "line", points: data },
      ] };
    },
  },
  {
    code: "ECFC", usage: "ECFC", help: "IMF forecasts for growth, inflation, jobs and debt",
    run: async () => {
      const year = new Date().getFullYear();
      const years = [year, year + 1, year + 2].map(String);
      const countries: [string, string][] = [["IND", "India"], ["USA", "United States"], ["CHN", "China"], ["JPN", "Japan"], ["DEU", "Germany"], ["GBR", "United Kingdom"]];
      const measures: [string, string][] = [["NGDP_RPCH", "Real GDP growth %"], ["PCPIPCH", "Inflation %"], ["LUR", "Unemployment %"], ["GGXWDG_NGDP", "Government debt, % of GDP"]];
      const data = await Promise.all(measures.map(([id]) => imf(id, countries.map((c) => c[0]), years)));
      return { title: "Forecasts", source: "IMF World Economic Outlook. Forecasts are estimates and are revised", blocks: measures.map(([, label], i) =>
        table([col("country", "Country", "text"), ...years.map((y) => col(y, y))], countries.map(([code, country]) => ({ country, ...(data[i][code] ?? {}) })), label)) };
    },
  },
];
