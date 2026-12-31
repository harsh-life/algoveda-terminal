// Today's price in one minute steps, for a share or an index, with the levels near enough to matter.
import { yahooChart } from "../sources/open.js";
import { bars, nseSymbol } from "./market.js";
import { levels } from "./levels.js";
import type { Block } from "./kit.js";
import { sensexToday } from "./live.js";

/** Indices go by their own names at Yahoo. */
export const INDICES: Record<string, string> = { NIFTY: "^NSEI", NIFTY50: "^NSEI", SENSEX: "^BSESN", BANKNIFTY: "^NSEBANK" };

export async function today(symbol: string): Promise<{ blocks: Block[]; asOf: string }> {
  const c = await yahooChart(INDICES[symbol] ?? `${nseSymbol(symbol)}.NS`, "1d", "1m", 30);
  if (c.points.length < 2 && symbol === "SENSEX") {
    const seen = await sensexToday();
    if (seen.length >= 2) return { asOf: `${seen.at(-1)!.t} IST`, blocks: [{ type: "line", title: `Today, from BSE, seen since ${seen[0].t.slice(11)}`, points: seen }] };
    throw new Error("The Sensex chart is being collected from BSE's live figure; it needs a minute or two.");
  }
  if (c.points.length < 2) throw new Error(`No trades yet today for ${symbol}`);
  const ist = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 16).replace("T", " ");
  // a level far from today's price would squash the day into a flat line
  const near = levels(bars(symbol === "NIFTY" ? "NIFTY50" : symbol, 320) ?? []).filter((l) => Math.abs(l.v / c.price - 1) < 0.03);
  const volume = c.points.some((x) => x.volume > 0); // an index has none
  return {
    asOf: `${ist(c.time)} IST`,
    blocks: [
      { type: "line", title: "Today, one minute steps", points: c.points.map((x) => ({ t: ist(x.time), v: x.close })), levels: near },
      ...(volume ? [{ type: "line", title: "Today's volume", points: c.points.map((x) => ({ t: ist(x.time), v: x.volume })), unit: "shares" } as Block] : []),
    ],
  };
}
