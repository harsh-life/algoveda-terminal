// Run by GitHub Actions every few minutes, so the website's news stays current while your computer is off.
// It reads headlines and company filings and writes its own encrypted row (id 2). Portfolios and prices
// stay as your computer last sent them. Logs of a public repo are public, so nothing read is printed.
import { canSync, openRow, seal, siteSecret, updateImpacts } from "./snapshot.js";
import { createClient } from "@supabase/supabase-js";
import { briefNow, sortEvents, type Brief } from "../terminal/events.js";
import { fetchFilings } from "../terminal/filings.js";
import { refreshNews, stories } from "../terminal/news.js";
import { tone } from "../research/signals.js";

const BRIEF_EVERY = 30 * 60_000; // the free Gemini limit is small

async function main() {
  if (!canSync()) { console.log("not set up: add the repository secrets (see README)"); return; }
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const password = siteSecret(process.env.SITE_USERNAME!, process.env.SITE_PASSWORD!);
  await refreshNews();
  const since = new Date(Date.now() - 864e5).toISOString();
  const recent = stories().filter((s) => s.at >= since);
  if (!recent.length) throw new Error("no headlines could be fetched");

  const { data: old } = await db.from("site_snapshot").select("*").eq("id", 2).maybeSingle();
  let brief: Brief | null = null;
  try { brief = old ? (openRow(old, password) as { events: { brief: Brief | null } }).events.brief : null; } catch { /* the password changed */ }
  if (process.env.GEMINI_API_KEY && (!brief || Date.now() - Date.parse(brief.at) >= BRIEF_EVERY)) {
    try { brief = (await briefNow()) ?? brief; } catch { console.log("briefing not renewed"); }
  }
  // NSE often refuses cloud servers; the site then keeps the filings your computer sent
  const filings = await fetchFilings().catch(() => { console.log("NSE did not give filings to this server"); return []; });
  // which symbols exist is taken from what your computer last sent
  const { data: mine } = await db.from("site_snapshot").select("*").eq("id", 1).maybeSingle();
  let known: string[] = [];
  try { known = mine ? (openRow(mine, password) as { stocks?: string[][] }).stocks?.map((r) => r[0]) ?? [] : []; } catch { /* the password changed */ }
  const { impacts, seen } = await updateImpacts(db, new Set(known));
  const tones = recent.map((s) => tone(s.title));
  const body = {
    events: { themes: sortEvents(recent), brief },
    filings: filings.slice(0, 60),
    impacts, seen,
    mood: { count: recent.length, tone: tones.reduce((a, b) => a + b, 0) / tones.length },
  };
  const { error } = await db.from("site_snapshot").upsert({ id: 2, updated_at: new Date().toISOString(), ...seal(body, password) });
  if (error) throw new Error(error.message);
  console.log("website news sent");
}

main().then(() => process.exit(0), (e) => { console.error((e as Error).message); process.exit(1); });
