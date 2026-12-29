import "dotenv/config";
import { pathToFileURL } from "node:url";
import https from "node:https";
import { getSupabaseClient } from "../db/supabase_client.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
// How far back to pull each run. Wider than the run interval so a missed or
// failed run doesn't create a permanent gap - dedup on nse_did (the unique
// constraint below) makes re-fetching overlap harmless.
const LOOKBACK_DAYS = 15;

function httpsGet(url: string, headers: Record<string, string>, timeoutMs = 15000): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: timeoutMs, family: 4 }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("timeout", () => req.destroy(new Error("request timed out")));
    req.on("error", reject);
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Since May 2026 insider filings are XBRL files. The old /api/corporates-pit list still answers, but with
// nothing recent; /api/corporates-pit-gg lists the new files. NSE also moved from nseindia.com to nseindia.in.
// Neither is a documented API, so it can change again.
const HOST = "https://www.nseindia.in";
const headers = (accept: string) => ({ "User-Agent": USER_AGENT, Accept: accept, Referer: `${HOST}/companies-listing/corporate-filings-insider-trading` });

/** Follows NSE's own redirects, and no others. */
async function fetchText(url: string, accept: string, hops = 3): Promise<string> {
  const res = await httpsGet(url, headers(accept), 30_000);
  const to = res.headers.location;
  if (res.status >= 300 && res.status < 400 && typeof to === "string" && hops > 0) {
    const next = new URL(to, url);
    if (/(^|\.)nseindia\.(com|in)$/.test(next.hostname)) return fetchText(next.href, accept, hops - 1);
  }
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return res.body;
}

function formatNseDate(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

type PitRecord = {
  symbol: string;
  company: string;
  acqName: string | null;
  personCategory: string | null;
  tdpTransactionType: string | null;
  securitiesTypePost: string | null;
  secAcq: string | null;
  secVal: string | null;
  afterAcqSharesPer: string | null;
  acqMode: string | null;
  intimDt: string | null;
  acqfromDt: string | null;
  did: string;
};

export interface FiledEntry { appId: string; symbol: string; companyName: string; xmlFileName: string }

/** One filing can hold several trades; each has its own "context" in the file. Dates there are already ISO. */
export function parseFiling(xml: string, f: FiledEntry): PitRecord[] {
  const byContext = new Map<string, Record<string, string>>();
  for (const m of xml.matchAll(/<[\w-]+:(\w+) contextRef="([^"]+)"[^>]*>([^<]*)</g)) {
    const [, tag, context, value] = m;
    (byContext.get(context) ?? byContext.set(context, {}).get(context)!)[tag] = value.trim().replace(/&amp;/g, "&");
  }
  return [...byContext].flatMap(([context, v]) => {
    const type = v.SecuritiesAcquiredOrDisposedTransactionType;
    if (!type) return [];
    const after = Number(v.SecuritiesHeldPostAcquistionOrDisposalPercentageOfShareholding);
    return [{
      symbol: f.symbol, company: f.companyName,
      acqName: v.NameOfThePerson ?? null,
      personCategory: v.CategoryOfPerson ?? null,
      tdpTransactionType: type,
      securitiesTypePost: v.TypeOfInstrument ?? null,
      secAcq: v.SecuritiesAcquiredOrDisposedNumberOfSecurity ?? null,
      secVal: v.SecuritiesAcquiredOrDisposedValueOfSecurity ?? null,
      // the file gives a fraction
      afterAcqSharesPer: Number.isFinite(after) ? String(Math.round(after * 1e6) / 1e4) : null,
      acqMode: v.ModeOfAcquisitionOrDisposal ?? null,
      intimDt: v.DateOfIntimationToCompany ?? null,
      acqfromDt: v.DateOfAllotmentAdviceOrAcquisitionOfSharesOrSaleOfSharesSpecifyFromDate ?? null,
      did: `${f.appId}-${context}`,
    }];
  });
}

async function listFilings(attempts = 3): Promise<FiledEntry[]> {
  const to = new Date();
  const from = new Date(to.getTime() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const url = `${HOST}/api/corporates-pit-gg?index=equities&from_date=${formatNseDate(from)}&to_date=${formatNseDate(to)}`;
  for (let attempt = 1; ; attempt++) {
    try {
      return (JSON.parse(await fetchText(url, "application/json")).data ?? []) as FiledEntry[];
    } catch (err) {
      if (attempt >= attempts) throw err;
      console.warn(`[insider_trading_pull] attempt ${attempt}/${attempts} failed (${err instanceof Error ? err.message : err})`);
      await sleep(attempt * 4000);
    }
  }
}

export async function pullInsiderTrading(): Promise<{ inserted: number; skipped: number }> {
  const supabase = getSupabaseClient();

  let filings: FiledEntry[];
  try {
    filings = await listFilings();
  } catch (err) {
    console.warn("[insider_trading_pull] NSE fetch failed, skipping this run:", err instanceof Error ? err.message : err);
    return { inserted: 0, skipped: 0 };
  }

  const { data: universe } = await supabase.from("nse_universe").select("ticker");
  const validTickers = new Set((universe ?? []).map((u) => u.ticker as string));

  // a filing already stored is not downloaded again
  const { data: stored } = await supabase.from("insider_trades").select("nse_did").order("ingested_at", { ascending: false }).limit(1000);
  const seen = new Set((stored ?? []).map((r) => String(r.nse_did).split("-")[0]));
  const wanted = filings.filter((f) => validTickers.has(f.symbol) && !seen.has(f.appId) && /^https:\/\/nsearchives\.nseindia\.(com|in)\/[^?]+\.xml$/.test(f.xmlFileName));
  const records: PitRecord[] = [];
  let unread = 0;
  for (const f of wanted) {
    try { records.push(...parseFiling(await fetchText(f.xmlFileName, "application/xml"), f)); }
    catch { unread++; }
    await sleep(200); // one at a time, gently
  }
  console.log(`[insider_trading_pull] ${filings.length} filings listed, ${wanted.length} new ones for tracked companies, ${unread} could not be read`);

  let inserted = 0;
  let skipped = 0;

  for (const r of records) {
    if (!r.symbol || !validTickers.has(r.symbol)) continue; // only real, known tickers - no hallucinated/unmatched symbols

    const transactionType = r.tdpTransactionType?.trim() || null;
    if (transactionType !== "Buy" && transactionType !== "Sell") continue; // skip non-directional/unclear entries

    const { error } = await supabase.from("insider_trades").insert({
      ticker: r.symbol,
      company_name: r.company ?? null,
      person_name: r.acqName ?? null,
      person_category: r.personCategory ?? null,
      transaction_type: transactionType,
      security_type: r.securitiesTypePost ?? null,
      quantity: r.secAcq ? Number(r.secAcq) : null,
      value: r.secVal ? Number(r.secVal) : null,
      shares_after_pct: r.afterAcqSharesPer ? Number(r.afterAcqSharesPer) : null,
      acquisition_mode: r.acqMode ?? null,
      intimation_date: r.intimDt,
      transaction_date: r.acqfromDt ?? r.intimDt,
      nse_did: String(r.did),
    });

    if (error) {
      if (error.code === "23505") skipped++; // already ingested - expected steady state
      else console.warn(`[insider_trading_pull] insert failed for ${r.symbol}:`, error.message);
    } else {
      inserted++;
    }
  }

  console.log(`[insider_trading_pull] done - ${records.length} trades read, ${inserted} inserted, ${skipped} duplicates skipped`);
  return { inserted, skipped };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  pullInsiderTrading().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
