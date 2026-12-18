import type { Bar, Universe } from "../src/types.js";
import { generateMarket } from "../src/data/synthetic.js";

export function flatBars(n: number, price = 100, start = "2020-01-01"): Bar[] {
  const out: Bar[] = [];
  const d = new Date(start + "T00:00:00Z");
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push({ t: d.toISOString().slice(0, 10), o: price, h: price, l: price, c: price, v: 1_000_000 });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export function synthUniverse(stocks = 8, years = 4, seed = 11): { universe: Universe; bench: Bar[] } {
  const syms = Array.from({ length: stocks }, (_, i) => `S${i}`);
  const { stocks: s, index } = generateMarket({ symbols: syms, years, seed });
  return { universe: new Map(Object.entries(s)), bench: index };
}
