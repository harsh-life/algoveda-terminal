import type { Bar, Decision, Params, StrategyDef, Universe } from "../types.js";
import { atr, closes, realisedVol, sma } from "../indicators.js";
import { atrLevels, num, perSymbol, rebalanceDays } from "./common.js";
import { riskyOn } from "./crash_risk.js";

const on = (p: Params, k: string) => p[k] === true || p[k] === "true" || p[k] === 1;

export function zScores(values: number[]): number[] {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
  return values.map((v) => (sd > 0 ? (v - mean) / sd : 0));
}

/**
 * The method of NSE's Nifty200 Momentum 30 index, applied to whatever universe is loaded:
 * 6 and 12 month returns, each divided by yearly volatility, turned into z-scores and averaged.
 * Holdings stay while they rank inside `holdRank`, which keeps turnover and costs down.
 * `wLowVol` blends in a preference for calm stocks; `regime` goes to cash below the index's long average.
 */
export const nseMomentum: StrategyDef = {
  name: "nse_momentum",
  description: "NSE momentum index method: 6m and 12m volatility adjusted z-scores, rank buffer, optional low volatility blend and market gate.",
  defaults: { topN: 20, holdRank: 40, rebalance: "monthly", short: 126, long: 252, skip: 0, wLowVol: 0, regime: false, regimeN: 200, stopAtr: 0, atrN: 20, startOn: "", target: 0, maxHold: 126, day: 0 },
  grid: { topN: [15, 20, 30], holdRank: [30, 45, 60], wLowVol: [0, 0.25, 0.5] },
  validate: (p) => num(p, "holdRank") >= num(p, "topN") && num(p, "short") < num(p, "long"),
  create(p: Params, universe: Universe, benchmark?: Bar[]) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { c, vol: realisedVol(c, num(p, "long")), a: atr(b, num(p, "atrN")) };
    });
    const isRebalance = rebalanceDays(universe, p.rebalance, num(p, "day"));
    const bc = benchmark ? closes(benchmark) : [];
    const bSma = benchmark ? sma(bc, num(p, "regimeN")) : [];
    return {
      warmup: num(p, "long"),
      onBar(ctx) {
        // target: sell each holding at that % gain, or after maxHold days, instead of when it loses its rank
        const target = num(p, "target");
        const takeProfits: Decision[] = [];
        if (target > 0) {
          for (const symbol of ctx.symbols) {
            const pos = ctx.position(symbol);
            if (!pos) continue;
            const age = universe.get(symbol)!.filter((b) => b.t >= pos.entryDate && b.t <= ctx.date).length;
            // set again every day, so the level is measured from the price really paid
            takeProfits.push(age >= num(p, "maxHold") ? { symbol, want: "flat", reason: "held_too_long" } : { symbol, want: "long", takeProfit: pos.entryPrice * (1 + target / 100) });
          }
          if (!isRebalance(ctx.date) && ctx.date !== p.startOn) return takeProfits;
        }
        // startOn: one extra pick day, so a session begun mid month does not sit in cash until the next one
        if (!isRebalance(ctx.date) && ctx.date !== p.startOn) return [];
        const held = ctx.symbols.filter((s) => ctx.position(s));
        const sellAll = (reason: string): Decision[] => held.map((symbol) => ({ symbol, want: "flat", reason }));
        if (on(p, "regime")) {
          const bi = ctx.benchIdx();
          // with a target the holdings are waited out; a weak market only stops new buying
          if (bi >= 0 && bc[bi] < bSma[bi]) return target > 0 ? takeProfits : sellAll("regime_off");
        }

        const rows: { sym: string; short: number; long: number; vol: number; c: number; a: number }[] = [];
        const skip = num(p, "skip");
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < num(p, "long")) continue;
          const x = ind.get(sym)!;
          const end = x.c[i - skip], s = x.c[i - num(p, "short")], l = x.c[i - num(p, "long")], vol = x.vol[i];
          if (!(s > 0 && l > 0 && vol > 0)) continue;
          rows.push({ sym, short: (end / s - 1) / vol, long: (end / l - 1) / vol, vol, c: x.c[i], a: x.a[i] });
        }
        if (rows.length < num(p, "topN")) return target > 0 ? takeProfits : sellAll("thin_universe");

        const zs = zScores(rows.map((r) => r.short)), zl = zScores(rows.map((r) => r.long)), zv = zScores(rows.map((r) => -r.vol));
        const w = num(p, "wLowVol");
        const risky = riskyOn(ctx.date);
        const ranked = rows
          .map((r, k) => ({ ...r, score: (1 - w) * (zs[k] + zl[k]) / 2 + w * zv[k] }))
          // not newly bought while the crash model rates it in the riskiest third; what is held is left to its rules
          .filter((r) => ctx.position(r.sym) || !risky.has(r.sym))
          .sort((a, b) => b.score - a.score);

        if (target > 0) {
          const buys: Decision[] = ranked.slice(0, num(p, "topN")).filter((r) => !ctx.position(r.sym))
            .map((r) => ({ symbol: r.sym, want: "long", score: r.score, takeProfit: r.c * (1 + target / 100), reason: "momentum_rank" }));
          return [...takeProfits, ...buys];
        }

        const rank = new Map(ranked.map((r, k) => [r.sym, k]));
        const keep = new Set(held.filter((s) => (rank.get(s) ?? Infinity) < num(p, "holdRank")));
        for (const r of ranked) {
          if (keep.size >= num(p, "topN")) break;
          keep.add(r.sym);
        }
        const out: Decision[] = held.filter((s) => !keep.has(s)).map((symbol) => ({ symbol, want: "flat", reason: "rank_dropped" }));
        for (const r of ranked) if (keep.has(r.sym)) out.push({ symbol: r.sym, want: "long", score: r.score, ...atrLevels(r.c, r.a, num(p, "stopAtr"), true), reason: "momentum_rank" });
        return out;
      },
    };
  },
};
