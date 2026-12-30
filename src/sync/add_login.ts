// Gives one more person a login for the website, without changing the main one in .env.
//   ADD_USERNAME=name ADD_PASSWORD=... npm run site-add        (ADD_REMOVE=1 takes the access away)
// The data is encrypted with the main login, so that key is sealed again with the new person's own login and kept on
// their account, where only the secret key can write it. They see the same research, and practise with their own money.
// Run it again for each of them after changing the main username or password.
import { createClient } from "@supabase/supabase-js";
import { canSync, loginEmail, seal, siteSecret } from "./snapshot.js";

if (!canSync()) throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_USERNAME and SITE_PASSWORD (12 characters or more) in .env.");
const user = (process.env.ADD_USERNAME ?? "").trim().toLowerCase(), password = process.env.ADD_PASSWORD ?? "", remove = !!process.env.ADD_REMOVE;
if (!/^[a-z0-9._-]{3,40}$/.test(user)) throw new Error("ADD_USERNAME: 3 to 40 letters, digits, dots or dashes.");
if (!remove && password.length < 12) throw new Error("ADD_PASSWORD must be 12 characters or more.");
if (user === process.env.SITE_USERNAME!.trim().toLowerCase()) throw new Error("That is the main account: npm run site-login changes it.");

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const email = loginEmail(user);
const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
if (error) throw new Error(error.message);
const old = data.users.find((u) => u.email === email);
if (remove) {
  if (!old) throw new Error("No such account.");
  const done = await db.auth.admin.deleteUser(old.id);
  if (done.error) throw new Error(done.error.message);
  for (const table of ["paper_orders", "paper_history", "paper_watch", "paper_account"]) await db.from(table).delete().eq("owner", user);
  console.log(`account ${user} removed`);
} else {
  const key = seal(siteSecret(process.env.SITE_USERNAME!, process.env.SITE_PASSWORD!), siteSecret(user, password));
  // their own practice money, in rupees and in dollars; what they already have is left as it is
  const books = await db.from("paper_account").upsert([{ owner: user, id: 1, start: 100000, cash: 100000 }, { owner: user, id: 2, start: 10000, cash: 10000 }], { onConflict: "owner,id", ignoreDuplicates: true });
  if (books.error) throw new Error(`${books.error.message} (run src/pulse/db/site_trading.sql first)`);
  const account = { email, password, email_confirm: true, app_metadata: { site_viewer: true, added: true, book: user, key } };
  const done = old ? await db.auth.admin.updateUserById(old.id, account) : await db.auth.admin.createUser(account);
  if (done.error) throw new Error(done.error.message);
  console.log(`account ${user} ${old ? "updated" : "created"}`);
}
