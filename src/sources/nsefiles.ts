// NSE's daily report files, published openly in its archive. End of day, newest first available.
import zlib from "node:zlib";
import { cached, request } from "./http.js";

const ARCHIVE = "https://nsearchives.nseindia.com";

/** The one file inside a zip, read through the zip's own index. */
export function unzipOne(zip: Buffer): Buffer {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("not a zip file");
  const entry = zip.readUInt32LE(end + 16);
  const method = zip.readUInt16LE(entry + 10);
  const size = zip.readUInt32LE(entry + 20);
  const local = zip.readUInt32LE(entry + 42);
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + size);
  return method === 8 ? zlib.inflateRawSync(data) : data;
}

/** Rows keyed by column name. NSE pads some headers and values with spaces. */
export function csvRows(text: string): Record<string, string>[] {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const keys = head.split(",").map((k) => k.trim());
  return lines.map((line) => {
    const p = line.split(",");
    return Object.fromEntries(keys.map((k, i) => [k, (p[i] ?? "").trim()]));
  });
}

/** Tries today and then earlier days, because weekends and holidays have no file. */
async function newestFile(name: string, url: (y: string, m: string, d: string) => string): Promise<Buffer> {
  return cached("nse-reports", name, 1800, async () => {
    const now = Date.now() + 19_800_000; // Indian time
    for (let back = 0; back < 10; back++) {
      const [y, m, d] = new Date(now - back * 864e5).toISOString().slice(0, 10).split("-");
      try {
        return Buffer.from(await (await request(url(y, m, d), {}, 30_000)).arrayBuffer());
      } catch (e) {
        if ((e as Error).message !== "HTTP 404") throw e;
      }
    }
    throw new Error(`no ${name} file in the last 10 days`);
  });
}

export interface Contract { symbol: string; date: string; expiry: string; kind: "CE" | "PE" | "FUT"; strike: number; close: number; settle: number; oi: number; oiChange: number; volume: number; underlying: number; prev: number }

let parsed: { from: Buffer; list: Contract[] } | null = null;

/** Every futures and options contract for the latest trading day. */
export async function derivatives(): Promise<Contract[]> {
  const zip = await newestFile("derivatives", (y, m, d) => `${ARCHIVE}/content/fo/BhavCopy_NSE_FO_0_0_0_${y}${m}${d}_F_0000.csv.zip`);
  if (parsed?.from !== zip) {
    const list = csvRows(unzipOne(zip).toString()).map((r): Contract => ({
      symbol: r.TckrSymb, date: r.TradDt, expiry: r.XpryDt,
      kind: r.OptnTp === "CE" || r.OptnTp === "PE" ? r.OptnTp : "FUT",
      strike: Number(r.StrkPric) || 0, close: Number(r.ClsPric), settle: Number(r.SttlmPric), oi: Number(r.OpnIntrst),
      oiChange: Number(r.ChngInOpnIntrst), volume: Number(r.TtlTradgVol), underlying: Number(r.UndrlygPric), prev: Number(r.PrvsClsgPric),
    }));
    parsed = { from: zip, list };
  }
  return parsed.list;
}

export interface Delivery { symbol: string; date: string; close: number; prev: number; volume: number; delivered: number; pct: number; turnover: number }

export async function delivery(): Promise<Delivery[]> {
  const file = await newestFile("delivery", (y, m, d) => `${ARCHIVE}/products/content/sec_bhavdata_full_${d}${m}${y}.csv`);
  return csvRows(file.toString()).filter((r) => r.SERIES === "EQ" || r.SERIES === "BE").map((r) => ({
    symbol: r.SYMBOL, date: r.DATE1, close: Number(r.CLOSE_PRICE), prev: Number(r.PREV_CLOSE), volume: Number(r.TTL_TRD_QNTY),
    delivered: Number(r.DELIV_QTY), pct: Number(r.DELIV_PER), turnover: Number(r.TURNOVER_LACS) / 100,
  }));
}

export interface Deal { kind: string; date: string; symbol: string; client: string; side: string; qty: number; price: number }

export async function deals(): Promise<Deal[]> {
  const lists = await Promise.all((["bulk", "block"] as const).map(async (kind) => {
    const text = await cached("nse-reports", kind, 900, async () => (await request(`${ARCHIVE}/content/equities/${kind}.csv`)).text());
    return csvRows(text).filter((r) => r.Symbol).map((r) => ({
      kind, date: r.Date, symbol: r.Symbol, client: r["Client Name"], side: r["Buy/Sell"], qty: Number(r["Quantity Traded"]), price: Number(r["Trade Price / Wght. Avg. Price"]),
    }));
  }));
  return lists.flat();
}

/** The strike at which option writers together would pay out least if it expired there. */
export function maxPain(rows: { kind: string; strike: number; oi: number }[]): number {
  const strikes = [...new Set(rows.map((r) => r.strike))];
  let best = NaN, least = Infinity;
  for (const at of strikes) {
    const pay = rows.reduce((s, r) => s + r.oi * Math.max(0, r.kind === "CE" ? at - r.strike : r.strike - at), 0);
    if (pay < least) { least = pay; best = at; }
  }
  return best;
}

export interface Participant { who: string; futLong: number; futShort: number; callLong: number; putLong: number; callShort: number; putShort: number }

export function parseParticipantOi(csv: string): Participant[] {
  // the first line is a title, the second holds the column names
  return csvRows(csv.trim().split(/\r?\n/).slice(1).join("\n")).filter((r) => /^(Client|DII|FII|Pro)$/.test(r["Client Type"])).map((r) => ({
    who: r["Client Type"], futLong: Number(r["Future Index Long"]), futShort: Number(r["Future Index Short"]),
    callLong: Number(r["Option Index Call Long"]), putLong: Number(r["Option Index Put Long"]),
    callShort: Number(r["Option Index Call Short"]), putShort: Number(r["Option Index Put Short"]),
  }));
}

/** Open interest by kind of trader for the last `count` trading days, newest first. */
export async function participantOi(count: number): Promise<{ date: string; rows: Participant[] }[]> {
  return cached("nse-reports", `participants ${count}`, 1800, async () => {
    const out: { date: string; rows: Participant[] }[] = [];
    const now = Date.now() + 19_800_000; // Indian time
    for (let back = 0; back < count * 2 + 10 && out.length < count; back++) {
      const date = new Date(now - back * 864e5).toISOString().slice(0, 10);
      const [y, m, d] = date.split("-");
      try {
        const rows = parseParticipantOi(await (await request(`${ARCHIVE}/content/nsccl/fao_participant_oi_${d}${m}${y}.csv`)).text());
        if (rows.length) out.push({ date, rows });
      } catch (e) {
        if ((e as Error).message !== "HTTP 404") throw e;
      }
    }
    if (!out.length) throw new Error("no participant file found");
    return out;
  });
}
