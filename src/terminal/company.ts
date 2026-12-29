// What the saved TigZig files hold on one company: warnings, funds that own it, insider and takeover filings,
// pledges, related party dealings, sustainability figures and announcements. The evening job refreshes the files.
import fs from "node:fs";
import { col, table, text, type Block } from "./kit.js";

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

/** Warnings worth seeing before anything else. */
export function warnings(symbol: string): Block[] {
  return (intel()?.risk?.[symbol] ?? []).map(([level, said]) => text(`⚠ ${level === "high" ? "Serious: " : ""}${said}`));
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
