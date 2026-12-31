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

export interface CloudOrder { id: number; symbol: string; side: "buy" | "sell"; kind: string; trigger: number | null; qty: number; status: string; created_at: string; filled_at: string | null; price: number | null; charges: number | null; note: string | null; target_pct?: number | null; stop_pct?: number | null }

const indiaDay = (t: string) => new Date(Date.parse(t) + 19_800_000).toISOString().slice(0, 10);

export interface Quote { price: number; prev: number | null; high: number | null; market_at: string | null }
export type DayBars = (symbol: string) => { t: string; h: number; c: number }[] | null;

/**
 * Every share ever traded: what was bought and sold, the profit taken and still open, and how far the share itself
 * moved on the day it was last sold (or the latest day, if none has been sold), so a sale can be set beside it.
 */
export function stockResults(orders: CloudOrder[], quotes: Map<string, Quote>, bars: DayBars = () => null) {
  const seen = new Map<string, { bought: number; paid: number; sold: number; got: number; net: number; held: number; cost: number; booked: number; charges: number; sale: { date: string; price: number } | null }>();
  for (const o of orders.filter((o) => o.status === "filled" && !o.symbol.startsWith("US:")).sort((a, b) => a.filled_at!.localeCompare(b.filled_at!) || a.id - b.id)) {
    const x = seen.get(o.symbol) ?? { bought: 0, paid: 0, sold: 0, got: 0, net: 0, held: 0, cost: 0, booked: 0, charges: 0, sale: null };
    const value = o.qty * Number(o.price), fee = Number(o.charges);
    x.charges += fee;
    if (o.side === "buy") { x.bought += o.qty; x.paid += value + fee; x.held += o.qty; x.cost += value + fee; }
    else if (x.held > 0) {
      const was = (x.cost / x.held) * o.qty;
      x.sold += o.qty; x.got += value; x.booked += value - fee - was; x.cost -= was; x.held -= o.qty;
      x.sale = { date: indiaDay(o.filled_at!), price: Number(o.price) };
    }
    seen.set(o.symbol, x);
  }
  const pct = (a: number, b: number) => (a / b - 1) * 100;
  const dayOfShare = (symbol: string, sale: { date: string; price: number } | null) => {
    const q = quotes.get(symbol), quoted = q?.market_at ? indiaDay(q.market_at) : null;
    const date = sale?.date ?? quoted;
    if (!date) return null;
    const list = bars(symbol) ?? [], i = list.findIndex((b) => b.t === date);
    // the exchange's own figures once the evening download has them, the live quote before that
    const [high, close, prev] = i > 0 ? [list[i].h, list[i].c, list[i - 1].c] : quoted === date && q?.prev ? [q.high, q.price, q.prev] : [null, null, null];
    if (!prev || close == null) return null;
    return { date, final: i > 0, high: high == null ? null : pct(high, prev), close: pct(close, prev), sold: sale ? pct(sale.price, prev) : null };
  };
  return [...seen].map(([symbol, x]) => {
    const price = quotes.get(symbol)?.price ?? (x.held ? x.cost / x.held : null);
    const open = x.held && price != null ? price * x.held - x.cost : 0;
    return { symbol, bought: x.bought, avgBuy: x.paid / x.bought, sold: x.sold, avgSell: x.sold ? x.got / x.sold : null, held: x.held, price, booked: x.booked, open,
      total: x.booked + open, totalPct: ((x.booked + open) / x.paid) * 100, charges: x.charges, day: dayOfShare(symbol, x.sale) };
  }).sort((a, b) => b.total - a.total);
}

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
    open: newest.filter((o) => o.status === "open").map((o) => ({ id: o.id, symbol: o.symbol, side: what(o), qty: o.qty, price: quotes.get(o.symbol) ?? null, placed: indiaDay(o.created_at), note: o.note, target: o.target_pct ?? null, stop: o.stop_pct ?? null })),
    done: newest.filter((o) => o.status !== "open").slice(0, 30).map((o) => ({ date: indiaDay(o.filled_at ?? o.created_at), symbol: o.symbol, side: what(o), qty: o.qty, price: o.price == null ? null : Number(o.price), note: o.note ?? o.status })),
  };
}

let pricedAt = 0;
export async function cloudView(bars?: DayBars) {
  // the database keeps prices fresh in market hours; this covers the dashboard being opened at other times
  if (Date.now() - pricedAt > 60_000) { pricedAt = Date.now(); await call("paper_refresh").catch(() => {}); }
  const client = await db();
  const [a, o, q] = await Promise.all([client.from("paper_account").select("*").eq("id", 1).single(), client.from("paper_orders").select("*").order("id", { ascending: false }).limit(1000), client.from("paper_quotes").select("symbol,price,prev,high,market_at")]);
  const error = a.error ?? o.error ?? q.error;
  if (error) throw new Error(error.message);
  const quotes = q.data as (Quote & { symbol: string })[];
  const figures = new Map(quotes.map((x) => [x.symbol, { price: Number(x.price), prev: x.prev == null ? null : Number(x.prev), high: x.high == null ? null : Number(x.high), market_at: x.market_at }]));
  const view = accountView(a.data as { start: number; cash: number }, o.data as CloudOrder[], new Map(quotes.map((x) => [x.symbol, Number(x.price)])), new Map(quotes.filter((x) => x.prev != null).map((x) => [x.symbol, Number(x.prev)])));
  return { ...view, results: stockResults(o.data as CloudOrder[], figures, bars) };
}

let known: string[] = [];
/** Every listed share, so the dashboard's order form knows them all. */
export async function cloudSymbols() {
  if (!known.length) known = ((await call("stocks_all").catch(() => [])) as string[][]).map((r) => r[0]);
  return known;
}

/** An order, cancel or reset asked for on the dashboard. Returns what to tell the person. */
export async function cloudAction(b: Record<string, unknown>): Promise<string> {
  if (b.action === "order") {
    const percent = (v: unknown) => (b.side === "buy" && Number(v) > 0 ? Number(v) : null);
    return String(await call("paper_place", { p_symbol: String(b.symbol ?? ""), p_side: String(b.side), p_qty: Math.floor(Number(b.qty)), p_stop: percent(b.stop), p_target: percent(b.target) }));
  }
  if (b.action === "exits") {
    // empty means "no such order"; anything else must be a number, or it would be read as "remove"
    const number = (v: unknown) => { if (v === "" || v == null) return null; if (!Number.isFinite(Number(v))) throw new Error("Enter the percentage as a number"); return Number(v); };
    const target = number(b.target), stop = number(b.stop), said: string[] = [];
    for (const s of Array.isArray(b.symbols) ? b.symbols.slice(0, 60) : []) {
      said.push(String(await call("paper_exits", { p_symbol: String(s), p_target: target, p_stop: stop }).catch((e: Error) => `${s}: ${e.message}`)));
    }
    return said.join(" | ") || "Nothing is held or waiting.";
  }
  if (b.action === "cancel") await call("paper_cancel", { p_id: Number(b.id) });
  else if (b.action === "reset") await call("paper_reset", { p_amount: Number(b.amount) });
  else throw new Error("Unknown action");
  return "";
}
