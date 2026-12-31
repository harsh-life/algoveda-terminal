/**
 * Records NSE's pre-open auction once a minute from 9:00 to 9:10: the price it would open at (IEP) and the orders
 * waiting on each side. It tells us how near the price seen before the open is to the one the share opens at.
 * Kept on this computer only. Places no order. `--once` takes one reading now.
 */
import fs from "node:fs";
import { gzipSync } from "node:zlib";
import { indiaDay } from "../terminal/live";
import { keepAwake } from "./awake";

const URL_ = "https://www.nseindia.com/api/market-data-pre-open?key=ALL";
const HEADERS = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", Accept: "application/json", Referer: "https://www.nseindia.com/market-data/pre-open-market-cm-and-emerge-market" };

interface Row { metadata: { symbol: string; series: string; previousClose: number; iep: number }; detail: { preOpenMarket: { finalPrice: number; totalBuyQuantity: number; totalSellQuantity: number; lastUpdateTime: string } } }

async function reading(): Promise<string[]> {
  const res = await fetch(URL_, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`NSE answered ${res.status}`);
  const { data } = (await res.json()) as { data: Row[] };
  const at = new Date().toISOString();
  return data.map(({ metadata: m, detail: { preOpenMarket: p } }) => [at, p.lastUpdateTime, m.symbol, m.series, m.previousClose, m.iep, p.finalPrice, p.totalBuyQuantity, p.totalSellQuantity].join(","));
}

async function main() {
  const day = indiaDay(Date.now());
  const at = (time: string) => Date.parse(`${day}T${time}+05:30`);
  const once = process.argv.includes("--once");
  if (!once && (Date.now() > at("09:11:00") || [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay()))) return console.log("pre-open: nothing to record now");
  keepAwake();
  const rows: string[] = [];
  for (let m = 0; m <= 10; m++) {
    const due = at(`09:${String(m).padStart(2, "0")}:20`);
    if (!once && due < Date.now() - 30_000) continue;
    if (!once) await new Promise((r) => setTimeout(r, Math.max(0, due - Date.now())));
    try {
      const got = await reading();
      // on a holiday NSE repeats the last trading day's figures
      if (got[0]?.split(",")[1]?.includes(`-${day.slice(0, 4)}`) && Date.parse(got[0].split(",")[1].slice(0, 11) + " 12:00 UTC") === Date.parse(`${day}T12:00:00Z`)) rows.push(...got);
      else console.log("pre-open: NSE has no figures for today");
    } catch (error) {
      console.log(`pre-open: ${(error as Error).message}`);
    }
    if (once) break;
  }
  if (!rows.length) return;
  fs.mkdirSync("data_history/preopen", { recursive: true });
  const file = `data_history/preopen/${day}${once ? "-late" : ""}.csv.gz`;
  fs.writeFileSync(file, gzipSync(["read_at,nse_time,symbol,series,prev_close,iep,final_price,buy_qty,sell_qty", ...rows].join("\n")));
  console.log(`pre-open: ${rows.length} rows in ${file}`);
}

void main();
