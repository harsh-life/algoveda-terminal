// What the saved TigZig files hold on one company: warnings, funds that own it, insider and takeover filings,
// pledges, related party dealings, sustainability figures and announcements. The evening job refreshes the files.
import fs from "node:fs";
import zlib from "node:zlib";
import { col, table, text, type Block } from "./kit.js";
import { bars, nseSymbol } from "./market.js";

interface Company {
  insider?: string[][]; takeover?: string[][]; pledge?: string[][]; esg?: string[][]; news?: string[][];
  related?: { period: string; crore: number; top: [string, string, number][] };
}
interface Library { companies?: Record<string, Company>; funds?: { month: string; holdings: Record<string, [string, string, number][]> } }
interface Intel { risk?: Record<string, [string, string][]>; funds?: { month: string; funds: number; stocks: Record<string, [number, number | null, number]> } }

const cache = new Map<string, { at: number; data: unknown }>();
/** A large file, read again only when it has changed. */
function load<T>(file: string): T | null {
  try {
    const at = fs.statSync(file).mtimeMs;
    if (cache.get(file)?.at !== at) cache.set(file, { at, data: JSON.parse(fs.readFileSync(file, "utf8")) });
    return cache.get(file)!.data as T;
  } catch { return null; }
}
const library = () => load<Library>("state/library.json");
const intel = () => load<Intel>("state/intel.json");

export const hasRecords = (symbol: string) => !!library()?.companies?.[symbol];

const BULK = "data_history/bulk_deals.csv.gz";
let bulk: { at: number; rows: string[][] } | null = null;
/** Rows of day, symbol, client, side, shares, price. */
function bulkDeals(): string[][] {
  try {
    const at = fs.statSync(BULK).mtimeMs;
    if (bulk?.at !== at) {
      const lines = zlib.gunzipSync(fs.readFileSync(BULK)).toString("utf8").trim().split(/\r?\n/).slice(1);
      // a client's name may be quoted and hold commas, so take the other fields from both ends
      bulk = { at, rows: lines.map((l) => { const p = l.split(","); return [p[0], p[1], p.slice(2, -3).join(","), ...p.slice(-3)]; }) };
    }
    return bulk.rows;
  } catch { return []; }
}

/** Crore rupees bought, net, in the last 30 days by those who did not sell it back the same day. */
export function netBulkBuying(symbol: string, rows = bulkDeals(), now = Date.now()): number {
  const since = new Date(now - 30 * 864e5).toISOString().slice(0, 10);
  const by = new Map<string, { net: number; traded: number; rupees: number }>();
  for (const [day, sym, client, side, qty, price] of rows) {
    if (sym !== symbol || day < since) continue;
    const k = `${day}|${client}`, x = by.get(k) ?? { net: 0, traded: 0, rupees: 0 };
    const signed = side.toUpperCase() === "BUY" ? +qty : -qty;
    by.set(k, { net: x.net + signed, traded: x.traded + +qty, rupees: x.rupees + signed * +price });
  }
  return [...by.values()].filter((x) => Math.abs(x.net) > x.traded / 2).reduce((t, x) => t + x.rupees, 0) / 1e7;
}

/** What past prices say about a share in this state (python -m quant.pumps, 2019 to 2026). */
export function riseWarning(closes: number[]): string | null {
  if (closes.length < 21) return null;
  const up = (closes.at(-1)! / closes.at(-21)! - 1) * 100;
  if (up < 30) return null;
  const after = up >= 100 ? "lost 11% on average over the next 20 days, and more than 1 in 3 lost a quarter or more"
    : up >= 50 ? "lost 5% on average over the next 20 days, and about 1 in 6 lost a quarter or more"
    : "lost a little over 1% on average over the next 20 days, against nothing for shares in general";
  return `Up ${up.toFixed(0)}% in 20 sessions. Shares that had run this far ${after} (after costs). A locked lower limit can stop you selling.`;
}

/** Warnings worth seeing before anything else. */
export function warnings(symbol: string): Block[] {
  const known = (intel()?.risk?.[symbol] ?? []).map(([level, said]) => text(`⚠ ${level === "high" ? "Serious: " : ""}${said}`));
  const rise = riseWarning((bars(symbol, 21) ?? []).map((b) => b.c));
  const bought = netBulkBuying(nseSymbol(symbol));
  return [
    ...known,
    ...(rise ? [text(`⚠ ${rise}`)] : []),
    ...(bought > 1 ? [text(`⚠ Large net buying in bulk deals in the last 30 days (Rs ${bought.toFixed(0)} crore). This is not a good sign by itself: from 2021 to 2026 such shares trailed the average share by 2 to 4% over the next 20 days.`)] : []),
  ];
}

const number = (v: string) => (v !== "" && Number.isFinite(Number(v)) ? Number(v) : v);
/** A table from rows of text; the headings ending in * hold numbers. */
function rows(title: string, heads: string[], values: (string | number)[][] | undefined): Block[] {
  if (!values?.length) return [];
  const columns = heads.map((h, i) => col(`c${i}`, h.replace("*", ""), h.endsWith("*") ? "num" : "text"));
  return [table(columns, values.map((v) => Object.fromEntries(v.map((x, i) => [`c${i}`, heads[i].endsWith("*") ? number(String(x)) : x]))), title)];
}

export function records(symbol: string): Block[] {
  const all = library();
  if (!all) return [text("Company filings are not on this computer yet. They arrive with the evening job.")];
  const c = all.companies?.[symbol] ?? {};
  const owned = intel()?.funds, mine = owned?.stocks[symbol];
  const holders = Object.entries(all.funds?.holdings ?? {}).flatMap(([name, list]) => list.filter((h) => h[0] === symbol).map((h) => [name, h[2]] as [string, number])).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const out: Block[] = [
    ...(mine ? [text(`Mutual funds: ${mine[0]} of ${owned!.funds} share funds tracked held it at ${owned!.month}${mine[1] == null ? "" : `, shares held ${mine[1] > 0 ? "up" : mine[1] < 0 ? "down" : "unchanged"}${mine[1] ? ` ${Math.abs(mine[1])}%` : ""} on the month`}.`)] : []),
    ...rows(`Funds that hold it most, month to ${all.funds?.month}`, ["Fund", "% of the fund*"], holders),
    ...rows("Insider trades", ["Reported", "Who", "As", "Trade", "Shares*", "Value (Rs)*", "Holds after %*"], c.insider),
    ...rows("Takeover rule filings", ["Reported", "Acquirer", "Type", "Bought %*", "Sold %*", "Holds after %*"], c.takeover),
    ...rows("Promoter pledges and releases", ["Date", "Promoter", "Event", "Kind", "Share %*", "Tied up after %*", "Lender"], c.pledge),
    ...(c.related ? rows(`Related party dealings, period to ${c.related.period} (Rs ${c.related.crore} crore in all)`, ["With", "Kind", "Rs crore*"], c.related.top) : []),
    ...rows("Sustainability report", ["Item", "As filed*"], c.esg),
    ...(c.news?.length ? [{ type: "news" as const, title: "Company announcements", items: c.news.map(([at, kind, summary, link]) => ({ at, source: kind, title: summary, link })) }] : []),
  ];
  return out.length ? out : [text("No filings are saved for this company.")];
}
