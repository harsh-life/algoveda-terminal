// Creates (or updates) the website's one account from SITE_USERNAME and SITE_PASSWORD in .env.
//   npm run site-login
import { createClient } from "@supabase/supabase-js";
import { canSync, loginEmail } from "./snapshot.js";

if (!canSync()) throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_USERNAME and SITE_PASSWORD (12 characters or more) in .env.");
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const email = loginEmail(process.env.SITE_USERNAME!);
const account = { email, password: process.env.SITE_PASSWORD!, email_confirm: true, app_metadata: { site_viewer: true } };
const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
if (error) throw new Error(error.message);
// any other account, apart from those added with site-add, loses the right to view, so changing the username does not leave the old one open
for (const u of data.users) if (u.email !== email && u.app_metadata?.site_viewer && !u.app_metadata.added) await db.auth.admin.updateUserById(u.id, { app_metadata: { site_viewer: false } });
const old = data.users.find((u) => u.email === email);
const done = old ? await db.auth.admin.updateUserById(old.id, account) : await db.auth.admin.createUser(account);
if (done.error) throw new Error(done.error.message);
console.log(`website account ${old ? "updated" : "created"}`);
