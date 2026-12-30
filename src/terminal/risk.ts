// Portfolio risk and position size, from the stored prices. It reports and warns; it places no orders.
import fs from "node:fs";
import path from "node:path";
import { BENCH, bars, readJson, rowFor, sectors } from "./market.js";
import { col, f, fileSymbol, need, p, table, text, type Fn } from "./kit.js";
import { atr } from "../indicators.js";

export interface Limits { riskPerTradePct: number; maxPositionPct: number; maxSectorPct: number; maxDailyLossPct: number; stopAtr: number; stressNiftyPct: number }
export const limits = (): Limits => ({ riskPerTradePct: 0.5, maxPositionPct: 10, maxSectorPct: 30, maxDailyLossPct: 2, stopAtr: 2.5, stressNiftyPct: -10, ...readJson<Partial<Limits>>("config/risk.json") });

/** "TCS:50 INFY:20" */
export const parseHoldings = (words: string[]) => words.flatMap((w) => { const m = /^([A-Za-z0-9_&-]+):(\d+(?:\.\d+)?)$/.exec(w); return m ? [{ symbol: fileSymbol(m[1].toUpperCase()), qty: Number(m[2]) }] : []; });

/** Historical one day loss not exceeded on `level` of days, and the average of the days beyond it. */
export function tailRisk(returns: number[], level = 0.95) {
  const sorted = [...returns].sort((a, b) => a - b);
  const n = Math.max(1, Math.floor(sorted.length * (1 - level)));
  return { var: -sorted[n - 1], shortfall: -sorted.slice(0, n).reduce((a, b) => a + b, 0) / n, worst: sorted[0] };
}

/** The largest fall from a high to a later low, in per cent. */
export function worstFall(closes: number[]): number {
  let high = -Infinity, worst = 0;
  for (const c of closes) {
    high = Math.max(high, c);
    worst = Math.min(worst, (c / high - 1) * 100);
  }
  return worst;
}

/** Return above a 6.5% deposit for each unit of swing below it, both a year. From daily changes as fractions. */
export function sortino(daily: number[]): number {
  if (daily.length < 60) return NaN;
  const over = daily.map((r) => r - 0.065 / 252);
  const below = Math.sqrt(over.reduce((a, r) => a + Math.min(r, 0) ** 2, 0) / over.length);
  return below ? ((over.reduce((a, r) => a + r, 0) / over.length) / below) * Math.sqrt(252) : NaN;
}

/** 1 when two series of daily changes move exactly together, 0 when unrelated. */
export function alike(a: number[], b: number[]): number {
  const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  const [ma, mb] = [mean(a), mean(b)];
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : NaN;
}

export const changes = (closes: number[]) => closes.slice(1).map((c, i) => c / closes[i] - 1);

function practiceHoldings() {
  const dir = path.resolve("state");
  const file = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.startsWith("paper_") && x.endsWith(".json")).sort((a, b) => (a === "paper_practice.json" ? -1 : b === "paper_practice.json" ? 1 : 0))[0] : undefined;
  if (!file) return { name: "", cash: 0, list: [] as { symbol: string; qty: number }[] };
  const s = readJson<{ name: string; state: { cash: number; positions: Record<string, { symbol: string; qty: number }> } }>(`state/${file}`)!;
  return { name: s.name, cash: s.state.cash, list: Object.values(s.state.positions).map((x) => ({ symbol: x.symbol, qty: x.qty })) };
}

export const RISK: Fn[] = [
  {
    code: "RISK", usage: "RISK  or  RISK TCS:50 INFY:20", help: "Risk of a portfolio: value at risk, beta, concentration and limit breaches",
    run: ({ args }) => {
      const typed = parseHoldings(args);
      const paper = typed.length ? null : practiceHoldings();
      const held = typed.length ? typed : paper!.list;
      if (!held.length) return { title: "Portfolio risk", source: "terminal", blocks: [text("No holdings. Type them as RISK TCS:50 INFY:20, or start a practice portfolio.")] };
      const cash = paper?.cash ?? 0;
      const lim = limits();
      const sec = sectors();
      const all = held.map((h) => {
        const b = bars(h.symbol, 260);
        if (!b || b.length < 60) throw new Error(`Not enough stored history for ${h.symbol}`);
        const last = b.at(-1)!;
        return { ...h, b, value: h.qty * last.c, price: last.c, date: last.t, sector: sec.get(h.symbol) ?? "Unknown", map: new Map(b.map((x) => [x.t, x.c])) };
      });
      const invested = all.reduce((a, h) => a + h.value, 0);
      const total = invested + cash;
      const bench = new Map((bars(BENCH, 260) ?? []).map((x) => [x.t, x.c]));
      const days = [...bench.keys()].filter((t) => all.every((h) => h.map.has(t)));
      if (days.length < 60) throw new Error("These stocks share too few days of history");
      // today's holdings replayed over the past year
      const rets = days.slice(1).map((t, i) => all.reduce((a, h) => a + (h.value / total) * (h.map.get(t)! / h.map.get(days[i])! - 1), 0) * 100);
      const nifty = days.slice(1).map((t, i) => (bench.get(t)! / bench.get(days[i])! - 1) * 100);
      const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
      const [mr, mn] = [mean(rets), mean(nifty)];
      const cov = rets.reduce((a, r, i) => a + (r - mr) * (nifty[i] - mn), 0);
      const beta = cov / nifty.reduce((a, r) => a + (r - mn) ** 2, 0);
      const vol = Math.sqrt(rets.reduce((a, r) => a + (r - mr) ** 2, 0) / (rets.length - 1)) * Math.sqrt(252);
      const tail = tailRisk(rets);
      const bySector = new Map<string, number>();
      for (const h of all) bySector.set(h.sector, (bySector.get(h.sector) ?? 0) + (h.value / total) * 100);
      const breaches = [
        ...all.filter((h) => (h.value / total) * 100 > lim.maxPositionPct).map((h) => `${h.symbol} is ${f((h.value / total) * 100, 1)}% of the portfolio, over the ${lim.maxPositionPct}% limit`),
        ...[...bySector].filter(([s, w]) => s !== "Unknown" && w > lim.maxSectorPct).map(([s, w]) => `${s} is ${f(w, 1)}%, over the ${lim.maxSectorPct}% sector limit`),
        ...(tail.var > lim.maxDailyLossPct ? [`One day in twenty has lost more than ${f(tail.var, 1)}%, over the ${lim.maxDailyLossPct}% daily loss limit`] : []),
      ];
      // the portfolio's value on each of those days, from its daily changes
      const path_ = rets.reduce((v, r) => [...v, v.at(-1)! * (1 + r / 100)], [1]);
      const own = all.map((h) => changes(days.map((t) => h.map.get(t)!)));
      const pairs = all.flatMap((x, i) => all.slice(i + 1).map((y, j) => ({ pair: `${x.symbol} and ${y.symbol}`, together: alike(own[i], own[i + 1 + j]) }))).filter((x) => Number.isFinite(x.together));
      const usual = pairs.length ? mean(pairs.map((x) => x.together)) : NaN;
      const rupees = (pct: number) => `Rs ${Math.round((total * pct) / 100).toLocaleString("en-IN")}`;
      return { title: typed.length ? "Portfolio risk" : `Risk of practice portfolio ${paper!.name}`, asOf: all.reduce((m, h) => (h.date > m ? h.date : m), ""), source: `stored prices, past ${rets.length} days, config/risk.json`, blocks: [
        { type: "stats", items: [
          { label: "Value", value: `Rs ${Math.round(total).toLocaleString("en-IN")}`, note: `${f((cash / total) * 100, 0)}% cash` },
          { label: "One day value at risk", value: `${f(tail.var)}%`, note: `${rupees(tail.var)}, 95% of days lost less` },
          { label: "Average bad day", value: `${f(tail.shortfall)}%`, note: `mean of the worst 5%, ${rupees(tail.shortfall)}` },
          { label: "Worst day", value: p(tail.worst) },
          { label: "Volatility", value: `${f(vol, 1)}%`, note: "a year" },
          { label: "Beta to Nifty", value: f(beta), note: `a ${lim.stressNiftyPct}% Nifty fall suggests ${p(beta * lim.stressNiftyPct, 1)}` },
          { label: "Worst fall", value: p(worstFall(path_), 1), note: `from a high to a later low, ${rupees(-worstFall(path_))}` },
          { label: "Sortino", value: f(sortino(rets.map((r) => r / 100))), note: "return above a deposit for each unit of downward swing; over 1 is good, below 0 lost to a deposit" },
          ...(pairs.length ? [{ label: "Move together", value: f(usual), note: usual > 0.5 ? "closely: these behave much like one bet" : usual > 0.25 ? "partly: spreading helps somewhat" : "loosely: the spread is doing its job" }] : []),
        ] },
        ...(breaches.length ? [table([col("line", "Limit breaches", "text")], breaches.map((line) => ({ line })))] : [text("Within every limit in config/risk.json.")]),
        table([col("symbol", "Stock", "sym"), col("qty", "Shares", "int"), col("price", "Last"), col("value", "Value", "int"), col("weight", "Weight %"), col("fall", "Worst fall", "pct"), col("sector", "Sector", "text")], all.map((h) => ({ ...h, weight: (h.value / total) * 100, fall: worstFall(h.b.map((x) => x.c)) })).sort((a, b) => b.value - a.value)),
        ...(pairs.length ? [table([col("pair", "Pair", "text"), col("together", "Move together, -1 to 1")], [...pairs].sort((a, b) => b.together - a.together).slice(0, 5), "Holdings most alike")] : []),
        table([col("sector", "Sector", "text"), col("weight", "Weight %")], [...bySector].map(([sector, weight]) => ({ sector, weight })).sort((a, b) => b.weight - a.weight)),
        text("Based on how these prices moved in the past year. A gap or a crash can be far worse, and a stop order does not guarantee its price."),
      ] };
    },
  },
  {
    code: "SIZE", usage: "TCS SIZE 500000", help: "How many shares to buy so that a stop costs a set share of capital", symbol: true,
    run: ({ symbol, args }) => {
      const s = need(symbol);
      const capital = Number(args[0] ?? 100000);
      if (!(capital > 0)) throw new Error("Give your capital in rupees, for example TCS SIZE 500000");
      const b = bars(s, 120);
      if (!b || b.length < 30) throw new Error(`Not enough stored history for ${s}`);
      const lim = limits();
      const price = b.at(-1)!.c, range = atr(b).at(-1)!;
      const distance = lim.stopAtr * range;
      const byRisk = Math.floor((capital * lim.riskPerTradePct) / 100 / distance);
      const byWeight = Math.floor((capital * lim.maxPositionPct) / 100 / price);
      const qty = Math.min(byRisk, byWeight);
      const r = rowFor(s, b, "");
      return { title: `${s} position size`, symbol: s, asOf: r.date, source: "stored prices, config/risk.json", blocks: [
        { type: "stats", items: [
          { label: "Shares", value: String(qty), note: byRisk < byWeight ? "limited by risk per trade" : "limited by position size" },
          { label: "Cost", value: `Rs ${Math.round(qty * price).toLocaleString("en-IN")}`, note: `${f((qty * price * 100) / capital, 1)}% of capital` },
          { label: "Stop", value: f(price - distance), note: `${lim.stopAtr} times the usual daily range below ${f(price)}` },
          { label: "Lost if stopped", value: `Rs ${Math.round(qty * distance).toLocaleString("en-IN")}`, note: `${lim.riskPerTradePct}% is the limit` },
        ] },
        text("A stock can open far below the stop, and then the loss is larger."),
      ] };
    },
  },
];
