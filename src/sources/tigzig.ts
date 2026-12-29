// Company risk flags, money flows and mutual fund holdings from TigZig's free public files (api.tigzig.com),
// which are built from NSE, NSDL, AMFI and RBI publications. Its pages give no licence beyond "as is", so this
// is for your own use: it reaches the website only inside the encrypted snapshot. Read once a day and cached.
import fs from "node:fs";
import { gunzipSync } from "node:zlib";

const BASE = "https://api.tigzig.com";
const CACHE = "state/intel.json";
const DAY = 864e5;

/** Comma separated values with quoted fields, which may hold commas and line breaks. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const [head = [], ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

async function file(path: string) {
  const res = await fetch(`${BASE}/${path}`, { headers: { "User-Agent": "algoveda" }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  return parseCsv((path.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8").replace(/^\uFEFF/, ""));
}

export type Flag = ["high" | "watch", string];
type Rows = Record<string, string>[];

// columns of the company summary that hold "yes" or the date it last happened
const EVENTS: [string, "high" | "watch", string][] = [
  ["In insolvency", "high", "In insolvency"], ["Under severe exchange action", "high", "Under severe exchange action"],
  ["Loan default disclosed", "high", "Loan default disclosed"], ["Fraud, default or arrest disclosed", "high", "Fraud, default or arrest disclosed"],
  ["Forensic audit", "high", "Forensic audit"], ["Agency search or investigation", "watch", "Agency search or investigation"],
  ["Pledged shares invoked", "high", "Lender sold pledged shares"], ["Auditor resigned, problem cited", "high", "Auditor resigned, citing a problem"],
  ["Results delayed or not filed", "high", "Results delayed or not filed"], ["Over half the company pledged", "high", "Over half the company is pledged"],
  ["Auditor resigned", "watch", "Auditor resigned"], ["Auditor raised a concern", "watch", "Auditor raised a concern"], ["Regulator action", "watch", "Regulator action"],
  ["Debt settled or restructured", "watch", "Debt settled or restructured"], ["Dues to authorities unpaid", "watch", "Dues to authorities unpaid"],
  ["Promoter sold 5% or more at once", "watch", "Promoter sold 5% or more at once"], ["Most of promoter holding encumbered", "watch", "Most of the promoter's holding is encumbered"],
];

export function riskFlags(summary: Rows, surveillance: Rows, pledges: Rows, ratings: Rows, now = Date.now()) {
  const risk: Record<string, Flag[]> = {};
  const add = (symbol: string, level: "high" | "watch", text: string) => {
    if (symbol && !risk[symbol]?.some((f) => f[1] === text)) (risk[symbol] ??= []).push([level, text]);
  };
  const recent = (value: string, days: number) => now - Date.parse(value) <= days * DAY;
  for (const r of surveillance) {
    const symbol = r.current_symbol || r.symbol;
    for (const [column, name] of [["gsm_stage", "Graded surveillance (GSM)"], ["long_term_asm_stage", "Long term surveillance (ASM)"], ["short_term_asm_stage", "Short term surveillance (ASM)"], ["esm_stage", "Small company surveillance (ESM)"]]) {
      if (r[column] !== "") add(symbol, column === "gsm_stage" || Number(r[column]) > 1 ? "high" : "watch", `${name}, stage ${r[column]}`);
    }
    if (r.is_irp === "true") add(symbol, "high", "In insolvency");
    if (r.is_bz_sz === "true") add(symbol, "high", "Trade for trade only: no same day selling");
  }
  // the latest quarter filed by each company
  const latest = new Map<string, Record<string, string>>();
  for (const r of pledges) {
    const symbol = r.current_symbol || r.nse_symbol;
    if (!latest.has(symbol) || Date.parse(r.shp_quarter) > Date.parse(latest.get(symbol)!.shp_quarter)) latest.set(symbol, r);
  }
  for (const [symbol, r] of latest) {
    const share = Number(r.perc_encumbered_promoter);
    if (share >= 10) add(symbol, share >= 50 ? "high" : "watch", `Promoters have pledged or tied up ${Math.round(share)}% of their shares (${r.shp_quarter})`);
  }
  for (const r of summary) {
    for (const [column, level, text] of EVENTS) {
      const v = r[column];
      if (v === "yes") add(r.Symbol, level, text);
      else if (v && v !== "no" && recent(v, 365)) add(r.Symbol, level, `${text} (${v})`);
    }
  }
  for (const r of ratings) {
    if (r.rating_action === "Downgrade" && recent(r.date_of_rating, 180)) add(r.current_symbol || r.nse_symbol, "watch", `Credit rating cut to ${r.credit_rating} by ${r.rating_agency.replace(/ (Ratings )?(Limited|Private Limited)$/, "")} (${r.date_of_rating})`);
  }
  for (const flags of Object.values(risk)) flags.sort((a, b) => (a[0] === b[0] ? 0 : a[0] === "high" ? -1 : 1));
  return risk;
}

/** What fund houses held at the last month end against the one before, over funds present in both. */
export function fundMoves(holdings: Rows) {
  const months = [...new Set(holdings.map((h) => h.month_end))].sort().slice(-2);
  if (months.length < 2) return { month: "", stocks: {}, bought: [], sold: [] };
  const [before, now] = months;
  const funds = (m: string) => new Set(holdings.filter((h) => h.month_end === m).map((h) => h.fund_code));
  const both = [...funds(now)].filter((f) => funds(before).has(f));
  const keep = new Set(both);
  const qty = new Map<string, { was: number; is: number; holders: number; price: number }>();
  for (const h of holdings) {
    if (!h.nse_symbol || h.asset_group !== "Equity" || !keep.has(h.fund_code) || (h.month_end !== before && h.month_end !== now)) continue;
    const x = qty.get(h.nse_symbol) ?? { was: 0, is: 0, holders: 0, price: 0 };
    if (h.month_end === now) { x.is += Number(h.quantity); x.holders++; x.price = Number(h.market_value_lakh) * 1e5 / Number(h.quantity); }
    else { x.was += Number(h.quantity); x.price ||= Number(h.market_value_lakh) * 1e5 / Number(h.quantity); }
    qty.set(h.nse_symbol, x);
  }
  const rows = [...qty].map(([symbol, x]) => ({ symbol, holders: x.holders, crore: Math.round(((x.is - x.was) * x.price) / 1e7), change: x.was > 0 ? Math.round((x.is / x.was - 1) * 100) : null }));
  const ranked = rows.filter((r) => Number.isFinite(r.crore)).sort((a, b) => b.crore - a.crore);
  return {
    month: now, funds: both.length,
    stocks: Object.fromEntries(rows.map((r) => [r.symbol, [r.holders, r.change, r.crore]])),
    bought: ranked.slice(0, 15), sold: ranked.slice(-15).reverse(),
  };
}

const series = (rows: Rows, date: string, value: string, keep: number) =>
  rows.filter((r) => r[value] !== "").map((r) => [r[date], Math.round(Number(r[value]) * 100) / 100] as [string, number]).sort((a, b) => a[0].localeCompare(b[0])).slice(-keep);

async function build() {
  const [summary, surveillance, pledges, ratings, holdings, fpi, dii, futures, sectors, funds, credit, schemes] = await Promise.all([
    file("downloads/vigil_signals_company_summary.csv"), file("vigil/v1/download/surveillance_flags.csv.gz"), file("vigil/v1/download/pledge_data.csv.gz"),
    file("vigil/v1/download/credit_ratings.csv.gz"), file("downloads/mf_portfolio_holdings.csv"), file("downloads/tremor_india_fpi_daily.csv"),
    file("downloads/tremor_india_dii_daily.csv"), file("downloads/tremor_india_index_futures_positions.csv"), file("downloads/tremor_india_fpi_sectors.csv"),
    file("downloads/tremor_india_mf_monthly.csv"), file("downloads/tremor_india_credit.csv"), file("mf/v1/download/scheme_details_latest.csv.gz"),
  ]);
  const lastFortnight = sectors.map((r) => r.fortnight_end).sort().at(-1);
  const months = [...new Set(credit.map((r) => r.month))].sort();
  const now = months.at(-1) ?? "", yearAgo = months.at(-13);
  const lent = new Map(credit.filter((r) => r.month === yearAgo).map((r) => [r.sector_code, Number(r.outstanding)]));
  return {
    at: new Date().toISOString(),
    risk: riskFlags(summary, surveillance, pledges, ratings),
    funds: fundMoves(holdings),
    fpi: series(fpi, "trading_date", "equity_net_inr_crore", 60),
    dii: series(dii, "trading_date", "all_dii_equity_net_inr_crore", 60),
    futures: series(futures.filter((r) => r.participant === "FII"), "date", "long_short_ratio", 250),
    sip: series(funds, "month", "sip_contribution_inr_crore", 36),
    equityFlow: series(funds, "month", "equity_net_inflow_inr_crore", 36),
    sectors: { date: lastFortnight, rows: sectors.filter((r) => r.fortnight_end === lastFortnight && r.net_inr_crore !== "" && !/total|sovereign/i.test(r.sector)).map((r) => [r.sector, Math.round(Number(r.net_inr_crore))]).sort((a, b) => Number(b[1]) - Number(a[1])) },
    credit: { date: now, rows: credit.filter((r) => r.month === now && r.level === "2" && (lent.get(r.sector_code) ?? 0) > 0).map((r) => [r.sector_name, Math.round((Number(r.outstanding) / lent.get(r.sector_code)! - 1) * 1000) / 10]).sort((a, b) => Number(b[1]) - Number(a[1])) },
    // the largest direct plans of share funds
    schemes: schemes.filter((s) => s.is_active === "true" && s.category_group_clean === "Equity Scheme" && s.scheme_plan === "Direct" && /growth/i.test(s.scheme_name) && !/idcw|dividend/i.test(s.scheme_name))
      .map((s) => [s.fund_name_latest, s.category_sub.replace(/ Fund$/, ""), Math.round(Number(s.amfi_daily_fund_aum_cr_all_plans) || 0), s.amfi_daily_riskometer])
      .sort((a, b) => Number(b[2]) - Number(a[2])).filter((s, i, all) => all.findIndex((x) => x[0] === s[0]) === i).slice(0, 80),
    downgrades: ratings.filter((r) => r.rating_action === "Downgrade" && (r.current_symbol || r.nse_symbol)).sort((a, b) => b.date_of_rating.localeCompare(a.date_of_rating)).slice(0, 25)
      .map((r) => [r.date_of_rating, r.current_symbol || r.nse_symbol, r.credit_rating, r.rating_agency]),
  };
}

export type Intel = Awaited<ReturnType<typeof build>>;
let tried = 0;

/** Today's figures, or the last ones that could be read. */
export async function intel(): Promise<Intel | null> {
  let old: Intel | null = null;
  try { old = JSON.parse(fs.readFileSync(CACHE, "utf8")) as Intel; } catch { /* first time */ }
  if (old && Date.now() - Date.parse(old.at) < 20 * 3600_000) return old;
  if (Date.now() - tried < 3600_000) return old;
  tried = Date.now();
  try {
    const fresh = await build();
    fs.mkdirSync("state", { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(fresh));
    return fresh;
  } catch (e) {
    console.log(`company flags and money flows not renewed: ${(e as Error).message.slice(0, 150)}`);
    return old;
  }
}
