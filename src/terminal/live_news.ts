// The dashboard's news page: stored headlines with their tone, fetched again in the background when they get old.
import fs from "node:fs";
import { companyNames } from "./market.js";
import { matching, refreshNews, stories, type Story } from "./news.js";
import { tone } from "../research/signals.js";
import { liveFilings } from "./filings.js";

const STALE_MS = 55_000; // about once a minute
let running = false;
let tried = 0;
const aliases = new Map<string, string[]>();
for (const [symbol, alias] of JSON.parse(fs.readFileSync(new URL("./aliases.json", import.meta.url), "utf8")) as [string, string][]) aliases.set(symbol, [...(aliases.get(symbol) ?? []), alias]);
// which companies each headline names; worked out once per headline, since there are thousands of companies
const found = new Map<string, string[]>();
function namedIn(list: Story[], names: Record<string, string>) {
  const fresh = list.filter((s) => !found.has(s.link));
  if (!fresh.length) return;
  for (const s of fresh) found.set(s.link, []);
  for (const [symbol, name] of Object.entries(names)) {
    // a cheap look for the symbol or the first word of the name, before the exact test
    const first = name.split(" ")[0].toLowerCase();
    const other = aliases.get(symbol) ?? [];
    const maybe = fresh.filter((s) => { const t = `${s.title} ${s.about ?? ""}`; return t.includes(symbol) || t.toLowerCase().includes(first === "the" ? name.split(" ")[1]?.toLowerCase() ?? first : first) || other.some((a) => t.includes(a)); });
    if (maybe.length) for (const s of matching(maybe, symbol, name)) found.get(s.link)!.push(symbol);
  }
}

let cache: { stamp: number; body: ReturnType<typeof build> } | null = null;

function build() {
  const names = companyNames();
  const day = new Date(Date.now() - 864e5).toISOString();
  const all = stories();
  const recent = all.filter((s) => s.at >= day);
  const shown = all.slice(0, 300);
  namedIn([...new Set([...shown, ...recent])], names);
  const about = new Map<string, number[]>();
  for (const s of recent) for (const symbol of found.get(s.link) ?? []) (about.get(symbol) ?? about.set(symbol, []).get(symbol)!).push(tone(s.title));
  const companies = [...about].map(([symbol, t]) => ({ symbol, count: t.length, tone: t.reduce((a, b) => a + b, 0) / t.length }));
  const tones = recent.map((s) => tone(s.title));
  return {
    market: { count: recent.length, tone: tones.reduce((a, b) => a + b, 0) / (tones.length || 1), good: tones.filter((t) => t > 0.15).length, bad: tones.filter((t) => t < -0.15).length },
    companies: companies.sort((a, b) => b.count - a.count).slice(0, 12),
    stories: shown.map((s) => ({ ...s, tone: tone(s.title), symbols: (found.get(s.link) ?? []).slice(0, 30) })),
  };
}

export function liveNews() {
  const stamp = fs.existsSync("state/news.json") ? fs.statSync("state/news.json").mtimeMs : 0;
  // one fetch at a time, and no hammering the feeds if a fetch fails
  if (!running && Date.now() - stamp > STALE_MS && Date.now() - tried > STALE_MS) {
    running = true;
    tried = Date.now();
    refreshNews().catch((e) => console.error(`news refresh failed: ${e.message}`)).finally(() => { running = false; });
  }
  if (!cache || cache.stamp !== stamp) cache = { stamp, body: build() };
  const filings = liveFilings();
  // stocks any practice portfolio holds or has ordered, so a warning about one can be pointed out
  const held = fs.readdirSync("state").filter((f) => /^paper_(?!demo).+\.json$/.test(f)).flatMap((f) => {
    try {
      const st = JSON.parse(fs.readFileSync(`state/${f}`, "utf8")).state;
      return [...Object.keys(st.positions), ...st.pending.map((o: { symbol: string }) => o.symbol)];
    } catch { return []; }
  });
  return { ...cache.body, held: [...new Set(held)], filings: filings.items, filingsProblem: filings.problem, updated: stamp ? new Date(stamp).toISOString() : null, refreshing: running || filings.loading };
}
