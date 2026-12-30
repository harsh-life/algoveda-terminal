// The Learn pages: what each reading means, what it was followed by on NSE shares, and where to see it here.
// One source for the dashboard's Learn page and the terminal's LEARN function: the text is in lessons.md.
// The measured figures come from research_py/quant/lesson_study.py and news_study.py, run on 30 Dec 2026.
import fs from "node:fs";
import { listSymbols, readBars } from "../data/store.js";
import { delivery } from "../sources/nsefiles.js";
import { dataDir, rowFor } from "./market.js";
import { col, f, fileSymbol, p, table, text, type Block, type Fn } from "./kit.js";
import { worstFall } from "./risk.js";

export interface Lesson {
  id: string;
  level: string;
  group: string;
  title: string;
  what: string;
  how: string;
  example: string;
  up: string;
  down: string;
  /** what our own testing showed; empty when we have not tested it */
  found: string;
  mistake: string;
  /** terminal commands that show it */
  see: string[];
  ask: [string, string];
}

export const HOW_TO_READ =
  "Tested figures are the return over the next 5 days compared with all NSE shares, written 2021-23 / 2024-26. They are averages over thousands of cases, before costs. Buying and selling costs about 0.3%, so a smaller edge than that pays nothing. A reading that only worked in one period is not to be trusted.";

/** The lessons as written in lessons.md, easiest level first. */
export const LESSONS: Lesson[] = fs.readFileSync(new URL("./lessons.md", import.meta.url), "utf8").split(/\r?\n=== /).slice(1).map((block) => {
  const [head, ...lines] = block.split(/\r?\n/);
  const [id, level, group, title] = head.split("|").map((x) => x.trim());
  const at = Object.fromEntries(lines.filter((l) => /^[a-z]+: /.test(l)).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 2).trim()]));
  return { id, level, group, title, what: at.what ?? "", how: at.how ?? "", example: at.example ?? "", up: at.up ?? "", down: at.down ?? "", found: at.found ?? "", mistake: at.mistake ?? "",
    see: (at.see ?? "").split(";").map((x) => x.trim()).filter(Boolean), ask: [at.q ?? "", at.a ?? ""] as [string, string] };
}).sort((a, b) => a.level.localeCompare(b.level));

/** The readings of one share now, each with what such a reading was followed by. */
async function readings(symbol: string): Promise<Block[]> {
  const b = listSymbols(dataDir()).includes(symbol) ? readBars(symbol, dataDir()) : null;
  if (!b?.length) throw new Error(`No prices for ${symbol}.`);
  const r = rowFor(symbol, b.slice(-320), "");
  const rows: { name: string; now: string; means: string; found: string }[] = [];
  const add = (name: string, now: string, means: string, found = "") => rows.push({ name, now, means, found });
  add("Price, last day", `${f(r.close)} (${p(r.chg)})`, "Compare with the market before calling it news.");
  if (Number.isFinite(r.sma200)) add("200 day average", f(r.sma200), r.close > r.sma200 ? "Above it: trend up." : "Below it: trend down.", r.close > r.sma200 ? "+0.11 / +0.08" : "-0.22 / -0.10");
  add("From the year high", p(r.fromhigh, 1), r.fromhigh >= -5 ? "Near the high." : r.fromhigh <= -40 ? "Far below the high." : "In between.", r.fromhigh >= -5 ? "+0.31 / +0.36" : r.fromhigh <= -40 ? "-0.33 / -0.02" : "");
  add("Return, 1 year", p(r.r1y), r.r1y >= 100 ? "Very strong year." : r.r1y <= -30 ? "Weak year." : "Ordinary.", r.r1y >= 100 ? "+0.30 / +0.26" : r.r1y <= -30 ? "-0.30 / -0.20" : "");
  add("RSI 14", f(r.rsi, 0), r.rsi >= 70 ? "Called overbought; not a sell signal by itself." : r.rsi <= 30 ? "Called oversold; no dependable bounce." : "Middle of range.");
  add("Volatility, a year", `${f(r.vol, 0)}%`, r.vol > 70 ? "Very wild: keep any position small." : r.vol < 30 ? "Steady." : "Ordinary swings.", r.vol > 70 ? "-0.69 / -0.76" : "");
  add("Volume against 20 days", `${f(r.volratio, 1)}x`, r.volratio >= 5 ? "A spike." : r.volratio < 0.5 ? "Quiet." : "Ordinary.", r.volratio >= 5 && r.chg <= -3 ? "-1.36 / -0.94" : r.volratio >= 5 && r.chg >= 3 ? "-0.13 / -0.45" : "");
  add("Turnover a day", `${f(r.turnover, 1)} cr`, r.turnover < 5 ? "Thin: expect slippage." : "Liquid enough for small orders.");
  add("Worst fall, 1 year", p(worstFall(b.slice(-253).map((x) => x.c)), 1), "What a holder had to sit through.");
  try {
    const d = (await delivery()).find((x) => fileSymbol(x.symbol) === symbol);
    if (d) add("Delivery", `${f(d.pct, 0)}%`, d.pct > 60 ? "Mostly kept by buyers." : d.pct < 20 ? "Mostly day trading: fragile." : "Ordinary.", d.pct > 60 ? "+0.21 / +0.20" : d.pct < 20 ? "-0.54 / -0.76" : "");
  } catch { add("Delivery", "n/a", "The NSE delivery file could not be read just now."); }
  return [
    table([col("name", "Reading", "text"), col("now", "Now", "text"), col("means", "What it means", "text"), col("found", "Next 5 days vs all shares", "text")], rows),
    text(`Stored prices up to ${r.date}. ${HOW_TO_READ} A blank last column means that reading told us nothing either way. This is a description, not advice to buy or sell.`),
  ];
}

export const LEARN: Fn[] = [{
  code: "LEARN", usage: "LEARN  or  LEARN delivery  or  TCS LEARN", help: "What each reading means and what followed it, or one share explained", symbol: true,
  run: async ({ symbol, args }) => {
    if (symbol) return { title: `${symbol}: its readings explained`, symbol, source: "stored prices, NSE delivery file, our tests", blocks: await readings(symbol) };
    const want = args.join(" ").toLowerCase();
    const x = want && (LESSONS.find((l) => l.id === want) ?? LESSONS.find((l) => l.title.toLowerCase().includes(want)));
    if (x) return { title: x.title, source: "Algoveda lessons", blocks: [
      ...([["", x.what], ["How it works: ", x.how], ["Example: ", x.example], ["Up or good: ", x.up], ["Down or bad: ", x.down], ["What we measured: ", x.found], ["Common mistake: ", x.mistake]] as const).filter(([, v]) => v).map(([k, v]) => text(k + v)),
      text(`See it here: ${x.see.join("   ")}`), text(`Check yourself: ${x.ask[0]}   Answer: ${x.ask[1]}`), text(HOW_TO_READ),
    ] };
    if (want) throw new Error(`No lesson called "${want}". Type LEARN for the list.`);
    return { title: "Lessons", source: "Algoveda lessons", blocks: [
      text("Type LEARN and a topic, for example LEARN delivery. Type a stock first, for example TCS LEARN, to have its readings explained."),
      table([col("level", "Level", "text"), col("group", "Part", "text"), col("id", "Topic", "text"), col("title", "Lesson", "text")], LESSONS.map(({ level, group, id, title }) => ({ level, group, id, title }))),
    ] };
  },
}];
