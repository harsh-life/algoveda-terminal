// What was really paid, against what the paper session assumed.
import { loadSession, saveSession, type ActualFill } from "./paper.js";
import type { Universe } from "./types.js";

export function recordFill(name: string, fill: ActualFill) {
  const s = loadSession(name);
  const same = (f: ActualFill) => f.date === fill.date && f.symbol === fill.symbol && f.side === fill.side;
  if (!s.state.journal.some((j) => j.price && j.symbol === fill.symbol && j.side === fill.side && j.t === fill.date)) throw new Error(`Session "${name}" has no ${fill.side} of ${fill.symbol} on ${fill.date}.`);
  s.actualFills = [...(s.actualFills ?? []).filter((f) => !same(f)), fill];
  saveSession(s);
}

export interface FillRow { date: string; symbol: string; side: "buy" | "sell"; assumed: number; typicalBps: number | null; actual: number | null; actualBps: number | null }

/** Positive basis points mean worse than assumed: paid more on a buy, got less on a sell. */
export function fillReport(name: string, universe: Universe): FillRow[] {
  const s = loadSession(name);
  return s.state.journal.filter((j) => j.price && j.side && j.symbol).map((j) => {
    const side = j.side as "buy" | "sell";
    const worse = (price: number) => ((price - j.price!) / j.price!) * 10_000 * (side === "buy" ? 1 : -1);
    const bar = universe.get(j.symbol!)?.find((b) => b.t === j.t);
    const actual = s.actualFills?.find((f) => f.date === j.t && f.symbol === j.symbol && f.side === side)?.price ?? null;
    // a stop fills during the day at its own level, so the day's average says nothing about it
    const typical = bar && j.kind === "fill" ? worse((bar.h + bar.l + bar.c) / 3) : null;
    return { date: j.t, symbol: j.symbol!, side, assumed: j.price!, typicalBps: typical, actual, actualBps: actual === null ? null : worse(actual) };
  });
}
