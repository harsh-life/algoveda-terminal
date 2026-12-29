// Sets up and tests the 6 AM email, which the database sends by itself afterwards.
//   npm run digest            store RESEND_API_KEY, DIGEST_TO (addresses, comma separated) and DIGEST_FROM from .env and send one now
//   npm run digest -- preview write today's mail to state/digest.html without sending
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { canSync } from "./snapshot.js";

if (!canSync()) { console.log("website not set up in .env"); process.exit(1); }
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const fail = (why: string): never => { console.log(why); process.exit(1); };

if (process.argv[2] === "preview") {
  const { data, error } = await db.rpc("digest_build");
  if (error) fail(error.message);
  fs.writeFileSync("state/digest.html", `<meta charset="utf-8">${data}`);
  console.log("written to state/digest.html");
} else {
  const { RESEND_API_KEY: key, DIGEST_TO: to } = process.env;
  if (!key || !to) fail("add RESEND_API_KEY and DIGEST_TO to .env (see README), then run this again");
  const saved = await db.from("digest_settings").upsert({ id: 1, api_key: key, send_to: to, gemini_key: process.env.GEMINI_API_KEY ?? null, sender: process.env.DIGEST_FROM || "Algoveda <onboarding@resend.dev>" });
  if (saved.error) fail(saved.error.message);
  const { data, error } = await db.rpc("digest_run", { force: true });
  console.log(error ? error.message : data);
}
process.exit(0);
