import type { Bar, Decision, Params, StrategyContext, Universe } from "../types.js";
import { atr } from "../indicators.js";

export const num = (p: Params, k: string): number => Number(p[k]);

export function perSymbol<T>(universe: Universe, build: (bars: Bar[], sym: string) => T): Map<string, T> {
  const m = new Map<string, T>();
  for (const [sym, bars] of universe) m.set(sym, build(bars, sym));
  return m;
}

/** ATR-based protective levels. stopAtr = 0 disables. */
export function atrLevels(close: number, atrVal: number, stopAtr: number, trail: boolean): Pick<Decision, "stop" | "trailDist"> {
  if (!(stopAtr > 0) || !Number.isFinite(atrVal) || atrVal <= 0) return {};
  const dist = stopAtr * atrVal;
  return { stop: close - dist, trailDist: trail ? dist : undefined };
}

export function atrCache(universe: Universe, n: number) {
  return perSymbol(universe, (b) => atr(b, n));
}

export function calendarDaysHeld(ctx: StrategyContext, sym: string): number {
  const p = ctx.position(sym);
  return p ? Math.round((Date.parse(ctx.date) - Date.parse(p.entryDate)) / 86_400_000) : 0;
}

/** True on the first trading day of a new week, month, quarter or half year, judged by the whole universe's calendar. */
/** True on one trading day of each period: the first, or the one `later` days after it. */
export function rebalanceDays(universe: Universe, every: unknown, later = 0): (date: string) => boolean {
  const days = [...new Set([...universe.values()].flatMap((bars) => bars.map((b) => b.t)))].sort();
  const month = (d: string) => Number(d.slice(5, 7)) - 1;
  const key = every === "weekly" ? isoWeekKey
    : every === "quarterly" ? (d: string) => `${d.slice(0, 4)}-${Math.floor(month(d) / 3)}`
    : every === "halfyearly" ? (d: string) => `${d.slice(0, 4)}-${Math.floor(month(d) / 6)}`
    : (d: string) => d.slice(0, 7);
  const first = new Set(days.flatMap((d, i) => (i > 0 && key(d) !== key(days[i - 1]) && days[i + later] !== undefined ? [days[i + later]] : [])));
  return (date) => first.has(date);
}

export function isoWeekKey(date: string): string {
  const d = new Date(date + "T00:00:00Z");
  const day = (d.getUTCDay() + 6) % 7; // Monday=0
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${week}`;
}
