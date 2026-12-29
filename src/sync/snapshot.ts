// Sends what the dashboard shows to Supabase, encrypted, so the website can display it.
//   npm run sync        (the running dashboard also does this every 5 minutes)
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_USERNAME and SITE_PASSWORD in .env.
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { events } from "../terminal/events.js";
import { leaders } from "../terminal/leaders.js";
import { liveNews } from "../terminal/live_news.js";
import { manualView } from "../terminal/manual.js";
import { overview } from "../terminal/overview.js";

export const ROUNDS = 600_000; // the website uses the same number

/** gzip, then AES-256-GCM with a key made from the passphrase. The tag is put after the data, as browsers expect. */
export function seal(value: unknown, password: string) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", pbkdf2Sync(password, salt, ROUNDS, 32, "sha256"), iv);
  const data = Buffer.concat([cipher.update(gzipSync(JSON.stringify(value))), cipher.final(), cipher.getAuthTag()]);
  return { salt: salt.toString("base64"), iv: iv.toString("base64"), data: data.toString("base64") };
}

/** The website makes the same string from what is typed, so both must be right to open the data. */
export const siteSecret = (user: string, password: string) => `${user.trim().toLowerCase()}\n${password}`;
/** Supabase signs people in by email address, so the username is given one that can receive nothing. */
export const loginEmail = (user: string) => `${user.trim().toLowerCase()}@algoveda.example.com`;

export const canSync = () => {
  dotenv.config({ path: path.resolve(".env"), quiet: true });
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SITE_USERNAME && (process.env.SITE_PASSWORD?.length ?? 0) >= 12);
};

export async function pushSnapshot() {
  if (!canSync()) throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_USERNAME and SITE_PASSWORD (12 characters or more) in .env.");
  const news = liveNews();
  const snapshot = {
    overview: overview(), leaders: leaders(), manual: manualView(), events: events(),
    filings: news.filings.slice(0, 60),
  };
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { error } = await db.from("site_snapshot").upsert({ id: 1, updated_at: new Date().toISOString(), ...seal(snapshot, siteSecret(process.env.SITE_USERNAME!, process.env.SITE_PASSWORD!)) });
  if (error) throw new Error(error.message);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // headlines, filings and the briefing load in the background, so ask once and give them time
  // the scheduled task leaves it to the dashboard when that is running
  if (process.argv.includes("--unless-dashboard")) {
    const up = await fetch(`http://localhost:${process.env.ALGOVEDA_PORT ?? 4177}/api/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
    if (up) process.exit(0);
  }
  process.env.ALGOVEDA_DATA ??= "data500";
  if (!canSync()) { console.log("website not set up in .env, nothing sent"); process.exit(0); }
  liveNews();
  events();
  setTimeout(() => pushSnapshot().then(() => { console.log("website data sent"); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); }), 45_000);
}
