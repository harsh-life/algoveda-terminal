// The test a strategy must pass before real money: six months of practice trading, ahead of the Nifty
// after charges, and never more than 15% below its best.
export const DAYS_NEEDED = 126; // trading days, about six months
export const DROP_LIMIT = -15;

export interface Score { days: number; ret: number; nifty: number | null; worst: number; verdict: "pass" | "fail" | "testing"; why: string }

export function score(days: number, ret: number, nifty: number | null, worst: number): Score {
  const base = { days, ret, nifty, worst };
  if (worst < DROP_LIMIT) return { ...base, verdict: "fail", why: `fell ${(-worst).toFixed(1)}% from its best` };
  if (days < DAYS_NEEDED) return { ...base, verdict: "testing", why: `${days} of ${DAYS_NEEDED} trading days` };
  if (nifty == null) return { ...base, verdict: "testing", why: "no Nifty figure to compare with" };
  return ret > nifty ? { ...base, verdict: "pass", why: "ahead of the Nifty, drop within limit" } : { ...base, verdict: "fail", why: "did not beat the Nifty" };
}

interface Curve { t: string; equity: number }
/** Adds up accounts that are parts of one, over the days all of them have. */
export function combine(curves: Curve[][]): Curve[] {
  const maps = curves.map((c) => new Map(c.map((p) => [p.t, p.equity])));
  return curves[0].filter((p) => maps.every((m) => m.has(p.t))).map((p) => ({ t: p.t, equity: maps.reduce((s, m) => s + m.get(p.t)!, 0) }));
}
