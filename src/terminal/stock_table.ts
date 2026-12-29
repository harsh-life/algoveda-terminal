// One line per stock with its latest price and how it has moved, for the website's search and order form.
import { listSymbols, readBars } from "../data/store.js";
import { BENCH, companyNames, dataDir } from "./market.js";

let cache: { at: number; rows: (string | number | null)[][] } | null = null;

/** [symbol, name, close, day %, month %, 6 month %, year %, % below the 52 week high] */
export function stockTable() {
  if (cache && Date.now() - cache.at < 30 * 60_000) return cache.rows;
  const dir = dataDir(), names = companyNames();
  const rows: (string | number | null)[][] = [];
  for (const symbol of [...listSymbols(dir), "GOLDBEES"]) {
    if (symbol === BENCH) continue;
    const bars = readBars(symbol, dir) ?? (symbol === "GOLDBEES" ? readBars(symbol, "data_history") : null);
    if (!bars?.length) continue;
    const i = bars.length - 1, c = bars[i].c;
    const since = (n: number) => (i >= n ? Math.round((c / bars[i - n].c - 1) * 1000) / 10 : null);
    const high = Math.max(...bars.slice(-252).map((b) => b.c));
    rows.push([symbol, (names[symbol] ?? "").replace(/\s+(Limited|Ltd\.?)$/i, ""), Math.round(c * 100) / 100, since(1), since(21), since(126), since(252), Math.round((c / high - 1) * 1000) / 10]);
  }
  cache = { at: Date.now(), rows };
  return rows;
}
