// The practice account the website uses, read and traded from this computer's dashboard, so both show the
// same trades. It signs in as the website's user, so the database applies the same rules to both.
import path from "node:path";
import dotenv from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loginEmail } from "./snapshot.js";

export const hasCloudAccount = () => {
  dotenv.config({ path: path.resolve(".env"), quiet: true });
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY && process.env.SITE_USERNAME && process.env.SITE_PASSWORD);
};

let signedIn: SupabaseClient | null = null;
let at = 0;
async function db() {
  if (signedIn && Date.now() - at < 45 * 60_000) return signedIn; // a sign in lasts an hour
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email: loginEmail(process.env.SITE_USERNAME!), password: process.env.SITE_PASSWORD! });
  if (error) throw new Error(`Could not sign in to the practice account: ${error.message}`);
  signedIn = client;
  at = Date.now();
  return client;
}

async function call(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await (await db()).rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as unknown;
}

export interface CloudOrder { id: number; symbol: string; side: "buy" | "sell"; kind: string; trigger: number | null; qty: number; status: string; created_at: string; filled_at: string | null; price: number | null; charges: number | null; note: string | null }

const indiaDay = (t: string) => new Date(Date.parse(t) + 19_800_000).toISOString().slice(0, 10);

/** The same shape the dashboard's page was drawn from, worked out from the orders. */
export function accountView(account: { start: number; cash: number }, orders: CloudOrder[], quotes: Map<string, number>, before = new Map<string, number>()) {
  const held = new Map<string, { qty: number; cost: number }>();
  for (const o of orders.filter((o) => !o.symbol.startsWith("US:")).filter((o) => o.status === "filled").sort((a, b) => a.filled_at!.localeCompare(b.filled_at!))) {
    const h = held.get(o.symbol) ?? { qty: 0, cost: 0 };
    if (o.side === "buy") { h.qty += o.qty; h.cost += o.qty * Number(o.price) + Number(o.charges); }
    else { h.cost -= (h.cost / h.qty) * o.qty; h.qty -= o.qty; }
    if (h.qty > 0) held.set(o.symbol, h); else held.delete(o.symbol);
  }
  const holdings = [...held].map(([symbol, h]) => {
    const price = quotes.get(symbol) ?? h.cost / h.qty;
    const prev = before.get(symbol); // the last close, for today's move
    return { symbol, qty: h.qty, paid: h.cost / h.qty, price, value: price * h.qty, gain: price * h.qty - h.cost, day: prev && quotes.has(symbol) ? (price / prev - 1) * 100 : null };
  });
  const what = (o: CloudOrder) => (o.kind === "market" ? o.side : `${o.side} ${o.kind} at ${Number(o.trigger)}`);
  const newest = orders.filter((o) => !o.symbol.startsWith("US:")).sort((a, b) => b.id - a.id);
  return {
    start: Number(account.start), cash: Number(account.cash), equity: Number(account.cash) + holdings.reduce((s, h) => s + h.value, 0), holdings,
    open: newest.filter((o) => o.status === "open").map((o) => ({ id: o.id, symbol: o.symbol, side: what(o), qty: o.qty, price: quotes.get(o.symbol) ?? null, placed: indiaDay(o.created_at) })),
    done: newest.filter((o) => o.status !== "open").slice(0, 30).map((o) => ({ date: indiaDay(o.filled_at ?? o.created_at), symbol: o.symbol, side: what(o), qty: o.qty, price: o.price == null ? null : Number(o.price), note: o.note ?? o.status })),
  };
}

let pricedAt = 0;
export async function cloudView() {
  // the database keeps prices fresh in market hours; this covers the dashboard being opened at other times
  if (Date.now() - pricedAt > 60_000) { pricedAt = Date.now(); await call("paper_refresh").catch(() => {}); }
  const client = await db();
  const [a, o, q] = await Promise.all([client.from("paper_account").select("*").eq("id", 1).single(), client.from("paper_orders").select("*").order("id", { ascending: false }).limit(500), client.from("paper_quotes").select("symbol,price,prev")]);
  const error = a.error ?? o.error ?? q.error;
  if (error) throw new Error(error.message);
  const quotes = q.data as { symbol: string; price: number; prev: number | null }[];
  return accountView(a.data as { start: number; cash: number }, o.data as CloudOrder[], new Map(quotes.map((x) => [x.symbol, Number(x.price)])), new Map(quotes.filter((x) => x.prev != null).map((x) => [x.symbol, Number(x.prev)])));
}

let known: string[] = [];
/** Every listed share, so the dashboard's order form knows them all. */
export async function cloudSymbols() {
  if (!known.length) known = ((await call("stocks_all").catch(() => [])) as string[][]).map((r) => r[0]);
  return known;
}

/** An order, cancel or reset asked for on the dashboard. Returns what to tell the person. */
export async function cloudAction(b: Record<string, unknown>): Promise<string> {
  if (b.action === "order") return String(await call("paper_place", { p_symbol: String(b.symbol ?? ""), p_side: String(b.side), p_qty: Math.floor(Number(b.qty)) }));
  if (b.action === "cancel") await call("paper_cancel", { p_id: Number(b.id) });
  else if (b.action === "reset") await call("paper_reset", { p_amount: Number(b.amount) });
  else throw new Error("Unknown action");
  return "";
}
