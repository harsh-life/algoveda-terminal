// Positioning, event odds, ownership filings and weather. All free, no account and no key.
import { col, f, table, text, type Block, type Fn } from "./kit.js";
import { readJson } from "./market.js";
import { nseFilings, predictionMarkets, rainfall } from "../sources/open.js";
import { participantOi } from "../sources/nsefiles.js";

/** Share of index futures contracts that are long, per cent. */
export const longShare = (long: number, short: number) => (long + short > 0 ? (long / (long + short)) * 100 : NaN);

// Places that stand for India's main rain fed farm belts. A rough picture, not the official monsoon figure.
const FARM_BELTS: [string, number, number][] = [
  ["Punjab (Ludhiana)", 30.9, 75.85],
  ["Uttar Pradesh (Lucknow)", 26.85, 80.95],
  ["Madhya Pradesh (Bhopal)", 23.26, 77.41],
  ["Gujarat (Rajkot)", 22.3, 70.8],
  ["Maharashtra (Nagpur)", 21.15, 79.09],
  ["West Bengal (Bardhaman)", 23.23, 87.86],
  ["Telangana (Warangal)", 17.97, 79.59],
  ["Karnataka (Davangere)", 14.47, 75.92],
];

interface Movers {
  asOf: string;
  picks: { symbol: string; chance: number; close: number }[];
  periods: Record<string, { hit: Record<string, number>; hitRandom: Record<string, number>; fall3: number; rules: { target: number; stop: number | null; win: number; net: number }[] }>;
}

export const WORLD_FNS: Fn[] = [
  {
    code: "JUMP", aliases: ["MOVERS"], usage: "JUMP", help: "Stocks most likely to jump 5% tomorrow, and what trading them has paid",
    run: async () => {
      const m = readJson<Movers>("signals/movers.json");
      if (!m) return { title: "Likely big movers", source: "model", blocks: [text("No list yet. Run: python -m quant.movers")] };
      const [label, past] = Object.entries(m.periods).at(-1)!;
      const hit = past.hit["5"];
      // the plain sell at a target with no stop can be measured exactly from daily prices
      const rules = past.rules.filter((r) => r.stop === null).map((r) => ({ rule: `Buy at the open, sell at +${r.target}% or at the close`, win: r.win, net: r.net }));
      return { title: "Likely big movers", asOf: m.asOf, source: `model trained on NSE daily prices; odds below are from ${label}`, blocks: [
        { type: "stats", items: [
          { label: "Reached +5% the next day", value: `${f(hit, 0)} in 100`, note: `random stocks: ${f(past.hitRandom["5"], 0)} in 100` },
          { label: "Fell 3% or more the same day", value: `${f(past.fall3, 0)} in 100`, tone: -1 },
        ] },
        text("Every exit rule tested LOST money after costs. These are very jumpy shares: use this to watch them, not as a buy list."),
        table([col("symbol", "Stock", "sym"), col("chance", "Model chance of +5%, %"), col("close", "Last close")], m.picks),
        table([col("rule", "Rule", "text"), col("win", "Trades that won, %"), col("net", "Average per trade after 0.3% cost, %", "pct")], rules, `What these picks paid, ${label}`),
      ] };
    },
  },
  {
    code: "POI", aliases: ["OIPART"], usage: "POI", help: "What foreign, Indian and retail traders hold in index futures",
    run: async () => {
      const days = await participantOi(8);
      const now = days[0];
      const before = days.at(-1)!;
      const rows = now.rows.map((r) => {
        const old = before.rows.find((x) => x.who === r.who);
        const share = longShare(r.futLong, r.futShort);
        return { who: r.who, long: r.futLong, short: r.futShort, net: r.futLong - r.futShort, share, move: old ? share - longShare(old.futLong, old.futShort) : NaN, calls: r.callLong - r.callShort, puts: r.putLong - r.putShort };
      });
      const fii = days.map((d) => ({ t: d.date, r: d.rows.find((x) => x.who === "FII") })).filter((x) => x.r).reverse();
      const fiiNow = rows.find((r) => r.who === "FII");
      return { title: "Participant positions in index derivatives", asOf: now.date, source: "NSE participant wise open interest, end of day, contracts", blocks: [
        ...(fiiNow ? [{ type: "stats" as const, items: [{ label: "Foreign funds, index futures long", value: `${f(fiiNow.share, 1)}%`, note: `${fiiNow.move >= 0 ? "up" : "down"} ${f(Math.abs(fiiNow.move), 1)} points since ${before.date}`, tone: fiiNow.share - 50 }] }] : []),
        table([col("who", "Who", "text"), col("long", "Futures long", "int"), col("short", "Futures short", "int"), col("net", "Net", "int"), col("share", "Long %"), col("move", "Change, points"), col("calls", "Net index calls", "int"), col("puts", "Net index puts", "int")], rows),
        { type: "line", title: "Foreign funds long share of index futures, %", points: fii.map((x) => ({ t: x.t, v: longShare(x.r!.futLong, x.r!.futShort) })) },
        text("Positions, not a forecast. A very low long share shows heavy hedging or bearish bets, and it can stay low for weeks."),
      ] };
    },
  },
  {
    code: "PRED", aliases: ["ODDS"], usage: "PRED  or  PRED india", help: "Odds traders put on world events: rates, politics, conflict",
    run: async ({ args }) => {
      const tags = args.length ? [args[0].toLowerCase()] : ["fed-rates", "geopolitics", "world", "economy", "india"];
      const got = await Promise.allSettled(tags.map((t) => predictionMarkets(t)));
      const seen = new Set<string>();
      const blocks: Block[] = got.flatMap((r, i): Block[] => {
        if (r.status !== "fulfilled") return [];
        const rows = r.value.filter((m) => !seen.has(m.event + m.outcome) && !!seen.add(m.event + m.outcome));
        return rows.length ? [table([col("event", "Question", "text"), col("outcome", "Outcome", "text"), col("odds", "Chance %"), col("week", "Week change, points"), col("volume", "24h volume, $", "int")], rows as unknown as Record<string, unknown>[], tags[i])] : [];
      });
      if (!blocks.length) {
        const bad = got.find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (bad) throw bad.reason;
        return { title: "Event odds", source: "Polymarket", blocks: [text(`No open markets under "${tags.join(", ")}". Try fed-rates, geopolitics, world, economy, india or crypto.`)] };
      }
      return { title: "Event odds", source: "Polymarket public prices, information only", refresh: 600, blocks: [...blocks, text("Prices from a betting market. Thinly traded questions can be far off.")] };
    },
  },
  {
    code: "OWN", aliases: ["INSD"], usage: "OWN  or  TCS OWN", help: "Insider trades and large shareholder filings", symbol: false,
    run: async () => {
      const [insider, sast] = await Promise.all([nseFilings("Insider_Trading"), nseFilings("Sast_Regulation29")]);
      return { title: "Ownership filings", source: "NSE feeds", refresh: 900, blocks: [
        text("Each line links to the filing, which says whether it was a purchase or a sale."),
        { type: "news", title: "Insider trading disclosures", items: insider.slice(0, 40) },
        { type: "news", title: "Large shareholder changes (takeover rules)", items: sast.slice(0, 40) },
      ] };
    },
  },
  {
    code: "RES", aliases: ["ERN"], usage: "RES", help: "Latest quarterly result filings",
    run: async () => {
      const items = await nseFilings("Financial_Results");
      return { title: "Result filings", source: "NSE financial results feed", refresh: 600, blocks: items.length ? [{ type: "news", items: items.slice(0, 100) }] : [text("No result filing in the feed right now.")] };
    },
  },
  {
    code: "WX", aliases: ["RAIN"], usage: "WX", help: "Rain over India's farm belts: last 30 days and the week ahead",
    run: async () => {
      const data = await rainfall(FARM_BELTS.map((b) => [b[1], b[2]] as [number, number]));
      const rows = FARM_BELTS.map(([place], i) => ({ place, past: data[i].past, ahead: data[i].ahead }));
      return { title: "Farm belt rain", source: "Open-Meteo, millimetres", blocks: [
        table([col("place", "Area", "text"), col("past", "Last 30 days, mm"), col("ahead", "Next 7 days, mm")], rows),
        text("Matters for rural demand, farm inputs and food prices. It is not compared with the normal for the season."),
      ] };
    },
  },
];
