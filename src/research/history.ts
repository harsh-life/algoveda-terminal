// Point-in-time records that make backtests honest, all from free public sources:
//   which shares were in an index on each date, cash dividends, who held index futures, and an index with dividends.
import fs from "node:fs";
import path from "node:path";
import { request } from "../sources/http.js";
import { csvRows } from "../sources/nsefiles.js";
import { parseParticipantOi } from "../sources/nsefiles.js";
import { fetchYahoo } from "../data/yahoo.js";
import { readBars, writeBars } from "../data/store.js";

export const HISTORY = path.resolve(process.env.ALGOVEDA_HISTORY ?? "data_history");
const file = (name: string) => path.join(HISTORY, name);
const lines = (name: string) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), "utf8").trim().split(/\r?\n/).slice(1).filter(Boolean) : []);
const save = (name: string, head: string, rows: string[]) => {
  fs.mkdirSync(HISTORY, { recursive: true });
  fs.writeFileSync(file(name), [head, ...rows].join("\n") + "\n");
};
const today = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10); // Indian time
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = async (url: string) => (await request(url, {}, 60_000)).text();

async function retry<T>(job: () => Promise<T>, tries = 4, pause = 3000): Promise<T> {
  for (let k = 1; ; k++) {
    try {
      return await job();
    } catch (e) {
      if (k >= tries || (e as Error).message === "HTTP 404") throw e;
      await sleep(k * pause);
    }
  }
}

/* ---------------------------------------------------------------- index membership */
export const INDEXES = ["nifty100", "nifty500"];
const key = (symbol: string) => symbol.replace(/[^A-Za-z0-9]/g, "_"); // the price files' naming
// An independent, MIT licensed reconstruction from NSE's change announcements, checked against archived official lists.
const PIT = "https://raw.githubusercontent.com/marketcalls/india-index-pit-universe/main/broad/snapshots";

/** Month end membership since 2015, under the tickers in use at the time. */
export async function fetchMembers(log: (s: string) => void = console.log) {
  for (const index of INDEXES) {
    const rows = csvRows(await retry(() => text(`${PIT}/${index.toUpperCase()}.csv`))).filter((r) => r.date && r.symbol);
    const size = Number(index.replace("nifty", ""));
    const dates = new Set(rows.map((r) => r.date));
    // a cut off or error page must not pass for the history
    if (dates.size < 60 || rows.length < dates.size * size * 0.9) throw new Error(`${index}: the download looks incomplete`);
    save(`members_${index}.csv`, "date,symbol", rows.map((r) => `${r.date},${key(r.symbol)}`));
    log(`${index}: ${dates.size} month end lists, ${[...dates].sort()[0]} to ${[...dates].sort().at(-1)}`);
  }
}

/** Was the share in the index on that day, going by the newest month end list up to then? */
export function membership(index: string): (symbol: string, date: string) => boolean {
  const lists = new Map<string, Set<string>>();
  for (const row of lines(`members_${index}.csv`)) {
    const [date, symbol] = row.split(",");
    (lists.get(date) ?? lists.set(date, new Set()).get(date)!).add(symbol);
  }
  const dates = [...lists.keys()].sort();
  if (!dates.length) throw new Error(`No lists for "${index}". Run: npm run bot -- history members`);
  return (symbol, date) => lists.get(dates.filter((d) => d <= date).at(-1) ?? dates[0])!.has(key(symbol));
}

/* ----------------------------------------------------------------------- dividends */
/** Rupees per share named in an NSE corporate action line, adding interim, final and special together. */
export function dividendAmount(subject: string): number {
  let total = 0;
  for (const part of subject.split("/")) {
    if (!/div/i.test(part)) continue;
    const m = /(?:Rs\.?|Re\.?|₹)\s*-?\s*([0-9]+(?:\.[0-9]+)?)/i.exec(part);
    if (m) total += Number(m[1]);
  }
  return total;
}

export async function fetchDividends(log: (s: string) => void = console.log, from = 2019) {
  const got = new Map<string, number>();
  const dmy = (d: string) => d.split("-").reverse().join("-");
  for (let year = from; year <= Number(today().slice(0, 4)); year++) {
    for (const [a, b] of [["01-01", "06-30"], ["07-01", "12-31"]]) {
      const start = `${year}-${a}`;
      if (start > today()) continue;
      const rows = JSON.parse(await retry(() => text(`https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date=${dmy(start)}&to_date=${dmy(`${year}-${b}`)}`))) as { symbol: string; series: string; subject: string; exDate: string }[];
      for (const r of rows) {
        const amount = dividendAmount(r.subject ?? "");
        const ex = new Date(`${r.exDate} UTC`);
        if (amount > 0 && !Number.isNaN(ex.getTime())) got.set(`${r.symbol},${ex.toISOString().slice(0, 10)}`, amount);
      }
      await sleep(700);
    }
    log(`  dividends to ${year}: ${got.size}`);
  }
  save("dividends.csv", "symbol,exDate,amount", [...got].sort().map(([k, v]) => `${k},${v}`));
}

/* ------------------------------------------------------- participant open interest */
const OI_HEAD = "date,who,futLong,futShort,callLong,putLong,callShort,putShort";

export interface PositionDay { date: string; long: number; short: number }

/** Index futures held by one kind of trader, oldest first. */
export function positions(who = "FII"): PositionDay[] {
  return lines("participant_oi.csv").map((l) => l.split(",")).filter((p) => p[1] === who).map((p) => ({ date: p[0], long: Number(p[2]), short: Number(p[3]) }));
}

/** Adds every trading day not yet stored. The first run reaches back to 2019 and takes a few minutes. */
export async function fetchPositions(log: (s: string) => void = console.log) {
  const rows = lines("participant_oi.csv");
  const have = new Set(rows.map((r) => r.slice(0, 10)));
  const last = [...have].sort().at(-1);
  const want: string[] = [];
  for (let t = Date.parse(last ? last : "2019-01-01"); t <= Date.parse(today()); t += 864e5) {
    const d = new Date(t);
    const date = d.toISOString().slice(0, 10);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !have.has(date)) want.push(date);
  }
  let next = 0;
  let failed = 0;
  const worker = async () => {
    while (next < want.length) {
      const date = want[next++];
      const [y, m, d] = date.split("-");
      try {
        const csv = await retry(() => text(`https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${d}${m}${y}.csv`));
        for (const r of parseParticipantOi(csv)) rows.push([date, r.who, r.futLong, r.futShort, r.callLong, r.putLong, r.callShort, r.putShort].join(","));
      } catch (e) {
        if ((e as Error).message !== "HTTP 404") failed++; // 404 is a holiday
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  save("participant_oi.csv", OI_HEAD, rows.sort());
  log(`participant positions: ${new Set(rows.map((r) => r.slice(0, 10))).size} days stored${failed ? `, ${failed} could not be fetched (run again)` : ""}`);
}

/* -------------------------------------------------------- index including dividends */
const TOTAL_RETURN = "nifty_tr";
/** NIFTYBEES reinvests what the 50 companies pay, so it stands for the index with dividends, less a small fee. */
export async function fetchTotalReturn(log: (s: string) => void = console.log) {
  const bars = await fetchYahoo("NIFTYBEES.NS");
  writeBars(TOTAL_RETURN, bars, HISTORY);
  log(`index with dividends: ${bars.length} days to ${bars.at(-1)?.t}`);
}
export const totalReturnIndex = () => readBars(TOTAL_RETURN, HISTORY) ?? undefined;

/* ----------------------------------------------------------------------- gold fund */
export async function fetchGold(log: (s: string) => void = console.log) {
  const bars = await fetchYahoo("GOLDBEES.NS");
  writeBars("GOLDBEES", bars, HISTORY);
  log(`gold fund: ${bars.length} days to ${bars.at(-1)?.t}`);
}
/** Kept apart from the share prices, so only strategies that want gold ever see it. */
export const goldBars = () => readBars("GOLDBEES", HISTORY) ?? undefined;
